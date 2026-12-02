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
    const general = await seedGroup(generalTitle);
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
    await page
      .getByRole('button', { name: 'Edit group hub', exact: true })
      .click();
    const editor = page.getByRole('dialog', { name: 'Group Hub', exact: true });
    await expect(editor.getByText('Only on this device')).toBeVisible();
    await editor
      .getByRole('checkbox', { name: subgroupTitle, exact: true })
      .check();
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toBeHidden();

    const serverGroups = await Promise.all(
      [general, subgroup, unselected].map(group =>
        server.getGroup(group.publicParams.serialize())
      )
    );
    assert.deepEqual(
      serverGroups.map(group => group?.revision),
      [0, 0, 0]
    );

    let hubs = page.getByRole('region', { name: 'Group Hubs', exact: true });
    await hubs.getByRole('button', { name: 'Manage', exact: true }).click();
    await expect(editor).toBeVisible();
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(
      hubs.getByRole('button', { name: generalTitle, exact: true })
    ).toBeVisible();
    await expect(hubs.getByText(unselectedTitle, { exact: true })).toHaveCount(
      0
    );
    await hubs
      .getByRole('button', { name: subgroupTitle, exact: true })
      .click();
    await expect(header).toContainText(subgroupTitle);

    await app.close();
    app = await bootstrap.startApp();
    page = await app.getWindow();
    hubs = page.getByRole('region', { name: 'Group Hubs', exact: true });
    await expect(hubs.getByText(generalTitle, { exact: true })).toBeVisible();
    await expect(hubs.getByText(subgroupTitle, { exact: true })).toBeVisible();
    await expect(hubs.getByText(unselectedTitle, { exact: true })).toHaveCount(
      0
    );
  });
});
