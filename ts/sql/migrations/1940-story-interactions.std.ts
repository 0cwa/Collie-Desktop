// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { WritableDB } from '../Interface.std.ts';

export default function updateToSchemaVersion1940(db: WritableDB): void {
  db.exec(`
    CREATE TABLE collieStoryInteractions (
      storyId TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      senderAci TEXT NOT NULL,
      interactionTimestamp INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('comment', 'reaction', 'remove')),
      body TEXT NOT NULL,
      PRIMARY KEY(storyId, senderAci, interactionTimestamp)
    ) STRICT, WITHOUT ROWID;
    CREATE TRIGGER collieStoryInteractions_erase
    AFTER UPDATE OF isErased, json ON messages
    WHEN NEW.isErased IS 1 OR json_extract(NEW.json, '$.deletedForEveryone') IS 1
    BEGIN
      DELETE FROM collieStoryInteractions WHERE storyId = NEW.id;
    END;
  `);
}
