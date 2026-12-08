// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReadableDB, WritableDB } from '../Interface.std.ts';
import { sql, sqlFragment } from '../util.std.ts';

export type StarredMessagePreloadData = Readonly<{
  id: string;
  conversationId: string;
  body: string | null;
  expiresAt: number | null;
  sentAt: number | null;
  starredAt: number;
  type: string | null;
  sourceServiceId: string | null;
  attachmentContentType: string | null;
  attachmentFileName: string | null;
  attachmentCount: number;
  hasSticker: number;
}>;

function eligibleMessage(now: number) {
  return sqlFragment`
    messages.conversationId IS NOT NULL
    AND messages.isViewOnce IS NOT 1
    AND messages.isErased IS NOT 1
    AND messages.type IN ('incoming', 'outgoing')
    AND messages.isStory IS NOT 1
    AND COALESCE(json_extract(messages.json, '$.deletedForEveryone'), 0) IS NOT 1
    AND (messages.expiresAt IS NULL OR messages.expiresAt > ${now})
  `;
}

export function setMessageStarred(
  db: WritableDB,
  messageId: string,
  starred: boolean,
  now = Date.now()
): boolean {
  return db.transaction(() => {
    if (!starred) {
      const [query, params] = sql`
        DELETE FROM starredMessages WHERE messageId = ${messageId}
      `;
      db.prepare(query).run(params);
      return true;
    }

    const [query, params] = sql`
      SELECT 1 FROM messages
      WHERE id = ${messageId} AND ${eligibleMessage(now)}
    `;
    if (db.prepare(query).get(params) == null) {
      return false;
    }

    const [insertQuery, insertParams] = sql`
      INSERT INTO starredMessages (messageId, starredAt)
      VALUES (${messageId}, ${now})
      ON CONFLICT(messageId) DO NOTHING
    `;
    db.prepare(insertQuery).run(insertParams);
    return true;
  })();
}

export function getStarredMessages(
  db: ReadableDB,
  conversationId?: string,
  now = Date.now()
): ReadonlyArray<StarredMessagePreloadData> {
  const [query, params] = sql`
    SELECT
      messages.id,
      messages.conversationId,
      messages.body,
      messages.expiresAt,
      messages.sent_at AS sentAt,
      starredMessages.starredAt,
      messages.type,
      messages.sourceServiceId,
      json_extract(messages.json, '$.attachments[0].contentType') AS attachmentContentType,
      json_extract(messages.json, '$.attachments[0].fileName') AS attachmentFileName,
      COALESCE(json_array_length(messages.json, '$.attachments'), 0) AS attachmentCount,
      CASE WHEN json_extract(messages.json, '$.sticker.packId') IS NOT NULL THEN 1 ELSE 0 END AS hasSticker
    FROM starredMessages
    JOIN messages ON messages.id = starredMessages.messageId
    WHERE (${conversationId ?? null} IS NULL OR messages.conversationId IS ${conversationId ?? null})
      AND ${eligibleMessage(now)}
    ORDER BY starredMessages.starredAt DESC, messages.id DESC
  `;
  return db.prepare(query).all<StarredMessagePreloadData>(params);
}

export function isMessageStarred(
  db: ReadableDB,
  messageId: string,
  now = Date.now()
): boolean {
  const [query, params] = sql`
    SELECT 1
    FROM starredMessages
    JOIN messages ON messages.id = starredMessages.messageId
    WHERE starredMessages.messageId = ${messageId}
      AND ${eligibleMessage(now)}
  `;
  return db.prepare(query).get(params) != null;
}
