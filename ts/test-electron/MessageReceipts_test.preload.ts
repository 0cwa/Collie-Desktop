// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { v4 as uuid } from 'uuid';
import { assert } from 'chai';

import type { AciString } from '../types/ServiceId.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import { SendStatus } from '../messages/MessageSendState.std.ts';
import type {
  MessageReceiptAttributesType,
  MessageReceiptType,
} from '../messageModifiers/MessageReceipts.preload.ts';
import {
  onReceipt,
  shouldDropAllReceiptsOfType,
  messageReceiptTypeSchema,
} from '../messageModifiers/MessageReceipts.preload.ts';
import { toAccountRecord } from '../services/storageRecordOps.preload.ts';
import { areStoryViewReceiptsEnabled } from '../util/Settings.dom.ts';
import {
  getChatTypingIndicatorsEnabled,
  getChatReadReceiptsEnabled,
  getHasStoryViewReceiptSetting,
} from '../state/selectors/items.dom.ts';
import { getLeftPaneLists } from '../state/selectors/conversations.dom.ts';
import {
  getMessageDetailsSelector,
  getMessagePropsSelector,
} from '../state/selectors/message.preload.ts';
import { getTimelineItem } from '../state/selectors/timeline.preload.ts';
import { getDefaultConversation } from '../test-helpers/getDefaultConversation.std.ts';
import { noopAction } from '../state/ducks/noop.std.ts';
import { reducer } from '../state/reducer.preload.ts';
import { ReadStatus } from '../messages/MessageReadStatus.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { generateAci } from '../test-helpers/serviceIdUtils.std.ts';

