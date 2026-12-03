// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ReceivedTimestampMs,
  SentTimestampMs,
  ServerTimestampMs,
} from '@signalapp/types';
import {
  CallLinkRootKey,
  OfferMessage,
  OfferType,
  RingRTC,
} from '@signalapp/ringrtc';
import { assert } from 'chai';
import * as sinon from 'sinon';
import { toBase64 } from '../../Bytes.std.ts';

import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { signalProtocolStore } from '../../SignalProtocolStore.preload.ts';
import { ConversationModel } from '../../models/conversations.preload.ts';
import { calling } from '../../services/calling.preload.ts';
import { DataWriter } from '../../sql/Client.dom.ts';
import { conversationJobQueue } from '../../jobs/conversationJobQueue.preload.ts';
import {
  generateAci,
  generatePni,
} from '../../test-helpers/serviceIdUtils.std.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import type { ProcessedEnvelope } from '../../textsecure/Types.d.ts';
import type { IdentityKeyType } from '../../sql/Interface.std.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';
import {
  canRunCallWork,
  DeviceCallingPermissionError,
  getDeviceCallingRevision,
} from '../../util/callPermissions.dom.ts';

describe('Device-local incoming direct calls', () => {
  const permission = 'allowIncomingDirectCalls';
  const ourAci = generateAci();
  const senderAci = generateAci();
  const contact = { kind: 'contact' as const, id: senderAci };
  const emptyCall = Proto.CallMessage.decode(new Uint8Array());
  const offer = {
    ...Proto.CallMessage.Offer.decode(new Uint8Array()),
    id: 1n,
    type: Proto.CallMessage.Offer.Type.OFFER_AUDIO_CALL,
    opaque: Uint8Array.of(1),
  };
  const senderIdentity: IdentityKeyType = {
    id: senderAci,
    firstUse: true,
    nonblockingApproval: false,
    publicKey: new Uint8Array(33),
    timestamp: 0,
    verified: 0,
  };
  const envelope: ProcessedEnvelope = {
    id: 'local-call-permission-fixture',
    receivedAtCounter: 1,
    receivedAtDate: ReceivedTimestampMs.fromNumber(1000),
    messageAgeSec: 1,
    type: Proto.Envelope.Type.DOUBLE_RATCHET,
    source: undefined,
    sourceServiceId: senderAci,
    sourceDevice: 1,
    destinationServiceId: ourAci,
    updatedPni: undefined,
    timestamp: SentTimestampMs.fromNumber(1000),
    content: new Uint8Array(),
    serverGuid: '',
    serverTimestamp: ServerTimestampMs.fromNumber(1000),
    groupId: undefined,
    urgent: false,
    story: false,
    reportingToken: undefined,
  };
  let sandbox: sinon.SinonSandbox;
  let dispatch: sinon.SinonStub;
  let readSender: sinon.SinonStub;
  let conversation: ConversationModel;
  let getAccepted: sinon.SinonStub;
  let localAci: sinon.SinonStub;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(itemStorage.user, 'getDeviceId').returns(2);
    localAci = sandbox.stub(itemStorage.user, 'getAci').returns(ourAci);
    conversation = new ConversationModel({
      id: 'local-call-permission-sender',
      type: 'private',
      version: 2,
      expireTimerVersion: 1,
      serviceId: senderAci,
    });
    getAccepted = sandbox.stub(conversation, 'getAccepted').returns(true);
    sandbox
      .stub(window.ConversationController, 'get')
      .withArgs(senderAci)
      .returns(conversation);
    sandbox
      .stub(window.ConversationController, 'getOrCreate')
      .returns(conversation);
    readSender = sandbox
      .stub(signalProtocolStore, 'getOrMigrateIdentityRecord')
      .resolves(senderIdentity);
    sandbox
      .stub(signalProtocolStore, 'getIdentityRecord')
      .returns({ ...senderIdentity, id: ourAci });
    dispatch = sandbox.stub(RingRTC, 'handleCallingMessage');
  });

  afterEach(async () => {
    sandbox.restore();
    await itemStorage.remove(permission);
    await itemStorage.remove('deviceCallingPermission');
    await itemStorage.remove('conversationCallPermissions');
  });

  it('passes an accepted offer to RingRTC with stock defaults', async () => {
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.calledOnce(dispatch);
  });

  it('lets an explicit ACI contact grant allow calls without accepting the message request', async () => {
    getAccepted.returns(false);
    const verified = sandbox
      .stub(conversation, 'safeGetVerified')
      .resolves(signalProtocolStore.VerifiedStatus.DEFAULT);
    await itemStorage.setCallPermission(permission, false);
    await itemStorage.setIncomingCallOverride(ourAci, contact, 'allow');

    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.calledOnce(dispatch);
    assert.isFalse(conversation.getAccepted());
    assert.notStrictEqual(conversation.get('profileSharing'), true);

    dispatch.resetHistory();
    await calling.handleCallingMessage(
      { ...envelope, destinationServiceId: generatePni() },
      { ...emptyCall, offer }
    );
    verified.resolves(signalProtocolStore.VerifiedStatus.UNVERIFIED);
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.notCalled(dispatch);
  });

  it('inherits later device changes when an explicit contact block is cleared', async () => {
    await itemStorage.setIncomingCallOverride(ourAci, contact, 'block');
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.notCalled(dispatch);

    await itemStorage.setIncomingCallOverride(ourAci, contact, 'inherit');
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.calledOnce(dispatch);

    await itemStorage.setCallPermission(permission, false);
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.calledOnce(dispatch);
  });

  it('ignores a grant belonging to a different account', async () => {
    await itemStorage.setCallPermission(permission, false);
    await itemStorage.setIncomingCallOverride(ourAci, contact, 'allow');
    const anotherAci = generateAci();
    localAci.returns(anotherAci);

    await calling.handleCallingMessage(
      { ...envelope, destinationServiceId: anotherAci },
      { ...emptyCall, offer }
    );
    sinon.assert.notCalled(readSender);
    sinon.assert.notCalled(dispatch);
  });

  it('applies a group override only to its own ring context', async () => {
    const groupBytes = new Uint8Array(32).fill(1);
    const otherBytes = new Uint8Array(32).fill(2);
    const group = {
      kind: 'group' as const,
      id: toBase64(groupBytes),
    };
    const makeGroupRing = (bytes: Uint8Array<ArrayBuffer>) => ({
      ...emptyCall,
      opaque: {
        ...Proto.CallMessage.Opaque.decode(new Uint8Array()),
        data: Uint8Array.of(18, 36, 10, 32, ...bytes, 16, 0),
      },
    });
    await itemStorage.setIncomingCallOverride(ourAci, group, 'block');
    await calling.handleCallingMessage(envelope, makeGroupRing(groupBytes));
    sinon.assert.notCalled(dispatch);

    await calling.handleCallingMessage(envelope, makeGroupRing(otherBytes));
    sinon.assert.calledOnce(dispatch);

    try {
      await itemStorage.setCallPermission('allowIncomingGroupCalls', false);
      await itemStorage.setIncomingCallOverride(ourAci, group, 'allow');
      await calling.handleCallingMessage(envelope, makeGroupRing(groupBytes));
      sinon.assert.calledTwice(dispatch);
    } finally {
      await itemStorage.remove('allowIncomingGroupCalls');
    }
  });

  it('silently drops new offers when disabled and preserves call continuations', async () => {
    await itemStorage.setCallPermission(permission, false);
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.notCalled(readSender);
    sinon.assert.notCalled(dispatch);

    await calling.handleCallingMessage(envelope, {
      ...emptyCall,
      answer: {
        ...Proto.CallMessage.Answer.decode(new Uint8Array()),
        id: 1n,
        opaque: Uint8Array.of(1),
      },
    });
    sinon.assert.calledOnce(dispatch);
  });

  it('preserves opaque group signaling that has an incomplete offer', async () => {
    await itemStorage.setCallPermission(permission, false);
    const opaque = {
      ...Proto.CallMessage.Opaque.decode(new Uint8Array()),
      data: Uint8Array.of(18, 34, 10, 32, ...new Uint8Array(32)),
    };
    await calling.handleCallingMessage(envelope, {
      ...emptyCall,
      opaque,
      offer: { ...offer, opaque: null },
    });
    await calling.handleCallingMessage(envelope, {
      ...emptyCall,
      opaque,
      offer: { ...offer, id: null },
    });
    sinon.assert.calledTwice(dispatch);
  });

  it('blocks opaque group ring requests before native and preserves cancellations and direct offers', async () => {
    await itemStorage.setCallPermission('allowIncomingGroupCalls', false);
    try {
      const makeRing = (type: number) => ({
        ...emptyCall,
        opaque: {
          ...Proto.CallMessage.Opaque.decode(new Uint8Array()),
          data: Uint8Array.of(18, 36, 10, 32, ...new Uint8Array(32), 16, type),
        },
      });
      await calling.handleCallingMessage(envelope, makeRing(0));
      sinon.assert.notCalled(readSender);
      sinon.assert.notCalled(dispatch);

      await calling.handleCallingMessage(envelope, makeRing(1));
      await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
      sinon.assert.calledTwice(dispatch);
    } finally {
      await itemStorage.remove('allowIncomingGroupCalls');
    }
  });

  it('does not revive an offer from before a disable and re-enable', async () => {
    const identity = explodePromise<IdentityKeyType>();
    readSender.returns(identity.promise);

    const pending = calling.handleCallingMessage(envelope, {
      ...emptyCall,
      offer,
    });
    sinon.assert.calledOnce(readSender);
    await itemStorage.setCallPermission(permission, false);
    await itemStorage.setCallPermission(permission, true);
    identity.resolve(senderIdentity);
    await pending;
    sinon.assert.notCalled(dispatch);
  });

  it('preserves the current decision and generation when a save fails', async () => {
    const generation = itemStorage.getCallPermissionGeneration(permission);
    const failure = new Error('test write failure');
    sandbox.stub(DataWriter, 'createOrUpdateItem').rejects(failure);
    let caught: unknown;
    try {
      await itemStorage.setCallPermission(permission, false);
    } catch (error) {
      caught = error;
    }

    assert.strictEqual(caught, failure);
    assert.strictEqual(
      itemStorage.getCallPermissionGeneration(permission),
      generation
    );
    assert.isTrue(itemStorage.get(permission, true));
  });

  it('blocks incoming, outgoing, group and call-link operations while device calling is off', async () => {
    const rootKey = CallLinkRootKey.generate();
    const startDirect = sandbox.stub(RingRTC, 'startOutgoingCall');
    const joinGroup = sandbox.stub(RingRTC, 'getGroupCall');
    const readLink = sandbox.stub(RingRTC, 'readCallLink');
    const createLink = sandbox.stub(RingRTC, 'createCallLink');
    const joinLink = sandbox.stub(RingRTC, 'getCallLinkCall');

    await itemStorage.setDeviceCallingAllowed(false);
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    await calling.startOutgoingDirectCall('local-call-permission-sender', {
      hasLocalAudio: true,
      hasLocalVideo: false,
    });
    assert.isUndefined(await calling.peekGroupCall('group'));
    assert.isUndefined(
      calling.connectGroupCall('group', {
        groupId: 'fixture-group',
        publicParams: '',
        secretParams: '',
        canUseGroupCall: () => true,
      })
    );
    await assert.isRejected(
      calling.readCallLink(rootKey),
      DeviceCallingPermissionError
    );
    await assert.isRejected(
      calling.createCallLink(),
      DeviceCallingPermissionError
    );
    await assert.isRejected(
      calling.startCallLinkLobby({
        callLinkRootKey: rootKey,
        adminPasskey: undefined,
        hasLocalAudio: true,
        preferLocalVideo: false,
      }),
      DeviceCallingPermissionError
    );

    sinon.assert.notCalled(readSender);
    sinon.assert.notCalled(dispatch);
    sinon.assert.notCalled(startDirect);
    sinon.assert.notCalled(joinGroup);
    sinon.assert.notCalled(readLink);
    sinon.assert.notCalled(createLink);
    sinon.assert.notCalled(joinLink);
  });

  it('revokes previous call work when device calling is disabled and re-enabled', async () => {
    const originalRevision = getDeviceCallingRevision();
    assert.isTrue(canRunCallWork(originalRevision));
    await itemStorage.setDeviceCallingAllowed(false);
    assert.isFalse(canRunCallWork(originalRevision));
    await itemStorage.setDeviceCallingAllowed(true);
    assert.isFalse(canRunCallWork(originalRevision));
    assert.isTrue(canRunCallWork(getDeviceCallingRevision()));
  });

  it('refuses a delayed native offer but sends signaling for a fresh call', async () => {
    const add = sandbox
      .stub(conversationJobQueue, 'add')
      .callsFake(async data => ({
        id: 'queued-call-fixture',
        timestamp: 1000,
        queueType: 'conversation',
        data,
        completion: Promise.resolve(),
      }));
    const oldCallId = 8121n;
    const freshCallId = 8122n;
    await calling.handleCallingMessage(envelope, {
      ...emptyCall,
      offer: { ...offer, id: oldCallId },
    });
    const makeNativeOffer = (callId: bigint) => ({
      offer: new OfferMessage(callId, OfferType.AudioCall, Uint8Array.of(1)),
    });

    await itemStorage.setDeviceCallingAllowed(false);
    await itemStorage.setDeviceCallingAllowed(true);
    await Promise.all(
      Array.from({ length: 256 }, (_, index) =>
        calling.handleCallingMessage(envelope, {
          ...emptyCall,
          offer: { ...offer, id: BigInt(index + 9000) },
        })
      )
    );
    dispatch.resetHistory();
    await calling.handleCallingMessage(envelope, {
      ...emptyCall,
      offer: { ...offer, id: oldCallId },
    });
    sinon.assert.notCalled(dispatch);
    assert.isFalse(
      await calling.handleOutgoingSignaling(
        senderAci,
        makeNativeOffer(oldCallId)
      )
    );
    sinon.assert.notCalled(add);

    await calling.handleCallingMessage(envelope, {
      ...emptyCall,
      offer: { ...offer, id: freshCallId },
    });
    assert.isTrue(
      await calling.handleOutgoingSignaling(
        senderAci,
        makeNativeOffer(freshCallId)
      )
    );
    sinon.assert.calledOnce(add);
    const data = add.firstCall.args[0];
    assert.propertyVal(
      data,
      'deviceCallingRevision',
      getDeviceCallingRevision()
    );
  });
});
