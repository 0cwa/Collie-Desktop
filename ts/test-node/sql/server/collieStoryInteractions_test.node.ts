// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import SQL from '@signalapp/sqlcipher';
import type { WritableDB } from '../../../sql/Interface.std.ts';
import migrate from '../../../sql/migrations/1940-story-interactions.std.ts';
import { saveCollieStoryInteraction } from '../../../sql/server/collieStoryInteractions.std.ts';

describe('Collie story interaction storage', () => {
  it('accepts an audience member once and removes the interaction with its story', () => {
    const dir = mkdtempSync(join(tmpdir(), 'collie-story-'));
    const filename = join(dir, 'fixture.sqlite');
    const open = () => {
      const connection = new SQL(filename) as WritableDB;
      connection.pragma("key = 'synthetic-test-key'");
      connection.pragma('foreign_keys=ON');
      return connection;
    };
    let db = open();
    try {
      db.exec(`PRAGMA foreign_keys=ON;
        CREATE TABLE messages(id TEXT PRIMARY KEY, type TEXT, sent_at INTEGER,
          sourceServiceId TEXT, conversationId TEXT, isErased INTEGER, expiresAt INTEGER, json TEXT)`);
      migrate(db);
      const now = Date.now();
      db.prepare(
        `INSERT INTO messages VALUES ('story','story',$ts,'me','self',0,$expiry,$j)`
      ).run({
        ts: now - 10000,
        expiry: now + 60000,
        j: JSON.stringify({
          storyDistributionListId: 'list',
          sendStateByConversationId: { peer: { status: 'Sent' } },
        }),
      });
      const input = {
        ourAci: 'me',
        ourConversationId: 'self',
        senderAci: 'alice',
        senderConversationId: 'peer',
        storyTimestamp: now - 10000,
        interactionTimestamp: now,
        kind: 'comment',
        body: 'hello',
      } as const;
      const count = () =>
        db.prepare('SELECT * FROM collieStoryInteractions').all().length;
      saveCollieStoryInteraction(db, {
        ...input,
        senderConversationId: 'stranger',
      });
      assert.equal(count(), 0);
      saveCollieStoryInteraction(db, input);
      saveCollieStoryInteraction(db, input);
      assert.equal(count(), 1);
      db.close();
      db = open();
      assert.equal(count(), 1);
      saveCollieStoryInteraction(db, input);
      assert.equal(count(), 1);
      db.exec('UPDATE messages SET expiresAt=1');
      saveCollieStoryInteraction(db, {
        ...input,
        interactionTimestamp: now + 1,
      });
      assert.equal(count(), 1);
      db.exec('DELETE FROM messages');
      assert.equal(count(), 0);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
