// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v4 as generateUuid } from 'uuid';

import type { MessageAttributesType } from '../../model-types.std.ts';
import type { WritableDB } from '../../sql/Interface.std.ts';
import { DataReader, DataWriter } from '../../sql/Server.node.ts';
import { SCHEMA_VERSIONS } from '../../sql/migrations/index.node.ts';
import { createDB, updateToVersion } from './helpers.node.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

describe('sql/getFirstMessageIdForConversationInSentAtRange', () => {
  let db: WritableDB;

  beforeEach(() => {
    db = createDB();
    const latestVersion = SCHEMA_VERSIONS.at(-1)?.version;
    assert.isNumber(latestVersion, 'latest SQL schema version is available');
    updateToVersion(db, latestVersion, {
      userDataPath: '/home/x/agent-scratch/Collie-Desktop/jump-to-date',
    });
  });

  afterEach(() => {
    db.close();
  });

  it('returns the first eligible message in the half-open sent_at range', () => {
    const conversationId = generateUuid();
    const anotherConversationId = generateUuid();
    const start = 1_800_000_000_000;
    const end = start + 24 * 60 * 60 * 1000;
    const first = makeMessage(conversationId, start + 100, 3);
    const second = makeMessage(conversationId, start + 200, 4);
    const before = makeMessage(conversationId, start - 1, 1);
    const atEnd = makeMessage(conversationId, end, 5);
    const anotherConversation = makeMessage(
      anotherConversationId,
      start + 50,
      1
    );
    const missingSentAt = {
      ...makeMessage(conversationId, start + 50, 2),
      sent_at: 0,
    };
    const story = {
      ...makeMessage(conversationId, start + 25, 4),
      type: 'story' as const,
      sourceServiceId: generateAci(),
    };

    DataWriter.saveMessages(
      db,
      [second, first, before, atEnd, anotherConversation, story, missingSentAt],
      { forceSave: true, ourAci: generateAci() }
    );

    const legacyRow = DataReader.__dangerouslyRunAbitraryReadOnlySqlQuery(
      db,
      `SELECT sent_at FROM messages WHERE id = '${missingSentAt.id}'`
    );
    assert.deepEqual(legacyRow, [{ sent_at: null }]);

    assert.equal(
      DataReader.getFirstMessageIdForConversationInSentAtRange(
        db,
        conversationId,
        start,
        end
      ),
      missingSentAt.id
    );
    assertUsesSentAtIndex(db, start, end);
  });

  it('returns undefined when the selected day has no messages', () => {
    const conversationId = generateUuid();
    const start = 1_800_000_000_000;

    DataWriter.saveMessages(db, [makeMessage(conversationId, start - 1, 1)], {
      forceSave: true,
      ourAci: generateAci(),
    });

    assert.isUndefined(
      DataReader.getFirstMessageIdForConversationInSentAtRange(
        db,
        conversationId,
        start,
        start + 24 * 60 * 60 * 1000
      )
    );
    assertUsesSentAtIndex(db, start, start + 24 * 60 * 60 * 1000);
  });
});

function makeMessage(
  conversationId: string,
  timestamp: number,
  receivedAt: number
): MessageAttributesType {
  return {
    id: generateUuid(),
    body: 'message',
    type: 'outgoing',
    conversationId,
    sent_at: timestamp,
    received_at: receivedAt,
    timestamp,
  };
}

function assertUsesSentAtIndex(db: WritableDB, start: number, end: number) {
  const plan = DataReader.__dangerouslyRunAbitraryReadOnlySqlQuery(
    db,
    `
      EXPLAIN QUERY PLAN
      SELECT id
      FROM (
        SELECT id, received_at, sent_at AS displayTimestamp
        FROM messages INDEXED BY messages_receipt
        WHERE conversationId = 'test-conversation'
          AND isAddressableMessage IS 1
          AND storyId IS NULL
          AND sent_at >= ${start}
          AND sent_at < ${end}

        UNION ALL

        SELECT id, received_at, timestamp AS displayTimestamp
        FROM messages INDEXED BY messages_receipt
        WHERE conversationId = 'test-conversation'
          AND isAddressableMessage IS 1
          AND storyId IS NULL
          AND sent_at IS NULL
          AND timestamp >= ${start}
          AND timestamp < ${end}
      )
      ORDER BY received_at ASC, displayTimestamp ASC
      LIMIT 1;
    `
  );

  assert.include(JSON.stringify(plan), 'messages_receipt');
}
