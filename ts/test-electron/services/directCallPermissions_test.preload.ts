// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ReceivedTimestampMs,
  SentTimestampMs,
  ServerTimestampMs,
} from '@signalapp/types';
import { RingRTC } from '@signalapp/ringrtc';
import { assert } from 'chai';
import * as sinon from 'sinon';

import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { signalProtocolStore } from '../../SignalProtocolStore.preload.ts';
import { ConversationModel } from '../../models/conversations.preload.ts';
import { calling } from '../../services/calling.preload.ts';
import { DataWriter } from '../../sql/Client.preload.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { itemStorage } from '../../textsecure/Storage.preload.ts';
import type { ProcessedEnvelope } from '../../textsecure/Types.d.ts';
import type { IdentityKeyType } from '../../sql/Interface.std.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';

describe('Device-local incoming direct calls', () => {
  const permission = 'allowIncomingDirectCalls';
  const ourAci = generateAci();
  const senderAci = generateAci();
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

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(itemStorage.user, 'getDeviceId').returns(2);
    sandbox.stub(itemStorage.user, 'getCheckedAci').returns(ourAci);
    const conversation = new ConversationModel({
      id: 'local-call-permission-sender',
      type: 'private',
      version: 2,
      expireTimerVersion: 1,
      serviceId: senderAci,
    });
    sandbox.stub(conversation, 'getAccepted').returns(true);
    sandbox
      .stub(window.ConversationController, 'get')
      .withArgs(senderAci)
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
  });

  it('passes an accepted offer to RingRTC with stock defaults', async () => {
    await calling.handleCallingMessage(envelope, { ...emptyCall, offer });
    sinon.assert.calledOnce(dispatch);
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
});
