// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import SQL from '@signalapp/sqlcipher';

import { initialize, finishInterruptedRekey } from '../../sql/Server.node.ts';
import { TEST_CDN0_URL } from '../../sql/migrations/index.node.ts';
import type { WritableDB } from '../../sql/Interface.std.ts';

const OLD_KEY = 'aa'.repeat(32);
const NEW_KEY = 'bb'.repeat(32);

function open(path: string, key: string): WritableDB {
  const db = new SQL(path) as WritableDB;
  db.pragma(`key = "x'${key}'"`);
  return db;
}

function readRows(path: string, key: string): Array<string> {
  const db = open(path, key);
  try {
    return db
      .prepare('SELECT value FROM sentinel ORDER BY id')
      .all<{ value: string }>()
      .map(row => row.value);
  } finally {
    db.close();
  }
}

describe('SQL passphrase lock rekey', () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'collie-passphrase-rekey-'));
    const sqlDir = join(dir, 'sql');
    mkdirSync(sqlDir);
    path = join(sqlDir, 'db.sqlite');
    const db = open(path, OLD_KEY);
    db.pragma('journal_mode = WAL');
    db.exec(
      "CREATE TABLE sentinel (id INTEGER PRIMARY KEY, value TEXT); INSERT INTO sentinel VALUES (1, 'first'), (2, 'second')"
    );
    db.close();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('recovers before rekey and preserves the same database with the new key', () => {
    const { ino } = statSync(path);
    finishInterruptedRekey(path, NEW_KEY, OLD_KEY);
    assert.deepEqual(readRows(path, NEW_KEY), ['first', 'second']);
    assert.throws(() => readRows(path, OLD_KEY), /not a database/i);
    assert.equal(statSync(path).ino, ino);
  });

  it('recovers when the process exits after rekey but before the final WAL checkpoint', () => {
    const { env } = process;
    const child = spawnSync(
      process.execPath,
      [
        '-e',
        `
          const { default: SQL } = require('@signalapp/sqlcipher');
          const [path, oldKey, newKey] = process.argv.slice(1);
          const db = new SQL(path);
          db.pragma(\`key = "x'\${oldKey}'"\`);
          db.pragma('journal_mode = WAL');
          db.exec("INSERT INTO sentinel VALUES (3, 'committed WAL row')");
          db.pragma('wal_checkpoint(TRUNCATE)');
          db.pragma(\`rekey = "x'\${newKey}'"\`);
          process.exit(77);
        `,
        path,
        OLD_KEY,
        NEW_KEY,
      ],
      {
        encoding: 'utf8',
        env: { ...env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: undefined },
      }
    );
    assert.equal(child.status, 77, child.error?.message ?? child.stderr);

    const { ino } = statSync(path);
    finishInterruptedRekey(path, NEW_KEY, OLD_KEY);
    assert.deepEqual(readRows(path, NEW_KEY), [
      'first',
      'second',
      'committed WAL row',
    ]);
    assert.throws(() => readRows(path, OLD_KEY), /not a database/i);
    assert.equal(statSync(path).ino, ino);

    const recovered = readFileSync(path);
    finishInterruptedRekey(path, NEW_KEY, OLD_KEY);
    assert.deepEqual(readFileSync(path), recovered);
  });

  it('preserves the database when neither recovery key is valid', () => {
    const before = readFileSync(path);
    assert.throws(
      () => finishInterruptedRekey(path, NEW_KEY, 'cc'.repeat(32)),
      /not a database/i
    );
    assert.deepEqual(readFileSync(path), before);
    assert.deepEqual(readRows(path, OLD_KEY), ['first', 'second']);
  });

  it('rejects invalid key material before touching the database', () => {
    const before = readFileSync(path);
    assert.throws(
      () => finishInterruptedRekey(path, 'not a SQLCipher key', OLD_KEY),
      /invalid recovery key/
    );
    assert.deepEqual(readFileSync(path), before);
  });

  it('never creates or initializes a missing or empty locked database', () => {
    rmSync(path);
    const openLocked = (previousKey?: string) =>
      initialize({
        appVersion: '1.0.0',
        cdn0Url: TEST_CDN0_URL,
        configDir: dir,
        key: NEW_KEY,
        passphraseLock: { previousKey },
        isPrimary: true,
      });
    assert.throws(() => openLocked(), /existing database file required/);
    assert.throws(() => openLocked(OLD_KEY), /existing database file required/);
    assert.equal(existsSync(path), false);

    writeFileSync(path, '');
    assert.throws(() => openLocked(), /existing database file required/);
    assert.throws(() => openLocked(OLD_KEY), /existing database file required/);
    assert.equal(statSync(path).size, 0);
  });
});
