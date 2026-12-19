// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';
import { ContentHint } from '@signalapp/libsignal-client';

import { toBase64 } from '../../Bytes.std.ts';
import { conversationJobQueue } from '../../jobs/conversationJobQueue.preload.ts';
import { sendSavedProto } from '../../jobs/helpers/sendSavedProto.preload.ts';
import { createLogger } from '../../logging/log.std.ts';
import { ConversationModel } from '../../models/conversations.preload.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { senderCertificateService } from '../../services/senderCertificate.preload.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { GroupAdmissionSendError } from '../../textsecure/Errors.std.ts';
import OutgoingMessage from '../../textsecure/OutgoingMessage.preload.ts';
import {
  MessageSender,
  messageSender,
} from '../../textsecure/SendMessage.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { type Receipt, ReceiptType } from '../../types/Receipt.std.ts';
import type { GroupAdmissionRecord } from '../../util/groupAdmission.std.ts';
import { sendReceipts } from '../../util/sendReceipts.preload.ts';

describe('Group V2 admission receipts', () => {
  const ownerAci = generateAci();
  const senderAci = generateAci();
  const groupId = toBase64(new Uint8Array(32).fill(3));
  const log = createLogger('admissionReceiptsTest');
  const receipt = {
    messageId: 'message',
    conversationId: 'group',
    senderAci,
    timestamp: 45,
    groupAdmissionAt: 100,
  };
  let sandbox: sinon.SinonSandbox;
  let group: ConversationModel;
  let sender: ConversationModel;
  let senderBlocked: sinon.SinonStub;
  let sendDeliveryReceipt: sinon.SinonStub<
    Parameters<typeof messageSender.sendDeliveryReceipt>,
    ReturnType<typeof messageSender.sendDeliveryReceipt>
  >;

  function setAdmission(record: GroupAdmissionRecord) {
    return itemStorage.putGroupAdmission({
      ownerAci,
      mode: 'contacts',
      groups: { [groupId]: record },
    });
  }

  function admit(approvedAt: number) {
    return setAdmission({
      kind: 'admitted',
      approval: { revision: 5, joinedAtRevision: 3, approvedAt },
    });
  }

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    sandbox.stub(itemStorage.user, 'getAci').returns(ownerAci);
    group = new ConversationModel({
      id: receipt.conversationId,
      type: 'group',
      version: 2,
      groupVersion: 2,
      groupId,
      expireTimerVersion: 1,
      revision: 5,
      profileSharing: true,
      membersV2: [
        { aci: ownerAci, joinedAtVersion: 3, role: Proto.Member.Role.DEFAULT },
        { aci: senderAci, joinedAtVersion: 1, role: Proto.Member.Role.DEFAULT },
      ],
    });
    sender = new ConversationModel({
      id: 'sender',
      type: 'private',
      version: 2,
      expireTimerVersion: 1,
      serviceId: senderAci,
    });
    sandbox
      .stub(group, 'queueJob')
      .callsFake(async (_name, callback) =>
        callback(new AbortController().signal)
      );
    sandbox.stub(group, 'isBlocked').returns(false);
    senderBlocked = sandbox.stub(sender, 'isBlocked').returns(false);
    sandbox.stub(window.ConversationController, 'load').resolves();
    sandbox
      .stub(window.ConversationController, 'getOurConversation')
      .returns(undefined);
    sandbox
      .stub(window.ConversationController, 'lookupOrCreate')
      .returns(sender);
    const getConversation = sandbox.stub(window.ConversationController, 'get');
    getConversation.withArgs(group.id).returns(group);
    getConversation.withArgs(sender.id).returns(sender);
    sandbox.stub(sender, 'queueJob').callsFake(group.queueJob);
    sandbox.stub(senderCertificateService, 'get').resolves();
    sendDeliveryReceipt = sandbox
      .stub(messageSender, 'sendDeliveryReceipt')
      .resolves({
        dataMessage: undefined,
        editMessage: undefined,
      });
  });

  afterEach(async () => {
    sandbox.restore();
    await itemStorage.remove('groupAdmission');
  });

  it('refuses held or replayed receipts and rechecks after sender queue admission', async () => {
    const deliver = (item: typeof receipt) =>
      sendReceipts({ log, receipts: [item], type: ReceiptType.Delivery });
    await admit(100);
    await deliver(receipt);
    sinon.assert.calledOnce(sendDeliveryReceipt);
    const { options } = sendDeliveryReceipt.firstCall.args[0];
    assert.isDefined(options?.beforeSend);
    assert.doesNotThrow(options.beforeSend);
    senderBlocked.returns(true);
    assert.throws(options.beforeSend, GroupAdmissionSendError);
    senderBlocked.returns(false);

    await setAdmission({ kind: 'held' });
    await deliver(receipt);
    sinon.assert.calledOnce(sendDeliveryReceipt);
    assert.throws(options.beforeSend, GroupAdmissionSendError);

    const outgoing = new OutgoingMessage({
      callback: () => undefined,
      contentHint: ContentHint.Default,
      groupId: undefined,
      serviceIds: [senderAci],
      message: Proto.Content.decode(new Uint8Array()),
      options,
      timestamp: Date.now(),
      urgent: false,
    });
    await assert.isRejected(
      outgoing.transmitUnsealedMessage(senderAci, [], Date.now()),
      /does not authorize/
    );

    await admit(200);
    await deliver(receipt);
    sinon.assert.calledOnce(sendDeliveryReceipt);
    await deliver({ ...receipt, groupAdmissionAt: 200 });
    sinon.assert.calledTwice(sendDeliveryReceipt);
  });

  it('keeps sending unstamped receipts with the stock policy', async () => {
    await itemStorage.remove('groupAdmission');
    const stockReceipt: Receipt = { ...receipt };
    delete stockReceipt.groupAdmissionAt;
    await sendReceipts({
      log,
      receipts: [stockReceipt],
      type: ReceiptType.Delivery,
    });
    sinon.assert.calledOnce(sendDeliveryReceipt);
    const { options } = sendDeliveryReceipt.firstCall.args[0];
    assert.isDefined(options?.beforeSend);
    assert.doesNotThrow(options.beforeSend);
  });

  it('binds reads from accepted requests to both the current setting and admission', async () => {
    await admit(100);
    const key = 'read-receipt-setting';
    const previous = itemStorage.get(key);
    const add = sandbox.stub(conversationJobQueue, 'add').resolves();
    const older = sandbox.stub(DataReader, 'getOlderMessagesByConversation');
    older.onFirstCall().resolves([
      {
        id: receipt.messageId,
        conversationId: group.id,
        type: 'incoming',
        sourceServiceId: senderAci,
        sent_at: 45,
        received_at: 45,
        timestamp: 45,
      },
    ]);
    older.onSecondCall().resolves([]);
    try {
      await itemStorage.put(key, true);
      await group.handleReadAndDownloadAttachments({ isLocalAction: true });
      sinon.assert.calledOnce(add);
      assert.deepInclude(add.firstCall.args[0], {
        receiptsType: ReceiptType.Read,
        readReceiptSendToken: itemStorage.getReadReceiptSendToken(),
      });
      sinon.assert.calledWithMatch(add, {
        receipts: [sinon.match({ groupAdmissionAt: 100 })],
      });
    } finally {
      if (previous == null) {
        await itemStorage.remove(key);
      } else {
        await itemStorage.put(key, previous);
      }
    }
  });

  it('holds read and viewed receipts while keeping their admitted path', async () => {
    const key = 'read-receipt-setting';
    const previous = itemStorage.get(key);
    await itemStorage.put(key, true);
    const success = { dataMessage: undefined, editMessage: undefined };
    const read = sandbox
      .stub(messageSender, 'sendReadReceipt')
      .resolves(success);
    const viewed = sandbox
      .stub(messageSender, 'sendViewedReceipt')
      .resolves(success);
    const send = async () => {
      await sendReceipts({
        log,
        receipts: [receipt],
        type: ReceiptType.Read,
        readReceiptSendToken: itemStorage.getReadReceiptSendToken(),
      });
      await sendReceipts({
        log,
        receipts: [receipt],
        type: ReceiptType.Viewed,
      });
    };

    try {
      await setAdmission({ kind: 'held' });
      await send();
      sinon.assert.notCalled(read);
      sinon.assert.notCalled(viewed);
      await admit(100);
      for (const readReceiptSendToken of [undefined, '0:0', '1:custom']) {
        // oxlint-disable-next-line no-await-in-loop
        await sendReceipts({
          log,
          receipts: [receipt],
          type: ReceiptType.Read,
          readReceiptSendToken,
        });
      }
      sinon.assert.notCalled(read);
      await send();
      sinon.assert.calledOnce(read);
      sinon.assert.calledOnce(viewed);
    } finally {
      if (previous == null) {
        await itemStorage.remove(key);
      } else {
        await itemStorage.put(key, previous);
      }
    }
  });

  it('applies local opt-in to chat views without suppressing story views', async () => {
    await admit(100);
    sandbox
      .stub(itemStorage, 'get')
      .callThrough()
      .withArgs('read-receipt-setting')
      .returns(true);
    sandbox
      .stub(itemStorage, 'getChatSetting')
      .withArgs('read-receipt-setting')
      .returns(false);
    const viewed = sandbox.stub(messageSender, 'sendViewedReceipt').resolves({
      dataMessage: undefined,
      editMessage: undefined,
    });
    await sendReceipts({
      log,
      receipts: [receipt, { ...receipt, timestamp: 46, isStory: true }],
      type: ReceiptType.Viewed,
    });
    sinon.assert.calledOnce(viewed);
    assert.deepEqual(viewed.firstCall.args[0].timestamps, [46]);
  });

  it('only replays a saved receipt with verified direct origin when policy is enabled', async () => {
    const messaging = sandbox.createStubInstance(MessageSender);
    messaging.sendMessageProtoAndWait.resolves({
      dataMessage: undefined,
      editMessage: undefined,
    });
    const proto = Proto.Content.encode({
      ...Proto.Content.decode(new Uint8Array()),
      content: {
        receiptMessage: {
          type: Proto.ReceiptMessage.Type.DELIVERY,
          timestamp: [46n, 47n],
        },
      },
    });
    const sentAt = Date.now() - 1000;
    const sourceMessages = [
      { id: 'receipt-source-1', conversationId: sender.id },
      { id: 'receipt-source-2', conversationId: receipt.conversationId },
      { id: 'receipt-source-3', conversationId: sender.id },
    ];
    await Promise.all(
      sourceMessages.map(source =>
        window.MessageCache.saveMessage(
          {
            ...source,
            type: 'incoming',
            timestamp: 46,
            sent_at: 46,
            received_at: 46,
          },
          { forceSave: true }
        )
      )
    );

    const saveReceipt = (timestamp: number, messageIds: Array<string>) =>
      DataWriter.insertSentProto(
        {
          contentHint: ContentHint.Default,
          proto,
          timestamp,
          urgent: false,
          hasPniSignatureMessage: false,
        },
        { messageIds, recipients: { [senderAci]: [1] } }
      );
    const replay = (timestamp: number) =>
      sendSavedProto(
        sender,
        {
          isFinalAttempt: true,
          messaging,
          shouldContinue: true,
          timestamp: timestamp + 1,
          timeRemaining: 1000,
          log,
        },
        {
          type: 'SavedProto',
          conversationId: sender.id,
          contentHint: ContentHint.Default,
          protoBase64: toBase64(proto),
          story: false,
          timestamp,
          urgent: false,
        }
      );

    try {
      await admit(100);
      await saveReceipt(sentAt, ['receipt-source-1', 'receipt-source-2']);
      await replay(sentAt);
      sinon.assert.notCalled(messaging.sendMessageProtoAndWait);

      await saveReceipt(sentAt + 1, ['receipt-source-1', 'receipt-source-3']);
      await replay(sentAt + 1);
      sinon.assert.calledOnce(messaging.sendMessageProtoAndWait);

      await replay(sentAt + 2);
      sinon.assert.calledOnce(messaging.sendMessageProtoAndWait);
      await itemStorage.remove('groupAdmission');
      await replay(sentAt + 2);
      sinon.assert.calledTwice(messaging.sendMessageProtoAndWait);
    } finally {
      await Promise.all(
        sourceMessages.map(async ({ id }) => {
          await DataWriter.deleteSentProtoByMessageId(id);
          await DataWriter._removeMessage(id);
        })
      );
    }
  });
});
