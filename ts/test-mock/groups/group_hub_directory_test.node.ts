// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import {
  Proto,
  StorageState,
  type Group,
  type PrimaryDevice,
} from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect, type Page } from 'playwright/test';
import * as durations from '../../util/durations/index.std.ts';
import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  waitForEnabledComposer,
  waitForNonProfileKeyUpdateMessage,
} from '../helpers.node.ts';

const GENERAL = 'Synthetic directory General';
const SELECTED = 'Synthetic listed subgroup';
const OMITTED = 'Synthetic omitted subgroup';

function openGroup(page: Page, title: string) {
  return page.locator('#LeftPane').getByText(title, { exact: true }).click();
}

async function acceptGroup(bootstrap: Bootstrap, group: Group) {
  const { desktop, phone } = bootstrap;
  await phone.sendRaw(desktop, {
    content: {
      syncMessage: {
        content: {
          messageRequestResponse: {
            groupId: Buffer.from(group.id, 'base64'),
            type: Proto.SyncMessage.MessageRequestResponse.Type.ACCEPT,
            threadAci: null,
            threadAciBinary: null,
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
  });
}

async function seedGroup(
  bootstrap: Bootstrap,
  page: Page,
  inviter: PrimaryDevice,
  group: Group,
  title: string
) {
  await inviter.sendText(bootstrap.desktop, `Initial content for ${title}`, {
    group,
    timestamp: bootstrap.getTimestamp(),
  });
  await expect(
    page.locator('#LeftPane').getByText(title, { exact: true })
  ).toBeVisible();
  await acceptGroup(bootstrap, group);
}

describe('groups/shared hub directory', function (this: Mocha.Suite) {
  this.timeout(3 * durations.MINUTE);

  let sender: Bootstrap;
  let recipient: Bootstrap | undefined;
  let senderApp: App | undefined;
  let recipientApp: App | undefined;
  const stockRoot = process.env.SIGNAL_TEST_STOCK_DESKTOP_ROOT;

  beforeEach(async () => {
    sender = new Bootstrap({ contactCount: 0, unknownContactCount: 1 });
    await sender.init();
    recipient = new Bootstrap({
      appEntryPoint: stockRoot ? resolve(stockRoot, 'ci.js') : undefined,
      contactCount: 0,
      server: sender.server,
    });
    await recipient.init();
    await recipient.phone.setStorageState(
      StorageState.getEmpty().updateAccount({
        profileKey: recipient.phone.profileKey.serialize(),
      })
    );
    // Both apps provision on the same server, but each has its own identity and profile.
    senderApp = await sender.link();
    recipientApp = await recipient.link();
  });

  afterEach(async function (this: Mocha.Context) {
    try {
      await Promise.all([
        sender?.maybeSaveLogs(this.currentTest, senderApp),
        recipient?.maybeSaveLogs(this.currentTest, recipientApp),
      ]);
    } finally {
      try {
        await Promise.all([senderApp?.close(), recipientApp?.close()]);
      } finally {
        await recipient?.teardown();
        await sender?.teardown();
      }
    }
  });

  it('only delivers the reviewed plain text after the ordinary Send action', async () => {
    assert.isDefined(senderApp);
    assert.isDefined(recipientApp);
    assert.isDefined(recipient);
    const [inviter] = sender.unknownContacts;
    assert.isDefined(inviter);
    // The inviter is a contact in the sender fixture only. Bootstrap has not
    // registered the separate receiver's prekey with the inviter.
    const recipientKey = await recipient.desktop.popSingleUseKey();
    await inviter.addSingleUseKey(recipient.desktop, recipientKey);
    const from = await senderApp.getWindow();
    const to = await recipientApp.getWindow();
    const general = await inviter.createGroup({
      title: GENERAL,
      members: [inviter, sender.phone, recipient.phone],
    });
    const selected = await inviter.createGroup({
      title: SELECTED,
      members: [inviter, sender.phone],
      addFromInviteLink: Proto.AccessControl.AccessRequired.ADMINISTRATOR,
      inviteLinkPassword: randomBytes(16),
    });
    const omitted = await inviter.createGroup({
      title: OMITTED,
      members: [inviter, sender.phone],
    });
    await seedGroup(sender, from, inviter, general, GENERAL);
    await seedGroup(sender, from, inviter, selected, SELECTED);
    await seedGroup(sender, from, inviter, omitted, OMITTED);
    await seedGroup(recipient, to, inviter, general, GENERAL);
    await openGroup(to, GENERAL);
    if (stockRoot) {
      await expect(
        to.getByRole('region', { name: 'Group Hubs', exact: true })
      ).toHaveCount(0);
    }

    await openGroup(from, GENERAL);
    await from.locator('.module-ConversationHeader__header--clickable').click();
    await from.getByRole('button', { name: 'Group Hub', exact: true }).click();
    const panel = from.getByRole('region', { name: GENERAL, exact: true });
    await panel
      .getByRole('button', { name: 'Edit rooms', exact: true })
      .click();
    const hubEditor = from.getByRole('dialog', {
      name: `Edit rooms for ${GENERAL}`,
      exact: true,
    });
    await hubEditor
      .getByRole('checkbox', { name: SELECTED, exact: true })
      .check();
    await hubEditor
      .getByRole('checkbox', { name: OMITTED, exact: true })
      .check();
    await hubEditor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(hubEditor).toBeHidden();
    const goBack = from.locator('.ConversationPanel__header__back-button');
    await goBack.click();
    await goBack.click();
    const input = await waitForEnabledComposer(from);

    const dialog = from.getByRole('dialog', {
      name: 'Share group directory',
      exact: true,
    });
    const openDirectory = async () => {
      const hubsRegion = from.getByRole('region', {
        name: 'Group Hubs',
        exact: true,
      });
      if ((await hubsRegion.count()) === 0) {
        await from
          .getByRole('button', { name: 'Group Hubs', exact: true })
          .click();
      }
      await hubsRegion
        .getByRole('button', { name: GENERAL, exact: true })
        .click();
      await panel
        .getByRole('button', { name: 'Share as message', exact: true })
        .click();
    };
    const preview = dialog.getByTestId('GroupHubDirectory__Preview');
    const heading = `Group directory for ${GENERAL}`;
    const messages = to.locator('.module-message__text');
    const received = messages.filter({ hasText: heading });
    const nameOption = dialog.getByRole('checkbox', {
      name: SELECTED,
      exact: true,
    });
    const linkOption = dialog.getByRole('checkbox', {
      name: `Include invite link for ${SELECTED}`,
      exact: true,
    });
    const previewButton = dialog.getByRole('button', {
      name: 'Preview directory',
      exact: true,
    });
    const stage = dialog.getByRole('button', {
      name: 'Use as draft',
      exact: true,
    });
    const closePreview = async () => {
      await dialog.getByRole('button', { name: 'Back', exact: true }).click();
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(
        panel.getByRole('button', { name: 'Share as message', exact: true })
      ).toBeFocused();
      await from.locator('.ConversationPanel__header__back-button').click();
    };

    await openDirectory();
    await expect(previewButton).toBeDisabled();
    await nameOption.check();
    await expect(linkOption).not.toBeChecked();
    await previewButton.click();
    assert.equal(await preview.textContent(), `${heading}\n\n${SELECTED}`);
    await closePreview();
    await expect(input).toHaveText('');
    const senderDirectoryMessages = from
      .locator('.module-message__text')
      .filter({ hasText: heading });
    await expect(senderDirectoryMessages).toHaveCount(0);

    await input.fill('Existing synthetic draft');
    await openDirectory();
    await nameOption.check();
    await previewButton.click();
    await stage.click();
    await expect(dialog.getByRole('alert')).toContainText('composer is empty');
    await closePreview();
    await expect(input).toHaveText('Existing synthetic draft');
    await input.fill('');

    await openDirectory();
    await nameOption.check();
    await linkOption.check();
    await previewButton.click();
    const reviewed = await preview.textContent();
    if (reviewed == null) {
      throw new Error('Expected the directory preview to contain plain text');
    }
    assert.match(reviewed, /\nhttps:\/\/signal\.group\/#/u);
    assert.notInclude(reviewed, OMITTED);
    await stage.click();
    await expect(dialog).toBeHidden();
    await expect(input).toHaveText(reviewed, { useInnerText: true });

    // A real control message traverses the same General timeline before Send.
    const marker = 'Ordinary message after directory cancel and stage';
    await inviter.sendText(recipient.desktop, marker, {
      group: general,
      timestamp: sender.getTimestamp(),
    });
    await expect(messages.filter({ hasText: marker })).toBeVisible();
    await expect(received).toHaveCount(0);
    await expect(senderDirectoryMessages).toHaveCount(0);

    await input.press('Enter');
    const { dataMessage } = await waitForNonProfileKeyUpdateMessage(inviter);
    assert.equal(dataMessage.body, reviewed);
    await expect(received).toHaveCount(1);
    await expect(received).toHaveText(reviewed, { useInnerText: true });

    // The ordinary message exposes the opted-in invite through Signal's native
    // link flow. Viewing a directory or canceling the prompt changes no membership.
    const link = received.getByRole('link');
    const join = to.getByRole('dialog', { name: SELECTED, exact: true });
    const readRoom = () =>
      sender.server.getGroup(selected.publicParams.serialize());
    await link.click();
    await expect(
      join.getByRole('button', { name: 'Request to Join', exact: true })
    ).toBeVisible();
    await join.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(join).toBeHidden();
    assert.equal((await readRoom())?.revision, 0);

    await link.click();
    await join
      .getByRole('button', { name: 'Request to Join', exact: true })
      .click();
    await expect(join).toBeHidden();
    const requested = await inviter.waitForGroupUpdate(selected);
    const { aci } = recipient.phone.device;
    assert.isUndefined(requested.getMemberByServiceId(aci));
    assert.isNotNull(requested.getPendingAdminApprovalMemberByServiceId(aci));
  });
});
