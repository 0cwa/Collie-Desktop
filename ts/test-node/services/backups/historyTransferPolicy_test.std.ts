// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import {
  decideHistoryTransferMessage,
  type HistoryTransferMessageFacts,
  type HistoryTransferMatch,
} from '../../../services/backups/historyTransferPolicy.std.ts';

const source: HistoryTransferMessageFacts = {
  hasStableIdentity: true,
  sentAt: 100,
  isViewOnce: false,
  isErasedOrDeleted: false,
};
const local: HistoryTransferMatch = {
  id: 'original-local-id',
  isViewOnce: false,
  isErasedOrDeleted: false,
};
const args = {
  source,
  matches: [],
  hasDeletionRecord: false,
  now: 200,
};

describe('historyTransferPolicy', () => {
  it('inserts a retained message with no existing exact match', () => {
    assert.deepEqual(decideHistoryTransferMessage(args), { type: 'insert' });
  });

  it('preserves the existing message ID on a second transfer', () => {
    assert.deepEqual(
      decideHistoryTransferMessage({ ...args, matches: [local] }),
      {
        type: 'existing',
        id: local.id,
      }
    );
  });

  it('does not choose between multiple exact matches', () => {
    assert.deepEqual(
      decideHistoryTransferMessage({
        ...args,
        matches: [local, { ...local, id: 'another-match' }],
      }),
      { type: 'skip', reason: 'ambiguous' }
    );
  });

  it('does not restore a locally recorded deletion', () => {
    assert.deepEqual(
      decideHistoryTransferMessage({ ...args, hasDeletionRecord: true }),
      { type: 'skip', reason: 'erased' }
    );
  });

  for (const facts of [{ isViewOnce: true }, { isErasedOrDeleted: true }]) {
    it(`does not import source ${Object.keys(facts)[0]}`, () => {
      assert.deepEqual(
        decideHistoryTransferMessage({
          ...args,
          source: { ...source, ...facts },
        }),
        { type: 'skip', reason: 'erased' }
      );
    });
    it(`does not backfill media for existing ${Object.keys(facts)[0]}`, () => {
      assert.deepEqual(
        decideHistoryTransferMessage({
          ...args,
          matches: [{ ...local, ...facts }],
        }),
        { type: 'skip', reason: 'erased' }
      );
    });
  }

  it('retains current desktop message-age policy', () => {
    assert.deepEqual(
      decideHistoryTransferMessage({ ...args, messageAgeCutoff: 101 }),
      { type: 'skip', reason: 'retention' }
    );
    assert.deepEqual(
      decideHistoryTransferMessage({ ...args, messageAgeCutoff: 100 }),
      { type: 'insert' }
    );
  });

  it('skips messages at or past the original expiration deadline', () => {
    assert.deepEqual(
      decideHistoryTransferMessage({
        ...args,
        source: { ...source, expirationAt: 200 },
      }),
      { type: 'skip', reason: 'retention' }
    );
    assert.deepEqual(
      decideHistoryTransferMessage({
        ...args,
        matches: [{ ...local, expirationAt: 199 }],
      }),
      { type: 'skip', reason: 'retention' }
    );
  });

  it('fails closed on an invalid time or ambiguous message identity', () => {
    assert.deepEqual(
      decideHistoryTransferMessage({
        ...args,
        source: { ...source, hasStableIdentity: false },
      }),
      { type: 'skip', reason: 'unaddressable' }
    );
    assert.deepEqual(
      decideHistoryTransferMessage({
        ...args,
        source: { ...source, sentAt: Number.NaN },
      }),
      { type: 'skip', reason: 'unaddressable' }
    );
    assert.deepEqual(
      decideHistoryTransferMessage({ ...args, messageAgeCutoff: Number.NaN }),
      { type: 'skip', reason: 'retention' }
    );
    assert.deepEqual(
      decideHistoryTransferMessage({
        ...args,
        source: { ...source, expirationAt: Number.NaN },
      }),
      { type: 'skip', reason: 'retention' }
    );
  });
});
