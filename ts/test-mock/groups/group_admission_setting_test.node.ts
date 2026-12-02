// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/* global window */

import {
  Proto,
  StorageState,
  type Group,
  type PrimaryDevice,
} from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect } from 'playwright/test';

import { MINUTE } from '../../util/durations/index.std.ts';
import type { GroupAdmissionDocument } from '../../util/groupAdmission.std.ts';
import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  acceptConversation,
  getTimelineMessageWithText,
  openGroupAdmissionSetting,
  waitForEnabledComposer,
} from '../helpers.node.ts';

declare const window: Window & {
  SignalDebug: {
    getSelectedConversation(): { revision?: number } | undefined;
    getStorageItem(name: 'groupAdmission'): GroupAdmissionDocument | undefined;
  };
};

describe('groups/local admission setting', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 0, unknownContactCount: 4 });
    await bootstrap.init();
    const [trusted, profileOnly] = bootstrap.unknownContacts;
    assert.isDefined(trusted);
    assert.isDefined(profileOnly);
    const { phone } = bootstrap;
    const state = StorageState.getEmpty()
      .updateAccount({ profileKey: phone.profileKey.serialize() })
      .addContact(trusted, {
        systemGivenName: 'Synced address book contact',
        profileKey: trusted.profileKey.serialize(),
        whitelisted: true,
      })
      .addContact(profileOnly, {
        profileKey: profileOnly.profileKey.serialize(),
        whitelisted: true,
      });
    await phone.setStorageState(state);
    app = await bootstrap.link({ extraConfig: { devTools: true } });
  });

  afterEach(async function (this: Mocha.Context) {
    try {
      if (app) {
        await bootstrap.maybeSaveLogs(this.currentTest, app);
        await app.close();
        app = undefined;
      }
    } finally {
      await bootstrap.teardown();
    }
  });

  async function sendSignedChange(
    group: Group,
    actor: PrimaryDevice,
    version: number,
    actions: Partial<Proto.GroupChange.Actions.Params>
  ): Promise<void> {
    const serverGroup = await bootstrap.server.getGroup(
      group.publicParams.serialize()
    );
    assert.isDefined(serverGroup);
    const result = await bootstrap.server.modifyGroup({
      group: serverGroup,
      actions: {
        ...Proto.GroupChange.Actions.decode(new Uint8Array()),
        version,
        terminateGroup: null,
        modifyDisappearingMessageTimer: null,
        ...actions,
      },
      aciCiphertext: group.encryptServiceId(actor.device.aci),
      pniCiphertext: undefined,
      inviteLinkPassword: null,
    });
    assert.isFalse(result.conflict);
    assert.isDefined(result.signedChange);
    const timestamp = bootstrap.getTimestamp();
    await actor.sendRaw(
      bootstrap.desktop,
      {
        ...Proto.Content.decode(new Uint8Array()),
        content: {
          dataMessage: {
            ...Proto.DataMessage.decode(new Uint8Array()),
            timestamp: BigInt(timestamp),
            groupV2: {
              masterKey: group.secretParams.getMasterKey().serialize(),
              revision: version,
              groupChange: Proto.GroupChange.encode(result.signedChange),
            },
          },
        },
      },
      { timestamp }
    );
  }

  it('is off by default, uses synced contacts, and keeps independent choices across restart', async () => {
    assert.isDefined(app);
    const [trusted, profileOnly, unknown, discarded] =
      bootstrap.unknownContacts;
    assert.isDefined(trusted);
    assert.isDefined(profileOnly);
    assert.isDefined(unknown);
    assert.isDefined(discarded);
    const { desktop, phone, server } = bootstrap;
    let page = await app.getWindow();
    const request = () => page.getByTestId('message-request-actions');
    const goToChats = () => page.getByTestId('NavTabsItem--Chats').click();
    const openGroup = (title: string) =>
      page.locator('#LeftPane').getByText(title, { exact: true }).click();
    const discardSetting = () =>
      page.getByRole('switch', {
        name: 'Discard first messages from unknown senders',
      });
    const getDecision = (id: string) =>
      page.evaluate(
        groupId =>
          window.SignalDebug.getStorageItem('groupAdmission')?.groups[groupId],
        id
      );
    const waitForRevision = (revision: number) =>
      expect
        .poll(() =>
          page.evaluate(
            () => window.SignalDebug.getSelectedConversation()?.revision
          )
        )
        .toBe(revision);
    const createIncomingGroup = async (actor: PrimaryDevice, title: string) => {
      const group = await actor.createGroup({ title, members: [actor, phone] });
      await actor.sendText(desktop, 'Initial group content', {
        group,
        timestamp: bootstrap.getTimestamp(),
      });
      await openGroup(title);
      return group;
    };
    const reAdd = async (actor: PrimaryDevice, group: Group) => {
      await sendSignedChange(group, actor, 1, {
        deleteMembers: [
          { deletedUserId: group.encryptServiceId(phone.device.aci) },
        ],
      });
      await waitForRevision(1);
      const presentation = await server.getProfileKeyPresentation({
        aci: phone.device.aci,
        profileKey: phone.profileKey,
        groupParams: group.secretParams,
      });
      await sendSignedChange(group, actor, 2, {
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
      await waitForRevision(2);
    };

    await expect(await openGroupAdmissionSetting(page)).not.toBeChecked();
    await expect(discardSetting()).not.toBeChecked();
    await goToChats();
    const profileTitle = 'Group from profile sharing';
    const profileGroup = await createIncomingGroup(profileOnly, profileTitle);
    await expect(request()).toBeVisible();
    await acceptConversation(page);
    await waitForEnabledComposer(page);

    const enabled = await openGroupAdmissionSetting(page);
    await enabled.check();
    await expect(enabled).toBeChecked();
    await expect(discardSetting()).not.toBeChecked();
    await goToChats();
    await openGroup(profileTitle);
    await expect(
      request().getByRole('button', { name: 'Review membership' })
    ).toBeVisible();
    await reAdd(profileOnly, profileGroup);
    await expect
      .poll(() => getDecision(profileGroup.id))
      .toMatchObject({
        kind: 'held',
        review: { revision: 2 },
      });

    const trustedTitle = 'Group from synced phone contact';
    const trustedGroup = await createIncomingGroup(trusted, trustedTitle);
    await expect(request()).toBeVisible();
    await reAdd(trusted, trustedGroup);
    await expect
      .poll(() => getDecision(trustedGroup.id))
      .toMatchObject({
        kind: 'admitted',
        approval: { revision: 2, joinedAtRevision: 2 },
      });
    await waitForEnabledComposer(page);

    await unknown.sendText(desktop, 'Ordinary direct request', {
      timestamp: bootstrap.getTimestamp(),
      withProfileKey: true,
    });
    await page.locator('#LeftPane').getByTestId(unknown.device.aci).click();
    await expect(request()).toBeVisible();
    await openGroupAdmissionSetting(page);
    await discardSetting().check();
    await goToChats();

    await app.close();
    app = await bootstrap.startApp({ devTools: true });
    page = await app.getWindow();
    const afterRestart = await openGroupAdmissionSetting(page);
    await expect(afterRestart).toBeChecked();
    await expect(discardSetting()).toBeChecked();
    await goToChats();
    await openGroup(profileTitle);
    await expect(request()).toBeVisible();
    await acceptConversation(page);
    await waitForEnabledComposer(page);
    await openGroup(trustedTitle);
    await waitForEnabledComposer(page);

    const turnOff = await openGroupAdmissionSetting(page);
    await turnOff.uncheck();
    await expect(turnOff).not.toBeChecked();
    await expect(discardSetting()).toBeChecked();
    await expect.poll(() => getDecision(trustedGroup.id)).toBeUndefined();
    await goToChats();
    await discarded.sendText(desktop, 'Discard this first direct message', {
      timestamp: bootstrap.getTimestamp(),
      withProfileKey: true,
    });
    // A later message from an established peer lets the receive queue drain.
    await trusted.sendText(desktop, 'Independent discard marker', {
      timestamp: bootstrap.getTimestamp(),
    });
    await page.locator('#LeftPane').getByTestId(trusted.device.aci).click();
    await expect(
      getTimelineMessageWithText(page, 'Independent discard marker')
    ).toBeVisible();
    await expect(
      page.locator('#LeftPane').getByTestId(discarded.device.aci)
    ).toHaveCount(0);
    await openGroup(profileTitle);
    await waitForEnabledComposer(page);
  });
});
