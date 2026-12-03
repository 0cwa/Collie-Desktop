// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { WritableDB } from '../Interface.std.ts';

export default function updateToSchemaVersion1930(db: WritableDB): void {
  db.exec(`
    CREATE INDEX messages_local_age
    ON messages (COALESCE(received_at_ms, sent_at))
    WHERE type IN ('incoming', 'outgoing') AND callId IS NULL;
  `);
}
