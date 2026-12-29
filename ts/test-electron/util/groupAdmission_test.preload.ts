// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';

import * as Bytes from '../../Bytes.std.ts';
import { sendSavedProto } from '../../jobs/helpers/sendSavedProto.preload.ts';
import {
  buildDeleteMemberChange,
  buildUpdateAttributesChange,
  modifyGroupV2,
} from '../../groups.preload.ts';
import { createLogger } from '../../logging/log.std.ts';
import type { ConversationAttributesType } from '../../model-types.std.ts';
import { ConversationModel } from '../../models/conversations.preload.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { senderCertificateService } from '../../services/senderCertificate.preload.ts';
import {
  generateAci,
  generatePni,
} from '../../test-helpers/serviceIdUtils.std.ts';
import { MessageSender } from '../../textsecure/SendMessage.preload.ts';
import { GroupAdmissionSendError } from '../../textsecure/Errors.std.ts';
import { isSelfRemovalRequest } from '../../util/groupSelfRemoval.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { MessageRequestResponseSource } from '../../types/MessageRequestResponseEvent.std.ts';
import { HOUR } from '../../util/durations/index.std.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';
import {
  addGroupAdmissionAllowedPeople,
  beginGroupAdmissionUpdate,
  canReplaySavedGroupMessage,
  getGroupAdmissionEffectGuard,
  GroupAdmissionSelectionChangedError,
  isGroupAdmissionHeld,
  isGroupRepairHeld,
  removeGroupAdmissionAllowedPerson,
  setGroupAdmissionMode,
} from '../../util/groupAdmission.preload.ts';
import {
  deriveGroupID,
  deriveGroupSecretParams,
} from '../../util/zkgroup.node.ts';

