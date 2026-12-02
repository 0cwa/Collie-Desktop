// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { cwd } from 'node:process';

import type { WritableDB } from '../../../sql/Interface.std.ts';
import { DataReader, setupTests } from '../../../sql/Server.node.ts';
import { generateAci } from '../../../test-helpers/serviceIdUtils.std.ts';
import { createDB, insertData } from '../helpers.node.ts';

const ALICE = generateAci();
const BOB = generateAci();

describe('sql/server/searchMessages filters', () => {
  let db: WritableDB;
  let counter = 0;

  beforeEach(() => {
    counter = 0;
    db = createDB();
    setupTests(db, { userDataPath: cwd() });
    insertData(db, 'conversations', [{ id: 'group' }, { id: 'direct' }]);
  });

  afterEach(() => db.close());

  function addMessage({
    conversationId = 'group',
    receivedAtMs,
    sourceServiceId,
    source,
    type = 'incoming',
  }: {
    conversationId?: string;
    receivedAtMs: number;
    sourceServiceId?: string;
    source?: string;
    type?: 'incoming' | 'outgoing';
  }): string {
    counter += 1;
    const id = `search-filter-${counter}`;
    insertData(db, 'messages', [
      {
        id,
        json: JSON.stringify({ id }),
        conversationId,
        body: 'needle',
        type,
        sourceServiceId: sourceServiceId ?? null,
        source: source ?? null,
        received_at: receivedAtMs,
        received_at_ms: receivedAtMs,
        sent_at: receivedAtMs,
      },
    ]);
    return id;
  }

  function search(
    args: Parameters<typeof DataReader.searchMessages>[1]
  ): Array<string> {
    return DataReader.searchMessages(db, args).map(message => message.id);
  }

  it('uses inclusive start and exclusive next-day end bounds', () => {
    addMessage({ receivedAtMs: 999 });
    const atStart = addMessage({ receivedAtMs: 1_000 });
    const beforeEnd = addMessage({ receivedAtMs: 1_999 });
    addMessage({ receivedAtMs: 2_000 });

    assert.deepEqual(
      search({
        query: 'needle',
        filterByUnread: false,
        receivedAtStart: 1_000,
        receivedAtEnd: 2_000,
      }),
      [beforeEnd, atStart]
    );
  });

  it('filters group results by the actual sender before applying the limit', () => {
    addMessage({ receivedAtMs: 3_000, sourceServiceId: BOB });
    const aliceInGroup = addMessage({
      receivedAtMs: 2_000,
      sourceServiceId: ALICE,
    });
    addMessage({
      receivedAtMs: 4_000,
      sourceServiceId: ALICE,
      conversationId: 'direct',
    });

    assert.deepEqual(
      search({
        query: 'needle',
        conversationId: 'group',
        filterByUnread: false,
        authorServiceId: ALICE,
        options: { limit: 1 },
      }),
      [aliceInGroup]
    );
  });

  it('supports self-authored global results and legacy phone authors', () => {
    const outgoing = addMessage({ receivedAtMs: 2_000, type: 'outgoing' });
    addMessage({ receivedAtMs: 3_000, sourceServiceId: ALICE });
    const legacyAuthor = addMessage({
      receivedAtMs: 1_000,
      source: '+15550000001',
    });

    assert.deepEqual(
      search({ query: 'needle', filterByUnread: false, authorIsSelf: true }),
      [outgoing]
    );
    assert.deepEqual(
      search({
        query: 'needle',
        filterByUnread: false,
        authorPhone: '+15550000001',
      }),
      [legacyAuthor]
    );
  });
});
