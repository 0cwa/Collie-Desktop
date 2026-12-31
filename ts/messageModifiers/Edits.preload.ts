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
// The map above records arrival order, before asynchronous target lookups.
// Remember which jobs reached the conversation queue even across retries.
const queuedTargets = new WeakMap<EditAttributesType, string>();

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
  messageAttributes: MessageAttributesType,
  { throughLastQueued = false } = {}
): Array<EditAttributesType> {
  if (!isAttachmentDownloadQueueEmpty()) {
    log.info(
      'forMessage attachmentDownloadQueue not empty, not processing edits'
    );
    registerQueueEmptyCallback(flushEdits);
    return [];
  }

  // During recursive replay, only look for children of the new revision.
  // A queued job can resume work across any still-present revision of the
  // same message, including later envelopes left pending by a failed write.
  const targets = throughLastQueued
    ? new Set([
        messageAttributes.sent_at,
        ...(messageAttributes.editHistory ?? []).map(edit => edit.timestamp),
      ])
    : new Set([getMessageSentTimestamp(messageAttributes, { log })]);
  const matchingEdits = Array.from(edits.values()).filter(
    item =>
      targets.has(item.targetSentTimestamp) &&
      item.conversationId === messageAttributes.conversationId &&
      item.fromId === getAuthorId(messageAttributes) &&
      (!queuedTargets.has(item) ||
        queuedTargets.get(item) === messageAttributes.id)
  );
  if (throughLastQueued) {
    // An earlier lookup may still be pending. Include it when the saved
    // message proves the target, but leave later arrivals to their jobs.
    const last = matchingEdits.findLastIndex(
      item => queuedTargets.get(item) === messageAttributes.id
    );
    matchingEdits.splice(last + 1);
  }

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

    const apply = async () => {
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
      const pending = forMessage(targetMessage, { throughLastQueued: true });
      await applyPendingEdits(message, pending, 0);
    };

    const run = async (after?: Promise<void>): Promise<void> => {
      try {
        if (after) {
          await after;
        }
        await conversation.queueJob('Edits.onEdit', async () => {
          // A send may already hold this queue, or cancellation may need it
          // to finish. Never hold either queue while waiting to enter the other.
          queuedTargets.set(edit, target.id);
          const queue = revisionQueues.get(target.id);
          if (queue.pending || queue.size) {
            drop(run(queue.onIdle()));
            return;
          }
          await queue.add(apply);
        });
      } catch (error) {
        log.error(`${logId}: Failed to apply edit`, Errors.toLogFormat(error));
      }
    };
    drop(run());
  } catch (error) {
    log.error(`${logId} error:`, Errors.toLogFormat(error));
  }
}
