// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Proto } from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect } from 'playwright/test';
import * as durations from '../../util/durations/index.std.ts';
import { Bootstrap, type App } from '../bootstrap.node.ts';

describe('groups/private hubs', function (this: Mocha.Suite) {
  this.timeout(2 * durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 0, unknownContactCount: 1 });
    await bootstrap.init();
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    try {
      if (app) {
        await bootstrap.maybeSaveLogs(this.currentTest, app);
        await app.close();
      }
    } finally {
      await bootstrap.teardown();
    }
  });

  it('opens a selected subgroup and keeps the hub after restart', async () => {
    assert.isDefined(app);
    let page = await app.getWindow();
    const [contact] = bootstrap.unknownContacts;
    assert.isDefined(contact);
    const member = contact;
    const { desktop, phone, server } = bootstrap;
    const generalTitle = 'Synthetic General hub';
    const subgroupTitle = 'Synthetic selected subgroup';
    const unselectedTitle = 'Synthetic unselected group';
    async function seedGroup(title: string) {
      const group = await member.createGroup({
        title,
        members: [member, phone],
      });
      await member.sendText(desktop, `Initial content for ${title}`, {
        group,
        timestamp: bootstrap.getTimestamp(),
      });
      await expect(
        page.locator('#LeftPane').getByText(title, { exact: true })
      ).toBeVisible();
      await phone.sendRaw(
        desktop,
        {
          content: {
            syncMessage: {
              content: {
                messageRequestResponse: {
                  groupId: Buffer.from(group.id, 'base64'),
                  threadAci: null,
                  threadAciBinary: null,
                  type: Proto.SyncMessage.MessageRequestResponse.Type.ACCEPT,
                },
              },
              read: null,
              stickerPackOperation: null,
              viewed: null,
              padding: null,
            },
          },
          pniSignatureMessage: null,
          senderKeyDistributionMessage: null,
        },
        { timestamp: bootstrap.getTimestamp() }
      );
      return group;
    }
    const hubsTitle = { name: 'Group Hubs', exact: true } as const;
    await expect(page.locator('#LeftPane')).toBeVisible();
    await expect(page.getByRole('region', hubsTitle)).toHaveCount(0);
    // Group Hubs is never mounted permanently above the chat list.
    await expect(page.getByRole('button', hubsTitle)).toHaveCount(0);

    const general = await seedGroup(generalTitle);
    // Still zero permanent Group Hubs chrome above the chat list.
    await expect(page.getByRole('region', hubsTitle)).toHaveCount(0);

    // Open Group Hubs from the chat-list overflow menu (matching mobile).
    await page
      .locator('#LeftPane')
      .getByRole('button', { name: 'More actions', exact: true })
      .click();
    await page.getByRole('menuitem', hubsTitle).click();
    let hubs = page.getByRole('region', hubsTitle);
    await expect(hubs).toBeVisible();
    await hubs.getByRole('button', { name: 'Add hub', exact: true }).click();
    const add = page.getByRole('dialog', { name: 'Add hub', exact: true });
    await expect(
      add.getByText('Join another group to add it as a room here.')
    ).toBeVisible();
    await expect(
      add.getByRole('button', { name: 'Next', exact: true })
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(add).toBeHidden();
    await expect(
      hubs.getByRole('button', { name: 'Add hub', exact: true })
    ).toBeFocused();

    // Return to Chats list via Back button.
    await page
      .locator('#LeftPane')
      .getByRole('button', { name: 'Back', exact: true })
      .click();
    await expect(hubs).toHaveCount(0);

    const subgroup = await seedGroup(subgroupTitle);
    const unselected = await seedGroup(unselectedTitle);

    await page
      .locator('#LeftPane')
      .getByText(generalTitle, { exact: true })
      .click();
    const header = page.locator(
      '.module-ConversationHeader__header--clickable'
    );
    await expect(header).toContainText(generalTitle);
    await header.click();
    await page.getByRole('button', { name: 'Group Hub', exact: true }).click();
    let panel = page.getByRole('region', { name: generalTitle, exact: true });
    const edit = panel.getByRole('button', { name: 'Edit rooms', exact: true });
    await edit.press('Enter');
    const editor = page.getByRole('dialog', {
      name: `Edit rooms for ${generalTitle}`,
      exact: true,
    });
    await expect(editor.getByText(/Only on this device/u)).toBeVisible();
    await expect(
      editor.getByRole('searchbox', { name: 'Find a group', exact: true })
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();
    await expect(edit).toBeFocused();
    await edit.press('Enter');
    await editor
      .getByRole('checkbox', { name: subgroupTitle, exact: true })
      .check();
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(edit).toBeFocused();

    const serverGroups = await Promise.all(
      [general, subgroup, unselected].map(group =>
        server.getGroup(group.publicParams.serialize())
      )
    );
    assert.deepEqual(
      serverGroups.map(group => group?.revision),
      [0, 0, 0]
    );

    const back = page.getByRole('button', { name: 'Go back', exact: true });
    await back.click();
    await expect(
      page.getByRole('button', { name: 'Group Hub', exact: true })
    ).toBeVisible();
    await back.click();
    await page
      .locator('#LeftPane')
      .getByText(unselectedTitle, { exact: true })
      .click();
    await expect(header).toContainText(unselectedTitle);

    // Once configured, the compact Group Hubs header button opens the panel in 1 tap.
    await page.getByRole('button', hubsTitle).click();
    hubs = page.getByRole('region', hubsTitle);
    const openHub = hubs.getByRole('button', {
      name: generalTitle,
      exact: true,
    });
    await openHub.press('Enter');
    await expect(panel).toBeVisible();
    await expect(panel.getByText(unselectedTitle, { exact: true })).toHaveCount(
      0
    );
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(header).toContainText(unselectedTitle);
    await openHub.press('Enter');
    await panel
      .getByRole('button', { name: `Open ${subgroupTitle}`, exact: true })
      .press('Enter');
    await expect(header).toContainText(subgroupTitle);

    await app.close();
    app = await bootstrap.startApp();
    page = await app.getWindow();
    // Still no permanent top-of-chat-list region on restart.
    await expect(page.getByRole('region', hubsTitle)).toHaveCount(0);
    await page.getByRole('button', hubsTitle).click();
    hubs = page.getByRole('region', hubsTitle);
    await hubs.getByRole('button', { name: generalTitle, exact: true }).click();
    panel = page.getByRole('region', { name: generalTitle, exact: true });
    await expect(
      panel.getByRole('button', { name: `Open ${subgroupTitle}`, exact: true })
    ).toBeVisible();
    await expect(panel.getByText(unselectedTitle, { exact: true })).toHaveCount(
      0
    );
  });
});
