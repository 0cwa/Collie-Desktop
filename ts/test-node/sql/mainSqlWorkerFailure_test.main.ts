// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific fixture.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert } from 'chai';
import { createLogger } from '../../logging/log.std.ts';
import { MainSQL } from '../../sql/main.main.ts';
import { TEST_CDN0_URL } from '../../sql/migrations/index.node.ts';

const workerSource = `
const { parentPort } = require('node:worker_threads');
let exitOnPrimaryRead = false;
let failOnReaderRead = false;
parentPort.on('message', ({ seq, request }) => {
  if (request.type === 'init') {
    exitOnPrimaryRead = request.isPrimary && request.options.key === 'exit';
    failOnReaderRead = !request.isPrimary && request.options.key === 'error';
  }
  if (request.type === 'sqlCall:read') {
    if (exitOnPrimaryRead) {
      process.exit(0);
    }
    if (failOnReaderRead && request.method === 'getAllItems') {
      throw new Error('test worker error');
    }
  }
  parentPort.postMessage({
    type: 'response',
    seq,
    response: { result: 42, duration: 0 },
  });
  if (request.type === 'close') {
    process.exit(0);
  }
});
`;

describe('MainSQL worker failures', () => {
  let directory: string;
  let sql: MainSQL;
  let unexpected: Array<Error>;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'main-sql-worker-'));
    const workerPath = join(directory, 'worker.cjs');
    await writeFile(workerPath, workerSource);
    sql = new MainSQL(workerPath);
    unexpected = [];
    sql.onUnknownSqlError(error => unexpected.push(error));
  });

  afterEach(async () => {
    try {
      await sql.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  async function initialize(key: string) {
    await sql.initialize({
      appVersion: '1.0.0',
      cdn0Url: TEST_CDN0_URL,
      configDir: directory,
      key,
      logger: createLogger('mainSqlWorkerFailureTest'),
    });
  }

  it('rejects a failed reader request without stopping the primary', async () => {
    await initialize('error');
    await assert.isRejected(sql.sqlRead('getAllItems'), 'test worker error');
    assert.lengthOf(unexpected, 1);
    assert.strictEqual(await sql.sqlWrite('removeAllItems'), 42);
  });

  it('rejects work stranded by a silent primary exit and resumes paused writers', async () => {
    await initialize('exit');
    sql.pauseWriteAccess();
    const write = assert.isRejected(
      sql.sqlWrite('removeAllItems'),
      'SQL worker exited unexpectedly (code 0)'
    );
    await assert.isRejected(
      sql.sqlRead('pageMessages'),
      'SQL worker exited unexpectedly (code 0)'
    );
    await write;
    await assert.isRejected(
      sql.sqlWrite('removeAllItems'),
      'SQL worker exited unexpectedly (code 0)'
    );
    assert.lengthOf(unexpected, 1);
  });

  it('does not report a worker error for a normal close', async () => {
    await initialize('normal');
    await sql.close();
    assert.isEmpty(unexpected);
  });
});