describe('group admission durability and replay', () => {
  const ownerAci = generateAci();
  const recipient = generateAci();
  const masterKey = new Uint8Array(32).fill(4);
  const groupId = Bytes.toBase64(
    deriveGroupID(deriveGroupSecretParams(masterKey))
  );
  const group: ConversationAttributesType = {
    id: 'group-admission-group',
    type: 'group',
    groupVersion: 2,
    version: 2,
    expireTimerVersion: 1,
    groupId,
    revision: 5,
    membersV2: [
      { aci: ownerAci, joinedAtVersion: 3, role: Proto.Member.Role.DEFAULT },
      { aci: recipient, joinedAtVersion: 1, role: Proto.Member.Role.DEFAULT },
    ],
  };
  const admitted = {
    kind: 'admitted' as const,
    approval: { revision: 5, joinedAtRevision: 3, approvedAt: 100 },
  };
  let sandbox: sinon.SinonSandbox;

  beforeEach(async () => {
    sandbox = sinon.createSandbox();
    sandbox.stub(itemStorage.user, 'getAci').returns(ownerAci);
    await itemStorage.putGroupAdmission({
      ownerAci,
      mode: 'contacts',
      groups: { [groupId]: admitted },
    });
  });

  afterEach(async () => {
    sandbox.restore();
    await itemStorage.remove('groupAdmission');
  });

  it('refuses tokenless local acceptance before changing a held group', async () => {
    await itemStorage.putGroupAdmission({
      ownerAci,
      mode: 'contacts',
      groups: { [groupId]: { kind: 'held' } },
    });
    const conversation = new ConversationModel(group);
    const unblock = sandbox.spy(conversation, 'unblock');
    let caught: unknown;
    try {
      await conversation.applyMessageRequestResponse(
        Proto.SyncMessage.MessageRequestResponse.Type.ACCEPT,
        { source: MessageRequestResponseSource.LOCAL, blockedAt: Date.now() },
        { shouldSave: false }
      );
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, Error);
    assert.match(caught.message, /Review the current group/);
    assert.isUndefined(conversation.get('messageRequestResponseType'));
    assert.isUndefined(conversation.get('profileSharing'));
    sinon.assert.notCalled(unblock);
  });

  it('acknowledges the hold before entering group processing and keeps it after interruption', async () => {
    assert.isFalse(isGroupAdmissionHeld(group));

    const starting = beginGroupAdmissionUpdate(group);
    assert.isTrue(isGroupAdmissionHeld(group));
    const update = await starting;
    try {
      assert.deepEqual(
        (await DataReader.getAllItems()).groupAdmission?.groups[groupId],
        {
          kind: 'updating',
          approval: admitted.approval,
        }
      );
    } finally {
      update?.finish();
    }
    assert.isTrue(isGroupAdmissionHeld(group));
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.isTrue(isGroupAdmissionHeld(group));

    const retry = await beginGroupAdmissionUpdate(group);
    if (!retry) {
      throw new Error('Expected the enabled admission policy after reload');
    }
    retry.evidence.push({
      kind: 'change',
      source: 'service-log',
      revision: 6,
      membershipChanged: false,
      incomplete: false,
      addedBy: undefined,
    });
    try {
      await retry.persist({ ...group, revision: 6 });
      assert.isFalse(isGroupAdmissionHeld({ ...group, revision: 6 }));
      // Earlier builds only review groups when they read this name.
      assert.strictEqual(
        (await DataReader.getAllItems()).groupAdmission?.mode,
        'contacts'
      );
    } finally {
      retry.finish();
    }
  });

  it('does not publish an in-flight decision after disabling and enabling admission', async () => {
    const beforeHold = getGroupAdmissionEffectGuard(group);
    const update = await beginGroupAdmissionUpdate(group);
    if (!update || !beforeHold) {
      throw new Error('Expected the enabled admission policy');
    }

    try {
      assert.isTrue(await setGroupAdmissionMode('SIGNAL_DEFAULT'));
      assert.isUndefined((await DataReader.getAllItems()).groupAdmission);
      assert.doesNotThrow(beforeHold);
      assert.isTrue(await setGroupAdmissionMode('DEVICE_CONTACTS'));
      update.evidence.push({
        kind: 'change',
        source: 'notary',
        revision: 6,
        membershipChanged: false,
        incomplete: false,
        addedBy: undefined,
      });
      await update.persist({ ...group, revision: 6 });
      assert.isTrue(isGroupAdmissionHeld({ ...group, revision: 6 }));
      assert.throws(beforeHold, GroupAdmissionSendError);
      assert.deepEqual(
        (await DataReader.getAllItems()).groupAdmission?.groups,
        {}
      );
    } finally {
      update.finish();
    }
  });

  it('checks a previously unguarded group effect after the setting is enabled', async () => {
    assert.isTrue(await setGroupAdmissionMode('SIGNAL_DEFAULT'));
    const beforeTransport = getGroupAdmissionEffectGuard(group);
    if (!beforeTransport) {
      throw new Error('Group transport must check live policy');
    }
    assert.doesNotThrow(beforeTransport);
    assert.isTrue(await setGroupAdmissionMode('DEVICE_CONTACTS'));
    assert.throws(beforeTransport, GroupAdmissionSendError);
  });

  function stubPerson(
    attributes: Partial<ConversationAttributesType> = {}
  ): ConversationModel {
    const person = new ConversationModel({
      id: 'group-admission-inviter',
      type: 'private',
      version: 2,
      expireTimerVersion: 1,
      serviceId: recipient,
      ...attributes,
    });
    sandbox.stub(window.ConversationController, 'getOurConversation').returns(
      new ConversationModel({
        id: 'group-admission-self',
        type: 'private',
        version: 2,
        expireTimerVersion: 1,
        serviceId: ownerAci,
      })
    );
    const get = sandbox.stub(window.ConversationController, 'get');
    get.withArgs(person.id).returns(person);
    get.withArgs(recipient).returns(person);
    return person;
  }

  async function reAddBy(
    addedBy: typeof recipient,
    whileUpdating?: () => Promise<unknown>
  ) {
    const update = await beginGroupAdmissionUpdate(group);
    if (!update) {
      throw new Error('Expected the enabled admission policy');
    }
    try {
      await whileUpdating?.();
      update.evidence.push({
        kind: 'change',
        source: 'notary',
        revision: 6,
        membershipChanged: true,
        incomplete: false,
        addedBy,
      });
      const updated = {
        ...group,
        revision: 6,
        membersV2: [
          {
            aci: ownerAci,
            joinedAtVersion: 6,
            role: Proto.Member.Role.DEFAULT,
          },
        ],
      };
      await update.persist(updated);
      return isGroupAdmissionHeld(updated) ? 'held' : 'admitted';
    } finally {
      update.finish();
    }
  }

  it('keeps stored approvals when moving a legacy policy between review modes', async () => {
    assert.isFalse(await setGroupAdmissionMode('ASK_EVERY_TIME'));
    assert.isFalse(isGroupAdmissionHeld(group));
    const stored = (await DataReader.getAllItems()).groupAdmission;
    assert.strictEqual(stored?.mode, 'ASK_EVERY_TIME');
    assert.deepEqual(stored?.groups, { [groupId]: admitted });
  });

  it('follows a mode chosen while a group update is running', async () => {
    stubPerson({ systemGivenName: 'Synced' });
    assert.strictEqual(
      await reAddBy(recipient, () => setGroupAdmissionMode('ASK_EVERY_TIME')),
      'held'
    );
    await setGroupAdmissionMode('DEVICE_CONTACTS');
    assert.strictEqual(await reAddBy(recipient), 'admitted');
  });

  it('admits only additions by chosen people who are still eligible', async () => {
    const person = stubPerson();
    await setGroupAdmissionMode('SELECTED_PEOPLE');
    assert.strictEqual(await reAddBy(recipient), 'held');

    await addGroupAdmissionAllowedPeople([
      { conversationId: person.id, aci: recipient },
    ]);
    assert.strictEqual(await reAddBy(recipient), 'admitted');

    person.set({ removalStage: 'justNotification' });
    assert.strictEqual(await reAddBy(recipient), 'held');
    person.set({
      removalStage: undefined,
      discoveredUnregisteredAt: Date.now() - 7 * HOUR,
    });
    assert.strictEqual(await reAddBy(recipient), 'held');
    person.set({ discoveredUnregisteredAt: undefined });
    assert.strictEqual(await reAddBy(recipient), 'admitted');

    await removeGroupAdmissionAllowedPerson(recipient);
    assert.strictEqual(await reAddBy(recipient), 'held');
  });

  it('adds no one when a chosen identity was replaced or became ineligible', async () => {
    const person = stubPerson();
    const selection = { conversationId: person.id, aci: recipient };
    const isBlocked = sandbox.stub(person, 'isBlocked').returns(false);
    const expectRejected = async () => {
      await assert.isRejected(
        addGroupAdmissionAllowedPeople([selection]),
        GroupAdmissionSelectionChangedError
      );
      assert.isUndefined(
        (await DataReader.getAllItems()).groupAdmission?.allowedPeople
      );
    };

    person.set({ serviceId: generateAci() });
    await expectRejected();
    person.set({ serviceId: generatePni() });
    await expectRejected();
    person.set({ serviceId: ownerAci });
    await expectRejected();
    person.set({ serviceId: recipient });
    isBlocked.returns(true);
    await expectRejected();
    isBlocked.returns(false);
    person.set({ removalStage: 'justNotification' });
    await expectRejected();
    // Send retries resume after six hours, but the account may still be gone.
    person.set({
      removalStage: undefined,
      discoveredUnregisteredAt: Date.now() - 7 * HOUR,
    });
    await expectRejected();
    person.set({ discoveredUnregisteredAt: undefined, type: 'group' });
    await expectRejected();

    person.set({ type: 'private' });
    await addGroupAdmissionAllowedPeople([selection]);
    assert.deepEqual(
      (await DataReader.getAllItems()).groupAdmission?.allowedPeople,
      [recipient]
    );
  });

  it('skips member profile discovery when opening or refreshing a held group', async () => {
    await itemStorage.putGroupAdmission({
      ownerAci,
      mode: 'contacts',
      groups: { [groupId]: { kind: 'held' } },
    });
    const conversation = new ConversationModel(group);
    const members = sandbox.spy(conversation, 'getMembers');
    await conversation.getProfiles();
    sinon.assert.notCalled(members);
  });

  it('does not use a committed approval with an older conversation revision', async () => {
    const update = await beginGroupAdmissionUpdate(group);
    assert.exists(update);
    if (!update) {
      return;
    }
    update.evidence.push({
      kind: 'change',
      source: 'notary',
      revision: 6,
      membershipChanged: false,
      incomplete: false,
      addedBy: undefined,
    });
    try {
      await update.persist({ ...group, revision: 6 });
      assert.deepEqual(
        (await DataReader.getAllItems()).groupAdmission?.groups[groupId],
        {
          kind: 'admitted',
          approval: { ...admitted.approval, revision: 6 },
        }
      );
      assert.isTrue(isGroupAdmissionHeld(group));
      assert.isFalse(isGroupAdmissionHeld({ ...group, revision: 6 }));
    } finally {
      update.finish();
    }
  });

  it('only authorizes the exact local removal and denies held group mutation preparation', async () => {
    const groupAttrs = {
      ...group,
      publicParams: 'synthetic',
      secretParams: Bytes.toBase64(deriveGroupSecretParams(masterKey)),
    };
    const conversation = new ConversationModel(groupAttrs);
    const target = { kind: 'member' as const, serviceId: ownerAci };
    const change = buildDeleteMemberChange({
      group: groupAttrs,
      ourAci: ownerAci,
      serviceId: ownerAci,
    });
    assert.isTrue(isSelfRemovalRequest(conversation, target, change));
    assert.isFalse(
      isSelfRemovalRequest(conversation, target, {
        ...change,
        modifyAvatar: { avatar: 'other-group-content' },
      })
    );
    assert.isFalse(
      isSelfRemovalRequest(
        conversation,
        {
          ...target,
          serviceId: recipient,
        },
        change
      )
    );

    await itemStorage.putGroupAdmission({
      ownerAci,
      mode: 'contacts',
      groups: { [groupId]: { kind: 'held' } },
    });
    sandbox.define(
      window,
      'waitForEmptyEventQueue',
      sandbox.fake.resolves(undefined)
    );
    sandbox
      .stub(window.ConversationController, 'get')
      .withArgs(group.id)
      .returns(conversation);
    const createGroupChange = sandbox.stub();
    await assert.isRejected(
      modifyGroupV2({
        conversation,
        createGroupChange,
        name: 'synthetic-held-edit',
        usingCredentialsFrom: [],
      }),
      GroupAdmissionSendError
    );
    sinon.assert.notCalled(createGroupChange);
    await assert.isRejected(
      buildUpdateAttributesChange(
        groupAttrs,
        { avatar: Uint8Array.of(1) },
        () => {
          throw new GroupAdmissionSendError();
        }
      ),
      GroupAdmissionSendError
    );
  });

  it('checks the saved payload group on the recipient’s direct queue', async () => {
    const groupConversation = sandbox.createStubInstance(ConversationModel);
    Object.defineProperty(groupConversation, 'attributes', { value: group });
    groupConversation.hasMember.withArgs(recipient).returns(true);
    sandbox
      .stub(window.ConversationController, 'get')
      .withArgs(groupId)
      .returns(groupConversation);
    const proto: Proto.Content.Params = {
      ...Proto.Content.decode(new Uint8Array()),
      content: {
        dataMessage: {
          ...Proto.DataMessage.decode(new Uint8Array()),
          body: 'Synthetic group payload',
          groupV2: {
            masterKey,
            revision: 5,
            groupChange: null,
            deleteData: null,
          },
        },
      },
    };
    const replay = { proto, groupId: undefined, recipient, timestamp: 200 };
    assert.isTrue(canReplaySavedGroupMessage(replay));
    assert.isFalse(canReplaySavedGroupMessage({ ...replay, timestamp: 100 }));

    const getCertificate = sandbox
      .stub(senderCertificateService, 'get')
      .resolves();
    sandbox
      .stub(window.ConversationController, 'getOurConversation')
      .returns(undefined);
    const direct = sandbox.createStubInstance(ConversationModel);
    Object.defineProperty(direct, 'attributes', {
      value: {
        id: 'group-admission-recipient',
        type: 'private',
        serviceId: recipient,
      },
    });
    direct.getServiceId.returns(recipient);
    direct.queueJob.callsFake(async (_name, callback) =>
      callback(new AbortController().signal)
    );
    const messaging = sandbox.createStubInstance(MessageSender);
    messaging.sendMessageProtoAndWait.resolves({
      dataMessage: undefined,
      editMessage: undefined,
    });
    const send = () =>
      sendSavedProto(
        direct,
        {
          groupSendApproval: '100',
          isFinalAttempt: true,
          messaging,
          shouldContinue: true,
          timestamp: 400,
          timeRemaining: 1000,
          log: createLogger('group admission test'),
        },
        {
          type: 'SavedProto',
          conversationId: 'group-admission-recipient',
          contentHint: 0,
          protoBase64: Bytes.toBase64(Proto.Content.encode(proto)),
          story: false,
          timestamp: 200,
          urgent: false,
        }
      );
    await send();
    sinon.assert.calledOnce(messaging.sendMessageProtoAndWait);
    const { options } = messaging.sendMessageProtoAndWait.firstCall.args[0];
    assert.isDefined(options?.beforeSend);
    assert.doesNotThrow(options.beforeSend);

    const started = explodePromise<void>();
    const certificate = explodePromise<undefined>();
    getCertificate.callsFake(() => {
      started.resolve();
      return certificate.promise;
    });
    const queued = send();
    await started.promise;
    const job = await beginGroupAdmissionUpdate(group);
    try {
      assert.isFalse(canReplaySavedGroupMessage(replay));
      assert.throws(options.beforeSend, GroupAdmissionSendError);
      job?.finish();
      await itemStorage.putGroupAdmission({
        ownerAci,
        mode: 'contacts',
        groups: {
          [groupId]: {
            kind: 'admitted',
            approval: { ...admitted.approval, id: 'a-new-grant' },
          },
        },
      });
      assert.isTrue(canReplaySavedGroupMessage(replay));
      certificate.resolve(undefined);
      await queued;
      assert.throws(options.beforeSend, GroupAdmissionSendError);
      await send();
      sinon.assert.calledThrice(direct.queueJob);
      sinon.assert.calledOnce(messaging.sendMessageProtoAndWait);
    } finally {
      job?.finish();
    }
  });

  it('refuses repair for a rotated distribution key or departed recipient', () => {
    const conversation = sandbox.createStubInstance(ConversationModel);
    Object.defineProperty(conversation, 'attributes', { value: group });
    conversation.hasMember.withArgs(recipient).returns(true);
    conversation.get.withArgs('senderKeyInfo').returns({
      createdAtDate: 100,
      distributionId: 'rotated',
      memberDevices: [],
    });
    sandbox
      .stub(window.ConversationController, 'get')
      .withArgs(groupId)
      .returns(conversation);
    assert.isFalse(isGroupRepairHeld(groupId, recipient, 200, 'rotated'));
    assert.isTrue(isGroupRepairHeld(groupId, recipient, 200, 'superseded'));
    assert.isTrue(isGroupRepairHeld(groupId, generateAci(), 200, 'rotated'));
  });
});
