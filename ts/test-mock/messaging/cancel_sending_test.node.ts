// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { join } from 'node:path';
import { Proto, StorageState } from '@signalapp/mock-server';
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

  it('drains both uploads before cleanup and lets the next queued message through', async () => {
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
    const first = Promise.withResolvers<void>();
    const sibling = Promise.withResolvers<void>();
    let uploads = 0;
    server.getAttachmentUploadForm = async (folder, key) => {
      if (folder === 'attachments') {
        uploads += 1;
        await (uploads === 1 ? first : sibling).promise;
      }
      return original(folder, key);
    };
    try {
      await composerAttachFiles(page, [
        join(__dirname, '../../../fixtures/cat-screenshot.png'),
        join(__dirname, '../../../fixtures/cat-screenshot-3x4.png'),
      ]);
      const input = await waitForEnabledComposer(page);
      await typeIntoInput(input, 'Photo from yesterday', '');
      await input.press('Enter');
      await expect.poll(() => uploads).toBe(2);
      const bubble = getTimelineMessageWithText(page, 'Photo from yesterday');
      await bubble.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Cancel sending' }).click();
      await expect(bubble).toContainText('Sending stopped');
      first.resolve();
      await typeIntoInput(input, 'I will check', '');
      await input.press('Enter');
      await expect(
        getTimelineMessageWithText(page, 'I will check')
      ).toBeVisible();
      await expect(bubble).toBeVisible();
      expect(friend.getMessageQueueSize()).toBe(0);
      sibling.resolve();
      await expect(
        page.getByText('Message canceled.', { exact: true })
      ).toBeVisible();
      await expect(bubble).toHaveCount(0);
      expect((await friend.waitForMessage()).dataMessage.body).toBe(
        'I will check'
      );
    } finally {
      first.resolve();
      sibling.resolve();
    }
  });

  // Hold the existing post-upload save just before dispatch. The test can
  // then submit an edit while Cancel sending is waiting for the active job.
  async function submitDuringCancellation(cancelEdit: boolean): Promise<void> {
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
    const openEdit = async (id: number, text: string) => {
      await page
        .getByTestId(String(id))
        .getByRole('button', { name: 'More actions' })
        .click();
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      await expect(input).toHaveText(text);
    };
    let confirmed: bigint | null | undefined;
    if (cancelEdit) {
      await typeIntoInput(input, 'At noon', '');
      await input.press('Enter');
      const id = Number((await friend.waitForMessage()).dataMessage.timestamp);
      await openEdit(id, 'At noon');
      await typeIntoInput(input, ' tomorrow', 'At noon');
      await input.press('Enter');
      confirmed = (await friend.waitForEditMessage()).editMessage.dataMessage
        ?.timestamp;
      strictAssert(confirmed, 'Missing confirmed timestamp');
      await openEdit(id, 'At noon tomorrow');
    }

    await app.executeInPreload(`(() => {
      const cache = window.MessageCache;
      const save = cache.saveMessage.bind(cache);
      const gate = Promise.withResolvers();
      window.releaseSend = gate.resolve;
      cache.saveMessage = async (message, options) => {
        const value = message.attributes ?? message;
        const timestamp = value.editMessageTimestamp ?? value.sent_at;
        if (value.localSends?.[timestamp]?.phase !== 'started') {
          return save(message, options);
        }
        cache.saveMessage = save;
        const result = await save(message, options);
        document.body.dataset.heldSend = String(value.sent_at);
        await gate.promise;
        return result;
      };
    })()`);
    const held = 'On Monday';
    const replacement = 'On Tuesday';
    try {
      await input.fill(held);
      await input.press('Enter');
      const marker = page.locator('body[data-held-send]');
      await marker.waitFor();
      const id = Number(await marker.getAttribute('data-held-send'));
      const bubble = page.getByTestId(String(id));
      await bubble.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Cancel sending' }).click();
      await expect
        .poll(async () => {
          const [message] = await app.getMessagesInDBBySentAt(id);
          return message?.localSends?.[message.editMessageTimestamp ?? id]
            ?.phase;
        })
        .toBe('stopped');
      await openEdit(id, held);
      await input.fill(replacement);
      if (!cancelEdit) {
        await input.press('ControlOrMeta+a');
        await input.press('ControlOrMeta+b');
        await input.press('ArrowRight');
      }
      await input.press('Enter');
      const composer = page.getByTestId('CompositionInput');
      await expect(composer).toHaveAttribute('data-enabled', 'false');
      await expect(composer).toContainText(replacement);
      await expect(bubble).toBeVisible();
      await app.executeInPreload('window.releaseSend()');
      await expect(composer).toHaveAttribute('data-enabled', 'true');
      if (cancelEdit) {
        const { editMessage } = await friend.waitForEditMessage();
        expect(editMessage.dataMessage?.body).toBe(replacement);
        expect(editMessage.targetSentTimestamp).toBe(confirmed);
        const [saved] = await app.getMessagesInDBBySentAt(id);
        expect(saved?.editHistory?.map(item => item.body)).toEqual([
          replacement,
          'At noon tomorrow',
          'At noon',
        ]);
      } else {
        await expect(composer.getByText('Edit message')).toHaveCount(0);
        await expect(input).toHaveText(replacement);
        expect(await app.getMessagesInDBBySentAt(id)).toHaveLength(0);
        expect(friend.getMessageQueueSize()).toBe(0);
        expect(friend.getEditQueueSize()).toBe(0);
        await input.press('Enter');
        await expect.poll(() => friend.getMessageQueueSize()).toBe(1);
        const { dataMessage } = await friend.waitForMessage();
        expect(Number(dataMessage.timestamp)).not.toBe(id);
        expect(dataMessage.body).toBe(replacement);
        expect(dataMessage.bodyRanges).toMatchObject([
          {
            start: 0,
            length: replacement.length,
            associatedValue: { style: Proto.BodyRange.Style.BOLD },
          },
        ]);
        expect(friend.getEditQueueSize()).toBe(0);
      }
    } finally {
      await app.executeInPreload('window.releaseSend()');
    }
  }

  it('targets the last confirmed edit when a replacement waits for cancellation', async () => {
    await submitDuringCancellation(true);
  });

  it('sends the formatted replacement as a new message only on explicit resubmission', async () => {
    await submitDuringCancellation(false);
  });

  it('recovers a formatted edit draft after interrupted cancellation on restart', async () => {
    await link();
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Missing contact');
    const page = await app.getWindow();
    await friend.sendText(bootstrap.desktop, 'When shall we meet?', {
      timestamp: bootstrap.getTimestamp(),
    });
    await clickOnConversation(page, friend);
    await friend.waitForMessage();
    await page.evaluate(() => globalThis.window.SignalCI?.disconnectForTest());
    const input = await waitForEnabledComposer(page);
    await typeIntoInput(input, 'On Monday', '');
    await input.press('Enter');
    const bubble = getTimelineMessageWithText(page, 'On Monday');
    await bubble.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await expect(input).toHaveText('On Monday');
    await input.fill('On Tuesday');
    await input.press('ControlOrMeta+a');
    await input.press('ControlOrMeta+b');
    await input.press('ArrowRight');
    // Simulate exit between the message deletion and the batched draft
    // update. Leave the old edit target in the saved conversation.
    await app.executeInPreload(`(() => {
      window.reduxActions.composer.detachCanceledEdit = () => {};
    })()`);
    await bubble.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Cancel sending' }).click();
    await expect(bubble).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Send edited message' })
    ).toBeVisible();
    await app.close();
    app = await bootstrap.startApp();
    const next = await app.getWindow();
    await clickOnConversation(next, friend);
    const draft = await waitForEnabledComposer(next);
    await expect(getTimelineMessageWithText(next, 'On Monday')).toHaveCount(0);
    await expect(
      next.getByRole('button', { name: 'Send edited message' })
    ).toHaveCount(0);
    await expect(draft).toHaveText('On Tuesday');
    expect(friend.getMessageQueueSize()).toBe(0);
    expect(friend.getEditQueueSize()).toBe(0);
    await draft.press('Enter');
    await expect.poll(() => friend.getMessageQueueSize()).toBe(1);
    const { dataMessage } = await friend.waitForMessage();
    expect(dataMessage.body).toBe('On Tuesday');
    expect(dataMessage.bodyRanges).toMatchObject([
      {
        start: 0,
        length: 10,
        associatedValue: { style: Proto.BodyRange.Style.BOLD },
      },
    ]);
    expect(friend.getEditQueueSize()).toBe(0);
  });

  const outcomes = [
    'accepted',
    'lost response',
    'accepted edit',
    'lost edit response',
  ] as const;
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
      const edit =
        outcome === 'accepted edit' || outcome === 'lost edit response';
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
        if (outcome === 'lost response' || outcome === 'lost edit response') {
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
          'lost edit response':
            'Further attempts stopped. Server receipt is unknown.',
        }[outcome];
        await expect(page.getByText(notice, { exact: true })).toBeVisible();
        await expect(bubble).toContainText(
          edit ? 'At noon tomorrow' : 'At noon'
        );
        if (outcome === 'lost edit response') {
          await friend.waitForEditMessage();
          server.handlePreparedMultiDeviceMessage = original;
          await app.close();
          app = await bootstrap.startApp();
          const next = await app.getWindow();
          await clickOnConversation(next, friend);
          await next
            .getByTestId(String(id))
            .getByRole('button', { name: 'More actions' })
            .click();
          await next
            .getByRole('menuitem', { name: 'Edit', exact: true })
            .click();
          const sendEdit = next.getByRole('button', {
            name: 'Send edited message',
          });
          await expect(sendEdit).toBeVisible();
          const composer = await waitForEnabledComposer(next);
          await typeIntoInput(composer, ' instead', 'At noon tomorrow');
          await sendEdit.click({ timeout: 5000 });
          await expect.poll(() => friend.getEditQueueSize()).toBe(1);
          const { editMessage } = await friend.waitForEditMessage();
          expect(Number(editMessage.targetSentTimestamp)).toBe(id);
          const [saved] = await app.getMessagesInDBBySentAt(id);
          expect(saved?.editHistory?.map(item => item.body)).toEqual([
            'At noon tomorrow instead',
            'At noon tomorrow',
            'At noon',
          ]);
        }
      } finally {
        release.resolve();
      }
    });
  }

  for (const outcome of outcomes) {
    checkResponse(outcome);
  }

  it('targets the shared original after only one group recipient got the stopped edit', async () => {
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
    const [one, two] = await Promise.all([
      first.waitForMessage(),
      second.waitForMessage(),
    ]);
    const id = Number(one.dataMessage.timestamp);
    expect(two.dataMessage.timestamp).toBe(one.dataMessage.timestamp);
    const bubble = page.getByTestId(String(id));
    const edit = async (before: string, after: string) => {
      await bubble.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      const sendEdit = page.getByRole('button', {
        name: 'Send edited message',
      });
      await expect(sendEdit).toBeVisible();
      await expect(input).toHaveText(before);
      await input.fill(after);
      await sendEdit.click({ timeout: 5000 });
    };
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
        (await app.getMessagesBySentAt(id))[0]?.localSends?.[Number(timestamp)]
      ) {
        received.resolve(Number(timestamp));
        await release.promise;
        return { status: 'unknown' };
      }
      return prepare(source, target, messages, timestamp);
    };
    try {
      await edit('Good morning', 'Meet at the bridge');
      const stopped = await received.promise;
      await bubble.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Cancel sending' }).click();
      await expect
        .poll(
          async () =>
            (await app.getMessagesInDBBySentAt(id))[0]?.localSends?.[stopped]
              ?.phase
        )
        .toBe('stopped');
      release.resolve();
      await expect(
        page.getByText(
          'The server received it for some recipients. Further attempts stopped.',
          { exact: true }
        )
      ).toBeVisible();
      expect(
        (await first.waitForEditMessage()).editMessage.dataMessage?.body
      ).toBe('Meet at the bridge');
      expect(second.getEditQueueSize()).toBe(0);
      server.prepareMultiDeviceMessage = prepare;
      // The unregistered peer returns. A message from that peer restores
      // eligibility for the next group send.
      await second.sendText(bootstrap.desktop, 'Back online', {
        group,
        timestamp: bootstrap.getTimestamp(),
      });
      await expect(
        getTimelineMessageWithText(page, 'Back online')
      ).toBeVisible();
      await edit('Meet at the bridge', 'Meet at the station');
      await expect
        .poll(() => [first.getEditQueueSize(), second.getEditQueueSize()])
        .toEqual([1, 1]);
      const edits = await Promise.all([
        first.waitForEditMessage(),
        second.waitForEditMessage(),
      ]);
      for (const { editMessage } of edits) {
        expect(Number(editMessage.targetSentTimestamp)).toBe(id);
        expect(editMessage.dataMessage?.body).toBe('Meet at the station');
      }
      const [saved] = await app.getMessagesInDBBySentAt(id);
      expect(saved?.editHistory?.map(item => item.body)).toEqual([
        'Meet at the station',
        'Meet at the bridge',
        'Good morning',
      ]);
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
