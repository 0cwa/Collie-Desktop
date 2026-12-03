// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import createDebug from 'debug';
import type { PrimaryDevice } from '@signalapp/mock-server';
import { Proto, StorageState } from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect } from 'playwright/test';

import { strictAssert } from '../../util/assert.std.ts';
import * as durations from '../../util/durations/index.std.ts';
import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { getMessageInTimelineByTimestamp } from '../helpers.node.ts';

export const debug = createDebug('mock:test:unprocessed');

describe('unprocessed', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });

    await bootstrap.init();

    let state = StorageState.getEmpty();

    const { phone, contacts } = bootstrap;
    const [alice] = contacts as [PrimaryDevice];

    state = state.addContact(alice, {
      identityKey: alice.publicKey.serialize(),
      profileKey: alice.profileKey.serialize(),
      whitelisted: true,
    });

    state = state.pin(alice);
    await phone.setStorageState(state);

    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }

    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('replays unprocessed envelopes and shows only verified sending devices', async () => {
    const { desktop, contacts, phone, server } = bootstrap;
    const [alice] = contacts as [PrimaryDevice];

    debug('closing');
    await app.close();

    debug('queueing messages');
    const sends = new Array<Promise<void>>();
    const timestamps = new Array<number>();
    for (let i = 0; i < 100; i += 1) {
      const timestamp = bootstrap.getTimestamp();
      timestamps.push(timestamp);
      sends.push(
        alice.sendText(desktop, `hello: ${i}`, {
          timestamp,
          sealed: i % 2 === 0,
        })
      );
    }

    debug('starting app with unprocessed forced');
    [app] = await Promise.all([
      bootstrap.startApp({
        ciForceUnprocessed: true,
      }),
      ...sends,
    ]);

    debug('waiting for the window');
    await app.getWindow();

    debug('queueing an authenticated envelope without an explicit device ID');
    const fallbackTimestamp = bootstrap.getTimestamp();
    const fallbackEnvelope = Proto.Envelope.decode(
      await alice.encryptText(desktop, 'No explicit source device', {
        timestamp: fallbackTimestamp,
      })
    );
    assert.strictEqual(fallbackEnvelope.sourceDeviceId, alice.device.deviceId);
    await server.send(
      desktop,
      Buffer.from(
        Proto.Envelope.encode({ ...fallbackEnvelope, sourceDeviceId: null })
      )
    );

    debug('queueing an authenticated sent transcript from this account');
    const syncTimestamp = bootstrap.getTimestamp();
    await phone.addSingleUseKey(desktop, await desktop.popSingleUseKey());
    await server.send(
      desktop,
      await phone.encryptSyncSent(desktop, 'Sent from the linked phone', {
        destinationServiceId: alice.device.aci,
        timestamp: syncTimestamp,
      })
    );

    const sealedTimestamp = timestamps[4];
    const directTimestamp = timestamps[5];
    strictAssert(sealedTimestamp, 'Expected a sealed test message');
    strictAssert(directTimestamp, 'Expected a direct test message');
    for (const timestamp of [
      sealedTimestamp,
      directTimestamp,
      fallbackTimestamp,
      syncTimestamp,
    ]) {
      // oxlint-disable-next-line no-await-in-loop
      assert.isEmpty(await app.getMessagesInDBBySentAt(timestamp));
    }

    debug('restarting normally');
    await app.close();
    app = await bootstrap.startApp();

    const page = await app.getWindow();

    debug('opening conversation');
    await page.getByTestId(alice.device.aci).click();

    await page.locator('.module-message__text >> "hello: 4"').waitFor();
    await page.locator('.module-message__text >> "hello: 5"').waitFor();
    await getMessageInTimelineByTimestamp(page, fallbackTimestamp)
      .getByText('No explicit source device', { exact: true })
      .waitFor();
    await getMessageInTimelineByTimestamp(page, syncTimestamp)
      .getByText('Sent from the linked phone', { exact: true })
      .waitFor();

    const senderDevice = alice.device.deviceId;
    const phoneDevice = phone.device.deviceId;
    const deviceRow = page.getByRole('listitem').filter({
      has: page.getByText('Sending device ID', { exact: true }),
    });
    const goBack = page.getByRole('button', { name: 'Go back', exact: true });

    /* oxlint-disable no-await-in-loop -- The same conversation panel is reused for each message. */
    for (const [timestamp, routingDevice, verifiedDevice] of [
      [sealedTimestamp, senderDevice, senderDevice],
      [directTimestamp, senderDevice, senderDevice],
      [fallbackTimestamp, 1, undefined],
      [syncTimestamp, phoneDevice, phoneDevice],
    ] as const) {
      const [message] = await app.getMessagesInDBBySentAt(timestamp);
      strictAssert(message, `Expected a stored message at ${timestamp}`);
      assert.strictEqual(message.sourceDevice, routingDevice);
      assert.strictEqual(message.verifiedSourceDevice, verifiedDevice);

      await getMessageInTimelineByTimestamp(page, timestamp)
        .getByRole('button', { name: 'More actions', exact: true })
        .click();
      await page.getByRole('menuitem', { name: 'Info', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'Copy timestamp', exact: true })
      ).toBeVisible();
      if (verifiedDevice == null) {
        await expect(deviceRow).toHaveCount(0);
      } else {
        await expect(
          deviceRow.getByText(String(verifiedDevice), { exact: true })
        ).toBeVisible();
      }
      await goBack.click();
      await expect(goBack).toBeHidden();
    }
    /* oxlint-enable no-await-in-loop */
  });
});
