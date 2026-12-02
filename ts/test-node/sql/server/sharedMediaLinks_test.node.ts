// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { cwd } from 'node:process';
import { useFakeTimers } from 'sinon';
import type { MessageAttributesType } from '../../../model-types.std.ts';
import type { WritableDB } from '../../../sql/Interface.std.ts';
import {
  DataReader,
  DataWriter,
  setupTests,
} from '../../../sql/Server.node.ts';
import { generateAci } from '../../../test-helpers/serviceIdUtils.std.ts';
import { DurationInSeconds } from '../../../util/durations/index.std.ts';
import { createDB, insertData } from '../helpers.node.ts';

const OUR_ACI = generateAci();

describe('sql/server Shared Media links', () => {
  let db: WritableDB;

  beforeEach(() => {
    db = createDB();
    setupTests(db, { userDataPath: cwd() });
    insertData(db, 'conversations', [{ id: 'chat' }, { id: 'other' }]);
  });

  afterEach(() => db.close());

  function save(
    id: string,
    timestamp: number,
    overrides: Partial<MessageAttributesType> = {},
    forceSave = true
  ): void {
    DataWriter.saveMessage(
      db,
      {
        id,
        conversationId: 'chat',
        type: 'incoming',
        received_at: timestamp,
        sent_at: timestamp,
        timestamp,
        ...overrides,
      },
      { ourAci: OUR_ACI, forceSave }
    );
  }

  function links(
    limit = 50,
    cursor?: { id: string; receivedAt: number; sentAt: number }
  ) {
    return DataReader.getSortedNonAttachmentMedia(db, {
      conversationId: 'chat',
      type: 'links',
      order: 'older',
      limit,
      messageId: cursor?.id,
      receivedAt: cursor?.receivedAt,
      sentAt: cursor?.sentAt,
    }).map(item => {
      assert.equal(item.type, 'link');
      return item;
    });
  }

  it('finds multiple safe text links and coalesces them with saved previews', () => {
    save('plain', 3, {
      body: 'https://signal.org/a, https://signal.org/b and https://user:pass@signal.org/private',
    });
    assert.ok(DataReader.hasMedia(db, 'chat'), 'plain links open Shared Media');

    save('mixed', 2, {
      type: 'outgoing',
      body: 'https://signal.org/c/ followed by https://signal.org/d',
      preview: [{ url: 'https://signal.org/c/', title: 'Saved preview' }],
    });
    save('legacy', 1, {
      preview: [
        { url: 'https://signal.org/legacy', title: 'Older preview' },
        { url: 'https://signal.org/another-legacy', title: 'Another preview' },
      ],
    });
    save('unrelated', 4, {
      body: 'https://signal.org/elsewhere',
      conversationId: 'other',
    });

    assert.deepEqual(
      links().map(({ message, preview, isTextOnly }) => [
        message.id,
        message.type,
        preview.url,
        preview.title,
        isTextOnly,
      ]),
      [
        ['plain', 'incoming', 'https://signal.org/a', undefined, true],
        ['plain', 'incoming', 'https://signal.org/b', undefined, true],
        [
          'mixed',
          'outgoing',
          'https://signal.org/c/',
          'Saved preview',
          undefined,
        ],
        ['mixed', 'outgoing', 'https://signal.org/d', undefined, true],
        [
          'legacy',
          'incoming',
          'https://signal.org/legacy',
          'Older preview',
          undefined,
        ],
        [
          'legacy',
          'incoming',
          'https://signal.org/another-legacy',
          'Another preview',
          undefined,
        ],
      ]
    );
  });

  it('pages by original message, across rejected candidates and timestamp ties', () => {
    save('a', 1, { body: 'https://signal.org/old' });
    save('b', 1, { body: 'https://signal.org/new https://signal.org/another' });
    for (let index = 0; index < 55; index += 1) {
      save(`reject-${index}`, index + 2, { body: 'Not a link: https://' });
    }

    const first = links(1);
    assert.deepEqual(
      first.map(item => item.message.id),
      ['b', 'b']
    );
    const second = links(1, first[0]?.message);
    assert.deepEqual(
      second.map(item => item.message.id),
      ['a']
    );
    assert.deepEqual(links(1, second[0]?.message), []);
  });

  it('reads the current originals and excludes expired and view-once messages', () => {
    save('edited', 1, { body: 'https://signal.org/old' });
    save('deleted', 2, { body: 'https://signal.org/deleted' });
    save('view-once', 3, {
      body: 'https://signal.org/view-once',
      isViewOnce: true,
    });
    const expiresAt = Date.now() + 1_000;
    const clock = useFakeTimers({ now: expiresAt - 1, toFake: ['Date'] });
    try {
      save('expiring', 4, {
        body: 'https://signal.org/expiring',
        expirationStartTimestamp: expiresAt - 1_000,
        expireTimer: DurationInSeconds.fromSeconds(1),
      });
      assert.deepEqual(
        links().map(item => item.message.id),
        ['expiring', 'deleted', 'edited']
      );
      clock.tick(1);
      assert.deepEqual(
        links().map(item => item.message.id),
        ['deleted', 'edited']
      );
      DataWriter.removeMessages(db, ['expiring']);
    } finally {
      clock.restore();
    }

    save(
      'edited',
      1,
      {
        body: 'https://signal.org/current',
        editHistory: [
          { timestamp: 1, received_at: 1, body: 'https://signal.org/old' },
        ],
      },
      false
    );
    DataWriter.removeMessages(db, ['deleted']);
    assert.deepEqual(
      links().map(item => item.preview.url),
      ['https://signal.org/current']
    );

    save('edited', 1, { body: 'No links remain' }, false);
    assert.deepEqual(links(), []);
    assert.equal(DataReader.hasMedia(db, 'chat'), false);
  });
});
