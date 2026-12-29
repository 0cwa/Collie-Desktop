// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { existsSync, readdirSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { prepareBackupFolder } from '../../../services/backups/util/backupFolder.node.ts';
import {
  LOCAL_BACKUP_DIR_NAME,
  openBackupFile,
} from '../../../services/backups/util/localBackup.node.ts';

describe('backup folder cancellation', () => {
  let parent: string;
  let target: string;

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'backup-cancel-'));
    target = join(parent, LOCAL_BACKUP_DIR_NAME);
  });

  afterEach(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  async function createSnapshot(): Promise<string> {
    const name = 'signal-backup-2026-01-01-00-00-00';
    const snapshot = join(target, name);
    await mkdir(snapshot, { recursive: true });
    await Promise.all(
      ['main', 'metadata', 'files'].map(file =>
        writeFile(join(snapshot, file), file)
      )
    );
    return name;
  }

  it('cancels before creating the backup directory', async () => {
    let checks = 0;
    const result = await prepareBackupFolder(
      parent,
      { excluded: [] },
      async () => assert.fail('Unexpected snapshot'),
      () => {
        checks += 1;
        return checks >= 2;
      }
    );
    assert.isUndefined(result);
    assert.equal(checks, 2);
    assert.isFalse(existsSync(target));
    assert.deepEqual(await readdir(parent), []);
  });

  it('does not open a probe if canceled during directory validation', async () => {
    const controller = new AbortController();
    const probe = join(parent, '.write-test-canceled');
    const file = await openBackupFile(
      probe,
      async () => {
        controller.abort();
      },
      () => controller.signal.aborted
    );
    await file?.close();
    assert.isUndefined(file);
    assert.isFalse(existsSync(probe));
  });

  it('stops before revalidating snapshots if canceled during probe cleanup', async () => {
    const snapshot = await createSnapshot();
    let sawProbe = false;
    let verified = 0;
    const result = await prepareBackupFolder(
      parent,
      { excluded: [] },
      async () => {
        verified += 1;
      },
      () => {
        if (readdirSync(target).some(name => name.startsWith('.write-test-'))) {
          sawProbe = true;
          return false;
        }
        return sawProbe;
      }
    );
    assert.isTrue(sawProbe);
    assert.isUndefined(result);
    assert.equal(verified, 1);
    assert.deepEqual(await readdir(target), [snapshot]);
  });

  it('skips the write probe if canceled during snapshot verification', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      this.skip();
    }
    const snapshot = await createSnapshot();
    await chmod(target, 0o500);
    try {
      const controller = new AbortController();
      const result = await prepareBackupFolder(
        parent,
        { excluded: [] },
        async () => {
          controller.abort();
        },
        () => controller.signal.aborted
      );
      assert.isTrue(controller.signal.aborted);
      assert.isUndefined(result);
      assert.deepEqual(await readdir(target), [snapshot]);
    } finally {
      await chmod(target, 0o700);
    }
  });
});
