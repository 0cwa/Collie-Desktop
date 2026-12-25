// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { cwd } from 'node:process';
import { join } from 'node:path';
import SQL from '@signalapp/sqlcipher';
import type { MessageType } from '../../../sql/Interface.std.ts';
import type { WritableDB } from '../../../sql/Interface.std.ts';
import {
  SCHEMA_VERSIONS,
  TEST_CDN0_URL,
} from '../../../sql/migrations/index.node.ts';
import { DataWriter, setupTests } from '../../../sql/Server.node.ts';
import { ReadStatus } from '../../../messages/MessageReadStatus.std.ts';
import { DurationInSeconds } from '../../../util/durations/index.std.ts';
import { explodePromise } from '../../../util/explodePromise.std.ts';
import { createStarredMessagesLoader } from '../../../services/starredMessagesLoader.std.ts';
import {
  notifyStarredMessagesChanged,
  subscribeToStarredMessages,
} from '../../../services/starredMessagesEvents.std.ts';
import {
  getStarredMessages,
  isMessageStarred,
  setMessageStarred,
} from '../../../sql/server/starredMessages.std.ts';
import {
  createDB,
  getTableData,
  insertData,
  updateToVersion,
} from '../helpers.node.ts';
import type { AciString } from '../../../types/ServiceId.std.ts';

