// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { randomBytes } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import {
  Group,
  Proto,
  StorageState,
  type PrimaryDevice,
} from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect, type Locator, type Page } from 'playwright/test';
import { stub } from 'sinon';
import { strictAssert } from '../../util/assert.std.ts';
import * as durations from '../../util/durations/index.std.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';
import {
  formatPublishedGroupHubDirectory,
  parsePublishedGroupHubDirectory,
} from '../../util/publishedGroupHubDirectory.node.ts';
import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  getMessageInTimelineByTimestamp,
  waitForEnabledComposer,
  waitForNonProfileKeyUpdateMessage,
} from '../helpers.node.ts';

const GENERAL = 'Harbor volunteers';
const APPROVAL = 'Equipment checkout';
const OPEN = 'Welcome team';
const ORIGINAL_CONTROL = 'Organizer device control';

async function openChat(page: Page, title: string) {
  await page
    .locator('#LeftPane')
    .getByText(title, { exact: true })
    .last()
    .click();
}

async function openPublishedHub(page: Page) {
  await openChat(page, GENERAL);
  await page.locator('.module-ConversationHeader__header--clickable').click();
  await page.getByRole('button', { name: 'Group Hub', exact: true }).click();
  const panel = page.getByRole('region', { name: GENERAL, exact: true });
  await panel
    .getByRole('tab', { name: 'Published directory', exact: true })
    .click();
  return panel;
}

async function sendOrdinaryText(page: Page, body: string) {
  const composer = await waitForEnabledComposer(page);
  await composer.fill(body);
  await composer.press('Enter');
}

async function waitForText(device: PrimaryDevice, body: string) {
  for (let index = 0; index < 5; index += 1) {
    // Group updates and profile key exchanges also appear on the peer queue.
    // oxlint-disable-next-line no-await-in-loop
    const message = await waitForNonProfileKeyUpdateMessage(device);
    if (message.dataMessage.body === body) {
      return message;
    }
  }
  throw new Error('The peer did not receive the expected directory text');
}

async function publish(
  page: Page,
  panel: Locator,
  rooms: ReadonlyArray<string>
): Promise<string> {
  const publishButton = { name: 'Publish directory', exact: true };
  await panel.getByRole('button', publishButton).click();
  const dialog = page.getByRole('dialog', publishButton);
  for (const room of rooms) {
    // oxlint-disable-next-line no-await-in-loop
    await dialog.getByRole('checkbox', { name: room, exact: true }).check();
    // oxlint-disable-next-line no-await-in-loop
    await dialog
      .getByRole('checkbox', {
        name: `Include invite link for ${room}`,
        exact: true,
      })
      .check();
  }
  await dialog
    .getByRole('button', { name: 'Preview directory', exact: true })
    .click();
  const text = await dialog
    .getByTestId('GroupHubDirectory__Preview')
    .textContent();
  if (text == null) {
    throw new Error('Missing publication preview');
  }
  await dialog.getByRole('button', publishButton).click();
  await expect(dialog).toBeHidden();
  return text;
}

