// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { assert } from 'chai';

import {
  getEmptyState,
  getLocalDateFilterTimestamp,
  reducer,
} from '../../../state/ducks/search.preload.ts';

describe('search date filters', () => {
  it('uses the next local midnight across daylight-saving transitions', () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';

    try {
      const start = getLocalDateFilterTimestamp('2026-03-08', false);
      const end = getLocalDateFilterTimestamp('2026-03-08', true);
      assert.ok(start != null && end != null);
      assert.strictEqual(end - start, 23 * 60 * 60 * 1000);

      const fallStart = getLocalDateFilterTimestamp('2026-11-01', false);
      const fallEnd = getLocalDateFilterTimestamp('2026-11-01', true);
      assert.ok(fallStart != null && fallEnd != null);
      assert.strictEqual(fallEnd - fallStart, 25 * 60 * 60 * 1000);
    } finally {
      if (previousTimezone == null) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTimezone;
      }
    }
  });

  it('rejects results from an earlier same-query filter request', () => {
    const initialState = { ...getEmptyState(), query: 'needle' };
    const filteredState = reducer(initialState, {
      type: 'SEARCH_MESSAGE_FILTERS_UPDATE',
      payload: { dateFrom: '2026-03-08' },
    });

    const result = reducer(filteredState, {
      type: 'SEARCH_MESSAGES_RESULTS_FULFILLED',
      payload: {
        messages: [],
        query: 'needle',
        messageSearchRequestCounter: initialState.messageSearchRequestCounter,
      },
    });

    assert.strictEqual(result, filteredState);
  });

  it('accepts pending results when the same search is refocused', () => {
    const pending = {
      ...getEmptyState(),
      query: 'needle',
      messagesLoading: true,
    };
    const refocusedGlobal = reducer(
      { ...pending, globalSearch: true },
      { type: 'SEARCH_START', payload: null }
    );
    const refocusedConversation = reducer(
      { ...pending, searchConversationId: 'conversation' },
      {
        type: 'SEARCH_IN_CONVERSATION',
        payload: { searchConversationId: 'conversation' },
      }
    );

    for (const refocused of [refocusedGlobal, refocusedConversation]) {
      const fulfilled = reducer(refocused, {
        type: 'SEARCH_MESSAGES_RESULTS_FULFILLED',
        payload: {
          messages: [],
          query: 'needle',
          messageSearchRequestCounter: pending.messageSearchRequestCounter,
        },
      });
      assert.strictEqual(fulfilled.messagesLoading, false);
    }
  });
});
