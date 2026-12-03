// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';
import {
  CallLinkRootKey,
  GroupCall,
  HttpMethod,
  LocalDeviceState,
  RingRTC,
  RingUpdate,
} from '@signalapp/ringrtc';

import * as Bytes from '../../Bytes.std.ts';
import { sendCallingMessage } from '../../jobs/helpers/sendCallingMessage.preload.ts';
import { sendGroupCallUpdate } from '../../jobs/helpers/sendGroupCallUpdate.preload.ts';
import { sendProfileKey } from '../../jobs/helpers/sendProfileKey.preload.ts';
import { callLinkRefreshJobQueue } from '../../jobs/callLinkRefreshJobQueue.preload.ts';
import { createLogger } from '../../logging/log.std.ts';
import { ConversationModel } from '../../models/conversations.preload.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { calling } from '../../services/calling.preload.ts';
import { ourProfileKeyService } from '../../services/ourProfileKey.std.ts';
import { senderCertificateService } from '../../services/senderCertificate.preload.ts';
import { DataReader } from '../../sql/Client.preload.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { GroupAdmissionSendError } from '../../textsecure/Errors.std.ts';
import { MessageSender } from '../../textsecure/SendMessage.preload.ts';
import { itemStorage } from '../../textsecure/Storage.preload.ts';
import { makeSfuRequest } from '../../textsecure/WebAPI.preload.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';
import {
  getGroupCallGuard,
  getGroupIdFromOpaqueCall,
} from '../../util/groupCallAdmission.preload.ts';
import { GroupCallSfuScopes } from '../../util/groupCallSfuScope.preload.ts';
import {
  getDeviceCallingGuard,
  getDeviceCallingRevision,
} from '../../util/callPermissions.preload.ts';
import type { GroupAdmissionRecord } from '../../util/groupAdmission.std.ts';
import type { CallingMessageJobData } from '../../jobs/conversationJobQueue.preload.ts';
import { uuidToBytes } from '../../util/uuidToBytes.std.ts';

