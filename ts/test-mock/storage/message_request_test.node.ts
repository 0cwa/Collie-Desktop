// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { expect } from 'playwright/test';
import { EMPTY_DATA_MESSAGE, Proto } from '@signalapp/mock-server';

import * as durations from '../../util/durations/index.std.ts';
import type { App, Bootstrap } from './fixtures.node.ts';
import { initStorage, debug } from './fixtures.node.ts';
import {
  acceptConversation,
  getTimelineMessageWithText,
  typeIntoInput,
  waitForEnabledComposer,
} from '../helpers.node.ts';

describe('storage service', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    ({ bootstrap, app } = await initStorage());
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }

    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('should handle message request state changes', async () => {
    const { phone, desktop, server } = bootstrap;

    const initialState = await phone.expectStorageState('initial state');

    debug('Creating stranger');
    const stranger = await server.createPrimaryDevice({
      profileName: 'Mysterious Stranger',
    });

    const ourKey = await desktop.popSingleUseKey();
    await stranger.addSingleUseKey(desktop, ourKey);

    debug('Sending a message from a stranger');
    await stranger.sendText(desktop, 'Hello!', {
      withProfileKey: true,
      timestamp: bootstrap.getTimestamp(),
    });

    const window = await app.getWindow();

    const leftPane = window.locator('#LeftPane');

    debug('Opening conversation with a stranger');
    debug(stranger.device.aci);
    await leftPane.locator(`[data-testid="${stranger.device.aci}"]`).click();

    debug("Verify that we stored stranger's profile key");
    assert.isUndefined(initialState.getContact(stranger));
    const postMessageState = await phone.waitForStorageState({
      after: initialState,
      predicate: storageState =>
        (storageState.getContact(stranger)?.profileKey?.length ?? 0) === 32,
    });
    {
      assert.isFalse(postMessageState.getContact(stranger)?.whitelisted);
      assert.deepEqual(
        postMessageState.getContact(stranger)?.profileKey,
        stranger.profileKey.serialize()
      );
    }

    debug('Accept conversation from a stranger');
    await acceptConversation(window);

    debug('Verify that storage state was updated');
    await phone.waitForStorageState({
      after: postMessageState,
      predicate: storageState =>
        storageState.getContact(stranger)?.whitelisted === true,
    });

    // Stranger should receive our profile key
    {
      const { body, source, dataMessage } = await stranger.waitForMessage();
      assert.strictEqual(body, '', 'profile key message has no body');
      assert.strictEqual(
        source,
        desktop,
        'profile key message has valid source'
      );
      assert.isTrue(
        Buffer.from(phone.profileKey.serialize()).equals(
          dataMessage.profileKey ?? new Uint8Array(0)
        ),
        'profile key message has correct profile key'
      );
    }

    debug('Enter message text');
    const input = await waitForEnabledComposer(window);
    await typeIntoInput(input, 'hello stranger!', '');
    await input.press('Enter');

    {
      const { body, source } = await stranger.waitForMessage();
      assert.strictEqual(body, 'hello stranger!', 'text message has body');
      assert.strictEqual(source, desktop, 'text message has valid source');
    }
  });

  it('discards first direct messages only while explicitly enabled', async () => {
    const { desktop, server } = bootstrap;
    const window = await app.getWindow();
    const createSender = async (profileName: string) => {
      const sender = await server.createPrimaryDevice({ profileName });
      await sender.addSingleUseKey(desktop, await desktop.popSingleUseKey());
      return sender;
    };
    const senderWithRequest = await createSender('Existing Request');
    const unknownSender = await createSender('New Sender');
    const senderRow = (aci: string) =>
      window.locator('#LeftPane').getByTestId(aci);
    const request = window.getByTestId('message-request-actions');
    const send = async (sender: typeof unknownSender, text: string) => {
      const timestamp = bootstrap.getTimestamp();
      await sender.sendText(desktop, text, { timestamp, withProfileKey: true });
      return timestamp;
    };
    const sendTimer = async (sender: typeof unknownSender) => {
      const timestamp = bootstrap.getTimestamp();
      await sender.sendRaw(
        desktop,
        {
          content: {
            dataMessage: {
              ...EMPTY_DATA_MESSAGE,
              timestamp: BigInt(timestamp),
              flags: Proto.DataMessage.Flags.EXPIRATION_TIMER_UPDATE,
              expireTimer: 60,
              expireTimerVersion: 1,
            },
          },
          pniSignatureMessage: null,
          senderKeyDistributionMessage: null,
        },
        { timestamp }
      );
      await app.waitForMessage({ timestamp, predicate: () => true });
    };
    const openSetting = async () => {
      await window.getByTestId('NavTabsItem--Settings').click();
      await window.getByRole('button', { name: 'Collie', exact: true }).click();
      return window.getByRole('switch', {
        name: 'Discard first messages from unknown senders',
      });
    };

    await expect(await openSetting()).not.toBeChecked();
    await window.getByTestId('NavTabsItem--Chats').click();
    await sendTimer(senderWithRequest);
    await senderRow(senderWithRequest.device.aci).click();
    await expect(request).toBeVisible();

    const setting = await openSetting();
    await expect(
      window.getByText('Discarded messages can’t be recovered.', {
        exact: false,
      })
    ).toBeVisible();
    await setting.check();
    await expect(setting).toBeChecked();
    await window.getByTestId('NavTabsItem--Chats').click();

    const discardedTimestamp = await send(
      unknownSender,
      'Discard this first message'
    );
    await send(senderWithRequest, 'Keep this existing request');
    await senderRow(senderWithRequest.device.aci).click();
    await expect(
      getTimelineMessageWithText(window, 'Keep this existing request')
    ).toBeVisible();
    await expect(senderRow(unknownSender.device.aci)).toHaveCount(0);

    // Keep timer controls on the existing path without establishing trust for
    // ordinary messages from a new sender.
    await sendTimer(unknownSender);
    const afterTimerTimestamp = await send(
      unknownSender,
      'Discard after an untrusted timer update'
    );

    await acceptConversation(window);
    await send(senderWithRequest, 'Known sender after acceptance');
    await expect(
      getTimelineMessageWithText(window, 'Known sender after acceptance')
    ).toBeVisible();

    const onSetting = await openSetting();
    await onSetting.uncheck();
    await expect(onSetting).not.toBeChecked();
    await window.getByTestId('NavTabsItem--Chats').click();
    await send(unknownSender, 'Create a request after disabling discard');
    await senderRow(unknownSender.device.aci).click();
    await expect(request).toBeVisible();
    await expect(
      getTimelineMessageWithText(
        window,
        'Create a request after disabling discard'
      )
    ).toBeVisible();
    await expect(
      getTimelineMessageWithText(window, 'Discard this first message')
    ).toHaveCount(0);
    const discardedMessages = await window.evaluate(
      timestamps => {
        const signalCi = globalThis.window.SignalCI;
        if (!signalCi) {
          throw new Error('Expected the synthetic app to expose SignalCI');
        }
        return Promise.all(
          timestamps.map(timestamp => signalCi.getMessagesBySentAt(timestamp))
        );
      },
      [discardedTimestamp, afterTimerTimestamp]
    );
    assert.deepEqual(
      discardedMessages,
      [[], []],
      'discarded messages never returned'
    );
  });
});