describe('groups/published group hub', function (this: Mocha.Suite) {
  this.timeout(3 * durations.MINUTE);

  it('keeps an unsealed resend of a pre-Follow sealed post in chat only', async () => {
    const bootstrap = new Bootstrap({ contactCount: 1 });
    let app: App | undefined;
    try {
      await bootstrap.init();
      const { phone } = bootstrap;
      const [organizer] = bootstrap.contacts;
      strictAssert(organizer, 'Expected a synthetic organizer');
      const general = await organizer.createGroup({
        title: GENERAL,
        members: [organizer, phone],
      });
      await phone.setStorageState(
        StorageState.getEmpty()
          .updateAccount({ profileKey: phone.profileKey.serialize() })
          .addContact(organizer, {
            identityKey: organizer.publicKey.serialize(),
            profileKey: organizer.profileKey.serialize(),
            whitelisted: true,
          })
          .addGroup(general, { whitelisted: true })
          .pinGroup(general)
      );
      app = await bootstrap.link();
      const originalSentAt = Date.now() + durations.DAY;
      const oldBody = formatPublishedGroupHubDirectory(1, [
        { title: 'Recovered room' },
      ]);
      strictAssert(oldBody, 'Expected an ordinary directory body');
      const distributionId = await organizer.sendSenderKey(bootstrap.desktop, {
        timestamp: bootstrap.getTimestamp(),
        skipSkdmSend: true,
      });
      await organizer.sendText(bootstrap.desktop, oldBody, {
        group: general,
        distributionId,
        sealed: true,
        timestamp: originalSentAt,
      });
      const retryRequest = await organizer.waitForDecryptionError();
      assert.strictEqual(retryRequest.timestamp, originalSentAt);

      // The resend guard must survive restarting without depending on the
      // timeline's group-specific placeholder or the retry session.
      await app.close();
      app = undefined;
      app = await bootstrap.startApp();
      const page = await app.getWindow();
      await organizer.sendText(bootstrap.desktop, ORIGINAL_CONTROL, {
        group: general,
        timestamp: bootstrap.getTimestamp(),
      });
      await openChat(page, GENERAL);
      await expect(
        page.getByText(ORIGINAL_CONTROL, { exact: true })
      ).toBeVisible();
      const panel = await openPublishedHub(page);
      const followButton = { name: 'Follow an organizer', exact: true };
      await panel.getByRole('button', followButton).click();
      const follow = page.getByRole('dialog', followButton);
      await follow
        .getByRole('radio', {
          name: new RegExp(`Sending device ${organizer.device.deviceId}$`, 'u'),
        })
        .check();
      await follow.getByRole('button', { name: 'Follow', exact: true }).click();
      await expect(follow).toBeHidden();

      await organizer.sendText(bootstrap.desktop, oldBody, {
        group: general,
        sealed: false,
        timestamp: originalSentAt,
      });
      await openChat(page, GENERAL);
      await expect(page.getByText(/Recovered room/u)).toBeVisible();
      const received = await app.getMessagesInDBBySentAt(originalSentAt);
      assert.strictEqual(
        received.find(message => message.body === oldBody)
          ?.verifiedSourceDevice,
        organizer.device.deviceId
      );
      const afterResend = await openPublishedHub(page);
      await expect(
        afterResend.getByText(/There’s no current directory/u)
      ).toBeVisible();
      await expect(
        afterResend.getByText('Recovered room', { exact: true })
      ).toHaveCount(0);

      const newBody = formatPublishedGroupHubDirectory(2, [
        { title: 'Freshly published room' },
      ]);
      strictAssert(newBody, 'Expected an ordinary directory body');
      const freshSentAt = Date.now();
      assert.isBelow(freshSentAt, originalSentAt);
      await organizer.sendText(bootstrap.desktop, newBody, {
        group: general,
        timestamp: freshSentAt,
      });
      await expect(
        afterResend.getByText('Freshly published room', { exact: true })
      ).toBeVisible();
    } finally {
      await app?.close();
      await bootstrap.teardown();
    }
  });

  it('updates a followed directory while room actions keep native consent', async () => {
    const organizer = new Bootstrap({ contactCount: 1 });
    let follower: Bootstrap | undefined;
    let organizerApp: App | undefined;
    let followerApp: App | undefined;
    try {
      await organizer.init();
      const [peer] = organizer.contacts;
      assert.isDefined(peer);
      follower = new Bootstrap({ contactCount: 0, server: organizer.server });
      await follower.init();
      const general = await peer.createGroup({
        title: GENERAL,
        members: [peer, organizer.phone, follower.phone],
      });
      const approval = await peer.createGroup({
        title: APPROVAL,
        members: [peer, organizer.phone],
        addFromInviteLink: Proto.AccessControl.AccessRequired.ADMINISTRATOR,
        inviteLinkPassword: randomBytes(16),
      });
      const open = await peer.createGroup({
        title: OPEN,
        members: [peer, organizer.phone],
        addFromInviteLink: Proto.AccessControl.AccessRequired.ANY,
        inviteLinkPassword: randomBytes(16),
      });
      for (const profile of [organizer, follower]) {
        let state = StorageState.getEmpty()
          .updateAccount({
            profileKey: profile.phone.profileKey.serialize(),
            givenName: profile.phone.profileName,
            linkPreviews: false,
          })
          .addContact(peer, {
            identityKey: peer.publicKey.serialize(),
            profileKey: peer.profileKey.serialize(),
            whitelisted: true,
          })
          .addGroup(general, { whitelisted: true })
          .pinGroup(general);
        if (profile === organizer) {
          state = state
            .addGroup(approval, { whitelisted: true })
            .addGroup(open, { whitelisted: true });
        }
        // oxlint-disable-next-line no-await-in-loop
        await profile.phone.setStorageState(state);
      }

      organizerApp = await organizer.link();
      followerApp = await follower.link();
      await peer.addSingleUseKey(
        follower.desktop,
        await follower.desktop.popSingleUseKey()
      );
      const from = await organizerApp.getWindow();
      const to = await followerApp.getWindow();

      await openChat(from, GENERAL);
      await openChat(to, GENERAL);
      await sendOrdinaryText(from, ORIGINAL_CONTROL);
      await waitForText(peer, ORIGINAL_CONTROL);
      await expect(
        to.getByText(ORIGINAL_CONTROL, { exact: true })
      ).toBeVisible();

      let receiverPanel = await openPublishedHub(to);
      const senderPanel = await openPublishedHub(from);
      const followButton = { name: 'Follow an organizer', exact: true };
      await receiverPanel.getByRole('button', followButton).click();
      const follow = to.getByRole('dialog', followButton);
      await follow
        .getByRole('radio', {
          name: new RegExp(
            `Sending device ${organizer.desktop.deviceId}$`,
            'u'
          ),
        })
        .check();
      await follow.getByRole('button', { name: 'Follow', exact: true }).click();
      await expect(follow).toBeHidden();
      await expect(
        receiverPanel.getByText(/There’s no current directory/u)
      ).toBeVisible();

      const firstText = await publish(from, senderPanel, [APPROVAL, OPEN]);
      await waitForText(peer, firstText);
      const openRow = { name: OPEN, exact: true };
      const approvalRow = { name: APPROVAL, exact: true };
      const roomAction = (name: typeof openRow) =>
        receiverPanel.getByRole('button', name);
      await expect(roomAction(approvalRow)).toBeVisible();
      await expect(roomAction(openRow)).toBeVisible();

      const getRoom = async (group: Group) => {
        const serverGroup = await organizer.server.getGroup(
          group.publicParams.serialize()
        );
        assert.isDefined(serverGroup);
        return new Group({
          secretParams: group.secretParams,
          groupState: serverGroup.state,
        });
      };
      const followerAci = follower.phone.device.aci;
      assert.strictEqual((await getRoom(approval)).revision, 0);
      assert.strictEqual((await getRoom(open)).revision, 0);
      await roomAction(approvalRow).click();
      const requestPrompt = to.getByRole('dialog', approvalRow);
      await expect(
        requestPrompt.getByRole('button', {
          name: 'Request to Join',
          exact: true,
        })
      ).toBeVisible();
      await requestPrompt
        .getByRole('button', { name: 'Cancel', exact: true })
        .click();
      await expect(requestPrompt).toBeHidden();
      assert.strictEqual((await getRoom(approval)).revision, 0);

      await roomAction(approvalRow).click();
      await expect(requestPrompt).toBeVisible();
      const supersedingText = await publish(from, senderPanel, [OPEN]);
      await waitForText(peer, supersedingText);
      await expect(
        to.locator('section').getByText(APPROVAL, { exact: true })
      ).toHaveCount(0);
      await requestPrompt
        .getByRole('button', { name: 'Request to Join', exact: true })
        .click();
      const unavailable = to.getByRole('alertdialog').filter({
        hasText: 'This room is unavailable from the current directory.',
      });
      await expect(unavailable).toBeVisible();
      await unavailable
        .getByRole('button', { name: 'OK', exact: true })
        .click();
      assert.strictEqual((await getRoom(approval)).revision, 0);
      const republishedText = await publish(from, senderPanel, [
        APPROVAL,
        OPEN,
      ]);
      await waitForText(peer, republishedText);

      const approvalOnServer = await organizer.server.getGroup(
        approval.publicParams.serialize()
      );
      assert.isDefined(approvalOnServer);
      const releaseConflict = explodePromise<void>();
      let inviteRequests = 0;
      const modify = organizer.server.modifyGroup.bind(organizer.server);
      const intercepted = stub(organizer.server, 'modifyGroup').callsFake(
        async options => {
          if (
            options.group !== approvalOnServer ||
            !options.inviteLinkPassword
          ) {
            return modify(options);
          }
          inviteRequests += 1;
          await releaseConflict.promise;
          return { conflict: true, signedChange: undefined };
        }
      );
      try {
        await roomAction(approvalRow).click();
        await requestPrompt
          .getByRole('button', { name: 'Request to Join', exact: true })
          .click();
        await expect.poll(() => inviteRequests).toBe(1);
        const whileJoiningText = await publish(from, senderPanel, [OPEN]);
        await waitForText(peer, whileJoiningText);
        await expect(
          to.locator('section').getByText(APPROVAL, { exact: true })
        ).toHaveCount(0);
        releaseConflict.resolve();
        await expect(unavailable).toBeVisible();
        await unavailable
          .getByRole('button', { name: 'OK', exact: true })
          .click();
        assert.strictEqual(inviteRequests, 1);
        assert.strictEqual((await getRoom(approval)).revision, 0);
      } finally {
        releaseConflict.resolve();
        intercepted.restore();
      }
      const requestText = await publish(from, senderPanel, [APPROVAL, OPEN]);
      await waitForText(peer, requestText);

      await roomAction(approvalRow).click();
      await requestPrompt
        .getByRole('button', { name: 'Request to Join', exact: true })
        .click();
      await expect(requestPrompt).toBeHidden();
      await expect
        .poll(async () =>
          Boolean(
            (await getRoom(approval)).getPendingAdminApprovalMemberByServiceId(
              followerAci
            )
          )
        )
        .toBe(true);
      assert.isNotOk(
        (await getRoom(approval)).getMemberByServiceId(followerAci)
      );
      await expect(to.locator('.module-ConversationHeader')).toContainText(
        APPROVAL
      );
      receiverPanel = await openPublishedHub(to);
      await expect(
        receiverPanel.getByText('View request', { exact: true })
      ).toBeVisible();

      await roomAction(openRow).click();
      const joinPrompt = to.getByRole('dialog', openRow);
      await joinPrompt
        .getByRole('button', { name: 'Join', exact: true })
        .click();
      await expect(joinPrompt).toBeHidden();
      await expect
        .poll(async () =>
          Boolean((await getRoom(open)).getMemberByServiceId(followerAci))
        )
        .toBe(true);
      await expect(to.locator('.module-ConversationHeader')).toContainText(
        OPEN
      );
      receiverPanel = await openPublishedHub(to);
      await expect(
        receiverPanel.getByText('Open chat', { exact: true })
      ).toBeVisible();

      const secondText = await publish(from, senderPanel, [OPEN]);
      const second = await waitForText(peer, secondText);
      await expect(roomAction(approvalRow)).toHaveCount(0);
      await expect(roomAction(openRow)).toBeVisible();

      // A repeated ordinary message or a different body under the same revision
      // does not change the stored reference or add rooms back to the directory.
      await openChat(from, GENERAL);
      await sendOrdinaryText(from, firstText);
      await waitForText(peer, firstText);
      const conflictingText = secondText.replace(OPEN, 'Conflicting room');
      await sendOrdinaryText(from, conflictingText);
      await waitForText(peer, conflictingText);
      await openChat(to, GENERAL);
      await expect(to.getByText(/Conflicting room/u)).toBeVisible();
      receiverPanel = await openPublishedHub(to);
      await expect(roomAction(approvalRow)).toHaveCount(0);
      await expect(roomAction(openRow)).toBeVisible();
      await expect(
        receiverPanel.getByText('Conflicting room', { exact: true })
      ).toHaveCount(0);
      assert.isAbove(
        parsePublishedGroupHubDirectory(secondText)?.revision ?? 0,
        parsePublishedGroupHubDirectory(firstText)?.revision ?? 0
      );

      const secondMessage = getMessageInTimelineByTimestamp(
        from,
        Number(second.dataMessage.timestamp)
      );
      await secondMessage
        .getByRole('button', { name: 'More actions', exact: true })
        .click();
      await from.getByRole('menuitem', { name: 'Delete', exact: true }).click();
      await from
        .getByRole('button', { name: 'Delete for everyone', exact: true })
        .click();
      const noCurrentPublication = () =>
        receiverPanel.getByText(/There’s no current directory/u);
      await expect(noCurrentPublication()).toBeVisible();
      await expect(roomAction(openRow)).toHaveCount(0);

      await peer.addSingleUseKey(
        organizer.desktop,
        await organizer.desktop.popSingleUseKey()
      );
      const timedGeneral = await peer.modifyGroupDisappearingMessageTimer(
        general,
        10,
        {
          timestamp: organizer.getTimestamp(),
          sendUpdateTo: [
            { device: organizer.desktop, options: {} },
            { device: follower.desktop, options: {} },
          ],
        }
      );
      await openChat(from, GENERAL);
      await openChat(to, GENERAL);
      await expect(from.getByText(/10 seconds/u).last()).toBeVisible();
      await expect(to.getByText(/10 seconds/u).last()).toBeVisible();
      const timedPanel = await openPublishedHub(from);
      const timedText = await publish(from, timedPanel, [OPEN]);
      const timed = await waitForText(peer, timedText);
      assert.strictEqual(timed.dataMessage.expireTimer, 10);
      const timedSentAt = Number(timed.dataMessage.timestamp);
      const expiringMessage = getMessageInTimelineByTimestamp(to, timedSentAt);
      await to.bringToFront();
      await expiringMessage.scrollIntoViewIfNeeded();
      await expect(expiringMessage).toBeVisible();
      const receivingApp = followerApp;
      await expect
        .poll(async () => {
          const [original] =
            await receivingApp.getMessagesInDBBySentAt(timedSentAt);
          return Boolean(original?.expirationStartTimestamp);
        })
        .toBe(true);
      receiverPanel = await openPublishedHub(to);
      await expect(roomAction(openRow)).toBeVisible();
      await expect(noCurrentPublication()).toBeVisible({ timeout: 20_000 });
      await expect(roomAction(openRow)).toHaveCount(0);

      await peer.modifyGroupDisappearingMessageTimer(timedGeneral, 0, {
        timestamp: organizer.getTimestamp(),
        sendUpdateTo: [
          { device: organizer.desktop, options: {} },
          { device: follower.desktop, options: {} },
        ],
      });
      await openChat(from, GENERAL);
      await expect(
        from.getByText(/disabled disappearing messages/u).last()
      ).toBeVisible();
      const thirdPanel = await openPublishedHub(from);
      const thirdText = await publish(from, thirdPanel, [OPEN]);
      await waitForText(peer, thirdText);
      await expect(roomAction(openRow)).toBeVisible();

      await receiverPanel
        .getByRole('button', { name: 'Stop following', exact: true })
        .click();
      await expect(roomAction(openRow)).toHaveCount(0);
      await expect(
        receiverPanel.getByRole('button', followButton)
      ).toBeVisible();
      const fourthText = await publish(from, thirdPanel, [OPEN]);
      const fourth = await waitForText(peer, fourthText);
      await openChat(to, GENERAL);
      await expect(
        getMessageInTimelineByTimestamp(
          to,
          Number(fourth.dataMessage.timestamp)
        )
      ).toBeVisible();
      receiverPanel = await openPublishedHub(to);
      await expect(roomAction(openRow)).toHaveCount(0);

      await receiverPanel.getByRole('button', followButton).click();
      await follow
        .getByRole('radio', {
          name: new RegExp(
            `Sending device ${organizer.desktop.deviceId}$`,
            'u'
          ),
        })
        .check();
      await follow.getByRole('button', { name: 'Follow', exact: true }).click();
      await expect(noCurrentPublication()).toBeVisible();
      const fifthText = await publish(from, thirdPanel, [OPEN]);
      await waitForText(peer, fifthText);
      await expect(roomAction(openRow)).toBeVisible();

      const serverGroup = await organizer.server.getGroup(
        general.publicParams.serialize()
      );
      assert.isDefined(serverGroup);
      const organizerAci = organizer.phone.device.aci;
      const receivingProfile = follower;
      const presentation = await organizer.server.getProfileKeyPresentation({
        aci: organizerAci,
        profileKey: organizer.phone.profileKey,
        groupParams: general.secretParams,
      });
      const deliverMembershipChange = async (
        actions: Partial<Proto.GroupChange.Actions.Params>
      ) => {
        const { version: currentVersion } = serverGroup.state;
        strictAssert(currentVersion != null, 'Expected a server group version');
        const version = currentVersion + 1;
        const result = await organizer.server.modifyGroup({
          group: serverGroup,
          actions: {
            ...Proto.GroupChange.Actions.decode(new Uint8Array()),
            version,
            ...actions,
          },
          aciCiphertext: general.encryptServiceId(peer.device.aci),
          pniCiphertext: undefined,
          inviteLinkPassword: null,
        });
        assert.isFalse(result.conflict);
        assert.isDefined(result.signedChange);
        const timestamp = receivingProfile.getTimestamp();
        await peer.sendRaw(
          receivingProfile.desktop,
          {
            ...Proto.Content.decode(new Uint8Array()),
            content: {
              dataMessage: {
                ...Proto.DataMessage.decode(new Uint8Array()),
                timestamp: BigInt(timestamp),
                groupV2: {
                  masterKey: general.secretParams.getMasterKey().serialize(),
                  revision: version,
                  groupChange: Proto.GroupChange.encode(result.signedChange),
                },
              },
            },
          },
          { timestamp }
        );
      };
      // The mock server cannot modify roles in place. Its authorized removal
      // and re-add model still delivers the organizer's loss of admin access.
      await deliverMembershipChange({
        deleteMembers: [
          { deletedUserId: general.encryptServiceId(organizerAci) },
        ],
      });
      await expect(noCurrentPublication()).toBeVisible();
      await deliverMembershipChange({
        addMembers: [
          {
            added: {
              ...Proto.Member.decode(new Uint8Array()),
              role: Proto.Member.Role.DEFAULT,
              presentation: presentation.serialize(),
            },
            joinFromInviteLink: false,
          },
        ],
      });
      await openChat(to, GENERAL);
      await expect(to.getByText(/added .+\./u).last()).toBeVisible();
      receiverPanel = await openPublishedHub(to);
      await expect(noCurrentPublication()).toBeVisible();

      await followerApp.unlink();
      await followerApp.waitForUnlink();
      await follower.phone.unlink(follower.desktop);
      await organizer.server.removeDeviceByServiceId(
        follower.desktop.aci,
        follower.desktop.deviceId
      );
      // Relink the same app profile to a different account in the same General.
      assert.strictEqual(
        dirname(await realpath(await followerApp.getUserDataPath())),
        await realpath(tmpdir()),
        'The relink must only replace a disposable synthetic profile'
      );
      await Promise.all([
        organizer.link({ app: followerApp }),
        to
          .getByRole('alertdialog', { name: 'Delete all data?', exact: true })
          .getByRole('button', { name: 'Continue', exact: true })
          .click(),
      ]);
      receiverPanel = await openPublishedHub(to);
      await expect(
        receiverPanel.getByRole('button', followButton)
      ).toBeVisible();
      await expect(roomAction(openRow)).toHaveCount(0);
    } finally {
      try {
        await Promise.all([organizerApp?.close(), followerApp?.close()]);
      } finally {
        await follower?.teardown();
        await organizer.teardown();
      }
    }
  });
});
