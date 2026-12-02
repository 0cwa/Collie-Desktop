// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { Proto, StorageState } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  selectAxoOption,
  typeIntoInput,
  waitForEnabledComposer,
} from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE, SECOND } from '../../util/durations/index.std.ts';
import { sleep } from '../../util/sleep.std.ts';

async function openChatSettings(
  page: Page,
  menuItem: 'Chat settings' | 'Group settings' = 'Chat settings'
): Promise<void> {
  await page
    .locator('.Inbox__conversation-stack')
    .getByRole('button', { name: 'More Info' })
    .click();
  await page.getByRole('menuitem', { name: menuItem }).click();
}

describe('chat typing indicators', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
  });

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    try {
      await app?.close();
    } finally {
      await bootstrap.teardown();
    }
  });

  it('only sends for fresh typing with consent and shows peer typing independently', async () => {
    app = await bootstrap.link();
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected a mock peer');
    const page = await app.getWindow();
    const back = page.getByRole('button', { name: 'Go back', exact: true });

    await friend.sendText(bootstrap.desktop, 'Open the synthetic chat', {
      timestamp: bootstrap.getTimestamp(),
    });
    await page.getByTestId('NavTabsItem--Chats').click();
    await clickOnConversation(page, friend);
    await openChatSettings(page);
    const mode = page.getByRole('combobox', { name: 'Typing indicators' });
    const send = page.getByRole('switch', { name: 'Send typing indicators' });
    const show = page.getByRole('switch', { name: 'Show typing indicators' });
    await selectAxoOption(page, mode, { name: 'Custom', exact: true });
    await expect(send).not.toBeChecked();
    await expect(show).not.toBeChecked();
    await show.click();
    await expect(show).toBeChecked();
    await expect(send).not.toBeChecked();
    await back.click();

    let input = await waitForEnabledComposer(page);
    await typeIntoInput(input, 'a', '');
    await openChatSettings(page);
    await send.click();
    await expect(send).toBeChecked();
    await back.click();
    await sleep(SECOND);
    assert.equal(
      friend.getTypingQueueSize(),
      0,
      'Enabling must not send retained typing activity'
    );

    input = await waitForEnabledComposer(page);
    await typeIntoInput(input, 'b', 'a');
    const { typingMessage } = await friend.waitForTyping();
    assert.equal(typingMessage.action, Proto.TypingMessage.Action.STARTED);

    await openChatSettings(page);
    await send.click();
    await expect(send).not.toBeChecked();
    await send.click();
    await expect(send).toBeChecked();
    await back.click();
    await sleep(4 * SECOND);
    assert.equal(
      friend.getTypingQueueSize(),
      0,
      'Changing settings must not emit a typing stop or resume'
    );

    const conversationId = await page.evaluate(
      aci => globalThis.window.SignalCI?.getConversationId(aci),
      friend.device.aci
    );
    strictAssert(conversationId, 'Expected a synthetic conversation ID');
    const setQueuePaused = (paused: boolean) =>
      page.evaluate(
        ({ id, pause }) =>
          globalThis.window.SignalCI?.setConversationQueuePaused(id, pause),
        { id: conversationId, pause: paused }
      );
    await setQueuePaused(true);
    try {
      input = await waitForEnabledComposer(page);
      await typeIntoInput(input, 'c', 'ab');
      await openChatSettings(page);
      await send.click();
      await expect(send).not.toBeChecked();
      await send.click();
      await expect(send).toBeChecked();
      await back.click();
    } finally {
      await setQueuePaused(false);
    }
    await sleep(SECOND);
    assert.equal(
      friend.getTypingQueueSize(),
      0,
      'Queued typing must not send after revocation'
    );

    const peerStartsTyping = async (): Promise<void> => {
      const timestamp = Date.now();
      await friend.sendRaw(
        bootstrap.desktop,
        {
          content: {
            typingMessage: {
              timestamp: BigInt(timestamp),
              action: Proto.TypingMessage.Action.STARTED,
              groupId: null,
            },
          },
          pniSignatureMessage: null,
          senderKeyDistributionMessage: null,
        },
        { timestamp }
      );
    };

    const bubble = page.locator('.module-message__typing-animation-container');
    await peerStartsTyping();
    await expect(bubble).toBeVisible();
    await openChatSettings(page);
    await show.click();
    await expect(show).not.toBeChecked();
    await expect(send).toBeChecked();
    await back.click();
    await expect(bubble).toBeHidden();
    await peerStartsTyping();
    await openChatSettings(page);
    await show.click();
    await expect(show).toBeChecked();
    await back.click();
    await expect(bubble).toBeHidden();
    await peerStartsTyping();
    await expect(bubble).toBeVisible();

    await openChatSettings(page);
    await selectAxoOption(page, mode, {
      name: 'Use global settings',
      exact: true,
    });
    await expect(mode).toContainText('Use global settings');
    await back.click();

    const openGlobalTyping = async () => {
      await page.getByTestId('NavTabsItem--Settings').click();
      await page.getByRole('button', { name: 'Privacy', exact: true }).click();
      return page.getByRole('switch', {
        name: 'Typing indicators',
        exact: true,
      });
    };
    const globalTyping = await openGlobalTyping();
    await expect(globalTyping).not.toBeChecked();
    await globalTyping.click();
    await expect(globalTyping).toBeChecked();
    await page.getByTestId('NavTabsItem--Chats').click();

    await setQueuePaused(true);
    try {
      input = await waitForEnabledComposer(page);
      await typeIntoInput(input, 'd', 'abc');
      await openGlobalTyping();
      await globalTyping.click();
      await expect(globalTyping).not.toBeChecked();
      await globalTyping.click();
      await expect(globalTyping).toBeChecked();
      await page.getByTestId('NavTabsItem--Chats').click();
    } finally {
      await setQueuePaused(false);
    }
    await sleep(SECOND);
    assert.equal(
      friend.getTypingQueueSize(),
      0,
      'Queued inherited typing must not send after global revocation'
    );

    input = await waitForEnabledComposer(page);
    await typeIntoInput(input, 'e', 'abcd');
    const fresh = await friend.waitForTyping();
    assert.equal(
      fresh.typingMessage.action,
      Proto.TypingMessage.Action.STARTED
    );
  });

  it('sends a group typing frame only while that chat permits it', async () => {
    const { phone } = bootstrap;
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected a mock peer');

    const group = await friend.createGroup({
      title: 'Synthetic typing group',
      members: [friend, phone],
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
    await friend.sendText(bootstrap.desktop, 'Open the synthetic group', {
      group,
      timestamp: bootstrap.getTimestamp(),
    });
    await page.getByTestId('NavTabsItem--Chats').click();
    await page.locator('#LeftPane').getByTestId(group.id).click();

    await openChatSettings(page, 'Group settings');
    const mode = page.getByRole('combobox', { name: 'Typing indicators' });
    await selectAxoOption(page, mode, { name: 'Custom', exact: true });
    const send = page.getByRole('switch', { name: 'Send typing indicators' });
    await send.click();
    await expect(send).toBeChecked();
    const back = page.getByRole('button', { name: 'Go back', exact: true });
    await back.click();
    assert.equal(friend.getTypingQueueSize(), 0);

    const input = await waitForEnabledComposer(page);
    await typeIntoInput(input, 'group draft', '');
    const { typingMessage } = await friend.waitForTyping();
    assert.equal(typingMessage.action, Proto.TypingMessage.Action.STARTED);
    strictAssert(typingMessage.groupId, 'Expected the group ID on the frame');
    assert.equal(
      Buffer.from(typingMessage.groupId).toString('base64'),
      group.id
    );

    await openChatSettings(page, 'Group settings');
    await send.click();
    await expect(send).not.toBeChecked();
    await back.click();
    await sleep(4 * SECOND);
    assert.equal(
      friend.getTypingQueueSize(),
      0,
      'Revoking group typing must not send a stop'
    );
  });
});
