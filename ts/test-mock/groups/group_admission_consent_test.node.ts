// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/* global window */

import { Group, Proto, ServiceIdKind } from '@signalapp/mock-server';
import { assert } from 'chai';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { MINUTE } from '../../util/durations/index.std.ts';
import type { GroupAdmissionDocument } from '../../util/groupAdmission.std.ts';
import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  acceptConversation,
  waitForEnabledComposer,
  waitForNonProfileKeyUpdateMessage,
} from '../helpers.node.ts';

declare const window: Window & {
  SignalDebug: {
    getSelectedConversation():
      | {
          revision?: number;
          messageRequestResponseType?: number;
        }
      | undefined;
    getStorageItem(name: 'groupAdmission'): GroupAdmissionDocument | undefined;
    putStorageItem(
      name: 'groupAdmission',
      value: GroupAdmissionDocument
    ): Promise<void>;
  };
};

describe('groups/local admission consent', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;
  let page: Page;

  beforeEach(async () => {
    bootstrap = new Bootstrap({
      appArgs: ['--enable-dev-tools'],
      contactCount: 0,
      unknownContactCount: 1,
    });
    await bootstrap.init();
    app = await bootstrap.link();
    page = await app.getWindow();
    await page.evaluate(async ownerAci => {
      await window.SignalDebug.putStorageItem('groupAdmission', {
        ownerAci,
        mode: 'contacts',
        groups: {},
      });
    }, bootstrap.phone.device.aci);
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

  function getAdmission(groupId: string) {
    return page.evaluate(id => {
      const policy = window.SignalDebug.getStorageItem('groupAdmission');
      return policy?.groups[id];
    }, groupId);
  }

  async function openGroup(title: string) {
    await page.locator('#LeftPane').getByText(title, { exact: true }).click();
  }

  function getRequestActions() {
    return page.getByTestId('message-request-actions');
  }

  it('approves the displayed snapshot locally and reviews again after an unanchored revision change', async () => {
    assert.isDefined(app);
    const [inviter] = bootstrap.unknownContacts;
    assert.isDefined(inviter);
    const { desktop, phone, server } = bootstrap;
    const title = 'Synthetic group consent';
    const group = await inviter.createGroup({
      title,
      members: [inviter, phone],
    });
    await inviter.sendText(desktop, 'Initial held content', {
      group,
      timestamp: bootstrap.getTimestamp(),
    });
    await openGroup(title);

    await phone.sendRaw(
      desktop,
      {
        ...Proto.Content.decode(new Uint8Array()),
        content: {
          syncMessage: {
            ...Proto.SyncMessage.decode(new Uint8Array()),
            content: {
              messageRequestResponse: {
                groupId: Buffer.from(group.id, 'base64'),
                threadAci: null,
                threadAciBinary: null,
                type: Proto.SyncMessage.MessageRequestResponse.Type.ACCEPT,
              },
            },
          },
        },
      },
      { timestamp: bootstrap.getTimestamp() }
    );
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.SignalDebug.getSelectedConversation()
              ?.messageRequestResponseType
        )
      )
      .toBe(Proto.SyncMessage.MessageRequestResponse.Type.ACCEPT);
    await expect
      .poll(async () => (await getAdmission(group.id))?.kind)
      .toBe('held');
    await page.getByRole('button', { name: 'More Info', exact: true }).click();
    await expect(
      page.getByRole('menuitem', { name: 'Block', exact: true })
    ).toBeVisible();
    const headerAccept = page.getByRole('menuitem', {
      name: 'Accept',
      exact: true,
    });
    await expect(headerAccept).toBeVisible();
    await headerAccept.click();
    const headerAcceptDialog = page.getByRole('alertdialog', {
      name: 'Accept request?',
    });
    await expect(headerAcceptDialog).toBeVisible();
    await headerAcceptDialog
      .getByRole('button', { name: 'Cancel', exact: true })
      .click();
    await expect(headerAcceptDialog).toBeHidden();
    await acceptConversation(page);
    await waitForEnabledComposer(page);
    await expect
      .poll(() => getAdmission(group.id))
      .toMatchObject({
        kind: 'admitted',
        approval: { revision: 0 },
      });

    await app.close();
    app = await bootstrap.startApp();
    page = await app.getWindow();
    await page.getByTestId('NavTabsItem--Chats').click();
    await openGroup(title);
    await waitForEnabledComposer(page);

    const serverGroup = await server.getGroup(group.publicParams.serialize());
    assert.isDefined(serverGroup);
    const removeSelf = {
      deleteMembers: [
        { deletedUserId: group.encryptServiceId(phone.device.aci) },
      ],
    };
    const presentation = await server.getProfileKeyPresentation({
      aci: phone.device.aci,
      profileKey: phone.profileKey,
      groupParams: group.secretParams,
    });
    const addSelf = {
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
    };
    const deliverMembershipChange = async (
      version: number,
      actions: Partial<Proto.GroupChange.Actions.Params>
    ) => {
      assert.isDefined(serverGroup);
      const result = await server.modifyGroup({
        group: serverGroup,
        actions: {
          ...Proto.GroupChange.Actions.decode(new Uint8Array()),
          version,
          terminateGroup: null,
          modifyDisappearingMessageTimer: null,
          ...actions,
        },
        aciCiphertext: group.encryptServiceId(inviter.device.aci),
        pniCiphertext: undefined,
        inviteLinkPassword: null,
      });
      assert.isFalse(result.conflict);
      assert.isDefined(result.signedChange);
      const timestamp = bootstrap.getTimestamp();
      await inviter.sendRaw(
        desktop,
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
      await expect
        .poll(() =>
          page.evaluate(
            () => window.SignalDebug.getSelectedConversation()?.revision
          )
        )
        .toBe(version);
    };

    await deliverMembershipChange(1, removeSelf);
    await deliverMembershipChange(2, addSelf);
    await expect
      .poll(() => getAdmission(group.id))
      .toMatchObject({
        kind: 'held',
        review: {
          revision: 2,
          membership: { kind: 'full', joinedAtRevision: 2 },
        },
      });
    await getRequestActions()
      .getByRole('button', { name: 'Accept', exact: true })
      .click();
    const dialog = page.getByRole('alertdialog', { name: 'Accept request?' });
    await expect(dialog).toBeVisible();
    await deliverMembershipChange(3, {
      modifyTitle: {
        title: group.encryptBlob({
          content: { title: 'Renamed synthetic group' },
        }),
      },
    });
    await dialog.getByRole('button', { name: 'Accept', exact: true }).click();
    const staleReviewError = page.getByRole('alertdialog', {
      name: 'Something went wrong!',
    });
    await expect(staleReviewError).toBeVisible();
    await staleReviewError.getByRole('button', { name: 'OK' }).click();
    await expect(staleReviewError).toBeHidden();
    await expect
      .poll(() => getAdmission(group.id))
      .toMatchObject({
        kind: 'held',
        review: {
          revision: 3,
          membership: { kind: 'full', joinedAtRevision: 2 },
        },
      });
    await expect(
      getRequestActions().getByRole('button', { name: 'Accept', exact: true })
    ).toBeVisible();
    await getRequestActions()
      .getByRole('button', { name: 'Leave group', exact: true })
      .click();
    await page
      .getByRole('alertdialog', { name: 'Do you really want to leave?' })
      .getByRole('button', { name: 'Leave', exact: true })
      .click();
    await expect.poll(() => serverGroup.state.version).toBe(4);
    await expect.poll(() => getAdmission(group.id)).toEqual({ kind: 'held' });
    const { dataMessage } = await waitForNonProfileKeyUpdateMessage(inviter);
    assert.strictEqual(dataMessage.groupV2?.revision, 4);
    assert.isOk(dataMessage.groupV2?.groupChange?.length);
    assert.isNotOk(dataMessage.profileKey?.length);
    assert.isNotOk(dataMessage.body);
  });

  function testInvitation(kind: ServiceIdKind.ACI | ServiceIdKind.PNI) {
    it(`promotes only the locally accepted ${kind} invitation`, async function () {
      if (kind === ServiceIdKind.PNI && Bootstrap.WITHOUT_E164) {
        this.skip();
      }
      const [inviter] = bootstrap.unknownContacts;
      assert.isDefined(inviter);
      const { desktop, server } = bootstrap;
      const title = `Synthetic group invitation ${kind}`;
      const group = await inviter.createGroup({ title, members: [inviter] });
      const invitedGroup = await inviter.inviteToGroup(group, desktop, {
        serviceIdKind: kind,
      });
      await openGroup(title);
      const invitee =
        kind === ServiceIdKind.ACI ? desktop.aci : desktop.checkedPni;
      await expect
        .poll(() => getAdmission(group.id))
        .toMatchObject({
          kind: 'held',
          review: {
            revision: invitedGroup.revision,
            membership: {
              kind: 'pending',
              serviceId: invitee,
              addedBy: inviter.device.aci,
            },
          },
        });

      await acceptConversation(page);
      const admittedRevision = invitedGroup.revision + 1;
      const current = await server.getGroup(group.publicParams.serialize());
      await expect.poll(() => current?.state.version).toBe(admittedRevision);
      await expect
        .poll(() => getAdmission(group.id))
        .toMatchObject({
          kind: 'admitted',
          approval: { revision: admittedRevision },
        });
      await waitForEnabledComposer(page);
    });
  }
  testInvitation(ServiceIdKind.ACI);
  testInvitation(ServiceIdKind.PNI);

  it('only syncs the departure when declining a held PNI invitation', async function () {
    if (Bootstrap.WITHOUT_E164) {
      this.skip();
    }

    const [inviter] = bootstrap.unknownContacts;
    assert.isDefined(inviter);
    const { desktop, phone } = bootstrap;
    const title = 'Synthetic group with a single PNI invitation';
    const group = await inviter.createGroup({ title, members: [inviter] });
    const invited = await inviter.inviteToGroup(group, desktop, {
      serviceIdKind: ServiceIdKind.PNI,
    });
    await openGroup(title);
    await expect
      .poll(() => getAdmission(group.id))
      .toMatchObject({
        kind: 'held',
        review: {
          membership: { kind: 'pending', serviceId: desktop.checkedPni },
        },
      });
    const previousMessageCount = inviter.getMessageQueueSize();
    await getRequestActions()
      .getByRole('button', { name: 'Leave group' })
      .click();
    await page
      .getByRole('alertdialog', { name: 'Do you really want to leave?' })
      .getByRole('button', { name: 'Leave', exact: true })
      .click();

    const revision = invited.revision + 1;
    const { syncMessage } = await phone.waitForSyncMessage(
      ({ syncMessage: item }) =>
        item.content?.sent?.message?.groupV2?.revision === revision
    );
    const sent = syncMessage.content?.sent?.message;
    assert.isOk(sent?.groupV2?.groupChange?.length);
    assert.isNotOk(sent?.profileKey?.length);
    assert.isNotOk(sent?.body);
    assert.strictEqual(inviter.getMessageQueueSize(), previousMessageCount);
  });

  it('requires evidence for the displayed invite and leaves only that invite', async function () {
    if (Bootstrap.WITHOUT_E164) {
      this.skip();
    }

    const [inviter] = bootstrap.unknownContacts;
    assert.isDefined(inviter);
    const { desktop, phone, server } = bootstrap;
    const title = 'Synthetic group with two invitations';
    const group = await inviter.createGroup({ title, members: [inviter] });
    const first = await inviter.inviteToGroup(group, desktop, {
      serviceIdKind: ServiceIdKind.ACI,
    });
    await openGroup(title);
    await expect
      .poll(() => getAdmission(group.id))
      .toMatchObject({
        kind: 'held',
        review: { membership: { kind: 'pending', serviceId: desktop.aci } },
      });

    // Drop the first invitation's local evidence before the separate PNI add.
    await page.evaluate(async ownerAci => {
      await window.SignalDebug.putStorageItem('groupAdmission', {
        ownerAci,
        mode: 'contacts',
        groups: {},
      });
    }, phone.device.aci);
    const second = await inviter.inviteToGroup(first, desktop, {
      serviceIdKind: ServiceIdKind.PNI,
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => window.SignalDebug.getSelectedConversation()?.revision
        )
      )
      .toBe(second.revision);
    await expect.poll(() => getAdmission(group.id)).toEqual({ kind: 'held' });
    await page.getByRole('button', { name: 'More Info', exact: true }).click();
    await expect(
      page.getByRole('menuitem', { name: 'Accept', exact: true })
    ).toHaveCount(0);
    await page.keyboard.press('Escape');
    await getRequestActions()
      .getByRole('button', { name: 'Review membership' })
      .click();
    await expect
      .poll(() => getAdmission(group.id))
      .toMatchObject({
        kind: 'held',
        review: { membership: { kind: 'pending', serviceId: desktop.aci } },
      });
    await getRequestActions()
      .getByRole('button', { name: 'Leave group' })
      .click();
    await page
      .getByRole('alertdialog', { name: 'Do you really want to leave?' })
      .getByRole('button', { name: 'Leave', exact: true })
      .click();
    const current = await server.getGroup(group.publicParams.serialize());
    assert.isDefined(current);
    await expect.poll(() => current.state.version).toBe(second.revision + 1);
    const result = new Group({
      secretParams: group.secretParams,
      groupState: current.state,
    });
    assert.isUndefined(result.getPendingMemberByServiceId(desktop.aci));
    assert.isOk(result.getPendingMemberByServiceId(desktop.checkedPni));
    const { dataMessage } = await waitForNonProfileKeyUpdateMessage(inviter);
    assert.strictEqual(dataMessage.groupV2?.revision, second.revision + 1);
    assert.isOk(dataMessage.groupV2?.groupChange?.length);
    assert.isNotOk(dataMessage.profileKey?.length);
    assert.isNotOk(dataMessage.body);
  });
});
