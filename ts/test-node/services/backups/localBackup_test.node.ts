// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  chmod,
  realpath,
  stat,
  symlink,
  mkdir,
  mkdtemp,
  rm,
  readdir,
  writeFile,
} from 'node:fs/promises';
import { exists } from 'fs-extra';

import { prepareBackupFolder } from '../../../services/backups/util/backupFolder.node.ts';

import {
  getLocalBackupFilesDirectory,
  getLocalBackupPathForMediaName,
  pruneLocalBackups,
  writeLocalBackupFilesList,
} from '../../../services/backups/util/localBackup.node.ts';

async function createSnapshot({
  backupsBaseDir,
  snapshotName,
  mediaNames,
}: {
  backupsBaseDir: string;
  snapshotName: string;
  mediaNames: Array<string>;
}): Promise<string> {
  const snapshotDir = path.join(backupsBaseDir, snapshotName);
  await mkdir(snapshotDir, { recursive: true });
  await writeLocalBackupFilesList({ snapshotDir, mediaNames });

  await Promise.all(
    mediaNames.map(async mediaName => {
      const mediaPath = getLocalBackupPathForMediaName({
        backupsBaseDir,
        mediaName,
      });
      await mkdir(path.dirname(mediaPath), { recursive: true });
      await writeFile(mediaPath, mediaName);
    })
  );

  return snapshotDir;
}

describe('localBackup/pruneLocalBackups', () => {
  let backupsBaseDir: string;

  beforeEach(async () => {
    backupsBaseDir = await mkdtemp(
      path.join(tmpdir(), 'signal-local-backup-prune-')
    );
  });

  afterEach(async () => {
    await rm(backupsBaseDir, { recursive: true, force: true });
  });

  async function listFiles() {
    return (
      await readdir(getLocalBackupFilesDirectory({ backupsBaseDir }), {
        withFileTypes: true,
        recursive: true,
      })
    )
      .filter(entry => entry.isFile())
      .map(entry => entry.name);
  }

  it('keeps two newest snapshots and deletes unreferenced media files', async () => {
    const snapshotOld = await createSnapshot({
      backupsBaseDir,
      snapshotName: 'signal-backup-2026-03-08-12-00-01',
      mediaNames: ['aa-old', 'dd-shared'],
    });
    const snapshotMiddle = await createSnapshot({
      backupsBaseDir,
      snapshotName: 'signal-backup-2026-03-08-12-00-02',
      mediaNames: ['bb-middle', 'dd-shared'],
    });
    const snapshotNewest = await createSnapshot({
      backupsBaseDir,
      snapshotName: 'signal-backup-2026-03-08-12-00-03',
      mediaNames: ['cc-newest', 'dd-shared'],
    });

    const orphanMediaPath = getLocalBackupPathForMediaName({
      backupsBaseDir,
      mediaName: 'ee-orphan',
    });

    await mkdir(path.dirname(orphanMediaPath), { recursive: true });
    await writeFile(orphanMediaPath, 'orphan');

    assert.sameDeepMembers(await listFiles(), [
      'aa-old',
      'bb-middle',
      'cc-newest',
      'dd-shared',
      'ee-orphan',
    ]);

    await pruneLocalBackups({
      backupsBaseDir,
      numSnapshotsToKeep: 2,
    });

    assert.isTrue(await exists(snapshotNewest));
    assert.isTrue(await exists(snapshotMiddle));
    assert.isFalse(await exists(snapshotOld));

    assert.sameDeepMembers(await listFiles(), [
      'bb-middle',
      'cc-newest',
      'dd-shared',
    ]);
  });
});

describe('localBackup/prepareBackupFolder', () => {
  let parent: string;
  let previous: string;
  let next: string;
  let target: string;

  beforeEach(async () => {
    parent = await mkdtemp(path.join(tmpdir(), 'backup-folders-'));
    previous = path.join(parent, 'SignalBackups');
    next = path.join(parent, 'new');
    target = path.join(next, 'SignalBackups');
    await mkdir(previous);
    await mkdir(next);
  });

  afterEach(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it('probes a fresh child and leaves no probe or changes to the old root', async () => {
    await writeFile(path.join(previous, 'snapshot'), 'old');
    const before = await stat(previous);
    assert.isUndefined(await prepareBackupFolder(parent, previous));
    assert.equal(
      await prepareBackupFolder(next, previous),
      await realpath(target)
    );
    assert.deepEqual(await readdir(target), []);
    assert.deepEqual(await readdir(previous), ['snapshot']);
    assert.equal((await stat(previous)).mtimeMs, before.mtimeMs);
  });

  it('rejects both nesting directions before creating anything', async () => {
    const nested = path.join(previous, 'files');
    await mkdir(nested);
    await assert.isRejected(prepareBackupFolder(nested, previous));
    await assert.isRejected(prepareBackupFolder(parent, nested));
    assert.deepEqual(await readdir(nested), []);
  });

  it('keeps older backup trees off limits after another switch', async () => {
    await mkdir(target);
    const files = path.join(previous, 'files');
    await mkdir(files);
    await assert.isRejected(prepareBackupFolder(files, target));
    assert.deepEqual(await readdir(files), []);
  });

  it('rejects an alias into the old folder and a symlink child', async () => {
    const alias = path.join(next, 'alias');
    await symlink(previous, alias, 'junction');
    await assert.isRejected(prepareBackupFolder(alias, previous));
    await symlink(previous, target, 'junction');
    await assert.isRejected(prepareBackupFolder(next, previous));
    assert.deepEqual(await readdir(previous), []);
  });

  it('refuses a file or a nonempty backup directory', async () => {
    await writeFile(target, 'file');
    await assert.isRejected(prepareBackupFolder(next, previous));
    await rm(target);
    await mkdir(target);
    await writeFile(path.join(target, 'foreign'), 'foreign');
    await assert.isRejected(prepareBackupFolder(next, previous));
    assert.deepEqual(await readdir(target), ['foreign']);
  });

  it('requires write access even if the directory already exists', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      this.skip();
    }
    await mkdir(target, { mode: 0o500 });
    await assert.isRejected(prepareBackupFolder(next, previous));
    await chmod(target, 0o700);
    assert.equal(
      await prepareBackupFolder(next, previous),
      await realpath(target)
    );
  });
});
