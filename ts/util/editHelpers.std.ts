// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import lodash from 'lodash';
import type { ReadonlyDeep } from 'type-fest';

import {
  isSent,
  maxStatus,
  SendActionType,
  type SendStateByConversationId,
  sendStateReducer,
  SendStatus,
} from '../messages/MessageSendState.std.ts';
import { getOwn } from './getOwn.std.ts';
import { strictAssert } from './assert.std.ts';

import type {
  EditHistoryType,
  MessageAttributesType,
  ReadonlyMessageAttributesType,
} from '../model-types.std.ts';
import type { LoggerType } from '../types/Logging.std.ts';
import type { AttachmentType } from '../types/Attachment.std.ts';

const { isNumber, sortBy } = lodash;

// The tricky bit for this function is if we are on our second+ attempt to send a given
//   edit, we're still sending that edit.
export function getTargetOfThisEditTimestamp({
  message,
  targetTimestamp,
}: {
  message: ReadonlyMessageAttributesType;
  targetTimestamp: number;
}): number {
  const { timestamp: originalTimestamp, editHistory } = message;
  if (!editHistory) {
    return originalTimestamp;
  }

  const sentItems = editHistory.filter(item => {
    // A stopped edit can be in local history without being known to every
    // recipient. Keep it visible but never make it a prerequisite for edits.
    return (
      item.timestamp === originalTimestamp ||
      item.timestamp === targetTimestamp ||
      (item.timestamp < targetTimestamp &&
        message.localSends?.[item.timestamp]?.phase !== 'stopped')
    );
  });
  const mostRecent = sortBy(
    sentItems,
    (item: ReadonlyDeep<EditHistoryType>) => item.timestamp
  );

  const { length } = mostRecent;

  // We want the second-to-last item, because we may have partially sent targetTimestamp
  if (length > 1) {
    // oxlint-disable-next-line typescript/no-non-null-assertion
    return mostRecent[length - 2]!.timestamp;
  }
  // If there's only one item, we'll use it
  if (length > 0) {
    // oxlint-disable-next-line typescript/no-non-null-assertion
    return mostRecent[length - 1]!.timestamp;
  }

  // This is a good failover in case we ever stop duplicating data in editHistory
  return originalTimestamp;
}

export function getPropForTimestamp<
  Attrs extends ReadonlyMessageAttributesType,
  T extends keyof EditHistoryType,
>({
  log,
  message,
  prop,
  targetTimestamp,
}: {
  log: LoggerType;
  message: Attrs;
  prop: T;
  targetTimestamp: number;
}): Attrs[T] {
  const logId = `getPropForTimestamp(${targetTimestamp}})`;

  const { editHistory } = message;
  const targetEdit = editHistory?.find(
    item => item.timestamp === targetTimestamp
  );
  if (!targetEdit) {
    if (editHistory) {
      log.warn(`${logId}: No edit found, using top-level data`);
    }
    return message[prop];
  }

  // @ts-expect-error - broken after renaming model-types
  return targetEdit[prop];
}

export function getChangesForPropAtTimestamp<T extends keyof EditHistoryType>({
  log,
  message,
  prop,
  targetTimestamp,
  value,
}: {
  log: LoggerType;
  message: MessageAttributesType;
  prop: T;
  targetTimestamp: number;
  value: EditHistoryType[T];
}): Partial<MessageAttributesType> | undefined {
  const logId = `getChangesForPropAtTimestamp(${targetTimestamp})`;

  const { editHistory } = message;
  let partialProps: Partial<MessageAttributesType> | undefined;

  if (editHistory) {
    const targetEditIndex = editHistory.findIndex(
      item => item.timestamp === targetTimestamp
    );
    const targetEdit = isNumber(targetEditIndex)
      ? editHistory[targetEditIndex]
      : undefined;

    if (!targetEdit) {
      if (editHistory) {
        log.warn(`${logId}: No edit found, updating top-level data`);
      }
      return {
        [prop]: value,
      };
    }

    strictAssert(
      isNumber(targetEditIndex),
      'Got targetEdit, but no targetEditIndex'
    );

    const newEditHistory = [...editHistory];
    newEditHistory[targetEditIndex] = { ...targetEdit, [prop]: value };

    partialProps = {
      editHistory: newEditHistory,
    };
  }

  // We always edit the top-level attribute if this is the most recent send
  const { editMessageTimestamp } = message;
  if (
    !editHistory ||
    !editMessageTimestamp ||
    editMessageTimestamp === targetTimestamp
  ) {
    partialProps = {
      ...partialProps,
      [prop]: value,
    };
  }

  return partialProps;
}