describe('sql/server/starredMessages', () => {
  let db: WritableDB;
  const now = 1_800_000_000_000;

  beforeEach(() => {
    db = createDB();
    setupTests(db, { userDataPath: cwd() });
    insertData(db, 'conversations', [{ id: 'conversation' }]);
  });

  afterEach(() => db.close());

  function makeMessage(
    id: string,
    extra: Partial<MessageType> = {}
  ): MessageType {
    return {
      id,
      type: 'incoming',
      conversationId: 'conversation',
      received_at: now,
      sent_at: now,
      timestamp: now,
      ...extra,
    };
  }

  function save(message: MessageType, forceSave = true): void {
    saveWith(db, message, forceSave);
  }

  function saveWith(
    target: WritableDB,
    message: MessageType,
    forceSave = true
  ): void {
    DataWriter.saveMessage(target, message, {
      ourAci: '00000000-0000-4000-8000-000000000001' as AciString,
      forceSave,
    });
  }

  it('stars locally, survives an in-place save and unstars without wire effects', () => {
    const message = makeMessage('message', { readStatus: ReadStatus.Read });
    save(message);
    const messageCountBefore = db
      .prepare('SELECT COUNT(*) AS count FROM messages')
      .get<{ count: number }>();
    const before = db
      .prepare('SELECT rowid FROM messages WHERE id = $id')
      .get({ id: 'message' });
    assert.equal(setMessageStarred(db, message.id, true, now), true);

    save({ ...message, body: 'edited in place' }, false);
    const after = db
      .prepare('SELECT rowid FROM messages WHERE id = $id')
      .get({ id: 'message' });
    assert.deepEqual(
      after,
      before,
      'saveMessage should update the existing row'
    );
    assert.equal(isMessageStarred(db, message.id), true);
    assert.equal(getStarredMessages(db, undefined, now).length, 1);
    assert.deepEqual(
      db.prepare('SELECT COUNT(*) AS count FROM messages').get(),
      messageCountBefore,
      'starring must not make a message copy'
    );
    assert.deepEqual(
      db
        .prepare('SELECT readStatus FROM messages WHERE id = $id')
        .get({ id: 'message' }),
      { readStatus: ReadStatus.Read }
    );

    assert.equal(setMessageStarred(db, message.id, false, now), true);
    assert.equal(isMessageStarred(db, message.id), false);
    assert.deepEqual(db.prepare('SELECT * FROM jobs').all(), []);
    assert.deepEqual(db.prepare('SELECT * FROM pinnedMessages').all(), []);
  });

  it('discards an older list read that finishes after unstarring', async () => {
    const message = makeMessage('message');
    save(message);
    assert.equal(setMessageStarred(db, message.id, true, now), true);

    const beforeUnstar = getStarredMessages(db, 'conversation', now);
    assert.deepEqual(
      beforeUnstar.map(row => row.id),
      [message.id]
    );
    const delayedRead = explodePromise<typeof beforeUnstar>();
    let firstRead = true;
    let displayed: typeof beforeUnstar | undefined;
    const loader = createStarredMessagesLoader(
      async () => {
        if (firstRead) {
          firstRead = false;
          return delayedRead.promise;
        }
        return getStarredMessages(db, 'conversation', now);
      },
      rows => {
        displayed = rows;
      }
    );

    const olderRefresh = loader.refresh();
    assert.equal(setMessageStarred(db, message.id, false, now), true);
    await loader.refresh();
    assert.deepEqual(displayed, []);

    delayedRead.resolve(beforeUnstar);
    await olderRefresh;
    assert.deepEqual(displayed, []);
  });

  it('hides an unloaded original after redaction and discards a pending app-wide read', async () => {
    const message = makeMessage('message', { body: 'original message' });
    save(message);
    assert.equal(setMessageStarred(db, message.id, true, now), true);

    const beforeDeletion = getStarredMessages(db, undefined, now);
    const pending = explodePromise<typeof beforeDeletion>();
    let readCount = 0;
    let displayed: typeof beforeDeletion = [];
    let refreshedAfterDeletion: Promise<void> | undefined;
    const loader = createStarredMessagesLoader(
      async () => {
        readCount += 1;
        if (readCount === 2) {
          return pending.promise;
        }
        return getStarredMessages(db, undefined, now);
      },
      rows => {
        displayed = rows;
      }
    );
    const unsubscribe = subscribeToStarredMessages(removedIds => {
      displayed = displayed.filter(row => !removedIds.includes(row.id));
      refreshedAfterDeletion = loader.refresh();
    });

    try {
      await loader.refresh();
      assert.deepEqual(
        displayed.map(row => row.body),
        ['original message']
      );
      const olderRefresh = loader.refresh();

      save({ ...message, body: undefined, deletedForEveryone: true }, false);
      notifyStarredMessagesChanged([message.id]);
      assert.deepEqual(displayed, []);
      assert.ok(refreshedAfterDeletion);
      await refreshedAfterDeletion;
      pending.resolve(beforeDeletion);
      await olderRefresh;
      assert.deepEqual(displayed, []);
    } finally {
      unsubscribe();
    }
  });

  it('upgrades a version 1900 database and keeps the star after reopening', () => {
    const userDataPath = mkdtempSync(
      join(tmpdir(), 'Signal-starred-messages-')
    );
    const databasePath = join(userDataPath, 'messages.sqlite');
    let profileDb: WritableDB | undefined;
    function openProfileDb(): WritableDB {
      const handle = new SQL(databasePath) as WritableDB;
      handle.initTokenizer();
      return handle;
    }
    const scrubberIndex = `
      SELECT sql FROM sqlite_schema
      WHERE type = 'index' AND name = 'messages_conversation_sent_at'
    `;
    try {
      profileDb = openProfileDb();
      updateToVersion(profileDb, 1900, {
        userDataPath,
        cdn0Url: TEST_CDN0_URL,
      });
      assert.equal(profileDb.pragma('user_version', { simple: true }), 1900);
      const indexBefore = profileDb.prepare(scrubberIndex).get();
      assert.ok(indexBefore, 'the version 1900 scrubber index should exist');
      assert.equal(
        profileDb
          .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'starredMessages'")
          .get(),
        undefined
      );
      insertData(profileDb, 'conversations', [{ id: 'conversation' }]);
      const message = makeMessage('persisted', { body: 'original message' });
      saveWith(profileDb, message);
      const messagesBefore = getTableData(profileDb, 'messages');
      profileDb.close();
      profileDb = undefined;

      profileDb = openProfileDb();
      setupTests(profileDb, { userDataPath });
      assert.equal(
        profileDb.pragma('user_version', { simple: true }),
        SCHEMA_VERSIONS.at(-1)?.version
      );
      assert.deepEqual(profileDb.prepare(scrubberIndex).get(), indexBefore);
      assert.deepEqual(getTableData(profileDb, 'messages'), messagesBefore);
      assert.deepEqual(getStarredMessages(profileDb, 'conversation', now), []);
      assert.equal(setMessageStarred(profileDb, message.id, true, now), true);
      profileDb.close();
      profileDb = undefined;

      profileDb = openProfileDb();
      setupTests(profileDb, { userDataPath });
      assert.equal(isMessageStarred(profileDb, message.id, now), true);
      assert.deepEqual(
        getStarredMessages(profileDb, 'conversation', now).map(item => item.id),
        ['persisted']
      );
      profileDb.prepare('DELETE FROM messages WHERE id = $id').run({
        id: message.id,
      });
      assert.equal(
        profileDb.prepare('SELECT 1 FROM starredMessages').get(),
        undefined
      );
    } finally {
      profileDb?.close();
      rmSync(userDataPath, { recursive: true, force: true });
    }
  });

  it('hides tombstoned, erased, view-once and expired messages on listing', () => {
    const messages = [
      makeMessage('tombstone', { deletedForEveryone: true }),
      makeMessage('erased', { isErased: true }),
      makeMessage('view-once', { isViewOnce: true }),
      makeMessage('story', { type: 'story' }),
      makeMessage('expired', {
        expireTimer: DurationInSeconds.MINUTE,
        expirationStartTimestamp: now - 60_000,
      }),
      makeMessage('system', { type: 'timer-notification' }),
      makeMessage('live'),
    ];
    for (const message of messages) {
      save(message);
      // Simulate an existing local marker from an earlier eligible state.
      db.prepare(
        'INSERT INTO starredMessages (messageId, starredAt) VALUES ($messageId, $starredAt)'
      ).run({ messageId: message.id, starredAt: now });
    }

    assert.deepEqual(
      getStarredMessages(db, undefined, now).map(item => item.id),
      ['live']
    );
    for (const message of messages.filter(item => item.id !== 'live')) {
      assert.equal(setMessageStarred(db, message.id, true, now), false);
    }
  });

  it('removes a marker when an existing message becomes a redaction tombstone', () => {
    const message = makeMessage('message');
    save(message);
    assert.equal(setMessageStarred(db, message.id, true, now), true);
    save({ ...message, deletedForEveryone: true }, false);
    assert.equal(isMessageStarred(db, message.id, now), false);
    assert.equal(
      db
        .prepare('SELECT 1 FROM starredMessages WHERE messageId = $messageId')
        .get({ messageId: 'message' }),
      undefined
    );
  });

  it('removes a marker when a message is replaced by a story', () => {
    const message = makeMessage('message');
    save(message);
    assert.equal(setMessageStarred(db, message.id, true, now), true);
    save({ ...message, type: 'story' }, false);
    assert.equal(isMessageStarred(db, message.id, now), false);
    assert.equal(
      db
        .prepare('SELECT 1 FROM starredMessages WHERE messageId = $messageId')
        .get({ messageId: 'message' }),
      undefined
    );
  });

  it('removes its marker when the original message is deleted or expired', () => {
    const message = makeMessage('message');
    save(message);
    setMessageStarred(db, message.id, true, now);
    db.prepare('DELETE FROM messages WHERE id = $id').run({ id: message.id });
    assert.equal(isMessageStarred(db, message.id), false);
    assert.deepEqual(getStarredMessages(db, undefined, now), []);

    const expiring = makeMessage('expiring', {
      expireTimer: DurationInSeconds.fromSeconds(1),
      expirationStartTimestamp: now,
    });
    save(expiring);
    assert.equal(setMessageStarred(db, expiring.id, true, now), true);
    assert.deepEqual(getStarredMessages(db, undefined, now), [
      {
        id: expiring.id,
        conversationId: 'conversation',
        body: null,
        expiresAt: now + 1000,
        sentAt: now,
        starredAt: now,
        type: 'incoming',
        sourceServiceId: null,
        attachmentContentType: null,
        attachmentFileName: null,
        attachmentCount: 0,
        hasSticker: 0,
      },
    ]);
    assert.deepEqual(getStarredMessages(db, undefined, now + 1000), []);
    db.prepare('DELETE FROM messages WHERE id = $id').run({ id: expiring.id });
    assert.equal(isMessageStarred(db, expiring.id, now + 1000), false);
    assert.equal(
      db
        .prepare('SELECT 1 FROM starredMessages WHERE messageId = $messageId')
        .get({ messageId: expiring.id }),
      undefined
    );
  });

  it('preserves the marker when local attachment data is removed', () => {
    const message = makeMessage('attachment');
    save(message);
    setMessageStarred(db, message.id, true, now);
    db.prepare(
      'DELETE FROM message_attachments WHERE messageId = $messageId'
    ).run({ messageId: message.id });
    assert.equal(isMessageStarred(db, message.id), true);
  });
});
