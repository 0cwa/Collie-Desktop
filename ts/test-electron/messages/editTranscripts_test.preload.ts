// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import * as sinon from 'sinon';
import { v7 as generateUuid } from 'uuid';

import {
  ReceivedTimestampMs,
  SentTimestampMs,
  ServerTimestampMs,
} from '@signalapp/types';

import { handleDataMessage } from '../../messages/handleDataMessage.preload.ts';
import { MessageCache } from '../../services/MessageCache.preload.ts';
import type { ProcessedDataMessage } from '../../textsecure/Types.d.ts';
import { DurationInSeconds } from '../../util/durations/duration-in-seconds.std.ts';
import { SignalService } from '../../protobuf/index.std.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { forMessage, onEdit } from '../../messageModifiers/Edits.preload.ts';
import { onReceipt } from '../../messageModifiers/MessageReceipts.preload.ts';
import { runSendAttempt } from '../../messages/cancelSend.std.ts';
import {
  cancelSend,
  revisionQueues,
} from '../../messages/cancelSend.preload.ts';
import { sendEditedMessage } from '../../util/sendEditedMessage.preload.ts';
import { SendStatus } from '../../messages/MessageSendState.std.ts';
import { MessageModel } from '../../models/messages.dom.ts';
import { generateGroupId } from '../../test-helpers/getDefaultConversation.std.ts';
import { DAY } from '../../util/durations/index.std.ts';
import { handleEditMessage } from '../../util/handleEditMessage.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { AttachmentDownloadManager } from '../../jobs/AttachmentDownloadManager.preload.ts';
import { LONG_MESSAGE } from '../../types/MIME.std.ts';
import type { ConversationModel } from '../../models/conversations.preload.ts';
import type { MessageAttributesType } from '../../model-types.std.ts';

