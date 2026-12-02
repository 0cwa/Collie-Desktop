// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { Proto, ReceiptType, type PrimaryDevice } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';
import { spy } from 'sinon';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  getMessageInTimelineByTimestamp,
  selectAxoOption,
  typeIntoInput,
  waitForEnabledComposer,
  waitForNonProfileKeyUpdateMessage,
} from '../helpers.node.ts';
import { MINUTE, SECOND } from '../../util/durations/index.std.ts';
import { sleep } from '../../util/sleep.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { SendStatus } from '../../messages/MessageSendState.std.ts';

async function openChatSettings(page: Page): Promise<void> {
  await page
    .locator('.Inbox__conversation-stack')
    .getByRole('button', { name: 'More Info' })
    .click();
  await page.getByRole('menuitem', { name: 'Chat settings' }).click();
}

async function withQueuedReadReceipt(
  app: App,
  bootstrap: Bootstrap,
  friend: PrimaryDevice,
  changeSettings: () => Promise<void>
): Promise<void> {
  const window = await app.getWindow();
  const { desktop, phone } = bootstrap;
  await window.getByTestId('NavTabsItem--Settings').click();
  const queuedTimestamp = bootstrap.getTimestamp();
  await friend.sendText(desktop, 'Read before revoking send permission', {
    timestamp: queuedTimestamp,
  });
  await app.waitForMessage({
    timestamp: queuedTimestamp,
    predicate: () => true,
  });

  const conversationId = await window.evaluate(
    aci => globalThis.window.SignalCI?.getConversationId(aci),
    friend.device.aci
  );
  strictAssert(conversationId, 'Expected a synthetic conversation ID');
  const setQueuePaused = (paused: boolean) =>
    window.evaluate(
      ({ id, pause }) =>
        globalThis.window.SignalCI?.setConversationQueuePaused(id, pause),
      { id: conversationId, pause: paused }
    );
  await setQueuePaused(true);

  try {
    await window.getByTestId('NavTabsItem--Chats').click();
    await clickOnConversation(window, friend);
    await expect(
      getMessageInTimelineByTimestamp(window, queuedTimestamp)
    ).toBeVisible();
    await phone.waitForSyncMessage(({ syncMessage }) =>
      (syncMessage.read ?? []).some(
        item => item.timestamp === BigInt(queuedTimestamp)
      )
    );
    await changeSettings();
  } finally {
    await setQueuePaused(false);
  }
}

