// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { cwd } from 'node:process';

import type { WritableDB } from '../../../sql/Interface.std.ts';
import { DataReader, setupTests } from '../../../sql/Server.node.ts';
import { sql } from '../../../sql/util.std.ts';
import { createDB, explain, insertData } from '../helpers.node.ts';

describe('sql/server/conversation history scrubber', () => {
  let db: WritableDB;

  beforeEach(() => {
    db = createDB();
    setupTests(db, { userDataPath: cwd() });
    insertData(db, 'conversations', [{ id: 'c1' }]);
  });

  afterEach(() => {
    db.close();
  });

  function insertMessages(count: number, startIndex = 0): void {
    insertData(
      db,
      'messages',
      Array.from({ length: count }, (_, offset) => {
        const index = startIndex + offset;
        return {
          id: `m${index}`,
          conversationId: 'c1',
          received_at: index + 1,
          // The oldest date arrives after a newer one. received_at is a timeline
          // ordering counter; sent_at is the date users expect to seek by.
          sent_at: index === 0 ? 50_000 : (index - 1) * 1_000,
          type: 'incoming',
        };
      })
    );
  }

  it('only enables the scrubber when 50 eligible messages remain', () => {
    insertMessages(49);
    assert.equal(
      DataReader.getConversationHistoryScrubberMetrics(db, {
        conversationId: 'c1',
        includeStoryReplies: false,
      }),
      undefined
    );

    insertMessages(1, 49);
    const metrics = DataReader.getConversationHistoryScrubberMetrics(db, {
      conversationId: 'c1',
      includeStoryReplies: false,
    });
    assert.deepEqual(metrics, {
      count: 50,
      oldestSentAt: 0,
      newestSentAt: 50_000,
    });
  });

  it('seeks to the closest sent date across sparse dates and deleted endpoints', () => {
    insertMessages(52);
    db.prepare('UPDATE messages SET sent_at = ? WHERE id = ?').run([
      90_000,
      'm0',
    ]);
    insertData(db, 'messages', [
      {
        id: 'story',
        conversationId: 'c1',
        received_at: 51,
        sent_at: 60_000,
        type: 'story',
      },
    ]);

    // The target message is outside any currently loaded window; resolving its
    // ID lets the existing scrollToMessage path load the centered window.
    assert.equal(
      DataReader.getMessageIdNearestToSentAt(db, {
        conversationId: 'c1',
        includeStoryReplies: false,
        sentAt: 23_100,
      }),
      'm24'
    );

    db.prepare('DELETE FROM messages WHERE id IN (?, ?)').run(['m1', 'm0']);
    const afterDelete = DataReader.getConversationHistoryScrubberMetrics(db, {
      conversationId: 'c1',
      includeStoryReplies: false,
    });
    assert.deepEqual(afterDelete, {
      count: 50,
      oldestSentAt: 1_000,
      newestSentAt: 50_000,
    });
  });

  it('uses the conversation-scoped sent date index for seeks', () => {
    const queries = [
      sql`
        SELECT count(1) FROM (
          SELECT 1 FROM messages
          WHERE conversationId = ${'c1'} AND isStory IS 0
          LIMIT 50
        );
      `,
      sql`
        SELECT sent_at FROM messages
        WHERE conversationId = ${'c1'} AND isStory IS 0
        ORDER BY sent_at ASC, received_at ASC
        LIMIT 1;
      `,
      sql`
        SELECT id FROM messages
        WHERE
          conversationId = ${'c1'} AND
          isStory IS 0 AND
          sent_at >= ${20_000}
        ORDER BY sent_at ASC, received_at ASC
        LIMIT 1;
      `,
    ];
    for (const query of queries) {
      assert.match(explain(db, query), /messages_conversation_sent_at/);
    }
  });

  it('returns oldest timestamp and active 15-minute buckets for jump to date', () => {
    const day1 = Date.UTC(2026, 4, 1, 10, 5);
    const day1Later = Date.UTC(2026, 4, 1, 10, 12);
    const day3 = Date.UTC(2026, 4, 3, 18, 40);
    insertData(db, 'messages', [
      {
        id: 'j1',
        conversationId: 'c1',
        received_at: 1,
        sent_at: day1,
        type: 'incoming',
        body: 'first',
      },
      {
        id: 'j2',
        conversationId: 'c1',
        received_at: 2,
        sent_at: day1Later,
        type: 'incoming',
        body: 'same bucket',
      },
      {
        id: 'j3',
        conversationId: 'c1',
        received_at: 3,
        sent_at: day3,
        type: 'outgoing',
        body: 'third day',
      },
    ]);

    const activity = DataReader.getJumpToDateActivity(
      db,
      'c1',
      Date.UTC(2026, 4, 1, 0, 0),
      Date.UTC(2026, 5, 1, 0, 0)
    );
    assert.equal(activity.oldestTimestamp, day1);
    assert.equal(activity.activeBuckets.length, 2);
  });
});
