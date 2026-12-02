// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { LocalAttachmentId } from './localAttachmentRemoval.std.ts';
import {
  applyLocalAttachmentRemovals,
  canRemoveLocalAttachmentFromMessage,
  matchesLocalAttachment,
  getLocalAttachmentId,
} from './localAttachmentRemoval.std.ts';
import { getMessageById } from '../messages/getMessageById.preload.ts';
import { cleanupAttachmentFiles } from './cleanup.preload.ts';

export async function removeLocalAttachment({
  conversationId,
  messageId,
  attachmentId,
}: {
  conversationId: string;
  messageId: string;
  attachmentId: LocalAttachmentId;
}): Promise<void> {
  const conversation = window.ConversationController.get(conversationId);
  if (!conversation) {
    return;
  }

  await conversation.queueJob('removeLocalAttachment', async () => {
    const message = await getMessageById(messageId);
    if (
      !message ||
      message.get('conversationId') !== conversationId ||
      !canRemoveLocalAttachmentFromMessage(message.attributes)
    ) {
      return;
    }

    const { attachments, editHistory, locallyRemovedAttachmentIds } =
      message.attributes;
    const [target, ...ambiguous] =
      attachments?.filter(attachment =>
        matchesLocalAttachment(attachmentId, attachment)
      ) ?? [];
    if (!target || ambiguous.length) {
      return;
    }

    const id = getLocalAttachmentId(target);
    if (!id) {
      return;
    }

    const removed = [
      target,
      ...(editHistory ?? []).flatMap(edit =>
        (edit.attachments ?? []).filter(attachment =>
          matchesLocalAttachment(id, attachment)
        )
      ),
    ];
    const removals = [...(locallyRemovedAttachmentIds ?? []), id];
    await window.MessageCache.saveMessage(
      applyLocalAttachmentRemovals({
        ...message.attributes,
        locallyRemovedAttachmentIds: removals,
      })
    );
    message.set({ locallyRemovedAttachmentIds: removals });

    // Saving removes the SQL references before cleanup checks for shared files.
    for (const attachment of removed) {
      // oxlint-disable-next-line no-await-in-loop
      await cleanupAttachmentFiles(attachment);
    }
  });
}
