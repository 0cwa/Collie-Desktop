// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import {
  matchesMessageTextFilters,
  parseMessageTextFilters,
} from '../../util/messageTextFilters.std.ts';

describe('messageTextFilters', () => {
  it('combines global and chat phrases, trims and deduplicates', () => {
    assert.deepEqual(
      parseMessageTextFilters('  Global\r\n\r\nShared ', 'SHARED\nChat'),
      ['global', 'shared', 'chat']
    );
  });

  it('matches literal phrases anywhere in a body, ignoring case', () => {
    const rules = parseMessageTextFilters('Price: $5.00');
    assert.isTrue(
      matchesMessageTextFilters({ body: 'The PRICE: $5.00 total' }, rules)
    );
    assert.isFalse(
      matchesMessageTextFilters({ body: 'The price: $5x00 total' }, rules)
    );
  });

  it('matches an attachment caption even in a message without a body', () => {
    const rules = parseMessageTextFilters('spoiler');
    assert.isTrue(
      matchesMessageTextFilters(
        { attachments: [{}, { caption: 'Spoiler alert' }] },
        rules
      )
    );
  });

  it('keeps quoted text readable when the new message does not match', () => {
    const reply = { body: 'Thanks!', quote: { text: 'Spoiler alert' } };
    assert.isFalse(
      matchesMessageTextFilters(reply, parseMessageTextFilters('spoiler'))
    );
  });

  it('leaves messages visible with blank rules or missing text', () => {
    assert.isFalse(
      matchesMessageTextFilters(
        { body: 'Any message' },
        parseMessageTextFilters('  \n')
      )
    );
    assert.isFalse(
      matchesMessageTextFilters({}, parseMessageTextFilters('hide me'))
    );
  });
});
