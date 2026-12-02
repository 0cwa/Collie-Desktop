// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { WritableDB } from '../Interface.std.ts';

export default function updateToSchemaVersion1900(db: WritableDB): void {
  db.exec(`
    CREATE INDEX messages_conversation_sent_at
      ON messages (conversationId, isStory, sent_at, received_at);
  `);
}
