// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { StorageState } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import { clickOnConversation, sendTextMessage } from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

async function saveFilter(window: Page, phrases: string): Promise<void> {
  await window.getByRole('button', { name: 'Text filters' }).click();
  const dialog = window.getByRole('dialog', { name: 'Text filters' });
  await dialog.getByRole('textbox', { name: 'Phrases to hide' }).fill(phrases);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

describe('message text filters', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();

    const { phone, contacts } = bootstrap;
    const [alice] = contacts;
    strictAssert(alice, 'Expected one mock contact');
    await phone.setStorageState(
      StorageState.getEmpty()
        .addContact(alice, {
          identityKey: alice.publicKey.serialize(),
          profileKey: alice.profileKey.serialize(),
          whitelisted: true,
        })
        .pin(alice)
    );
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('applies both rule scopes and restores the original message when revealed', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    const { desktop, contacts } = bootstrap;
    const [alice] = contacts;
    strictAssert(alice, 'Expected one mock contact');
    const window = await app.getWindow();
    const settings = window.getByRole('tabpanel', { name: 'Settings' });
    await window.getByRole('tab', { name: 'Settings' }).click();
    await settings
      .getByRole('navigation')
      .getByRole('button', { name: 'Privacy' })
      .click();
    await saveFilter(window, 'global secret');

    const timestamp = Date.now();
    await sendTextMessage({
      from: alice,
      to: desktop,
      text: 'Global secret message',
      timestamp,
      desktop,
    });
    await sendTextMessage({
      from: alice,
      to: desktop,
      text: 'Chat secret message',
      timestamp: timestamp + 1,
      desktop,
    });

    await window.getByRole('tab', { name: 'Chats' }).click();
    await clickOnConversation(window, alice);
    const rows = window.locator('[data-item-index]');
    const reveal = rows.getByRole('button', { name: 'Show filtered message' });
    const globalMessage = rows.getByText('Global secret message', {
      exact: true,
    });
    const chatMessage = rows.getByText('Chat secret message', { exact: true });

    await expect(reveal).toHaveCount(1);
    await expect(globalMessage).toHaveCount(0);
    await expect(chatMessage).toBeVisible();

    await reveal.focus();
    await reveal.press('Enter');
    await expect(globalMessage).toBeVisible();
    await rows.getByRole('button', { name: 'Hide filtered message' }).click();
    await expect(globalMessage).toHaveCount(0);

    const conversation = window.locator('.Inbox__conversation-stack');
    await conversation.getByRole('button', { name: 'More Info' }).click();
    await window.getByRole('menuitem', { name: 'Chat settings' }).click();
    await saveFilter(window, 'Chat secret');
    await expect(reveal).toHaveCount(2);
    await expect(chatMessage).toHaveCount(0);

    // Relaunch the same isolated profile. Reveal state is ephemeral.
    await reveal.first().click();
    await app.close();
    app = undefined;
    app = await bootstrap.startApp();
    const restartedWindow = await app.getWindow();
    await clickOnConversation(restartedWindow, alice);
    await expect(
      restartedWindow
        .locator('[data-item-index]')
        .getByRole('button', { name: 'Show filtered message' })
    ).toHaveCount(2);
  });
});