describe('edit transcripts', () => {
  let contact: ConversationModel;

  beforeEach(async () => {
    await DataWriter.removeAll();
    window.ConversationController.reset();
    MessageCache.install();
    await itemStorage.user.setAciAndDeviceId(generateAci(), 1);
    await window.ConversationController.load();

    contact = window.ConversationController.getOrCreate(
      generateAci(),
      'private'
    );
  });

  afterEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
    window.ConversationController.reset();
  });

  async function setupEdits(direct = false, a = Date.now() - 3 * DAY) {
    const ourAci = itemStorage.user.getCheckedAci();
    const self = await window.ConversationController.getOrCreateAndWait(
      ourAci,
      'private'
    );
    const conversation = direct
      ? contact
      : await window.ConversationController.getOrCreateAndWait(
          generateGroupId(),
          'group',
          { groupVersion: 2 }
        );
    const b = a + 1;
    const c = a + 2;
    function transcript(
      timestamp: number,
      body: string,
      includeContact = true
    ): MessageAttributesType {
      const sent = { status: SendStatus.Sent, updatedAt: timestamp };
      return {
        id: generateUuid(),
        received_at: timestamp,
        received_at_ms: timestamp,
        type: 'outgoing',
        conversationId: conversation.id,
        sourceServiceId: ourAci,
        sourceDevice: 2,
        timestamp,
        sent_at: timestamp,
        serverTimestamp: timestamp,
        unidentifiedDeliveries: [],
        body,
        sendStateByConversationId: {
          [self.id]: sent,
          ...(includeContact && { [contact.id]: sent }),
        },
      };
    }

    const model = window.MessageCache.register(
      new MessageModel(transcript(a, 'A'))
    );
    await window.MessageCache.saveMessage(model.attributes, {
      forceSave: true,
    });
    const sender = {
      conversationId: conversation.id,
      fromId: self.id,
      fromDevice: 2,
    };
    const receive = (message: MessageAttributesType) =>
      handleEditMessage(model.attributes, { ...sender, message });
    const load = () => DataReader.getMessageById(model.id);
    return {
      a,
      b,
      c,
      conversation,
      sender,
      transcript,
      receive,
      load,
      self,
      peer: contact,
      model,
    };
  }

  function stubSql() {
    const channels = { ...window.IPC.sqlChannels };
    const originalInvoke = channels.ipcInvoke;
    const invoke = sinon.stub(channels, 'ipcInvoke').callThrough();
    const sql = sinon.stub(window.IPC, 'sqlChannels').value(channels);
    return { originalInvoke, invoke, sql };
  }

  function receiveReceipt(
    sentAt: number,
    type: 'Delivery' | 'Read' = 'Delivery'
  ): Promise<void> {
    return onReceipt({
      envelopeId: generateUuid(),
      syncTaskId: generateUuid(),
      receiptSync: {
        messageSentAt: sentAt,
        receiptTimestamp: sentAt + (type === 'Read' ? 20 : 10),
        sourceConversationId: contact.id,
        sourceDevice: 1,
        sourceServiceId: contact.getCheckedAci('delivery receipt'),
        type,
        wasSentEncrypted: true,
      },
    });
  }

  it('preserves a receipt for A received during preparation of B', async () => {
    const { a, b, transcript, receive, load, peer } = await setupEdits();
    const { invoke, originalInvoke, sql } = stubSql();
    let edit: Promise<void> | undefined;
    try {
      // Start schema preparation as the receipt lookup for A returns.
      invoke
        .withArgs('read', 'getMessagesBySentAt')
        .onFirstCall()
        .callsFake(async (...args) => {
          const rows = await originalInvoke(...args);
          edit = receive(transcript(b, 'B'));
          return rows;
        });
      await receiveReceipt(a);
      assert.isDefined(edit);
      await edit;
      sinon.assert.calledOnce(invoke.withArgs('write', 'removeSyncTaskById'));
    } finally {
      sql.restore();
    }

    const saved = await load();
    assert.strictEqual(
      saved?.editHistory?.[1]?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Delivered
    );
    assert.strictEqual(
      saved?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Sent
    );
  });

  for (const stamp of ['A', 'B']) {
    it(`only credits visible delivery to B with B's sender stamp (saved ${stamp})`, async () => {
      const { b, transcript, receive, load, model, peer } = await setupEdits();
      const original = model.get('sendStateByConversationId');
      await receive(transcript(b, 'B'));
      const delivered = { status: SendStatus.Delivered, updatedAt: b + 10 };
      // With A's stamp the draft saved this same record for an A delivery
      // during B's schema upgrade and a B delivery before B was indexed.
      const visible =
        stamp === 'A' ? original : model.get('sendStateByConversationId');
      model.set({
        sendStateByConversationId: {
          ...visible,
          [peer.id]: delivered,
        },
      });
      await window.MessageCache.saveMessage(model);
      await receive(transcript(b, 'retry'));
      const saved = await load();
      const expected =
        stamp === 'B' ? delivered : { status: SendStatus.Sent, updatedAt: b };
      assert.deepEqual(saved?.sendStateByConversationId?.[peer.id], expected);
      assert.deepEqual(
        saved?.editHistory?.[0]?.sendStateByConversationId?.[peer.id],
        expected
      );
      assert.strictEqual(
        saved?.editHistory?.[1]?.sendStateByConversationId?.[peer.id]?.status,
        SendStatus.Sent
      );
    });
  }

  for (const duplicate of [true, false]) {
    it(`keeps A's delivery off B when ${duplicate ? 'retrying B' : 'receiving C'} on a legacy message`, async () => {
      const { a, b, c, transcript, receive, load, model, peer, sender } =
        await setupEdits();
      // The receipt arrives after B's timestamp but before its transcript.
      await receiveReceipt(a);
      const original = model.get('sendStateByConversationId');
      assert.strictEqual(original?.[peer.id]?.status, SendStatus.Delivered);
      await receive(transcript(b, 'B'));
      // Older clients left A's recipients on the visible message.
      model.set({ sendStateByConversationId: original });
      await window.MessageCache.saveMessage(model);
      window.MessageCache.unregister(model.id);
      const legacy = await load();
      assert.isDefined(legacy);

      await handleEditMessage(legacy, {
        ...sender,
        message: duplicate ? transcript(b, 'retry') : transcript(c, 'C'),
      });
      const saved = await load();
      assert.strictEqual(
        saved?.sendStateByConversationId?.[peer.id]?.status,
        SendStatus.Sent
      );
      assert.deepEqual(
        saved?.editHistory?.map(
          edit => edit.sendStateByConversationId?.[peer.id]?.status
        ),
        duplicate
          ? [SendStatus.Sent, SendStatus.Delivered]
          : [SendStatus.Sent, SendStatus.Sent, SendStatus.Delivered]
      );
    });
  }

  it('keeps a legacy delivery on A after A is marked read', async () => {
    const { a, b, transcript, receive, model, load, peer } = await setupEdits();
    await receiveReceipt(a);
    const original = model.get('sendStateByConversationId');
    await receive(transcript(b, 'B'));
    model.set({ sendStateByConversationId: original });
    await window.MessageCache.saveMessage(model);
    const settings = sinon.stub(itemStorage, 'getChatSetting').callThrough();
    try {
      settings.withArgs('read-receipt-setting').returns(true);
      await receiveReceipt(a, 'Read');
    } finally {
      settings.restore();
    }
    await receive(transcript(b, 'retry'));
    const saved = await load();
    assert.deepEqual(
      saved?.editHistory?.map(
        edit => edit.sendStateByConversationId?.[peer.id]?.status
      ),
      [SendStatus.Sent, SendStatus.Read]
    );
    assert.strictEqual(
      saved?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Sent
    );
  });

  it('retains the visible delivery for B when a receipt acknowledges A and B', async () => {
    const { a, b, transcript, receive, model, load, peer } = await setupEdits();
    await receiveReceipt(a);
    const delivered = model.get('sendStateByConversationId')?.[peer.id];
    assert.isDefined(delivered);
    assert.strictEqual(delivered.status, SendStatus.Delivered);
    await receive(transcript(b, 'B'));
    // The visible state belongs to B, but both deliveries share an updatedAt.
    model.set({
      sendStateByConversationId: {
        ...model.get('sendStateByConversationId'),
        [peer.id]: delivered,
      },
    });
    await window.MessageCache.saveMessage(model);
    await receive(transcript(b, 'retry'));
    const saved = await load();
    assert.deepEqual(saved?.sendStateByConversationId?.[peer.id], delivered);
    assert.deepEqual(
      saved?.editHistory?.map(
        edit => edit.sendStateByConversationId?.[peer.id]
      ),
      [delivered, delivered]
    );
  });

  it('retains the direct peer after rolling back a failed edit', async () => {
    const { b, c, transcript, receive, model, peer } = await setupEdits(true);
    await receive(transcript(b, 'B', false));
    const previous = model.get('sendStateByConversationId')?.[peer.id];
    assert.isDefined(previous);
    const { invoke, sql } = stubSql();
    try {
      invoke
        .withArgs('write', 'saveEditedMessage')
        .rejects(new Error('edit write failed'));
      await assert.isRejected(receive(transcript(c, 'C')), 'edit write failed');
    } finally {
      sql.restore();
    }
    assert.strictEqual(model.get('body'), 'B');
    assert.deepEqual(
      model.get('editHistory')?.[0]?.sendStateByConversationId?.[peer.id],
      previous
    );
    assert.deepEqual(
      model.get('sendStateByConversationId')?.[peer.id],
      previous
    );
  });

  it('keeps an early delivery receipt for B through a duplicate transcript', async () => {
    const { b, transcript, receive, load } = await setupEdits();
    await receiveReceipt(b);
    await receive(transcript(b, 'B'));
    const first = await load();
    await receive(transcript(b, 'B'));
    const duplicate = await load();
    const delivered = { status: SendStatus.Delivered, updatedAt: b + 10 };
    const expected = {
      current: delivered,
      edit: delivered,
      original: SendStatus.Sent,
    };
    assert.deepEqual(
      [first, duplicate].map(saved => ({
        current: saved?.sendStateByConversationId?.[contact.id],
        edit: saved?.editHistory?.[0]?.sendStateByConversationId?.[contact.id],
        original:
          saved?.editHistory?.[1]?.sendStateByConversationId?.[contact.id]
            ?.status,
      })),
      [expected, expected]
    );
  });

  it('replays a group receipt when a later transcript adds its recipient', async () => {
    const { b, c, transcript, receive, load, peer } = await setupEdits();
    await receiveReceipt(b);
    await receive(transcript(b, 'B', false));
    await receive(transcript(c, 'C'));
    await receive(transcript(b, 'B'));
    const saved = await load();
    assert.strictEqual(
      saved?.editHistory?.[1]?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Delivered
    );
    assert.strictEqual(
      saved?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Sent
    );
  });

  it('keeps the direct peer fallback when an edit omits its recipient', async () => {
    const { b, transcript, receive, load, peer } = await setupEdits(true);
    await receiveReceipt(b);
    await receive(transcript(b, 'B', false));
    const saved = await load();
    assert.strictEqual(
      saved?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Delivered
    );
  });

  async function setupPendingEdit() {
    const edits = await setupEdits();
    const { b, model, peer, transcript, receive } = edits;
    const pending = { status: SendStatus.Pending, updatedAt: b };
    await receive({
      ...transcript(b, 'B'),
      sendStateByConversationId: { [peer.id]: pending },
    });
    model.set({
      localSends: { [b]: { jobId: generateUuid(), phase: 'queued' } },
    });
    await window.MessageCache.saveMessage(model);
    return edits;
  }

  it('can cancel B before transport when a linked edit queues behind the send', async () => {
    const { a, b, c, conversation, model, transcript, sender, load } =
      await setupPendingEdit();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const transport = sinon.spy();
    const send = runSendAttempt(model.attributes, b, attempt =>
      conversation.queueJob('send B', async () => {
        attempt.cancellation.signal.addEventListener(
          'abort',
          () => resume.resolve(),
          { once: true }
        );
        started.resolve();
        await resume.promise;
        if (!attempt.stopped) {
          attempt.onRequest();
          transport();
        }
      })
    );
    await started.promise;
    const confirmed = Promise.withResolvers<void>();
    await onEdit({
      ...sender,
      message: transcript(c, 'C'),
      targetSentTimestamp: a,
      envelopeId: generateUuid(),
      removeFromMessageReceiverCache: () => confirmed.resolve(),
    });
    const cancel = cancelSend(model.id, b);
    const timer = setTimeout(resume.resolve, 1000);
    try {
      await send;
      const result = await cancel;
      await confirmed.promise;
      sinon.assert.notCalled(transport);
      assert.strictEqual(result, 'canceled');
      assert.deepEqual(
        (await load())?.editHistory?.map(edit => edit.body),
        ['C', 'A']
      );
    } finally {
      clearTimeout(timer);
    }
  });

  for (const canceledTarget of [false, true]) {
    it(`lets queued transport settle cancellation before checking a ${canceledTarget ? 'canceled' : 'retained'} edit target`, async () => {
      const { a, b, c, conversation, model, transcript, sender, load } =
        await setupPendingEdit();
      const stopped = Promise.withResolvers<void>();
      const startTransport = Promise.withResolvers<void>();
      const unblock = Promise.withResolvers<void>();
      const transport = sinon.spy(async () => undefined);
      const send = runSendAttempt(model.attributes, b, async attempt => {
        attempt.cancellation.signal.addEventListener(
          'abort',
          () => stopped.resolve(),
          { once: true }
        );
        await startTransport.promise;
        await Promise.race([
          conversation.queueJob('finish transport', transport),
          unblock.promise,
        ]);
      });
      const cancel = cancelSend(model.id, b);
      await stopped.promise;
      const confirmed = sinon.spy();
      await onEdit({
        ...sender,
        message: transcript(c, 'C'),
        targetSentTimestamp: canceledTarget ? b : a,
        envelopeId: generateUuid(),
        removeFromMessageReceiverCache: confirmed,
      });
      // A canceled target is never confirmed. Observe the actual recheck
      // before asserting that the edit left the message untouched.
      const rechecked = Promise.withResolvers<void>();
      const { invoke, originalInvoke, sql } = stubSql();
      invoke
        .withArgs('read', 'getMessagesBySentAt')
        .callsFake(async (...args) => {
          const rows = await originalInvoke(...args);
          rechecked.resolve();
          return rows;
        });
      startTransport.resolve();
      const timer = setTimeout(unblock.resolve, 1000);
      try {
        await send;
        sinon.assert.calledOnce(transport);
        assert.strictEqual(await cancel, 'canceled');
        await rechecked.promise;
        await conversation.queueJob(
          'wait for transcript',
          async () => undefined
        );
      } finally {
        clearTimeout(timer);
        sql.restore();
      }
      const saved = await load();
      assert.strictEqual(saved?.body, canceledTarget ? 'A' : 'C');
      if (canceledTarget) {
        sinon.assert.notCalled(confirmed);
      } else {
        sinon.assert.calledOnce(confirmed);
      }
    });
  }

  async function delayFirstLookup(
    earlier: () => Promise<void>,
    later: () => Promise<void>
  ) {
    const resume = Promise.withResolvers<void>();
    const cache = window.MessageCache;
    const find = cache.findBySentAt.bind(cache);
    const lookup = sinon.stub(cache, 'findBySentAt').callThrough();
    lookup.onFirstCall().callsFake(async (...args) => {
      await resume.promise;
      return find(...args);
    });
    const first = earlier();
    try {
      await later();
    } finally {
      lookup.restore();
      resume.resolve();
      await first;
    }
  }

  for (const target of ['A', 'B']) {
    for (const delay of ['lookup', 'revision']) {
      for (const failFirst of [false, true]) {
        it(`applies C before D targeting ${target} after a delayed ${delay}${failFirst ? ' and a failed write' : ''}`, async () => {
          const {
            a,
            b,
            c,
            model,
            conversation,
            sender,
            transcript,
            load,
            receive,
          } = await setupEdits();
          await receive(transcript(b, 'B'));
          const order: Array<string> = [];
          const queue = (timestamp: number, body: string) =>
            onEdit({
              ...sender,
              message: transcript(timestamp, body),
              targetSentTimestamp: body === 'D' && target === 'B' ? b : a,
              envelopeId: generateUuid(),
              removeFromMessageReceiverCache: () => {
                order.push(body);
              },
            });

          const { invoke, sql } = stubSql();
          const saves = invoke.withArgs('write', 'saveEditedMessage');
          try {
            if (failFirst) {
              saves.onFirstCall().rejects(new Error('C write failed'));
            }
            if (delay === 'lookup') {
              await delayFirstLookup(
                () => queue(c, 'C'),
                async () => {
                  await queue(c + 1, 'D');
                  await conversation.queueJob(
                    'wait for D',
                    async () => undefined
                  );
                }
              );
            } else {
              const releaseRevision = Promise.withResolvers<void>();
              const revisions = revisionQueues.get(model.id);
              const revision = revisions.add(() => releaseRevision.promise);
              await queue(c, 'C');
              // Let D enter the conversation queue before the revision releases C.
              const entered = Promise.withResolvers<void>();
              const resume = Promise.withResolvers<void>();
              const busy = conversation.queueJob('wait for D', async () => {
                entered.resolve();
                await resume.promise;
              });
              try {
                await entered.promise;
                await queue(c + 1, 'D');
              } finally {
                releaseRevision.resolve();
                await revision;
                await revisions.onIdle();
                resume.resolve();
                await busy;
              }
            }
            await conversation.queueJob(
              'wait for both edit jobs',
              async () => undefined
            );
          } finally {
            sql.restore();
          }
          assert.deepEqual(
            saves.getCalls().map(({ args }) => {
              const [message] = args[2] as [MessageAttributesType];
              return message.body;
            }),
            failFirst ? ['C', 'C', 'D'] : ['C', 'D']
          );
          assert.deepEqual(order, ['C', 'D']);
          const saved = await load();
          assert.strictEqual(saved?.body, 'D');
          assert.deepEqual(
            saved?.editHistory?.map(edit => edit.body),
            ['D', 'C', 'B', 'A']
          );
        });
      }
    }
  }

  for (const failAt of [undefined, 'C', 'D', 'E']) {
    it(`replays E targeting C after D targeting B${failAt ? ` when ${failAt} fails once` : ''}`, async () => {
      const { a, b, c, conversation, sender, transcript, receive, load } =
        await setupEdits();
      await receive(transcript(b, 'B'));
      const confirmed: Array<string> = [];
      const queue = (
        timestamp: number,
        body: string,
        targetSentTimestamp: number
      ) =>
        onEdit({
          ...sender,
          message: transcript(timestamp, body),
          targetSentTimestamp,
          envelopeId: generateUuid(),
          removeFromMessageReceiverCache: () => confirmed.push(body),
        });

      const { invoke, sql } = stubSql();
      const saves = invoke.withArgs('write', 'saveEditedMessage');
      const order = ['C', 'D', 'E'];
      const beforeRetry = failAt
        ? order.slice(0, order.indexOf(failAt))
        : order;
      if (failAt) {
        saves
          .onCall(beforeRetry.length)
          .rejects(new Error('edit write failed'));
      }
      try {
        await delayFirstLookup(
          () => queue(c, 'C', a),
          async () => {
            // D reaches the queue first. E has no target until C is saved.
            await conversation.queueJob('hold D', async () => {
              await queue(c + 1, 'D', b);
              await queue(c + 2, 'E', c);
            });
            await conversation.queueJob('wait for D', async () => undefined);
            assert.deepEqual(confirmed, beforeRetry);
          }
        );
        await conversation.queueJob('wait for C', async () => undefined);
      } finally {
        sql.restore();
      }
      assert.deepEqual(
        saves.getCalls().map(({ args }) => {
          const [message] = args[2] as [MessageAttributesType];
          return message.body;
        }),
        order.flatMap(body => (body === failAt ? [body, body] : [body]))
      );
      assert.deepEqual(confirmed, order);
      const saved = await load();
      assert.strictEqual(saved?.body, 'E');
      assert.deepEqual(
        saved?.editHistory?.map(edit => edit.body),
        ['E', 'D', 'C', 'B', 'A']
      );
    });
  }

  it('keeps all recipients when a full C and smaller retry arrive before B', async () => {
    const { b, c, sender, transcript, receive, load } = await setupEdits();
    const queue = (message: MessageAttributesType) =>
      onEdit({
        ...sender,
        message,
        targetSentTimestamp: b,
        envelopeId: generateUuid(),
        removeFromMessageReceiverCache: () => undefined,
      });
    const full = transcript(c, 'C');
    await queue(full);
    await queue(transcript(c, 'C', false));
    await receive(transcript(b, 'B'));

    const saved = await load();
    assert.deepEqual(
      saved?.editHistory?.map(edit => edit.body),
      ['C', 'B', 'A']
    );
    assert.deepEqual(
      saved?.sendStateByConversationId,
      full.sendStateByConversationId
    );
    assert.deepEqual(
      saved?.editHistory?.[0]?.sendStateByConversationId,
      full.sendStateByConversationId
    );
  });

  it('retries failed and unattempted edits after a queued transcript fails to save', async () => {
    const { b, c, conversation, sender, transcript, receive, load } =
      await setupEdits();
    const envelope = (message: MessageAttributesType) => ({
      ...sender,
      message,
      targetSentTimestamp: b,
      envelopeId: generateUuid(),
      removeFromMessageReceiverCache: sinon.spy(),
    });
    const full = envelope(transcript(c, 'C'));
    const retry = envelope(transcript(c, 'C', false));
    await onEdit(full);
    await onEdit(retry);

    // Let B commit, then reject the first C write at the SQL boundary.
    const { invoke, sql } = stubSql();
    try {
      const saves = invoke.withArgs('write', 'saveEditedMessage');
      saves.onSecondCall().rejects(new Error('edit write failed'));
      await assert.isRejected(receive(transcript(b, 'B')), 'edit write failed');
      sinon.assert.calledTwice(saves);
    } finally {
      sql.restore();
    }

    const savedB = await load();
    assert.isDefined(savedB);
    assert.strictEqual(savedB.body, 'B');
    assert.deepEqual(
      [full, retry].map(edit => edit.removeFromMessageReceiverCache.callCount),
      [0, 0]
    );
    assert.deepEqual(forMessage(savedB), [full, retry]);

    // The receiver redelivers unconfirmed envelopes with the same IDs.
    await onEdit({ ...full });
    await onEdit({ ...retry });
    await conversation.queueJob('wait for both retries', async () => undefined);
    sinon.assert.calledOnce(full.removeFromMessageReceiverCache);
    sinon.assert.calledOnce(retry.removeFromMessageReceiverCache);
    assert.isEmpty(forMessage(savedB));
    const [savedC] = await DataReader.getMessagesBySentAt(c);
    assert.strictEqual(savedC?.id, savedB.id);
    assert.deepEqual(
      savedC?.editHistory?.map(edit => edit.body),
      ['C', 'B', 'A']
    );
    assert.deepEqual(
      savedC?.sendStateByConversationId,
      full.message.sendStateByConversationId
    );
  });

  it('retries attachment preparation before confirming or indexing an edit', async () => {
    const { a, b, model, sender, transcript, load } = await setupEdits();
    const envelope = {
      ...sender,
      message: {
        ...transcript(b, 'B'),
        bodyAttachment: { contentType: LONG_MESSAGE, size: 8192 },
      },
      targetSentTimestamp: a,
      envelopeId: generateUuid(),
      removeFromMessageReceiverCache: sinon.spy(),
    };
    const addJob = sinon.stub(AttachmentDownloadManager, 'addJob');
    addJob.onFirstCall().rejects(new Error('attachment queue unavailable'));
    addJob.onSecondCall().resolves(envelope.message.bodyAttachment);
    try {
      await onEdit(envelope);
      await revisionQueues.get(model.id).onIdle();
      sinon.assert.calledOnce(addJob);
      sinon.assert.notCalled(envelope.removeFromMessageReceiverCache);
      const original = await load();
      assert.isDefined(original);
      assert.strictEqual(original.body, 'A');
      assert.strictEqual(
        window.MessageCache.getById(original.id)?.get('body'),
        'A'
      );
      assert.isEmpty(await DataReader.getMessagesBySentAt(b));

      await onEdit({ ...envelope });
      await revisionQueues.get(model.id).onIdle();
      sinon.assert.calledOnce(envelope.removeFromMessageReceiverCache);
      const [saved] = await DataReader.getMessagesBySentAt(b);
      assert.strictEqual(saved?.body, 'B');
      assert.deepEqual(
        saved?.editHistory?.map(edit => edit.body),
        ['B', 'A']
      );
      sinon.assert.calledTwice(addJob);
    } finally {
      addJob.restore();
    }
  });

  it('confirms a receipt only once when it races the post-edit lookup', async () => {
    const { b, transcript, receive, load, peer } = await setupEdits();
    const { invoke, originalInvoke, sql } = stubSql();
    const saving = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let receipt: Promise<void> | undefined;
    try {
      invoke
        .withArgs('write', 'saveEditedMessage')
        .callsFake(async (...args) => {
          await originalInvoke(...args);
          receipt = receiveReceipt(b);
          await saving.promise;
        });
      invoke
        .withArgs('write', 'saveMessage')
        .onFirstCall()
        .callsFake(async (...args) => {
          saving.resolve();
          await resume.promise;
          return originalInvoke(...args);
        });
      await receive(transcript(b, 'B'));
      sinon.assert.notCalled(invoke.withArgs('write', 'removeSyncTaskById'));
      resume.resolve();
      await receipt;
      sinon.assert.calledOnce(invoke.withArgs('write', 'removeSyncTaskById'));
      const saved = await load();
      assert.strictEqual(
        saved?.editHistory?.[0]?.sendStateByConversationId?.[peer.id]?.status,
        SendStatus.Delivered
      );
    } finally {
      resume.resolve();
      await receipt;
      sql.restore();
    }
  });

  it('keeps a B receipt that arrives during a failed C write and retry', async () => {
    const { b, c, transcript, receive, load, peer } = await setupEdits();
    await receive(transcript(b, 'B'));
    const { invoke, sql } = stubSql();
    try {
      invoke.withArgs('write', 'saveEditedMessage').callsFake(async () => {
        await receiveReceipt(b);
        throw new Error('edit write failed');
      });
      await assert.isRejected(receive(transcript(c, 'C')), 'edit write failed');
    } finally {
      sql.restore();
    }

    const rolledBack = await load();
    assert.strictEqual(rolledBack?.body, 'B');
    assert.strictEqual(
      rolledBack?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Delivered
    );
    assert.isEmpty(await DataReader.getMessagesBySentAt(c));
    await receive(transcript(c, 'C'));
    const saved = await load();
    assert.deepEqual(
      saved?.editHistory?.map(edit => edit.body),
      ['C', 'B', 'A']
    );
    assert.strictEqual(
      saved?.editHistory?.[1]?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Delivered
    );
    assert.strictEqual(
      saved?.sendStateByConversationId?.[peer.id]?.status,
      SendStatus.Sent
    );
    assert.strictEqual(
      (await DataReader.getMessagesBySentAt(c))[0]?.id,
      saved?.id
    );
  });

  it('serializes a local edit with a linked edit before confirming the transcript', async () => {
    const { a, b, conversation, sender, transcript, model, load } =
      await setupEdits(true, Date.now() - 60_000);
    const { originalInvoke, invoke, sql } = stubSql();
    const confirmed = sinon.spy(() =>
      model.get('editHistory')?.map(edit => edit.body)
    );
    let local: Promise<void> | undefined;
    try {
      invoke
        .withArgs('write', 'saveEditedMessage')
        .onFirstCall()
        .callsFake(async (...args) => {
          await originalInvoke(...args);
          local = sendEditedMessage(conversation.id, {
            targetMessageId: model.id,
            body: 'C',
            preview: [],
          });
          // If the local edit started independently, let it commit first.
          if (revisionQueues.get(model.id).size === 0) {
            await local;
          }
        });
      await onEdit({
        ...sender,
        message: transcript(b, 'B'),
        targetSentTimestamp: a,
        envelopeId: generateUuid(),
        removeFromMessageReceiverCache: confirmed,
      });
      await revisionQueues.get(model.id).onIdle();
      assert.isDefined(local);
      await local;
      sinon.assert.calledOnce(confirmed);
      assert.isTrue(confirmed.firstCall.returnValue?.includes('B'));
      const saved = await load();
      assert.deepEqual(
        saved?.editHistory?.map(edit => edit.body),
        ['C', 'B', 'A']
      );
      assert.deepEqual(
        model.get('editHistory')?.map(edit => edit.body),
        ['C', 'B', 'A']
      );
      assert.strictEqual(
        saved?.localSends?.[saved.editMessageTimestamp ?? 0]?.phase,
        'queued'
      );
    } finally {
      sql.restore();
    }
  });

  it('accepts late acknowledgments for B without allowing new edits after 48 hours', async () => {
    const { a, b, c, transcript, receive, load } = await setupEdits();
    await receive(transcript(b, 'B', false));
    const serverTimestamp = a + 2 * DAY + 1;
    await receive({ ...transcript(b, 'retry'), serverTimestamp });
    await receive({ ...transcript(c, 'C'), serverTimestamp });

    const saved = await load();
    assert.strictEqual(saved?.body, 'B');
    assert.deepEqual(
      saved?.editHistory?.map(edit => edit.body),
      ['B', 'A']
    );
    assert.strictEqual(
      saved?.sendStateByConversationId?.[contact.id]?.status,
      SendStatus.Sent
    );
    assert.deepEqual(
      saved?.editHistory?.[0]?.sendStateByConversationId,
      saved?.sendStateByConversationId
    );
  });

  for (const transcript of [
    'recipient update',
    'full transcript',
    'full edit',
  ]) {
    for (const current of ['B', 'C']) {
      it(`merges a group ${transcript} for B when ${current} is current`, async () => {
        const {
          b,
          c,
          self,
          peer,
          model,
          load,
          receive,
          transcript: makeTranscript,
        } = await setupEdits();
        const peerAci = peer.getCheckedAci('edit transcript');
        const readAci = generateAci();
        const reader = await window.ConversationController.getOrCreateAndWait(
          readAci,
          'private'
        );
        const latePeer = transcript === 'recipient update' && current === 'C';
        if (latePeer) {
          await receiveReceipt(b);
        }
        const messageB = makeTranscript(b, 'B', !latePeer);
        const editB = {
          ...messageB,
          sendStateByConversationId: {
            ...messageB.sendStateByConversationId,
            ...(!latePeer && {
              [peer.id]: { status: SendStatus.Failed, updatedAt: b },
            }),
            [reader.id]: { status: SendStatus.Read, updatedAt: b },
          },
        };
        // Locally composed messages do not store the sender's ACI.
        if (transcript === 'full transcript') {
          model.set({ sourceServiceId: undefined });
        }
        await receive(editB);
        const editC = makeTranscript(c, 'C', false);
        if (current === 'C') {
          await receive(editC);
        }

        // A lost response can cause a retry to include the full transcript.
        const sent = { status: SendStatus.Sent, updatedAt: b };
        const copy: MessageAttributesType = {
          ...makeTranscript(b, 'B'),
          received_at: c + 1,
          sendStateByConversationId: {
            [peer.id]: sent,
            [self.id]: sent,
            [reader.id]: sent,
          },
          unidentifiedDeliveries: [peerAci],
        };
        if (transcript === 'full edit') {
          await receive(copy);
        } else {
          const message: ProcessedDataMessage = {
            attachments: [],
            flags: 0,
            body: 'B',
            expireTimer: DurationInSeconds.fromDays(0),
            expireTimerVersion: 1,
            isViewOnce: false,
            timestamp: b,
            requiredProtocolVersion:
              SignalService.DataMessage.ProtocolVersion.CURRENT,
          };
          const confirm = sinon.stub();
          const saveAndNotify = sinon.stub();
          await handleDataMessage(
            new MessageModel(copy),
            message,
            confirm,
            {
              data: {
                envelopeId: generateUuid(),
                timestamp: SentTimestampMs.fromNumber(b),
                serverTimestamp: ServerTimestampMs.fromNumber(c + 1),
                receivedAtDate: ReceivedTimestampMs.fromNumber(c + 1),
                receivedAtCounter: c + 1,
                device: 2,
                message,
                isRecipientUpdate: transcript === 'recipient update',
                unidentifiedStatus: [
                  { destinationServiceId: peerAci, unidentified: true },
                  { destinationServiceId: readAci, unidentified: false },
                ],
              },
            },
            { saveAndNotify }
          );
          sinon.assert.calledOnce(confirm);
          sinon.assert.notCalled(saveAndNotify);
        }

        const saved = await load();
        const expectedB = {
          ...editB.sendStateByConversationId,
          [peer.id]: latePeer
            ? { status: SendStatus.Delivered, updatedAt: b + 10 }
            : sent,
        };
        assert.strictEqual(saved?.body, current);
        assert.deepEqual(
          saved?.editHistory?.map(edit => edit.body),
          current === 'B' ? ['B', 'A'] : ['C', 'B', 'A']
        );
        assert.deepEqual(
          saved?.sendStateByConversationId,
          current === 'B' ? expectedB : editC.sendStateByConversationId
        );
        assert.deepEqual(
          saved?.editHistory?.find(edit => edit.timestamp === b)
            ?.sendStateByConversationId,
          expectedB
        );
        assert.deepEqual(
          saved?.editHistory?.[0]?.sendStateByConversationId,
          saved?.sendStateByConversationId
        );
        assert.deepEqual(
          saved?.unidentifiedDeliveries,
          current === 'B' ? [peerAci] : []
        );
      });
    }
  }
});
