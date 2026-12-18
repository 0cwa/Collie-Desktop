// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type {
  ServerReadableInterface,
  ServerWritableInterface,
} from '../Interface.std.ts';

// Check audience, expiry and ambiguity in the same statement as insertion.
// A timestamp may belong to multiple distribution lists.
export const saveCollieStoryInteraction: ServerWritableInterface['saveCollieStoryInteraction'] =
  (db, input) => {
    db.prepare(
      `
      INSERT INTO collieStoryInteractions
        (storyId, senderAci, interactionTimestamp, kind, body)
      SELECT MIN(m.id), $senderAci, $interactionTimestamp, $kind, $body
      FROM messages AS m
      JOIN json_each(m.json, '$.sendStateByConversationId') AS recipient
      WHERE m.type = 'story' AND m.sent_at = $storyTimestamp
        AND m.sourceServiceId = $ourAci AND m.conversationId = $ourConversationId
        AND m.isErased IS NOT 1 AND m.expiresAt > $now
        AND $interactionTimestamp >= m.sent_at AND $interactionTimestamp < m.expiresAt
        AND json_extract(m.json, '$.deletedForEveryone') IS NOT 1
        AND json_type(m.json, '$.storyDistributionListId') = 'text'
        AND recipient.key = $senderConversationId
        AND json_extract(recipient.value, '$.status') IN ('Sent','Delivered','Read','Viewed')
        AND json_extract(recipient.value, '$.isAllowedToReplyToStory') IS NOT 0
      HAVING COUNT(*) = 1
      ON CONFLICT(storyId, senderAci, interactionTimestamp) DO NOTHING
    `
    ).run({ ...input, now: Date.now() });
  };

export const getCollieStoryInteractionBodies: ServerReadableInterface['getCollieStoryInteractionBodies'] =
  (db, storyId) =>
    db
      .prepare(
        `
    SELECT interaction.body FROM collieStoryInteractions AS interaction
    JOIN messages AS story ON story.id = interaction.storyId
    WHERE interaction.storyId = $storyId AND story.expiresAt > $now
    ORDER BY interaction.interactionTimestamp, interaction.senderAci
  `
      )
      .all<{ body: string }>({ storyId, now: Date.now() })
      .map(row => row.body);