describe('Group V2 admission calls', () => {
  const ownerAci = generateAci();
  const recipientAci = generateAci();
  const groupBytes = new Uint8Array(32).fill(5);
  const groupId = Bytes.toBase64(groupBytes);
  const recipientId = 'calling-test-recipient';
  const groupConversationId = 'calling-test-group';
  const log = createLogger('groupAdmissionCallsTest');
  let sandbox: sinon.SinonSandbox;
  let group: ConversationModel;
  let recipient: ConversationModel;
  let groupMembers: sinon.SinonStub;
  let messaging: sinon.SinonStubbedInstance<MessageSender>;

  function setAdmission(record: GroupAdmissionRecord) {
    return itemStorage.putGroupAdmission({
      ownerAci,
      mode: 'contacts',
      groups: { [groupId]: record },
    });
  }

  function admit(id: string) {
    return setAdmission({
      kind: 'admitted',
      approval: { id, revision: 3, joinedAtRevision: 2, approvedAt: 100 },
    });
  }

  function opaqueFor(tag: 1 | 2 | 3) {
    return Uint8Array.of(tag * 8 + 2, 34, 10, 32, ...groupBytes);
  }

  function makeCallJob(groupApprovalId?: string): CallingMessageJobData {
    const data = opaqueFor(1);
    const callMessage = {
      ...Proto.CallMessage.decode(new Uint8Array()),
      opaque: { data, urgency: Proto.CallMessage.Opaque.Urgency.DROPPABLE },
    };
    return {
      type: 'CallingMessage',
      conversationId: recipientId,
      protoBase64: Bytes.toBase64(Proto.CallMessage.encode(callMessage)),
      groupApprovalId,
      admissionGroupId: groupApprovalId == null ? undefined : groupId,
      urgent: false,
    };
  }

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(itemStorage.user, 'getAci').returns(ownerAci);
    sandbox
      .stub(window.ConversationController, 'getOurConversation')
      .returns(undefined);
    sandbox.stub(senderCertificateService, 'get').resolves();
    group = new ConversationModel({
      id: groupConversationId,
      type: 'group',
      version: 2,
      groupVersion: 2,
      expireTimerVersion: 1,
      revision: 3,
      groupId,
      membersV2: [
        { aci: ownerAci, joinedAtVersion: 2, role: Proto.Member.Role.DEFAULT },
        {
          aci: recipientAci,
          joinedAtVersion: 1,
          role: Proto.Member.Role.DEFAULT,
        },
      ],
    });
    recipient = new ConversationModel({
      id: recipientId,
      type: 'private',
      version: 2,
      expireTimerVersion: 1,
      serviceId: recipientAci,
    });
    sandbox.stub(group, 'isBlocked').returns(false);
    groupMembers = sandbox.stub(group, 'getMembers').returns([recipient]);
    sandbox.stub(recipient, 'isBlocked').returns(false);
    sandbox.stub(recipient, 'isUntrusted').returns(false);
    sandbox.stub(recipient, 'getRecipients').returns([recipientAci]);
    sandbox
      .stub(recipient, 'queueJob')
      .callsFake(async (_name, callback) =>
        callback(new AbortController().signal)
      );
    const getConversation = sandbox.stub(window.ConversationController, 'get');
    getConversation.withArgs(groupConversationId).returns(group);
    getConversation.withArgs(groupId).returns(group);
    getConversation.withArgs(recipientAci).returns(recipient);
    sandbox
      .stub(window.ConversationController, 'getOrCreate')
      .returns(recipient);
    messaging = sandbox.createStubInstance(MessageSender);
    messaging.sendCallingMessage.resolves({
      dataMessage: undefined,
      editMessage: undefined,
    });
  });

  afterEach(async () => {
    sandbox.restore();
    await itemStorage.remove('groupAdmission');
    await itemStorage.remove('allowIncomingGroupCalls');
    await itemStorage.remove('deviceCallingPermission');
  });

  it('reads group IDs from RingRTC messages, ring intentions and ring responses', () => {
    assert.deepEqual(getGroupIdFromOpaqueCall(opaqueFor(1)), groupBytes);
    assert.deepEqual(getGroupIdFromOpaqueCall(opaqueFor(2)), groupBytes);
    assert.deepEqual(getGroupIdFromOpaqueCall(opaqueFor(3)), groupBytes);
    assert.isUndefined(getGroupIdFromOpaqueCall(Uint8Array.of(10, 22)));
  });

  it('refuses peek and connect on a held group before reaching the call service', async () => {
    await setAdmission({ kind: 'held' });
    assert.isUndefined(await calling.peekGroupCall(groupConversationId));
    assert.isUndefined(
      calling.connectGroupCall(groupConversationId, {
        groupId,
        publicParams: 'synthetic',
        secretParams: 'synthetic',
      })
    );
  });

  it('rejects a native SFU callback from before a hold and readmission', async () => {
    const scopes = new GroupCallSfuScopes();
    const sfuUrl = 'https://synthetic-sfu.invalid/';
    const participantsUrl = `${sfuUrl}v2/conference/participants`;
    const proof = Bytes.fromString('synthetic-member:synthetic-proof');
    const request = explodePromise<{
      requestId: number;
      url: string;
      method: HttpMethod;
    }>();
    const previousHandler = RingRTC.handleSendHttpRequest;
    RingRTC.handleSendHttpRequest = (requestId, url, method) => {
      request.resolve({ requestId, url, method });
    };

    try {
      await admit('first-grant');
      const old = scopes.open(
        sfuUrl,
        groupConversationId,
        getGroupCallGuard(groupConversationId)
      );
      const oldPeek = RingRTC.peekGroupCall(old.nativeUrl, proof, []);
      const captured = await request.promise;
      assert.strictEqual(captured.method, HttpMethod.Get);
      const originalScope = scopes.resolve(captured.url);
      assert.strictEqual(originalScope?.sfuUrl, participantsUrl);

      await setAdmission({ kind: 'held' });
      assert.throws(
        () => scopes.resolve(captured.url),
        GroupAdmissionSendError
      );
      await assert.isRejected(
        makeSfuRequest(
          participantsUrl,
          'GET',
          {},
          undefined,
          originalScope?.assertAdmission
        ),
        GroupAdmissionSendError
      );

      await admit('second-grant');
      const current = scopes.open(
        sfuUrl,
        groupConversationId,
        getGroupCallGuard(groupConversationId)
      );
      const currentUrl = `${current.nativeUrl}/v2/conference/participants`;
      assert.throws(
        () => scopes.resolve(captured.url),
        GroupAdmissionSendError
      );
      assert.strictEqual(scopes.resolve(currentUrl)?.sfuUrl, participantsUrl);
      assert.isUndefined(scopes.resolve(participantsUrl));

      scopes.closeForConversation(groupConversationId);
      assert.throws(() => scopes.resolve(currentUrl), GroupAdmissionSendError);
      RingRTC.httpRequestFailed(captured.requestId, 'Synthetic denied request');
      await oldPeek;
    } finally {
      RingRTC.handleSendHttpRequest = previousHandler;
    }
  });

  it('still consumes a remote ring cancellation while held', async () => {
    const ringId = 3897265n;
    await setAdmission({ kind: 'held' });
    await calling.handleGroupCallRingUpdate(
      groupBytes,
      ringId,
      uuidToBytes(recipientAci),
      RingUpdate.Requested
    );
    assert.isFalse(await DataReader.wasGroupCallRingPreviouslyCanceled(ringId));
    await calling.handleGroupCallRingUpdate(
      groupBytes,
      ringId,
      uuidToBytes(recipientAci),
      RingUpdate.CancelledByRinger
    );
    assert.isTrue(await DataReader.wasGroupCallRingPreviouslyCanceled(ringId));
  });

  it('blocks passive peeking even for a group with an approval', async () => {
    await admit('group-call-permission-test');
    await itemStorage.setCallPermission('allowIncomingGroupCalls', false);
    assert.isTrue(getGroupCallGuard(groupConversationId)());
    assert.isUndefined(await calling.peekGroupCall(groupConversationId));
  });

  it('still consumes a remote cancellation when new group rings are disabled', async () => {
    const ringId = 3897266n;
    await admit('group-call-permission-test');
    sandbox.stub(group, 'getAccepted').returns(true);
    groupMembers.returns([
      recipient,
      new ConversationModel({
        id: 'group-call-permission-owner',
        type: 'private',
        version: 2,
        expireTimerVersion: 1,
        serviceId: ownerAci,
      }),
    ]);
    await itemStorage.setCallPermission('allowIncomingGroupCalls', false);
    await calling.handleGroupCallRingUpdate(
      groupBytes,
      ringId,
      uuidToBytes(recipientAci),
      RingUpdate.CancelledByRinger
    );
    assert.isTrue(await DataReader.wasGroupCallRingPreviouslyCanceled(ringId));
  });

  it('does not send queued call work authorized before disabling and re-enabling', async () => {
    await admit('group-call-permission-test');
    const revision = getDeviceCallingRevision();
    const profileKey = sandbox.stub(ourProfileKeyService, 'get').resolves();
    const queuedGroupCallUpdate = sandbox.spy(group, 'queueJob');
    const jobOptions = {
      isFinalAttempt: true,
      messaging,
      shouldContinue: true,
      timestamp: 300,
      timeRemaining: 1000,
      log,
    };

    await itemStorage.setDeviceCallingAllowed(false);
    await itemStorage.setDeviceCallingAllowed(true);
    await sendCallingMessage(recipient, jobOptions, {
      ...makeCallJob('group-call-permission-test'),
      deviceCallingRevision: revision,
    });
    await sendGroupCallUpdate(group, jobOptions, {
      type: 'GroupCallUpdate',
      conversationId: groupConversationId,
      eraId: 'old-era',
      urgent: true,
      groupApprovalId: 'group-call-permission-test',
      deviceCallingRevision: revision,
    });
    await sendProfileKey(recipient, jobOptions, {
      type: 'ProfileKeyForCall',
      conversationId: recipientId,
      isOneTimeSend: true,
      deviceCallingRevision: revision,
    });
    sinon.assert.notCalled(messaging.sendCallingMessage);
    sinon.assert.notCalled(queuedGroupCallUpdate);
    sinon.assert.notCalled(profileKey);
  });

  it('invalidates an old call link request without changing its server path', async () => {
    const scopes = new GroupCallSfuScopes();
    const baseUrl = 'https://call-link-fixture.invalid';
    const endpoint = '/v1/call-link';
    const oldRequest = scopes.open(
      baseUrl,
      'room',
      getDeviceCallingGuard(),
      endpoint
    );
    assert.strictEqual(
      scopes.resolve(`${oldRequest.nativeUrl}${endpoint}`)?.sfuUrl,
      `${baseUrl}${endpoint}`
    );

    await itemStorage.setDeviceCallingAllowed(false);
    await itemStorage.setDeviceCallingAllowed(true);
    assert.throws(
      () => scopes.resolve(`${oldRequest.nativeUrl}${endpoint}`),
      GroupAdmissionSendError
    );
    const currentRequest = scopes.open(
      baseUrl,
      'room',
      getDeviceCallingGuard(),
      endpoint
    );
    assert.strictEqual(
      scopes.resolve(`${currentRequest.nativeUrl}${endpoint}`)?.sfuUrl,
      `${baseUrl}${endpoint}`
    );
  });

  it('disconnects a connecting group call before its first native state callback', async () => {
    await admit('group-call-permission-test');
    const nativeCall = sandbox.createStubInstance(GroupCall);
    nativeCall.getLocalDeviceState.returns(new LocalDeviceState());
    sandbox
      .stub(calling, 'sfuUrl')
      .get(() => 'https://call-permission-fixture.invalid');
    sandbox.stub(RingRTC, 'getGroupCall').returns(nativeCall);
    sandbox.stub(RingRTC, 'setMicrophoneWarmupEnabled').resolves();
    assert.strictEqual(
      calling.connectGroupCall(groupConversationId, {
        groupId,
        publicParams: '',
        secretParams: '',
      }),
      nativeCall
    );
    sinon.assert.calledOnce(nativeCall.connect);

    await itemStorage.setDeviceCallingAllowed(false);
    window.reduxActions.calling.stopDeviceCalls();
    sinon.assert.calledOnce(nativeCall.disconnect);
    assert.notProperty(
      window.reduxStore.getState().calling.callsByConversation,
      groupConversationId
    );
  });

  it('discards a call link refresh from an expired permission before remote access', async () => {
    const readLink = sandbox.stub(calling, 'readCallLink').resolves(null);
    // oxlint-disable-next-line typescript/dot-notation -- Use the protected queue hook without the scheduler.
    const job = callLinkRefreshJobQueue['createJob']({
      rootKey: CallLinkRootKey.generate().toUnredactedString(),
      source: 'device-call-permission-test',
    });

    await itemStorage.setDeviceCallingAllowed(false);
    await itemStorage.setDeviceCallingAllowed(true);
    // oxlint-disable-next-line typescript/dot-notation -- Run the same stored job after changing policy.
    await callLinkRefreshJobQueue['run'](job, { attempt: 1, log });
    sinon.assert.notCalled(readLink);
  });

  it('checks individual opaque group sends even on a direct queue', async () => {
    const jobOptions = {
      isFinalAttempt: true,
      messaging,
      shouldContinue: true,
      timestamp: 300,
      timeRemaining: 1000,
      log,
    };

    await setAdmission({ kind: 'held' });
    await sendCallingMessage(recipient, jobOptions, makeCallJob('first-grant'));
    await sendCallingMessage(recipient, jobOptions, makeCallJob());
    const queuedGroupCallUpdate = sandbox.spy(group, 'queueJob');
    await sendGroupCallUpdate(group, jobOptions, {
      type: 'GroupCallUpdate',
      conversationId: groupConversationId,
      eraId: 'synthetic-era',
      urgent: true,
      groupApprovalId: 'first-grant',
    });
    sinon.assert.notCalled(messaging.sendCallingMessage);
    sinon.assert.notCalled(queuedGroupCallUpdate);

    await admit('first-grant');
    await sendCallingMessage(recipient, jobOptions, makeCallJob('first-grant'));
    sinon.assert.calledOnce(messaging.sendCallingMessage);
    const options = messaging.sendCallingMessage.firstCall.args[4];
    assert.isDefined(options?.beforeSend);
    assert.doesNotThrow(options.beforeSend);
    groupMembers.returns([]);
    assert.throws(options.beforeSend, GroupAdmissionSendError);
    groupMembers.returns([recipient]);

    await admit('second-grant');
    assert.throws(options.beforeSend, GroupAdmissionSendError);
    await sendCallingMessage(recipient, jobOptions, makeCallJob('first-grant'));
    sinon.assert.calledOnce(messaging.sendCallingMessage);

    await itemStorage.remove('groupAdmission');
    assert.throws(options.beforeSend, GroupAdmissionSendError);
    await sendCallingMessage(
      recipient,
      jobOptions,
      makeCallJob('second-grant')
    );
    sinon.assert.calledOnce(messaging.sendCallingMessage);
    await sendCallingMessage(recipient, jobOptions, makeCallJob());
    sinon.assert.calledTwice(messaging.sendCallingMessage);
  });
});
