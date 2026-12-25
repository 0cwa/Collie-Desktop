// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import SQL from '@signalapp/sqlcipher';

import type { WritableDB } from '../../sql/Interface.std.ts';
import { DataReader, DataWriter, setupTests } from '../../sql/Server.node.ts';
import {
  SCHEMA_VERSIONS,
  TEST_CDN0_URL,
} from '../../sql/migrations/index.node.ts';
import { getUserVersion } from '../../sql/util.std.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import { getTableData, insertData, updateToVersion } from './helpers.node.ts';

describe('SQL/updateToSchemaVersion1920', () => {
  it('preserves legacy routing data without inferring provenance on upgrade and reopen', () => {
    const newest = SCHEMA_VERSIONS.at(-1)?.version;
    assert.ok(newest != null && newest >= 1920);

    const userDataPath = mkdtempSync(join(tmpdir(), 'Signal-provenance-'));
    const databasePath = join(userDataPath, 'messages.sqlite');
    const key = '01'.repeat(32);
    const ourAci = '00000000-0000-4000-8000-000000000001' as AciString;

    function openProfileDb(): WritableDB {
      const handle = new SQL(databasePath) as WritableDB;
      handle.pragma(`key = "x'${key}'"`);
      handle.initTokenizer();
      handle.pragma('foreign_keys = ON');
      return handle;
    }

    let db: WritableDB | undefined;
    try {
      db = openProfileDb();
      updateToVersion(db, 1910, { userDataPath, cdn0Url: TEST_CDN0_URL });
      assert.equal(getUserVersion(db), 1910);

      const now = Date.now();
      insertData(db, 'conversations', [{ id: 'legacy-conversation' }]);
      DataWriter.saveMessage(
        db,
        {
          id: 'legacy-message',
          type: 'incoming',
          conversationId: 'legacy-conversation',
          received_at: now,
          sent_at: now,
          timestamp: now,
          sourceDevice: 1,
        },
        { ourAci, forceSave: true }
      );
      insertData(db, 'starredMessages', [
        { messageId: 'legacy-message', starredAt: now },
      ]);
      const legacyFields = {
        type: 1,
        timestamp: now,
        attempts: 0,
        receivedAtDate: now,
        urgent: 1,
        story: 0,
        serverTimestamp: now,
        content: Buffer.from([1, 2, 3]),
        messageAgeSec: 0,
        destinationServiceId: ourAci,
        sourceDevice: 1,
      };
      insertData(db, 'unprocessed', [
        {
          ...legacyFields,
          id: 'legacy-encrypted',
          receivedAtCounter: 1,
          serverGuid: 'synthetic-server-guid-1',
          isEncrypted: 1,
        },
        {
          ...legacyFields,
          id: 'legacy-decrypted',
          receivedAtCounter: 2,
          serverGuid: 'synthetic-server-guid-2',
          isEncrypted: 0,
        },
      ]);
      const legacyQueue = getTableData(db, 'unprocessed');
      const legacyStars = getTableData(db, 'starredMessages');
      db.close();
      db = undefined;

      db = openProfileDb();
      setupTests(db, { userDataPath });
      assert.equal(getUserVersion(db), newest);
      db.close();
      db = undefined;

      db = openProfileDb();
      setupTests(db, { userDataPath });
      assert.equal(getUserVersion(db), newest);
      assert.deepEqual(getTableData(db, 'unprocessed'), legacyQueue);
      assert.deepEqual(getTableData(db, 'starredMessages'), legacyStars);

      const message = DataReader.getMessageById(db, 'legacy-message');
      assert.ok(message);
      assert.equal(message.sourceDevice, 1);
      assert.equal(message.verifiedSourceDevice, undefined);
      const queue = DataWriter.getUnprocessedByIdsAndIncrementAttempts(db, [
        'legacy-encrypted',
        'legacy-decrypted',
      ]);
      assert.deepEqual(
        queue.map(row => [
          row.id,
          row.sourceDevice,
          row.sourceDeviceProvenance,
        ]),
        [
          ['legacy-encrypted', 1, null],
          ['legacy-decrypted', 1, null],
        ]
      );
    } finally {
      db?.close();
      rmSync(userDataPath, { recursive: true, force: true });
    }
  });
});
