// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { PrimaryDevice } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import { clickOnConversation } from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

const GLOBAL_MESSAGE = 'Global secret message';
const CHAT_MESSAGE = 'Chat secret message';

async function openChat(window: Page, contact: PrimaryDevice): Promise<void> {
  await window.getByTestId('NavTabsItem--Chats').click();
  await clickOnConversation(window, contact);
}

async function saveFilter(window: Page, phrases: string): Promise<void> {
  await window.getByRole('button', { name: 'Text filters' }).click();
  const dialog = window.getByRole('dialog', { name: 'Text filters' });
  await dialog.getByRole('textbox', { name: 'Phrases to hide' }).fill(phrases);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

function getTimeline(window: Page) {
  const rows = window.locator('[data-item-index]');
  return {
    show: rows.getByRole('button', {
      name: 'Show filtered message',
      exact: true,
    }),
    hide: rows.getByRole('button', {
      name: 'Hide filtered message',
      exact: true,
    }),
    globalMessage: rows.getByText(GLOBAL_MESSAGE, { exact: true }),
    chatMessage: rows.getByText(CHAT_MESSAGE, { exact: true }),
  };
}

describe('message text filters', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;
  let contacts: readonly [PrimaryDevice, PrimaryDevice];

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 2 });
    await bootstrap.init();
    const [alice, bob] = bootstrap.contacts;
    strictAssert(alice, 'Expected the first mock contact');
    strictAssert(bob, 'Expected the second mock contact');
    contacts = [alice, bob];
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

  async function seedChat(contact: PrimaryDevice): Promise<void> {
    for (const body of [
      'Synthetic conversation setup',
      GLOBAL_MESSAGE,
      CHAT_MESSAGE,
    ]) {
      // oxlint-disable-next-line no-await-in-loop
      await contact.sendText(bootstrap.desktop, body, {
        timestamp: bootstrap.getTimestamp(),
      });
    }
  }

  it('applies both rule scopes and restores the original message when revealed', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    const [alice, bob] = contacts;
    const window = await app.getWindow();

    await seedChat(alice);
    await seedChat(bob);
    await openChat(window, alice);
    const timeline = getTimeline(window);
    await expect(timeline.globalMessage).toBeVisible();
    await expect(timeline.chatMessage).toBeVisible();

    await window.getByTestId('NavTabsItem--Settings').click();
    await window.getByRole('button', { name: 'Privacy', exact: true }).click();
    await saveFilter(window, 'global secret');
    // Returning to Chats restores the conversation that was already open.
    await window.getByTestId('NavTabsItem--Chats').click();

    await expect(timeline.show).toHaveCount(1);
    await expect(timeline.globalMessage).toHaveCount(0);
    await expect(timeline.chatMessage).toBeVisible();

    await timeline.show.focus();
    await timeline.show.press('Enter');
    await expect(timeline.globalMessage).toBeVisible();
    await timeline.hide.click();
    await expect(timeline.globalMessage).toHaveCount(0);

    const conversation = window.locator('.Inbox__conversation-stack');
    await conversation.getByRole('button', { name: 'More Info' }).click();
    await window.getByRole('menuitem', { name: 'Chat settings' }).click();
    await saveFilter(window, 'Chat secret');
    await window.getByRole('button', { name: 'Go back', exact: true }).click();

    await expect(timeline.show).toHaveCount(2);
    await expect(timeline.chatMessage).toHaveCount(0);
    await timeline.show.last().click();
    await expect(timeline.chatMessage).toBeVisible();
    await timeline.hide.click();
    await expect(timeline.chatMessage).toHaveCount(0);

    await openChat(window, bob);
    await expect(timeline.show).toHaveCount(1);
    await expect(timeline.globalMessage).toHaveCount(0);
    await expect(timeline.chatMessage).toBeVisible();

    // Relaunch the same isolated profile. Reveal state is ephemeral.
    await openChat(window, alice);
    await timeline.show.first().click();
    await expect(timeline.hide).toHaveCount(1);
    await app.close();
    app = undefined;
    app = await bootstrap.startApp();

    const restartedWindow = await app.getWindow();
    const restartedTimeline = getTimeline(restartedWindow);
    await openChat(restartedWindow, alice);
    await expect(restartedTimeline.show).toHaveCount(2);
    await expect(restartedTimeline.hide).toHaveCount(0);
    await expect(restartedTimeline.globalMessage).toHaveCount(0);
    await expect(restartedTimeline.chatMessage).toHaveCount(0);

    await openChat(restartedWindow, bob);
    await expect(restartedTimeline.show).toHaveCount(1);
    await expect(restartedTimeline.globalMessage).toHaveCount(0);
    await expect(restartedTimeline.chatMessage).toBeVisible();
  });
});