describe('MessageReceipts', () => {
  let ourAci: AciString;

  beforeEach(async () => {
    ourAci = generateAci();
    await itemStorage.put('uuid_id', `${ourAci}.1`);
    await itemStorage.put('read-receipt-setting', true);
    await window.ConversationController.load();
  });

  afterEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
  });

  async function loadRestrictiveSettings(): Promise<void> {
    await DataWriter.createOrUpdateItem({
      id: 'chatReadReceiptPolicies',
      value: { a: { custom: { send: false, show: true }, sendGeneration: 1 } },
    });
    await DataWriter.createOrUpdateItem({
      id: 'chatTypingPolicies',
      value: { a: { custom: { send: true, show: false }, sendGeneration: 0 } },
    });
    await itemStorage.put('typingIndicators', true);
    await itemStorage.fetch({ DataReader, DataWriter });
  }

  it('keeps synced privacy values in an unrelated account upload', async () => {
    await loadRestrictiveSettings();
    await itemStorage.put('linkPreviews', true);
    const ourConversation =
      await window.ConversationController.getOrCreateAndWait(ourAci, 'private');
    const signalConversation =
      await window.ConversationController.getOrCreateSignalConversation();
    const record = toAccountRecord({
      ourConversation,
      signalConversation,
      notificationProfileSyncDisabled: false,
    });
    assert.include(record, {
      linkPreviews: true,
      readReceipts: true,
      typingIndicators: true,
    });
  });

  it('uses the account default for story views while chat reads are off', async () => {
    await loadRestrictiveSettings();
    const base = reducer(undefined, noopAction('story receipts'));
    const storySwitch = () =>
      getHasStoryViewReceiptSetting({
        ...base,
        items: itemStorage.getItemsState(),
      });
    assert.isTrue(areStoryViewReceiptsEnabled());
    assert.isTrue(storySwitch());
    assert.isFalse(shouldDropAllReceiptsOfType('View'));
    await itemStorage.put('storyViewReceiptsEnabled', false);
    assert.isFalse(areStoryViewReceiptsEnabled());
    assert.isFalse(storySwitch());
    assert.isTrue(shouldDropAllReceiptsOfType('View'));
  });

  it('saves incoming enables without granting local consent across restart', async () => {
    await loadRestrictiveSettings();
    await itemStorage.put('read-receipt-setting', false);
    await itemStorage.put('typingIndicators', false);
    await itemStorage.put('read-receipt-setting', true);
    await itemStorage.put('typingIndicators', true);
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.isTrue(itemStorage.get('read-receipt-setting'));
    assert.isTrue(itemStorage.get('typingIndicators'));
    assert.isTrue(shouldDropAllReceiptsOfType('Read'));
    assert.isUndefined(itemStorage.getReadReceiptSendToken());
    const state = () => window.reduxStore.getState();
    assert.isFalse(getChatReadReceiptsEnabled(state()));
    assert.isFalse(getChatTypingIndicatorsEnabled(state()));
    assert.isFalse(itemStorage.getChatSetting('typingIndicators'));
    assert.notProperty(itemStorage.getItemsState(), 'chatReadReceiptPolicies');

    await itemStorage.setPrivacySettingFromPreferences(
      'read-receipt-setting',
      true
    );
    const token = itemStorage.getReadReceiptSendToken();
    assert.isDefined(token);
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.strictEqual(itemStorage.getReadReceiptSendToken(), token);
    assert.isTrue(getChatReadReceiptsEnabled(state()));
    assert.isFalse(getChatTypingIndicatorsEnabled(state()));
    assert.isFalse(itemStorage.getChatSetting('typingIndicators'));
    await itemStorage.setPrivacySettingFromPreferences(
      'typingIndicators',
      true
    );
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.isTrue(itemStorage.getChatSetting('typingIndicators'));
    assert.isTrue(getChatTypingIndicatorsEnabled(state()));
    await itemStorage.put('read-receipt-setting', false);
    await itemStorage.put('read-receipt-setting', true);
    assert.notEqual(itemStorage.getReadReceiptSendToken(), token);
  });

  for (const status of [SendStatus.Read, SendStatus.Viewed] as const) {
    const visibleStatus = status === SendStatus.Read ? 'read' : 'viewed';
    it(`masks stored ${visibleStatus} receipts in chat, details and lists until local opt-in`, async () => {
      const previousToken = itemStorage.getReadReceiptSendToken();
      assert.isDefined(previousToken);
      await loadRestrictiveSettings();
      const base = reducer(undefined, noopAction('stored receipts'));
      const me = getDefaultConversation({
        isMe: true,
        activeAt: 1,
        lastMessage: {
          deletedForEveryone: false,
          text: 'Note',
          status: 'viewed',
        },
      });
      const contact = getDefaultConversation({
        activeAt: 2,
        lastMessage: {
          deletedForEveryone: false,
          text: 'Hello',
          status: visibleStatus,
        },
      });
      const outgoing = (conversationId: string): MessageAttributesType => ({
        id: uuid(),
        type: 'outgoing',
        conversationId,
        timestamp: 10,
        sent_at: 10,
        received_at: 10,
        sendStateByConversationId: {
          [conversationId]: { status, updatedAt: 20 },
        },
      });
      const chat = outgoing(contact.id);
      const note = outgoing(me.id);
      const conversations = {
        ...base.conversations,
        conversationLookup: { [contact.id]: contact, [me.id]: me },
        messagesLookup: { [chat.id]: chat, [note.id]: note },
      };
      function checkVisibility(enabled: boolean): void {
        const state = {
          ...base,
          conversations,
          user: {
            ...base.user,
            ourConversationId: me.id,
            ourNumber: undefined,
            i18n: window.SignalContext.i18n,
          },
          items: itemStorage.getItemsState(),
        };
        const details = getMessageDetailsSelector(state);
        const list = getLeftPaneLists(state).conversations;
        const expected = enabled ? visibleStatus : 'delivered';
        const bubble = getTimelineItem(state, chat.id, new Map());
        assert.isDefined(bubble);
        assert.strictEqual(bubble.type, 'message');
        assert.strictEqual(bubble.data.status, expected);
        assert.strictEqual(
          bubble.data.isVoiceMessagePlayed,
          enabled && status === SendStatus.Viewed
        );
        assert.strictEqual(
          getMessagePropsSelector(state)(chat).status,
          expected
        );
        assert.strictEqual(details(chat.id)?.message.status, expected);
        const recipient = details(chat.id)?.contacts[0];
        assert.strictEqual(
          recipient?.status,
          enabled ? status : SendStatus.Delivered
        );
        assert.strictEqual(
          recipient?.statusTimestamp,
          enabled ? 20 : undefined
        );
        assert.include(list.find(c => c.id === contact.id)?.lastMessage, {
          status: expected,
        });
        assert.include(list.find(c => c.id === me.id)?.lastMessage, {
          status: 'viewed',
        });
        assert.strictEqual(details(note.id)?.message.status, 'viewed');
        assert.strictEqual(
          details(note.id)?.contacts[0]?.status,
          SendStatus.Read
        );
        assert.strictEqual(details(note.id)?.contacts[0]?.statusTimestamp, 20);
      }
      checkVisibility(false);
      await itemStorage.setPrivacySettingFromPreferences(
        'read-receipt-setting',
        true
      );
      assert.notEqual(itemStorage.getReadReceiptSendToken(), previousToken);
      checkVisibility(true);
      await itemStorage.put('read-receipt-setting', false);
      checkVisibility(false);
    });
  }

  it('keeps global choices for inherited and unrestricted settings', async () => {
    await DataWriter.createOrUpdateItem({
      id: 'chatReadReceiptPolicies',
      value: { a: { sendGeneration: 2 } },
    });
    await DataWriter.createOrUpdateItem({
      id: 'chatTypingPolicies',
      value: { a: { custom: { send: true, show: true }, sendGeneration: 1 } },
    });
    await itemStorage.put('typingIndicators', false);
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.isDefined(itemStorage.getReadReceiptSendToken());
    assert.isFalse(itemStorage.get('typingIndicators'));
    await itemStorage.put('typingIndicators', true);
    assert.isTrue(itemStorage.get('typingIndicators'));
  });

  function generateReceipt(
    sourceConversationId: string,
    messageSentAt: number,
    type: MessageReceiptType
  ): MessageReceiptAttributesType {
    return {
      envelopeId: uuid(),
      syncTaskId: uuid(),
      receiptSync: {
        messageSentAt,
        receiptTimestamp: 1,
        sourceConversationId,
        sourceDevice: 1,
        sourceServiceId: generateAci(),
        type,
        wasSentEncrypted: true,
      },
    };
  }
  it('processes all receipts in a batch', async () => {
    const id = uuid();
    const sentAt = Date.now();

    const messageAttributes: MessageAttributesType = {
      conversationId: uuid(),
      id,
      received_at: 1,
      sent_at: sentAt,
      timestamp: sentAt,
      type: 'outgoing',
      sendStateByConversationId: {
        aaaa: {
          status: SendStatus.Sent,
          updatedAt: Date.now(),
        },
        bbbb: {
          status: SendStatus.Sent,
          updatedAt: Date.now(),
        },
        cccc: {
          status: SendStatus.Sent,
          updatedAt: Date.now(),
        },
        dddd: {
          status: SendStatus.Sent,
          updatedAt: Date.now(),
        },
      },
    };

    await window.MessageCache.saveMessage(messageAttributes, {
      forceSave: true,
    });

    await Promise.all([
      onReceipt(
        generateReceipt('aaaa', sentAt, messageReceiptTypeSchema.enum.Delivery)
      ),
      onReceipt(
        generateReceipt('bbbb', sentAt, messageReceiptTypeSchema.enum.Delivery)
      ),
      onReceipt(
        generateReceipt('cccc', sentAt, messageReceiptTypeSchema.enum.Read)
      ),
      onReceipt(
        generateReceipt('aaaa', sentAt, messageReceiptTypeSchema.enum.Read)
      ),
    ]);

    const messageFromDatabase = await DataReader.getMessageById(id);
    const savedSendState = messageFromDatabase?.sendStateByConversationId;

    assert.equal(savedSendState?.aaaa?.status, SendStatus.Read, 'aaaa');
    assert.equal(savedSendState?.bbbb?.status, SendStatus.Delivered, 'bbbb');
    assert.equal(savedSendState?.cccc?.status, SendStatus.Read, 'cccc');
    assert.equal(savedSendState?.dddd?.status, SendStatus.Sent, 'dddd');
  });

  it('updates sendStateByConversationId for edits', async () => {
    const id = uuid();
    const sentAt = Date.now();
    const editedSentAt = sentAt + 1000;
    const defaultSendState = {
      aaaa: {
        status: SendStatus.Sent,
        updatedAt: Date.now(),
      },
      bbbb: {
        status: SendStatus.Sent,
        updatedAt: Date.now(),
      },
      cccc: {
        status: SendStatus.Sent,
        updatedAt: Date.now(),
      },
      dddd: {
        status: SendStatus.Sent,
        updatedAt: Date.now(),
      },
    };

    const messageAttributes: MessageAttributesType = {
      conversationId: uuid(),
      id,
      received_at: 1,
      sent_at: sentAt,
      timestamp: sentAt,
      editMessageTimestamp: editedSentAt,
      type: 'outgoing',
      sendStateByConversationId: defaultSendState,
      editHistory: [
        {
          sendStateByConversationId: defaultSendState,
          timestamp: editedSentAt,
          received_at: 2,
          received_at_ms: Date.now(),
        },
        {
          sendStateByConversationId: defaultSendState,
          timestamp: sentAt,
          received_at: 1,
          received_at_ms: Date.now(),
        },
      ],
    };

    await window.MessageCache.saveMessage(messageAttributes, {
      forceSave: true,
    });
    await DataWriter.saveEditedMessage(messageAttributes, ourAci, {
      conversationId: messageAttributes.conversationId,
      messageId: messageAttributes.id,
      readStatus: ReadStatus.Read,
      sentAt: editedSentAt,
    });

    await Promise.all([
      // send receipts for original message
      onReceipt(
        generateReceipt('aaaa', sentAt, messageReceiptTypeSchema.enum.Delivery)
      ),
      onReceipt(
        generateReceipt('bbbb', sentAt, messageReceiptTypeSchema.enum.Delivery)
      ),
      onReceipt(
        generateReceipt('cccc', sentAt, messageReceiptTypeSchema.enum.Read)
      ),
      onReceipt(
        generateReceipt('aaaa', sentAt, messageReceiptTypeSchema.enum.Read)
      ),

      // and send receipts for edited message
      onReceipt(
        generateReceipt(
          'aaaa',
          editedSentAt,
          messageReceiptTypeSchema.enum.Delivery
        )
      ),
      onReceipt(
        generateReceipt(
          'bbbb',
          editedSentAt,
          messageReceiptTypeSchema.enum.Delivery
        )
      ),
      onReceipt(
        generateReceipt(
          'cccc',
          editedSentAt,
          messageReceiptTypeSchema.enum.Read
        )
      ),
      onReceipt(
        generateReceipt(
          'bbbb',
          editedSentAt,
          messageReceiptTypeSchema.enum.Read
        )
      ),
    ]);

    const messageFromDatabase = await DataReader.getMessageById(id);
    const rootSendState = messageFromDatabase?.sendStateByConversationId;

    assert.deepEqual(
      rootSendState,
      messageFromDatabase?.editHistory?.[0]?.sendStateByConversationId,
      'edit history version should match root version'
    );
    assert.equal(rootSendState?.aaaa?.status, SendStatus.Delivered, 'aaaa');
    assert.equal(rootSendState?.bbbb?.status, SendStatus.Read, 'bbbb');
    assert.equal(rootSendState?.cccc?.status, SendStatus.Read, 'cccc');
    assert.equal(rootSendState?.dddd?.status, SendStatus.Sent, 'dddd');

    const originalMessageSendState =
      messageFromDatabase?.editHistory?.[1]?.sendStateByConversationId;

    assert.equal(
      originalMessageSendState?.aaaa?.status,
      SendStatus.Read,
      'original-aaaa'
    );
    assert.equal(
      originalMessageSendState?.bbbb?.status,
      SendStatus.Delivered,
      'original-bbbb'
    );
    assert.equal(
      originalMessageSendState?.cccc?.status,
      SendStatus.Read,
      'original-cccc'
    );
    assert.equal(
      originalMessageSendState?.dddd?.status,
      SendStatus.Sent,
      'original-dddd'
    );
  });
});
