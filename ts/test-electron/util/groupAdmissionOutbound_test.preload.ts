// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Readable } from 'node:stream';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import tls from 'node:tls';
import {
  AuthenticatedChatConnection,
  UnauthenticatedChatConnection,
} from '@signalapp/libsignal-client/dist/net/Chat.js';
import type { ConnectionEventsListener } from '@signalapp/libsignal-client/dist/net/Chat.js';
import { assert } from 'chai';
import * as sinon from 'sinon';

import { toBase64 } from '../../Bytes.std.ts';
import { conversationQueueJobDataSchema } from '../../jobs/conversationJobQueue.preload.ts';
import { sendNormalMessage } from '../../jobs/helpers/sendNormalMessage.preload.ts';
import { sendNullMessage } from '../../jobs/helpers/sendNullMessage.preload.ts';
import { sendSenderKeyDistribution } from '../../jobs/helpers/sendSenderKeyDistribution.preload.ts';
import { createLogger } from '../../logging/log.std.ts';
import { SendStatus } from '../../messages/MessageSendState.std.ts';
import { ConversationModel } from '../../models/conversations.preload.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { senderCertificateService } from '../../services/senderCertificate.preload.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { APPLICATION_OCTET_STREAM } from '../../types/MIME.std.ts';
import { GroupAdmissionSendError } from '../../textsecure/Errors.std.ts';
import {
  MessageSender,
  messageSender,
} from '../../textsecure/SendMessage.preload.ts';
import { getLibsignalNet } from '../../textsecure/preconnect.preload.ts';
import { SocketManager } from '../../textsecure/SocketManager.preload.ts';
import { itemStorage } from '../../textsecure/Storage.preload.ts';
import {
  createFetchForAttachmentUpload,
  getAttachmentUploadForm,
  getKeysForServiceIdUnauth,
  putEncryptedAttachment,
  sendMessagesLegacy,
  sendUnsealedMessage,
} from '../../textsecure/WebAPI.preload.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';
import { drop } from '../../util/drop.std.ts';
import { getChatTypingSendToken } from '../../util/chatTypingIndicators.preload.ts';
import type { GroupAdmissionRecord } from '../../util/groupAdmission.std.ts';
import {
  getGroupSendApproval,
  getGroupSendGuard,
} from '../../util/groupSendAdmission.preload.ts';
import { generateMessageId } from '../../util/generateMessageId.node.ts';
import { writeNewAttachmentData } from '../../util/migrations.preload.ts';

