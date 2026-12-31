// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { MessageAttributesType } from '../model-types.std.ts';
import * as Errors from '../types/errors.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { DataReader } from '../sql/Client.dom.ts';
import { drop } from '../util/drop.std.ts';
import { revisionQueues } from '../messages/cancelSend.preload.ts';
import { getAuthorId } from '../messages/sources.dom.ts';
import { handleEditMessage } from '../util/handleEditMessage.preload.ts';
import { getMessageSentTimestamp } from '../util/getMessageSentTimestamp.std.ts';
import {
  isAttachmentDownloadQueueEmpty,
  registerQueueEmptyCallback,
} from '../util/attachmentDownloadQueue.preload.ts';
import { MessageModel } from '../models/messages.dom.ts';

const log = createLogger('Edits');

export type EditAttributesType = {
  conversationId: string;
  envelopeId: string;
  fromId: string;
  fromDevice: number;
  message: MessageAttributesType;
  targetSentTimestamp: number;
  removeFromMessageReceiverCache: () => unknown;
};

const edits = new Map<string, EditAttributesType>();

export async function applyPendingEdits(
  message: MessageModel,
  pending: ReadonlyArray<EditAttributesType>,
  recursionCount: number
): Promise<void> {
  for (const edit of pending) {
    // Another queued job may have handled or replaced this envelope.
    if (edits.get(edit.envelopeId) !== edit) {
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop
    await handleEditMessage(message.attributes, edit, recursionCount);
    if (edits.get(edit.envelopeId) === edit) {
      edits.delete(edit.envelopeId);
      edit.removeFromMessageReceiverCache();
    }
  }
}

export function forMessage(
  messageAttributes: Pick<
    MessageAttributesType,
    | 'conversationId'
    | 'editMessageTimestamp'
    | 'sent_at'
    | 'source'
    | 'sourceServiceId'
    | 'timestamp'
    | 'type'
  >
): Array<EditAttributesType> {
  const sentAt = getMessageSentTimestamp(messageAttributes, { log });
  const editValues = Array.from(edits.values());

  if (!isAttachmentDownloadQueueEmpty()) {
    log.info(
      'forMessage attachmentDownloadQueue not empty, not processing edits'
    );
    registerQueueEmptyCallback(flushEdits);
    return [];
  }

  const matchingEdits = editValues.filter(item => {
    return (
      item.targetSentTimestamp === sentAt &&
      item.conversationId === messageAttributes.conversationId &&
      item.fromId === getAuthorId(messageAttributes)
    );
  });

  if (matchingEdits.length > 0) {
    const editsLogIds = matchingEdits.map(item => item.message.sent_at);
    log.info(
      `forMessage(${messageAttributes.sent_at}): ` +
        `Found early edits for message ${editsLogIds.join(', ')}`
    );
  }

  return matchingEdits;
}

async function flushEdits(): Promise<void> {
  log.info('flushEdits running');
  return drop(
    Promise.all(Array.from(edits.values()).map(edit => onEdit(edit)))
  );
}

export async function onEdit(edit: EditAttributesType): Promise<void> {
  edits.set(edit.envelopeId, edit);

  const logId = `Edits.onEdit(timestamp=${edit.message.timestamp};target=${edit.targetSentTimestamp})`;

  if (!isAttachmentDownloadQueueEmpty()) {
    log.info(
      `${logId}: attachmentDownloadQueue not empty, not processing edits`
    );
    registerQueueEmptyCallback(flushEdits);
    return;
  }

  try {
    const target = await window.MessageCache.findBySentAt(
      edit.targetSentTimestamp,
      m =>
        m.get('conversationId') === edit.conversationId &&
        getAuthorId(m.attributes) === edit.fromId
    );
    const conversation = window.ConversationController.get(edit.conversationId);
    if (!target || !conversation) {
      log.info(`${logId}: No message found`);
      return;
    }

    // Cancellation may be waiting for transport on the conversation queue.
    // Wait for the revision first, and never block the caller's queue.
    const apply = () =>
      conversation.queueJob('Edits.onEdit', async () => {
        // Cancellation may have removed the target while we waited.
        const messages = await DataReader.getMessagesBySentAt(
          edit.targetSentTimestamp
        );
        const targetMessage = messages.find(
          m =>
            m.id === target.id &&
            edit.conversationId === m.conversationId &&
            edit.fromId === getAuthorId(m)
        );
        if (!targetMessage) {
          log.info(`${logId}: No message`);
          return;
        }

        const message = window.MessageCache.register(
          new MessageModel(targetMessage)
        );
        await applyPendingEdits(message, [edit], 0);
      });

    const queue = revisionQueues.get(target.id);
    async function run(): Promise<void> {
      try {
        await queue.add(apply);
      } catch (error) {
        log.error(`${logId}: Failed to apply edit`, Errors.toLogFormat(error));
      }
    }
    drop(run());
  } catch (error) {
    log.error(`${logId} error:`, Errors.toLogFormat(error));
  }
}