describe('chat read receipts', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    try {
      await app?.close();
    } finally {
      await bootstrap.teardown();
    }
  });

  it('changes local receipt policy without transmission or catch-up', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    const { desktop, phone, server } = bootstrap;
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected a mock peer');
    const window = await app.getWindow();

    const seedTimestamp = bootstrap.getTimestamp();
    await friend.sendText(desktop, 'Initial synthetic receipt', {
      timestamp: seedTimestamp,
    });
    await window.getByTestId('NavTabsItem--Chats').click();
    await clickOnConversation(window, friend);
    await expect(
      getMessageInTimelineByTimestamp(window, seedTimestamp)
    ).toBeVisible();
    const { receiptMessage: seedReceipt } = await friend.waitForReceipt();
    assert.equal(seedReceipt.type, Proto.ReceiptMessage.Type.READ);
    assert.deepEqual(seedReceipt.timestamp, [BigInt(seedTimestamp)]);
    await phone.waitForSyncMessage(({ syncMessage }) =>
      (syncMessage.read ?? []).some(
        item => item.timestamp === BigInt(seedTimestamp)
      )
    );

    await openChatSettings(window);
    const mode = window.getByRole('combobox', { name: 'Read receipts' });
    const send = window.getByRole('switch', { name: 'Send read receipts' });
    const show = window.getByRole('switch', { name: 'Show read receipts' });
    const deliveries = spy(server, 'handlePreparedMultiDeviceMessage');
    const baseline = deliveries.callCount;

    try {
      await selectAxoOption(window, mode, { name: 'Custom', exact: true });
      await expect(send).toBeChecked();
      await expect(show).toBeChecked();
      await send.click();
      await expect(send).not.toBeChecked();
      await expect(show).toBeChecked();
      await selectAxoOption(window, mode, {
        name: 'Use global settings',
        exact: true,
      });
      const confirmation = window.getByRole('alertdialog', {
        name: 'Allow read receipts in this chat?',
      });
      await expect(confirmation).toBeVisible();
      await confirmation.getByRole('button', { name: 'Cancel' }).click();
      await expect(send).not.toBeChecked();
      await sleep(SECOND);
      assert.equal(
        deliveries.callCount,
        baseline,
        'Changing mode must not send anything'
      );
    } finally {
      deliveries.restore();
    }

    await window.getByRole('button', { name: 'Go back', exact: true }).click();
    const suppressedTimestamp = bootstrap.getTimestamp();
    await friend.sendText(desktop, 'Read locally without a receipt', {
      timestamp: suppressedTimestamp,
    });
    await expect(
      getMessageInTimelineByTimestamp(window, suppressedTimestamp)
    ).toBeVisible();
    await phone.waitForSyncMessage(({ syncMessage }) =>
      (syncMessage.read ?? []).some(
        item => item.timestamp === BigInt(suppressedTimestamp)
      )
    );
    assert.equal(
      friend.getReceiptQueueSize(),
      0,
      'Reading with sending disabled must stay local to our devices'
    );

    await openChatSettings(window);
    await send.click();
    await expect(send).toBeChecked();
    await window.getByRole('button', { name: 'Go back', exact: true }).click();

    await withQueuedReadReceipt(app, bootstrap, friend, async () => {
      await openChatSettings(window);
      await send.click();
      await expect(send).not.toBeChecked();
      await send.click();
      await expect(send).toBeChecked();
      await selectAxoOption(window, mode, {
        name: 'Use global settings',
        exact: true,
      });
      await expect(mode).toContainText('Use global settings');
      await window
        .getByRole('button', { name: 'Go back', exact: true })
        .click();
    });

    await withQueuedReadReceipt(app, bootstrap, friend, async () => {
      await window.getByTestId('NavTabsItem--Settings').click();
      await window
        .getByRole('button', { name: 'Privacy', exact: true })
        .click();
      const globalReadReceipts = window.getByRole('switch', {
        name: 'Read receipts',
        exact: true,
      });
      await globalReadReceipts.click();
      await expect(globalReadReceipts).not.toBeChecked();
      await globalReadReceipts.click();
      await expect(globalReadReceipts).toBeChecked();
      await window.getByTestId('NavTabsItem--Chats').click();
    });

    const freshTimestamp = bootstrap.getTimestamp();
    await friend.sendText(desktop, 'Read after explicit consent', {
      timestamp: freshTimestamp,
    });
    await expect(
      getMessageInTimelineByTimestamp(window, freshTimestamp)
    ).toBeVisible();
    const { receiptMessage } = await friend.waitForReceipt();
    assert.equal(receiptMessage.type, Proto.ReceiptMessage.Type.READ);
    assert.deepEqual(receiptMessage.timestamp, [BigInt(freshTimestamp)]);
    assert.equal(friend.getReceiptQueueSize(), 0);
  });

  it('hides the peer read status independently of sending receipts', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected a mock peer');
    const window = await app.getWindow();

    await friend.sendText(bootstrap.desktop, 'Open the synthetic chat', {
      timestamp: bootstrap.getTimestamp(),
    });
    await window.getByTestId('NavTabsItem--Chats').click();
    await clickOnConversation(window, friend);
    const input = await waitForEnabledComposer(window);
    await typeIntoInput(input, 'Synthetic outgoing message', '');
    await input.press('Enter');
    const { dataMessage, body } =
      await waitForNonProfileKeyUpdateMessage(friend);
    assert.equal(body, 'Synthetic outgoing message');
    strictAssert(dataMessage.timestamp, 'Expected an outgoing timestamp');
    const timestamp = Number(dataMessage.timestamp);
    await app.waitForMessage({
      timestamp,
      predicate: message =>
        Object.values(message.sendStateByConversationId ?? {}).some(
          state =>
            state.status === SendStatus.Sent ||
            state.status === SendStatus.Delivered
        ),
    });

    await friend.sendReceipt(bootstrap.desktop, {
      type: ReceiptType.Read,
      messageTimestamps: [timestamp],
      timestamp: timestamp + 1,
    });
    await app.waitForMessage({
      timestamp,
      predicate: message =>
        Object.values(message.sendStateByConversationId ?? {}).some(
          state => state.status === SendStatus.Read
        ),
    });
    const message = getMessageInTimelineByTimestamp(window, timestamp);
    const readIcon = message.locator(
      '.module-message__metadata__status-icon--read'
    );
    await expect(readIcon).toBeVisible();

    await openChatSettings(window);
    const mode = window.getByRole('combobox', { name: 'Read receipts' });
    await selectAxoOption(window, mode, { name: 'Custom', exact: true });
    const send = window.getByRole('switch', { name: 'Send read receipts' });
    const show = window.getByRole('switch', { name: 'Show read receipts' });
    await show.click();
    await expect(show).not.toBeChecked();
    await expect(send).toBeChecked();
    await window.getByRole('button', { name: 'Go back', exact: true }).click();
    await expect(readIcon).toHaveCount(0);
    await expect(
      message.locator('.module-message__metadata__status-icon--delivered')
    ).toBeVisible();
  });
});
