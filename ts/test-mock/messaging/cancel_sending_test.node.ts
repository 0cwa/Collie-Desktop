// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { join } from 'node:path';
import { StorageState } from '@signalapp/mock-server';
import { expect } from 'playwright/test';
import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  composerAttachFiles,
  getTimelineMessageWithText,
  typeIntoInput,
  waitForEnabledComposer,
} from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

describe('Cancel sending', function (this: Mocha.Suite) {
  this.timeout(3 * MINUTE);
  let bootstrap: Bootstrap;
  let app: App;

  async function link(): Promise<void> {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
    app = await bootstrap.link();
  }

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('stops an upload before submission and lets the next queued message through', async () => {
    await link();
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Missing contact');
    const page = await app.getWindow();
    await friend.sendText(bootstrap.desktop, 'Can you share the photo?', {
      timestamp: bootstrap.getTimestamp(),
    });
    await clickOnConversation(page, friend);
    await friend.waitForMessage();
    const { server } = bootstrap;
    const original = server.getAttachmentUploadForm.bind(server);
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    server.getAttachmentUploadForm = async (folder, key) => {
      if (folder === 'attachments') {
        started.resolve();
        await release.promise;
      }
      return original(folder, key);
    };
    try {
      await composerAttachFiles(page, [
        join(__dirname, '../../../fixtures/cat-screenshot.png'),
      ]);
      const input = await waitForEnabledComposer(page);
      await typeIntoInput(input, 'Photo from yesterday', '');
      await input.press('Enter');
      await started.promise;
      const bubble = getTimelineMessageWithText(page, 'Photo from yesterday');
      await bubble.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Cancel sending' }).click();
      await typeIntoInput(input, 'I will check', '');
      await input.press('Enter');
      release.resolve();
      await expect(
        page.getByText('Message canceled.', { exact: true })
      ).toBeVisible();
      await expect(bubble).toHaveCount(0);
      expect((await friend.waitForMessage()).dataMessage.body).toBe(
        'I will check'
      );
    } finally {
      release.resolve();
    }
  });

  const outcomes = ['accepted', 'lost response', 'accepted edit'] as const;
  function checkResponse(outcome: (typeof outcomes)[number]): void {
    it(`handles cancellation while awaiting the server (${outcome})`, async () => {
      await link();
      const [friend] = bootstrap.contacts;
      strictAssert(friend, 'Missing contact');
      const page = await app.getWindow();
      await friend.sendText(bootstrap.desktop, 'When shall we meet?', {
        timestamp: bootstrap.getTimestamp(),
      });
      await clickOnConversation(page, friend);
      await friend.waitForMessage();
      const input = await waitForEnabledComposer(page);
      const edit = outcome === 'accepted edit';
      let originalId: number | undefined;
      if (edit) {
        await typeIntoInput(input, 'At noon', '');
        await input.press('Enter');
        originalId = Number(
          (await friend.waitForMessage()).dataMessage.timestamp
        );
        await page
          .getByTestId(String(originalId))
          .getByRole('button', { name: 'More actions' })
          .click();
        await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      }
      const { server } = bootstrap;
      const original = server.handlePreparedMultiDeviceMessage.bind(server);
      const release = Promise.withResolvers<void>();
      const received = Promise.withResolvers<number>();
      server.handlePreparedMultiDeviceMessage = async (
        source,
        target,
        prepared
      ) => {
        await original(source, target, prepared);
        if (target !== friend.device.aci) {
          return;
        }
        // Receipts and typing events can use the same route. Hold only the
        // response to this message after the mock server processed it.
        const timestamp = Number(prepared.timestamp);
        const [current] = await app.getMessagesBySentAt(
          originalId ?? timestamp
        );
        if (current?.localSends?.[timestamp]) {
          received.resolve(timestamp);
          await release.promise;
        }
      };
      try {
        await typeIntoInput(
          input,
          edit ? ' tomorrow' : 'At noon',
          edit ? 'At noon' : ''
        );
        await input.press('Enter');
        const timestamp = await received.promise;
        const id = originalId ?? timestamp;
        const bubble = page.getByTestId(String(id));
        await bubble.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Cancel sending' }).click();
        await expect
          .poll(
            async () =>
              (await app.getMessagesInDBBySentAt(id))[0]?.localSends?.[
                timestamp
              ]?.phase
          )
          .toBe('stopped');
        if (outcome === 'lost response') {
          await page.evaluate(() =>
            globalThis.window.SignalCI?.disconnectForTest()
          );
        }
        release.resolve();
        const notice = {
          accepted:
            'The server received the message before it could be canceled.',
          'accepted edit':
            'The server received the edit before it could be canceled.',
          'lost response':
            'Further attempts stopped. Server receipt is unknown.',
        }[outcome];
        await expect(page.getByText(notice, { exact: true })).toBeVisible();
        await expect(bubble).toContainText(
          edit ? 'At noon tomorrow' : 'At noon'
        );
      } finally {
        release.resolve();
      }
    });
  }

  for (const outcome of outcomes) {
    checkResponse(outcome);
  }

  it('preserves partial group acceptance when a recipient is unavailable', async () => {
    bootstrap = new Bootstrap({ contactCount: 2 });
    await bootstrap.init();
    const { phone, contacts, server } = bootstrap;
    const [first, second] = contacts;
    strictAssert(first, 'Missing first contact');
    strictAssert(second, 'Missing second contact');
    const group = await phone.createGroup({
      title: 'Walking club',
      members: [phone, first, second],
    });
    await phone.setStorageState(
      StorageState.getEmpty()
        .updateAccount({
          profileKey: phone.profileKey.serialize(),
          givenName: phone.profileName,
        })
        .addGroup(group, { whitelisted: true })
        .pinGroup(group)
    );
    app = await bootstrap.link();
    const page = await app.getWindow();
    await page.locator('#LeftPane').getByTestId(group.id).click();
    const input = await waitForEnabledComposer(page);
    // Establish sessions and distribute sender keys before holding the batch.
    await typeIntoInput(input, 'Good morning', '');
    await input.press('Enter');
    await Promise.all([first.waitForMessage(), second.waitForMessage()]);
    const prepare = server.prepareMultiDeviceMessage.bind(server);
    const received = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    server.prepareMultiDeviceMessage = async (
      source,
      target,
      messages,
      timestamp
    ) => {
      if (
        target === second.device.aci &&
        (await app.getMessagesBySentAt(Number(timestamp)))[0]?.localSends?.[
          Number(timestamp)
        ]
      ) {
        received.resolve(Number(timestamp));
        await release.promise;
        return { status: 'unknown' };
      }
      return prepare(source, target, messages, timestamp);
    };
    try {
      await typeIntoInput(input, 'Meet at the bridge', '');
      await input.press('Enter');
      const id = await received.promise;
      const bubble = page.getByTestId(String(id));
      await bubble.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Cancel sending' }).click();
      await expect
        .poll(
          async () =>
            (await app.getMessagesInDBBySentAt(id))[0]?.localSends?.[id]?.phase
        )
        .toBe('stopped');
      release.resolve();
      await expect(
        page.getByText(
          'The server received it for some recipients. Further attempts stopped.',
          { exact: true }
        )
      ).toBeVisible();
      expect((await first.waitForMessage()).dataMessage.body).toBe(
        'Meet at the bridge'
      );
      expect(second.getMessageQueueSize()).toBe(0);
    } finally {
      release.resolve();
    }
  });

  it('cancels offline sends and restores the last confirmed edit across restart', async () => {
    await link();
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Missing contact');
    const page = await app.getWindow();
    await friend.sendText(bootstrap.desktop, 'When shall we meet?', {
      timestamp: bootstrap.getTimestamp(),
    });
    await clickOnConversation(page, friend);
    expect((await friend.waitForMessage()).dataMessage.profileKey).toBeTruthy();
    const input = await waitForEnabledComposer(page);
    await typeIntoInput(input, 'At noon', '');
    await input.press('Enter');
    const { dataMessage } = await friend.waitForMessage();
    expect(dataMessage.body).toBe('At noon');
    const id = Number(dataMessage.timestamp);
    const bubble = page.getByTestId(String(id));
    const edit = async (before: string, extra: string) => {
      await bubble.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      await typeIntoInput(input, extra, before);
      await input.press('Enter');
      await expect(input).toHaveText('');
    };
    await edit('At noon', ' tomorrow');
    await friend.waitForEditMessage();
    await page.evaluate(() => globalThis.window.SignalCI?.disconnectForTest());
    await edit('At noon tomorrow', ' instead');
    await expect(bubble).toContainText('tomorrow instead');
    const [queued] = await app.getMessagesInDBBySentAt(id);
    const canceledEdit = queued?.editMessageTimestamp;
    strictAssert(canceledEdit, 'Missing pending edit timestamp');
    expect(await app.getMessagesInDBBySentAt(canceledEdit)).toHaveLength(1);
    await bubble.getByRole('button', { name: 'More actions' }).click();
    const cancel = page.getByRole('menuitem', { name: 'Cancel sending' });
    await expect(cancel).toBeVisible();
    await cancel.click();
    await expect(
      page.getByText('Edit canceled.', { exact: true })
    ).toBeVisible();
    await expect(bubble).not.toContainText('instead');
    await typeIntoInput(input, 'Bring a notebook', '');
    await input.press('Enter');
    const pending = page
      .locator('.module-message__text')
      .getByText('Bring a notebook');
    await typeIntoInput(input, 'Draft to keep', '');
    await pending.click({ button: 'right' });
    await cancel.click();
    await expect(
      page.getByText('Message canceled.', { exact: true })
    ).toBeVisible();
    await expect(pending).toHaveCount(0);
    await expect(input).toHaveText('Draft to keep');
    await app.close();
    app = await bootstrap.startApp();
    const next = await app.getWindow();
    await clickOnConversation(next, friend);
    const [saved] = await app.getMessagesInDBBySentAt(id);
    expect(await app.getMessagesInDBBySentAt(canceledEdit)).toHaveLength(0);
    expect(saved?.body).toBe('At noon tomorrow');
    expect(saved?.editHistory?.map(item => item.body)).toEqual([
      'At noon tomorrow',
      'At noon',
    ]);
    await expect(
      getTimelineMessageWithText(next, 'Bring a notebook')
    ).toHaveCount(0);
    const composer = await waitForEnabledComposer(next);
    await composer.press('ControlOrMeta+a');
    await composer.press('Backspace');
    await typeIntoInput(composer, 'See you then', '');
    await composer.press('Enter');
    expect((await friend.waitForMessage()).dataMessage.body).toBe(
      'See you then'
    );
  });
});