describe('Group V2 admission outbound', () => {
  const ownerAci = generateAci();
  const peerAci = generateAci();
  const groupConversationId = 'outbound-admission-group';
  const groupId = toBase64(new Uint8Array(32).fill(21));
  const log = createLogger('groupAdmissionOutboundTest');
  let sandbox: sinon.SinonSandbox;
  let group: ConversationModel;
  let getConversation: sinon.SinonStub;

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

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(itemStorage.user, 'getAci').returns(ownerAci);
    sandbox
      .stub(window.ConversationController, 'getOurConversation')
      .returns(undefined);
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
        { aci: peerAci, joinedAtVersion: 1, role: Proto.Member.Role.DEFAULT },
      ],
    });
    sandbox.stub(group, 'isBlocked').returns(false);
    getConversation = sandbox.stub(window.ConversationController, 'get');
    getConversation.withArgs(groupConversationId).returns(group);
  });

  afterEach(async () => {
    sandbox.restore();
    await itemStorage.remove('groupAdmission');
  });

  it('keeps held and superseded jobs from acquiring a new approval', async () => {
    const stockBeforeSend = getGroupSendGuard(group, undefined);
    assert.isDefined(stockBeforeSend);
    assert.doesNotThrow(stockBeforeSend);

    await admit('first-grant');
    const stored = conversationQueueJobDataSchema.parse({
      type: 'NormalMessage',
      conversationId: groupConversationId,
      messageId: 'message',
      groupSendApproval: getGroupSendApproval(groupConversationId),
    });
    assert.strictEqual(stored.groupSendApproval, 'first-grant');
    const beforeSend = getGroupSendGuard(group, stored.groupSendApproval);
    assert.isDefined(beforeSend);
    assert.doesNotThrow(beforeSend);
    assert.doesNotThrow(() => beforeSend([peerAci]));
    assert.throws(() => beforeSend([generateAci()]), GroupAdmissionSendError);
    assert.throws(stockBeforeSend, GroupAdmissionSendError);

    await setAdmission({ kind: 'held' });
    const heldBeforeSend = getGroupSendGuard(
      group,
      getGroupSendApproval(groupConversationId)
    );
    assert.isDefined(heldBeforeSend);
    assert.throws(heldBeforeSend, GroupAdmissionSendError);
    assert.throws(beforeSend, GroupAdmissionSendError);

    await admit('second-grant');
    assert.throws(beforeSend, GroupAdmissionSendError);
    assert.throws(heldBeforeSend, GroupAdmissionSendError);
    await itemStorage.remove('groupAdmission');
    assert.throws(heldBeforeSend, GroupAdmissionSendError);
    assert.doesNotThrow(stockBeforeSend);
  });

  it('marks a held outgoing message failed before entering the send queue', async () => {
    await setAdmission({ kind: 'held' });
    const timestamp = Date.now();
    const { id: messageId } = generateMessageId(timestamp);
    const recipientConversationId = 'synthetic-group-recipient';
    await window.MessageCache.saveMessage(
      {
        id: messageId,
        type: 'outgoing',
        sent_at: timestamp,
        timestamp,
        received_at: timestamp,
        conversationId: groupConversationId,
        sendStateByConversationId: {
          [recipientConversationId]: { status: SendStatus.Pending },
        },
      },
      { forceSave: true }
    );
    const queueJob = sandbox.stub(group, 'queueJob');
    const messaging = sandbox.createStubInstance(MessageSender);
    await sendNormalMessage(
      group,
      {
        beforeGroupSend: getGroupSendGuard(group, false),
        isFinalAttempt: false,
        log,
        messaging,
        shouldContinue: true,
        timeRemaining: 1000,
        timestamp,
      },
      { type: 'NormalMessage', conversationId: groupConversationId, messageId }
    );
    sinon.assert.notCalled(queueJob);
    const savedMessage = window.MessageCache.getById(messageId);
    assert.strictEqual(
      savedMessage?.get('sendStateByConversationId')?.[recipientConversationId]
        ?.status,
      SendStatus.Failed
    );
  });

  it('refuses held group control jobs and invalidates their typing token', async () => {
    sandbox
      .stub(itemStorage, 'get')
      .callThrough()
      .withArgs('typingIndicators', false)
      .returns(true);
    await admit('first-grant');
    const firstTypingToken = getChatTypingSendToken(groupConversationId);
    assert.isDefined(firstTypingToken);

    await setAdmission({ kind: 'held' });
    assert.isUndefined(getChatTypingSendToken(groupConversationId));
    const queueJob = sandbox.stub(group, 'queueJob');
    const timestamp = Date.now();
    await assert.isRejected(
      sendNullMessage(
        group,
        {
          beforeGroupSend: getGroupSendGuard(group, 'first-grant'),
          isFinalAttempt: false,
          log,
          messaging: sandbox.createStubInstance(MessageSender),
          shouldContinue: true,
          timeRemaining: 1000,
          timestamp,
        },
        { type: 'NullMessage', conversationId: groupConversationId }
      ),
      GroupAdmissionSendError
    );
    sinon.assert.notCalled(queueJob);
    await admit('second-grant');
    assert.notEqual(
      getChatTypingSendToken(groupConversationId),
      firstTypingToken
    );
  });

  it('refuses queued typing after a hold and new grant during metadata lookup', async () => {
    sandbox
      .stub(itemStorage, 'get')
      .callThrough()
      .withArgs('typingIndicators', false)
      .returns(true);
    const peer = new ConversationModel({
      id: 'typing-test-peer',
      serviceId: peerAci,
      expireTimerVersion: 1,
      type: 'private',
      version: 2,
    });
    getConversation.withArgs(peerAci).returns(peer);
    getConversation.withArgs(peer.id).returns(peer);
    sandbox.stub(group, 'getRecipients').returns([peerAci]);
    sandbox.stub(group, 'areWeAGroupMember').returns(true);
    sandbox
      .stub(group, 'queueJob')
      .callsFake(async (_name, callback) =>
        callback(new AbortController().signal)
      );
    const loading = explodePromise<void>();
    const certificate = explodePromise<undefined>();
    sandbox.stub(senderCertificateService, 'get').callsFake(() => {
      loading.resolve();
      return certificate.promise;
    });
    const sendProto = sandbox.stub(messageSender, 'sendGroupProto');
    await admit('first-grant');
    const token = getChatTypingSendToken(groupConversationId);
    assert.isDefined(token);
    const send = group.sendTypingMessage(true, token);
    await loading.promise;
    await setAdmission({ kind: 'held' });
    await admit('second-grant');
    certificate.resolve(undefined);
    await send;
    sinon.assert.notCalled(sendProto);
  });

  it('preserves late group refusal through native sync and legacy dispatch', async () => {
    await admit('first-grant');
    const beforeRequest = getGroupSendGuard(group, 'first-grant');
    const native = sandbox.createStubInstance(AuthenticatedChatConnection);
    const nativeConnection = explodePromise<AuthenticatedChatConnection>();
    sandbox
      .stub(SocketManager.prototype, 'getAuthenticatedApi')
      .returns(nativeConnection.promise);
    const websocket = sandbox.createStubInstance(UnauthenticatedChatConnection);
    websocket.connectionInfo.returns({
      localPort: 1024,
      ipVersion: 'IPv4',
      isDirect: true,
      toString: () => 'Synthetic local transport',
    });
    const started = explodePromise<ConnectionEventsListener>();
    const legacyConnection = explodePromise<UnauthenticatedChatConnection>();
    const net = getLibsignalNet();
    sandbox.stub(net, 'connectUnauthenticatedChat').callsFake(listener => {
      started.resolve(listener);
      return legacyConnection.promise;
    });
    const testSocket = new SocketManager(net);
    const actualFetch = testSocket.fetch.bind(testSocket);
    sandbox.stub(SocketManager.prototype, 'fetch').callsFake(actualFetch);
    const timestamp = Date.now();
    const nativeSend = sendUnsealedMessage(ownerAci, [], timestamp, {
      ourAci: ownerAci,
      beforeRequest,
    });
    const legacySend = sendMessagesLegacy(peerAci, [], timestamp, {
      beforeRequest,
    });
    const listener = await started.promise;
    try {
      await setAdmission({ kind: 'held' });
      await admit('second-grant');
      nativeConnection.resolve(native);
      legacyConnection.resolve(websocket);
      await Promise.all([
        assert.isRejected(nativeSend, GroupAdmissionSendError),
        assert.isRejected(legacySend, GroupAdmissionSendError),
      ]);
      sinon.assert.notCalled(native.sendSyncMessage);
      sinon.assert.notCalled(websocket.fetch);
    } finally {
      listener.onConnectionInterrupted(null);
    }
  });

  it('terminates queued sender-key repair after the distribution rotates', async () => {
    await admit('first-grant');
    const recipient = new ConversationModel({
      id: 'key-repair-peer',
      serviceId: peerAci,
      expireTimerVersion: 1,
      type: 'private',
      version: 2,
      profileSharing: true,
    });
    sandbox.stub(recipient, 'isUntrusted').returns(false);
    sandbox.stub(recipient, 'isBlocked').returns(false);
    sandbox
      .stub(recipient, 'queueJob')
      .callsFake(async (_name, callback) =>
        callback(new AbortController().signal)
      );
    sandbox.stub(group, 'getMembers').returns([recipient]);
    sandbox.stub(senderCertificateService, 'get').resolves();
    sandbox
      .stub(window.ConversationController, 'getOrCreate')
      .returns(recipient);
    getConversation.withArgs(groupId).returns(group);
    getConversation.withArgs(peerAci).returns(recipient);
    group.set({
      senderKeyInfo: {
        distributionId: 'original-key',
        createdAtDate: 100,
        memberDevices: [],
      },
    });
    const timestamp = Date.now();
    const started = explodePromise<void>();
    const connection = explodePromise<AuthenticatedChatConnection>();
    const native = sandbox.createStubInstance(AuthenticatedChatConnection);
    sandbox
      .stub(SocketManager.prototype, 'getAuthenticatedApi')
      .callsFake(() => {
        started.resolve();
        return connection.promise;
      });
    const messaging = sandbox.createStubInstance(MessageSender);
    messaging.sendSenderKeyDistributionMessage.callsFake(async (_, options) => {
      await sendUnsealedMessage(peerAci, [], timestamp, {
        ourAci: ownerAci,
        beforeRequest: options?.beforeSend,
      });
      return { dataMessage: undefined, editMessage: undefined };
    });
    const enqueue = () =>
      sendSenderKeyDistribution(
        recipient,
        {
          groupSendApproval: 'first-grant',
          isFinalAttempt: false,
          log,
          messaging,
          shouldContinue: true,
          timeRemaining: 1000,
          timestamp,
        },
        {
          type: 'SenderKeyDistribution',
          conversationId: recipient.id,
          groupId,
          distributionId: 'original-key',
          originalTimestamp: timestamp,
        }
      );
    const sending = enqueue();
    await Promise.race([
      started.promise,
      (async () => {
        await sending;
        throw new Error(
          'Sender-key repair did not reach the synthetic transport'
        );
      })(),
    ]);
    group.set({
      senderKeyInfo: {
        distributionId: 'new-key',
        createdAtDate: timestamp,
        memberDevices: [],
      },
    });
    connection.resolve(native);
    await sending;
    await enqueue();
    sinon.assert.calledOnce(messaging.sendSenderKeyDistributionMessage);
    sinon.assert.notCalled(native.sendMessage);
  });

  it('rechecks after acquiring the authenticated upload-form transport', async () => {
    await admit('first-grant');
    const chat = sandbox.createStubInstance(AuthenticatedChatConnection);
    chat.getUploadForm.resolves({
      cdn: 3,
      key: 'synthetic',
      headers: new Map(),
      signedUploadUrl: new URL('https://synthetic-upload.invalid/file'),
    });
    const connection = explodePromise<AuthenticatedChatConnection>();
    const getApi = sandbox
      .stub(SocketManager.prototype, 'getAuthenticatedApi')
      .resolves(chat);
    const beforeRequest = getGroupSendGuard(group, 'first-grant');
    const permitted = await getAttachmentUploadForm({
      uploadSize: 64,
      beforeRequest,
    });
    assert.equal(permitted.cdn, 3);
    sinon.assert.calledOnce(chat.getUploadForm);
    getApi.returns(connection.promise);
    const uploadForm = getAttachmentUploadForm({
      uploadSize: 64,
      beforeRequest,
    });
    await setAdmission({ kind: 'held' });
    connection.resolve(chat);
    await assert.isRejected(uploadForm, GroupAdmissionSendError);
    sinon.assert.calledOnce(chat.getUploadForm);
  });

  it('rechecks after acquiring the unauthenticated prekey transport', async () => {
    await admit('first-grant');
    const chat = sandbox.createStubInstance(UnauthenticatedChatConnection);
    const connection = explodePromise<UnauthenticatedChatConnection>();
    sandbox
      .stub(SocketManager.prototype, 'getUnauthenticatedApi')
      .returns(connection.promise);
    const beforeRequest = getGroupSendGuard(group, 'first-grant');
    const prekeys = getKeysForServiceIdUnauth(
      peerAci,
      'unrestricted',
      beforeRequest
    );
    await setAdmission({ kind: 'held' });
    connection.resolve(chat);
    await assert.isRejected(prekeys, GroupAdmissionSendError);
    sinon.assert.notCalled(chat.getPreKeys);
  });

  it('rejects held TUS and legacy CDN requests before fetch', async () => {
    await admit('first-grant');
    const beforeRequest = getGroupSendGuard(group, 'first-grant');
    const location = 'https://synthetic-upload.invalid/file';
    const uploadForm = {
      signedUploadLocation: location,
      cdn: 3,
      headers: {},
      key: 'synthetic',
    };
    const uploadFetch = createFetchForAttachmentUpload(
      uploadForm,
      beforeRequest
    );
    await setAdmission({ kind: 'held' });

    const body = Readable.from('synthetic encrypted bytes');
    await assert.isRejected(
      uploadFetch(location, { method: 'PATCH', body }),
      GroupAdmissionSendError
    );
    assert.isTrue(body.destroyed);

    const createBody = sandbox.stub();
    await assert.isRejected(
      putEncryptedAttachment(
        createBody,
        64,
        { ...uploadForm, cdn: 2 },
        beforeRequest
      ),
      GroupAdmissionSendError
    );
    sinon.assert.notCalled(createBody);
  });

  it('ends a queued send when a hold starts before a TUS resume PATCH', async () => {
    await admit('first-grant');
    const [ca, cert, key] = await Promise.all([
      readFile('packages/mock-server/certs/ca-cert.pem'),
      readFile('packages/mock-server/certs/full-cert.pem'),
      readFile('packages/mock-server/certs/key.pem'),
    ]);
    const methods: Array<string | undefined> = [];
    const cdn = createServer({ cert, key }, (request, response) => {
      methods.push(request.method);
      if (request.method === 'POST') {
        // Disconnect after accepting bytes so the real TUS implementation
        // checks the current offset and tries to resume.
        request.once('data', () => request.destroy());
        return;
      }
      if (request.method === 'HEAD') {
        drop(
          (async () => {
            try {
              await setAdmission({ kind: 'held' });
              response.writeHead(200, { 'Upload-Offset': '0' }).end();
            } catch (error) {
              response.destroy(error);
            }
          })()
        );
        return;
      }
      response.writeHead(500).end();
    });
    cdn.listen(0, '127.0.0.1');
    await once(cdn, 'listening');
    try {
      const address = cdn.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected the synthetic CDN loopback address');
      }
      const { port } = address;
      const connect = tls.connect.bind(tls);
      sandbox
        .stub(tls, 'connect')
        .callThrough()
        .withArgs(port)
        .callsFake(() =>
          connect(port, '127.0.0.1', { ca, servername: 'localhost' })
        );
      const chat = sandbox.createStubInstance(AuthenticatedChatConnection);
      chat.getUploadForm.resolves({
        cdn: 3,
        key: 'synthetic-tus-upload',
        headers: new Map(),
        signedUploadUrl: new URL(`https://127.0.0.1:${port}/upload`),
      });
      sandbox
        .stub(SocketManager.prototype, 'getAuthenticatedApi')
        .resolves(chat);

      const timestamp = Date.now();
      const { id: messageId } = generateMessageId(timestamp);
      const recipient = new ConversationModel({
        id: 'synthetic-tus-peer',
        serviceId: peerAci,
        type: 'private',
        version: 2,
        expireTimerVersion: 1,
      });
      sandbox.stub(recipient, 'isUntrusted').returns(false);
      sandbox.stub(recipient, 'isUnregistered').returns(false);
      sandbox.stub(recipient, 'isBlocked').returns(false);
      getConversation.withArgs(recipient.id).returns(recipient);
      sandbox
        .stub(group, 'getMemberConversationIds')
        .returns(new Set([recipient.id]));
      const encrypted = await writeNewAttachmentData(
        new Uint8Array(64).fill(5)
      );
      await window.MessageCache.saveMessage(
        {
          id: messageId,
          type: 'outgoing',
          sent_at: timestamp,
          timestamp,
          received_at: timestamp,
          conversationId: groupConversationId,
          attachments: [
            {
              ...encrypted,
              contentType: APPLICATION_OCTET_STREAM,
            },
          ],
          sendStateByConversationId: {
            [recipient.id]: { status: SendStatus.Pending },
          },
        },
        { forceSave: true }
      );
      const queueJob = sandbox.stub(group, 'queueJob');
      await sendNormalMessage(
        group,
        {
          beforeGroupSend: getGroupSendGuard(group, 'first-grant'),
          isFinalAttempt: false,
          log,
          messaging: sandbox.createStubInstance(MessageSender),
          shouldContinue: true,
          timeRemaining: 15000,
          timestamp,
        },
        {
          type: 'NormalMessage',
          conversationId: groupConversationId,
          messageId,
        }
      );
      sinon.assert.calledOnce(chat.getUploadForm);
      sinon.assert.notCalled(queueJob);
      assert.deepEqual(methods, ['POST', 'HEAD']);
      assert.strictEqual(
        window.MessageCache.getById(messageId)?.get(
          'sendStateByConversationId'
        )?.[recipient.id]?.status,
        SendStatus.Failed
      );
    } finally {
      cdn.closeAllConnections();
      cdn.close();
      await once(cdn, 'close');
    }
  });
});
