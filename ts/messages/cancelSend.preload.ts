// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { InMemoryQueues } from '../jobs/helpers/InMemoryQueues.std.ts';
import type { MessageModel } from '../models/messages.dom.ts';
import { DataWriter } from '../sql/Client.dom.ts';
import { cleanupMessages } from '../util/cleanup.preload.ts';
import { getChangesForPropAtTimestamp } from '../util/editHelpers.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { getMessageById } from './getMessageById.dom.ts';
import { SendStatus, isSent } from './MessageSendState.std.ts';
import {
  cancelableTimestamp,
  cancellationResult,
  rollbackEdit,
  stopSendAttempt,
  withoutLocalSend,
  type CancelResult,
} from './cancelSend.std.ts';

const log = createLogger('cancelSend');

// Serialize local and linked edits with cancellation of the same bubble. The send
// queue itself must remain free to finish the attempt cancellation awaits.
export const revisionQueues = new InMemoryQueues();

export function cancelSend(
  id: string,
  timestamp: number
): Promise<CancelResult> {
  return revisionQueues.get(id).add(() => cancelRevision(id, timestamp));
}

export function markDispatchStarted(
  message: MessageModel,
  timestamp: number
): void {
  // The post-upload save is the durable boundary before a possible request.
  const local = message.get('localSends')?.[timestamp];
  if (local?.phase === 'queued') {
    message.set(
      {
        localSends: {
          ...message.get('localSends'),
          [timestamp]: { ...local, phase: 'started' },
        },
      },
      { noTrigger: true }
    );
  }
}

async function cancelRevision(
  id: string,
  timestamp: number
): Promise<CancelResult> {
  const message = await getMessageById(id);
  const local = message?.get('localSends')?.[timestamp];
  const ourId = window.ConversationController.getOurConversationIdOrThrow();
  if (
    !message ||
    message.get('type') !== 'outgoing' ||
    message.get('isErased') ||
    message.get('deletedForEveryone') ||
    (message.get('editMessageTimestamp') ?? message.get('sent_at')) !==
      timestamp
  ) {
    return 'unavailable';
  }
  if (!local || cancelableTimestamp(message.attributes, ourId) !== timestamp) {
    const result = cancellationResult(message.attributes, ourId, true);
    return result === 'accepted' ? result : 'unavailable';
  }

  const attempt = stopSendAttempt(local.jobId);
  message.set({
    localSends: {
      ...message.get('localSends'),
      [timestamp]: { ...local, phase: 'stopped' },
    },
  });
  // Wait for the transport to settle, not for the entire queue (which may
  // be offline). Persist a stop before waiting on a possible server response.
  if (attempt) {
    await window.MessageCache.saveMessage(message, {
      cancelJobId: local.jobId,
    });
    await attempt.done.promise;
  }

  const current = message.get('localSends')?.[timestamp];
  if (
    current?.jobId !== local.jobId ||
    current.phase !== 'stopped' ||
    message.get('isErased') ||
    message.get('deletedForEveryone') ||
    (message.get('editMessageTimestamp') ?? message.get('sent_at')) !==
      timestamp
  ) {
    return 'unavailable';
  }

  const states = { ...message.get('sendStateByConversationId') };
  // A sender-key batch can succeed before a later per-recipient fallback
  // throws. Preserve acknowledgments even if the aggregate send rejected.
  for (const serviceId of attempt?.accepted ?? []) {
    const target = window.ConversationController.get(serviceId);
    const state = target && states[target.id];
    if (target && state && !isSent(state.status)) {
      states[target.id] = { status: SendStatus.Sent, updatedAt: Date.now() };
    }
  }
  const result = cancellationResult(
    { ...message.attributes, sendStateByConversationId: states },
    ourId,
    attempt?.attempted ?? local.phase === 'started'
  );
  if (result === 'canceled') {
    if (message.get('editMessageTimestamp') === timestamp) {
      const changes = rollbackEdit(message.attributes, timestamp);
      if (!changes) {
        return 'unavailable';
      }
      message.set(changes);
      await window.MessageCache.saveMessage(message, {
        cancelJobId: local.jobId,
        canceledEditTimestamp: timestamp,
      });
    } else {
      await DataWriter.removeMessagesById([id], { cleanupMessages });
      await DataWriter.deleteJob(local.jobId);
      window.reduxActions.composer.detachCanceledEdit(
        message.get('conversationId'),
        id
      );
    }
  } else {
    for (const [recipient, state] of Object.entries(states)) {
      if (state.status === SendStatus.Pending && result !== 'accepted') {
        states[recipient] = {
          status: SendStatus.Failed,
          updatedAt: Date.now(),
        };
      }
    }
    message.set({
      ...getChangesForPropAtTimestamp({
        log,
        message: message.attributes,
        targetTimestamp: timestamp,
        prop: 'sendStateByConversationId',
        value: states,
      }),
      ...(result === 'accepted'
        ? { localSends: withoutLocalSend(message.attributes, timestamp) }
        : {}),
      errors: [],
    });
    await window.MessageCache.saveMessage(message, {
      cancelJobId: local.jobId,
    });
  }
  window.ConversationController.get(
    message.get('conversationId')
  )?.debouncedUpdateLastMessage();
  return result;
}
