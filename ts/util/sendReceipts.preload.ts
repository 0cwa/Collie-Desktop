// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { getGroupAdmissionPermission } from './groupAdmission.preload.ts';
import lodash from 'lodash';
import type { LoggerType } from '../types/Logging.std.ts';
import type { Receipt } from '../types/Receipt.std.ts';
import { ReceiptType } from '../types/Receipt.std.ts';
import { getSendOptions } from './getSendOptions.preload.ts';
import { handleMessageSend } from './handleMessageSend.dom.ts';
import { missingCaseError } from './missingCaseError.std.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import { mapEmplace } from './mapEmplace.std.ts';
import { isReservedConversation } from './isReservedConversation.dom.ts';
import { messageSender } from '../textsecure/SendMessage.preload.ts';
import {
  GroupAdmissionSendError,
  isGroupAdmissionSendError,
} from '../textsecure/Errors.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { shouldSendToDirectConversation } from '../jobs/helpers/shouldSendToConversation.dom.ts';
import { strictAssert } from './assert.std.ts';
import { isConversationAccepted } from './isConversationAccepted.dom.ts';

const { chunk, map } = lodash;

const CHUNK_SIZE = 100;

export async function sendReceipts({
  log,
  receipts,
  type,
  readReceiptSendToken,
}: Readonly<{
  log: LoggerType;
  receipts: ReadonlyArray<Receipt>;
  type: ReceiptType;
  readReceiptSendToken?: string;
}>): Promise<void> {
  let requiresUserSetting: boolean;
  let methodName:
    | 'sendDeliveryReceipt'
    | 'sendReadReceipt'
    | 'sendViewedReceipt';
  switch (type) {
    case ReceiptType.Delivery:
      requiresUserSetting = false;
      methodName = 'sendDeliveryReceipt';
      break;
    case ReceiptType.Read:
      requiresUserSetting = true;
      methodName = 'sendReadReceipt';
      break;
    case ReceiptType.Viewed:
      requiresUserSetting = true;
      methodName = 'sendViewedReceipt';
      break;
    default:
      throw missingCaseError(type);
  }

  if (requiresUserSetting && !itemStorage.get('read-receipt-setting')) {
    log.info('requires user setting. Not sending these receipts');
    return;
  }

  log.info(`Starting receipt send of type ${type}`);

  type ConversationSenderReceiptGroup = {
    conversationId: string;
    sender: ConversationModel;
    receipts: Array<Receipt>;
  };
  const groupsByConversation = new Map<
    string,
    Map<string, ConversationSenderReceiptGroup>
  >();

  const allGroups = new Set<ConversationSenderReceiptGroup>();

  for (const receipt of receipts) {
    const { senderE164, senderAci, conversationId } = receipt;
    if (!senderE164 && !senderAci) {
      log.error('no sender E164 or Service Id. Skipping this receipt');
      continue;
    }

    const sender = window.ConversationController.lookupOrCreate({
      e164: senderE164,
      serviceId: senderAci,
      reason: 'sendReceipts',
    });

    if (!sender) {
      throw new Error(
        'no conversation found with that E164/Service Id. Cannot send this receipt'
      );
    }

    const groupsBySender = mapEmplace(groupsByConversation, conversationId, {
      insert: () => new Map(),
    });
    const group = mapEmplace(groupsBySender, sender.id, {
      insert: () => ({ conversationId, sender, receipts: [] }),
    });

    allGroups.add(group);
    group.receipts.push(receipt);
  }

  await window.ConversationController.load();

  await Promise.all(
    Array.from(allGroups.values(), async group => {
      const { conversationId, sender, receipts: receiptsForSender } = group;
      const readReceiptIsAllowed = () =>
        type !== ReceiptType.Read ||
        (readReceiptSendToken !== undefined &&
          itemStorage.getReadReceiptSendToken() === readReceiptSendToken);

      if (!readReceiptIsAllowed()) {
        return;
      }

      const [ok, refusal] = shouldSendToDirectConversation(sender);
      if (!ok) {
        log.info(refusal.logLine);
        return;
      }
      if (isReservedConversation(sender.attributes)) {
        log.info(
          `conversation ${sender.idForLogging()} is a reserved conversation; refusing to send`
        );
        return;
      }
      log.info(`Sending receipt of type ${type} to ${sender.idForLogging()}`);

      const conversation = window.ConversationController.get(conversationId);
      strictAssert(
        conversation,
        'Must have conversation for sender to send receipt!'
      );

      const getAuthorizedReceipts = () => {
        const approval = getGroupAdmissionPermission(conversation.attributes);
        if (
          approval === false ||
          (approval &&
            (conversation.isBlocked() ||
              !shouldSendToDirectConversation(sender)[0]))
        ) {
          return [];
        }
        return receiptsForSender.filter(
          receipt =>
            (type !== ReceiptType.Viewed ||
              receipt.isStory ||
              itemStorage.getChatSetting('read-receipt-setting')) &&
            receipt.groupAdmissionAt !== false &&
            (!approval || receipt.groupAdmissionAt === approval.approvedAt)
        );
      };

      await conversation.queueJob('sendReceipts', async () => {
        if (getAuthorizedReceipts().length === 0) {
          return;
        }
        const groupId = conversation.get('groupId');

        const sendOptions = await getSendOptions(sender.attributes, {
          groupId,
        });
        if (
          type === ReceiptType.Read &&
          (!readReceiptIsAllowed() ||
            conversation.isBlocked() ||
            !isConversationAccepted(conversation.attributes) ||
            !shouldSendToDirectConversation(sender)[0])
        ) {
          return;
        }

        const authorized = getAuthorizedReceipts();
        if (authorized.length === 0) {
          return;
        }
        const batches = chunk(authorized, CHUNK_SIZE);
        await Promise.all(
          map(batches, async batch => {
            const timestamps = batch.map(receipt => receipt.timestamp);
            const messageIds = batch.map(receipt => receipt.messageId);
            const isDirectConversation = batch.some(
              receipt => receipt.isDirectConversation
            );

            const senderAci = sender.getCheckedAci('sendReceipts');

            const options =
              conversation.get('groupVersion') === 2
                ? {
                    ...sendOptions,
                    beforeSend() {
                      const current = new Set(getAuthorizedReceipts());
                      if (!batch.every(receipt => current.has(receipt))) {
                        throw new GroupAdmissionSendError();
                      }
                    },
                  }
                : sendOptions;

            try {
              await handleMessageSend(
                messageSender[methodName]({
                  senderAci,
                  isDirectConversation,
                  timestamps,
                  options,
                }),
                { messageIds, sendType: type }
              );
            } catch (error) {
              if (isGroupAdmissionSendError(error)) {
                return;
              }
              throw error;
            }

            window.SignalCI?.handleEvent('receipts', {
              type,
              timestamps,
            });
          })
        );
      });
    })
  );
}
