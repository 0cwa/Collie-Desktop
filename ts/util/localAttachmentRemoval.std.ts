// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReadonlyDeep } from 'type-fest';
import type { MessageAttributesType } from '../model-types.std.ts';
import type { AttachmentType } from '../types/Attachment.std.ts';
import { isSent } from '../messages/MessageSendState.std.ts';

export type LocalAttachmentId = Readonly<
  Pick<AttachmentType, 'clientUuid' | 'digest' | 'plaintextHash'>
>;

export function getLocalAttachmentId(
  attachment: LocalAttachmentId
): LocalAttachmentId | undefined {
  const { clientUuid, digest, plaintextHash } = attachment;
  return clientUuid || digest || plaintextHash
    ? { clientUuid, digest, plaintextHash }
    : undefined;
}

export function matchesLocalAttachment(
  left: LocalAttachmentId,
  right: LocalAttachmentId
): boolean {
  if (left.clientUuid || right.clientUuid) {
    return Boolean(left.clientUuid && left.clientUuid === right.clientUuid);
  }
  if (left.digest && right.digest) {
    return left.digest === right.digest;
  }
  return Boolean(
    left.plaintextHash && left.plaintextHash === right.plaintextHash
  );
}

export function canRemoveLocalAttachmentFromMessage(
  message: Pick<
    MessageAttributesType,
    'type' | 'isErased' | 'isViewOnce' | 'sendStateByConversationId' | 'errors'
  >
): boolean {
  if (message.isErased || message.isViewOnce) {
    return false;
  }
  return (
    message.type === 'incoming' ||
    (message.type === 'outgoing' &&
      !message.errors?.length &&
      Object.values(message.sendStateByConversationId ?? {}).every(
        ({ status }) => isSent(status)
      ))
  );
}

export function applyLocalAttachmentRemovals<
  T extends ReadonlyDeep<MessageAttributesType>,
>(message: T, previousRemovals?: ReadonlyArray<LocalAttachmentId>): T {
  const incomingRemovals = message.locallyRemovedAttachmentIds;
  if (!previousRemovals?.length && !incomingRemovals?.length) {
    return message;
  }
  if (message.isErased || message.deletedForEveryone) {
    return { ...message, locallyRemovedAttachmentIds: undefined };
  }

  const removals = [...(previousRemovals ?? [])];
  for (const id of incomingRemovals ?? []) {
    if (
      !removals.some(
        existing =>
          existing.clientUuid === id.clientUuid &&
          existing.digest === id.digest &&
          existing.plaintextHash === id.plaintextHash
      )
    ) {
      removals.push(id);
    }
  }

  return {
    ...message,
    locallyRemovedAttachmentIds: removals,
    attachments: message.attachments?.filter(
      attachment => !removals.some(id => matchesLocalAttachment(id, attachment))
    ),
    editHistory: message.editHistory?.map(edit => ({
      ...edit,
      attachments: edit.attachments?.filter(
        attachment =>
          !removals.some(id => matchesLocalAttachment(id, attachment))
      ),
    })),
  };
}
