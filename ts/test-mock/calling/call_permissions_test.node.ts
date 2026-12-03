// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Page } from 'playwright';
import { expect } from 'playwright/test';
import { Bootstrap, type App } from '../bootstrap.node.ts';
import { clickOnConversation, selectAxoOption } from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

async function openChatSettings(page: Page): Promise<void> {
  await page
    .locator('.Inbox__conversation-stack')
    .getByRole('button', { name: 'More Info', exact: true })
    .click();
  await page
    .getByRole('menuitem', { name: 'Chat settings', exact: true })
    .click();
}

describe('calling/conversation permissions', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  it('saves contact and group choices separately on a linked device', async () => {
    const bootstrap = new Bootstrap({ contactCount: 1 });
    let app: App | undefined;
    try {
      await bootstrap.init();
      const [friend] = bootstrap.contacts;
      strictAssert(friend, 'Missing synthetic contact');
      app = await bootstrap.link();
      const { desktop, phone } = bootstrap;
      const title = 'Call permission fixture group';
      const group = await friend.createGroup({
        title,
        members: [friend, phone],
      });
      await friend.sendText(desktop, 'Open the synthetic contact', {
        timestamp: bootstrap.getTimestamp(),
      });
      await friend.sendText(desktop, 'Open the synthetic group', {
        group,
        timestamp: bootstrap.getTimestamp(),
      });

      const openContactPermission = async (page: Page) => {
        await clickOnConversation(page, friend);
        await openChatSettings(page);
        await page.locator('.ConversationDetailsHeader__about-button').click();
        return page.getByRole('dialog').getByRole('combobox', {
          name: 'Incoming calls on this device',
        });
      };
      const openGroupPermission = async (page: Page) => {
        await page
          .locator('#LeftPane')
          .getByText(title, { exact: true })
          .click();
        const header = page.locator(
          '.module-ConversationHeader__header--clickable'
        );
        await expect(header).toContainText(title);
        await header.click();
        return page.getByRole('combobox', {
          name: 'Incoming calls on this device',
        });
      };

      const page = await app.getWindow();
      const contact = await openContactPermission(page);
      await expect(contact).toContainText('Use device default');
      await selectAxoOption(page, contact, {
        name: 'Block incoming calls',
        exact: true,
      });
      await expect(contact).toContainText('Block incoming calls');
      await page.keyboard.press('Escape');

      const groupPermission = await openGroupPermission(page);
      await expect(groupPermission).toContainText('Use device default');
      await selectAxoOption(page, groupPermission, {
        name: 'Allow incoming calls',
        exact: true,
      });
      await expect(groupPermission).toContainText('Allow incoming calls');

      await app.close();
      app = await bootstrap.startApp();
      const reopened = await app.getWindow();
      await expect(await openContactPermission(reopened)).toContainText(
        'Block incoming calls'
      );
      await reopened.keyboard.press('Escape');
      const restoredGroup = await openGroupPermission(reopened);
      await expect(restoredGroup).toContainText('Allow incoming calls');
      await selectAxoOption(reopened, restoredGroup, {
        name: 'Use device default',
        exact: true,
      });
      await expect(restoredGroup).toContainText('Use device default');
    } finally {
      await app?.close();
      await bootstrap.teardown();
    }
  });
});
