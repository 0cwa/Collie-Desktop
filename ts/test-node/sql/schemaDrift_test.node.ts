// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific fixture.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import SQL from '@signalapp/sqlcipher';

import type { WritableDB } from '../../sql/Interface.std.ts';
import { setupTests } from '../../sql/Server.node.ts';
import {
  SCHEMA_VERSIONS,
  TEST_CDN0_URL,
} from '../../sql/migrations/index.node.ts';
import { getUserVersion } from '../../sql/util.std.ts';
import { updateToVersion } from './helpers.node.ts';

// Keep this checkpoint when adding a migration so every Collie migration
// continues to run against an existing profile as well as a fresh one.
const UPGRADE_FROM = 1890;
const PROFILE_ITEM = 'schema-drift-fixture';
const PROFILE_JSON = JSON.stringify({ id: PROFILE_ITEM, value: true });

type SchemaEntry = Readonly<{
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
}>;

function readSchema(db: WritableDB): ReadonlyArray<SchemaEntry> {
  // Physical page numbers and generated query planner statistics can differ
  // with the data. Keep persistent tables, indexes, views and triggers.
  return db
    .prepare(
      `SELECT type, name, tbl_name, sql
       FROM sqlite_schema
       WHERE name NOT IN ('sqlite_stat1', 'sqlite_stat4')
       ORDER BY type, name`
    )
    .all<SchemaEntry>();
}

function withOpenDatabase<T>(
  path: string,
  key: string,
  run: (db: WritableDB) => T
): T {
  const db = new SQL(path) as WritableDB;
  try {
    db.pragma(`key = "x'${key}'"`);
    db.pragma('foreign_keys = ON');
    db.initTokenizer();
    return run(db);
  } finally {
    db.close();
  }
}

describe('SQL schema drift', () => {
  it('converges a persisted encrypted profile and a fresh database', () => {
    const newest = SCHEMA_VERSIONS.at(-1)?.version;
    assert.ok(newest != null && newest > UPGRADE_FROM);

    const root = mkdtempSync(join(tmpdir(), 'Collie-schema-'));
    const upgradeDir = join(root, 'upgraded');
    const freshDir = join(root, 'fresh');
    const upgradedPath = join(upgradeDir, 'db.sqlite');
    const freshPath = join(freshDir, 'db.sqlite');
    const key = randomBytes(32).toString('hex');
    try {
      mkdirSync(upgradeDir);
      mkdirSync(freshDir);
      withOpenDatabase(upgradedPath, key, db => {
        updateToVersion(db, UPGRADE_FROM, {
          userDataPath: upgradeDir,
          cdn0Url: TEST_CDN0_URL,
        });
        assert.equal(getUserVersion(db), UPGRADE_FROM);
        db.prepare('INSERT INTO items (id, json) VALUES (?, ?)').run([
          PROFILE_ITEM,
          PROFILE_JSON,
        ]);
      });
      assert.notEqual(
        readFileSync(upgradedPath).subarray(0, 16).toString('ascii'),
        'SQLite format 3\0',
        'The existing profile must be encrypted on disk'
      );

      withOpenDatabase(upgradedPath, key, db => {
        assert.equal(getUserVersion(db), UPGRADE_FROM);
        setupTests(db, { userDataPath: upgradeDir });
        assert.equal(getUserVersion(db), newest);
      });

      const upgraded = withOpenDatabase(upgradedPath, key, db => {
        assert.equal(getUserVersion(db), newest);
        const row = db
          .prepare('SELECT json FROM items WHERE id = ?', { pluck: true })
          .get([PROFILE_ITEM]);
        assert.equal(row, PROFILE_JSON);
        return readSchema(db);
      });

      withOpenDatabase(freshPath, key, db => {
        assert.equal(getUserVersion(db), 0);
        setupTests(db, { userDataPath: freshDir });
        assert.equal(getUserVersion(db), newest);
        assert.ok(upgraded.length > 0, 'Expected a migrated SQL schema');
        assert.deepEqual(readSchema(db), upgraded);

        db.exec('CREATE INDEX schema_drift_control ON items (json)');
        assert.equal(getUserVersion(db), newest);
        assert.throws(() => assert.deepEqual(readSchema(db), upgraded), {
          name: 'AssertionError',
          message: /schema_drift_control/,
        });
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