// Older clients sometimes recorded a receipt only on the visible edit.
// Preserve the stronger state for known recipients of that same revision.
// Only a direct chat can infer a missing recipient from the conversation.
export function getEditSendStates(
  message: MessageAttributesType,
  edit: EditHistoryType
): SendStateByConversationId {
  const states = { ...edit.sendStateByConversationId };
  if (message.editMessageTimestamp === edit.timestamp) {
    for (const [id, visible] of Object.entries(
      message.sendStateByConversationId ?? {}
    )) {
      const prior = getOwn(states, id);
      if (!prior) {
        if (id === message.conversationId) {
          states[id] = visible;
        }
      } else if (
        isSent(prior.status) &&
        visible.status !== SendStatus.Skipped &&
        maxStatus(prior.status, visible.status) !== prior.status &&
        // A linked edit could also leave the previous send's state visible.
        // Its receipt can postdate this edit, so check the history as well.
        visible.updatedAt != null &&
        visible.updatedAt >= edit.timestamp &&
        !message.editHistory?.some(older => {
          const state = older.sendStateByConversationId?.[id];
          return (
            older.timestamp !== edit.timestamp &&
            state?.status === visible.status &&
            state.updatedAt === visible.updatedAt
          );
        })
      ) {
        states[id] = visible;
      }
    }
  }
  return states;
}

// A retry after a lost response may send a full transcript instead of a
// recipient update. Both acknowledge only the revision they were sent for.
export function getRecipientUpdateChanges({
  log,
  message,
  targetTimestamp,
  recipientIds,
  unidentifiedDeliveries,
}: {
  log: LoggerType;
  message: MessageAttributesType;
  targetTimestamp: number;
  recipientIds: ReadonlyArray<string>;
  unidentifiedDeliveries: ReadonlyArray<string>;
}): Partial<MessageAttributesType> | undefined {
  const { editHistory } = message;
  const edit = editHistory?.find(item => item.timestamp === targetTimestamp);
  // If the revision is gone, the edit helpers' top-level fallback would
  // credit a different send.
  if (
    !recipientIds.length ||
    (editHistory ? !edit : message.sent_at !== targetTimestamp)
  ) {
    return undefined;
  }

  const states = edit
    ? getEditSendStates(message, edit)
    : { ...message.sendStateByConversationId };
  for (const id of recipientIds) {
    const previous = getOwn(states, id);
    states[id] = previous
      ? sendStateReducer(previous, {
          type: SendActionType.Sent,
          updatedAt: targetTimestamp,
        })
      : { status: SendStatus.Sent, updatedAt: targetTimestamp };
  }

  const changes = getChangesForPropAtTimestamp({
    log,
    message,
    prop: 'sendStateByConversationId',
    targetTimestamp,
    value: states,
  });
  // Unidentified deliveries are stored only for the current revision.
  if (changes?.sendStateByConversationId && unidentifiedDeliveries.length) {
    changes.unidentifiedDeliveries = lodash.union(
      message.unidentifiedDeliveries,
      unidentifiedDeliveries
    );
  }
  return changes;
}

export function updateAttachment({
  log,
  message,
  targetTimestamp,
  oldAttachment,
  attachmentUpdate,
}: {
  log: LoggerType;
  message: ReadonlyMessageAttributesType;
  targetTimestamp: number;
  oldAttachment: AttachmentType;
  attachmentUpdate: Partial<AttachmentType>;
}): {
  messageUpdate: Partial<MessageAttributesType> | undefined;
  newAttachment: AttachmentType;
} {
  // Add digest to the attachment
  const oldAttachments = getPropForTimestamp({
    log,
    message,
    prop: 'attachments',
    targetTimestamp,
  });
  strictAssert(
    oldAttachments !== undefined,
    `Message ${targetTimestamp} does not have attachments anymore`
  );

  const index = oldAttachments.indexOf(oldAttachment);
  strictAssert(
    index !== -1,
    `Message ${targetTimestamp} does not have ` +
      `old attachment ${oldAttachment.clientUuid} anymore`
  );

  const newAttachment: AttachmentType = {
    ...oldAttachment,
    ...attachmentUpdate,
  };

  const newAttachments = oldAttachments.toSpliced(index, 1, newAttachment);

  const messageUpdate = getChangesForPropAtTimestamp({
    log,
    message,
    prop: 'attachments',
    targetTimestamp,
    value: newAttachments,
  });

  return { messageUpdate, newAttachment };
}
