// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { WritableDB } from '../Interface.std.ts';
import { sql } from '../util.std.ts';

export default function updateToSchemaVersion1910(db: WritableDB): void {
  const [query] = sql`
    CREATE TABLE starredMessages (
      messageId TEXT PRIMARY KEY NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      starredAt INTEGER NOT NULL
    ) STRICT;

    CREATE INDEX starredMessages_byStarredAt
      ON starredMessages(starredAt DESC, messageId);

    CREATE TRIGGER starredMessages_removeIneligibleMessage
    AFTER UPDATE OF isViewOnce, isErased, type, json ON messages
    WHEN
      NEW.isViewOnce IS 1 OR
      NEW.isErased IS 1 OR
      NEW.type NOT IN ('incoming', 'outgoing') OR
      NEW.isStory IS 1 OR
      COALESCE(json_extract(NEW.json, '$.deletedForEveryone'), 0) IS 1
    BEGIN
      DELETE FROM starredMessages WHERE messageId = NEW.id;
    END;
  `;
  db.exec(query);
}
