// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import path from 'node:path';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  chmod,
  realpath,
  rename,
  stat,
  symlink,
  mkdir,
  mkdtemp,
  rm,
  readdir,
  writeFile,
} from 'node:fs/promises';
import { exists } from 'fs-extra';

import {
  checkBackupContents,
  checkBackupRoot,
  createBackupDirectoryCheck,
  deleteBackupFolder,
  ensureBackupSubdirectory,
  identifyBackupRoot,
  prepareBackupFolder,
} from '../../../services/backups/util/backupFolder.node.ts';

import {
  getLocalBackupFilesDirectory,
  getLocalBackupPathForMediaName,
  openBackupFile,
  pruneLocalBackups,
  removeBackupFile,
  removeBackupSnapshot,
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
      mediaNames: ['aa'.repeat(32), 'dd'.repeat(32)],
    });
    const snapshotMiddle = await createSnapshot({
      backupsBaseDir,
      snapshotName: 'signal-backup-2026-03-08-12-00-02',
      mediaNames: ['bb'.repeat(32), 'dd'.repeat(32)],
    });
    const snapshotNewest = await createSnapshot({
      backupsBaseDir,
      snapshotName: 'signal-backup-2026-03-08-12-00-03',
      mediaNames: ['cc'.repeat(32), 'dd'.repeat(32)],
    });

    const orphanMediaPath = getLocalBackupPathForMediaName({
      backupsBaseDir,
      mediaName: 'ee'.repeat(32),
    });

    await mkdir(path.dirname(orphanMediaPath), { recursive: true });
    await writeFile(orphanMediaPath, 'orphan');

    assert.sameDeepMembers(await listFiles(), [
      'aa'.repeat(32),
      'bb'.repeat(32),
      'cc'.repeat(32),
      'dd'.repeat(32),
      'ee'.repeat(32),
    ]);

    const root = await identifyBackupRoot(backupsBaseDir);
    await pruneLocalBackups({
      checkDestination: createBackupDirectoryCheck(root, [], () => undefined),
      backupsBaseDir,
      numSnapshotsToKeep: 2,
    });

    assert.isTrue(await exists(snapshotNewest));
    assert.isTrue(await exists(snapshotMiddle));
    assert.isFalse(await exists(snapshotOld));

    assert.sameDeepMembers(await listFiles(), [
      'bb'.repeat(32),
      'cc'.repeat(32),
      'dd'.repeat(32),
    ]);
  });

  it('prunes only media and staging owned by this selection', async () => {
    const root = await identifyBackupRoot(backupsBaseDir);
    const bucket = path.join(backupsBaseDir, 'files', 'aa');
    await mkdir(bucket, { recursive: true });
    const hash = 'aa'.repeat(32);
    const unrelated = [
      'notes',
      'bb'.repeat(32),
      hash + '.tmp-0123456789abcdef',
      hash + '.tmp-' + root.stagingId + '-short',
    ];
    const staged = hash + '.tmp-' + root.stagingId + '-0123456789abcdef';
    await Promise.all(
      [...unrelated, staged].map(name =>
        writeFile(path.join(bucket, name), 'data')
      )
    );
    await pruneLocalBackups({
      backupsBaseDir,
      numSnapshotsToKeep: 2,
      checkDestination: createBackupDirectoryCheck(root, [], () => undefined),
    });
    assert.sameMembers(await readdir(bucket), unrelated);
  });

  it('does not follow a symlink in place of files during pruning', async () => {
    const target = path.join(backupsBaseDir, 'other');
    await mkdir(target);
    await writeFile(path.join(target, 'keep'), 'old');
    await symlink(target, path.join(backupsBaseDir, 'files'), 'junction');
    const root = await identifyBackupRoot(backupsBaseDir);
    await assert.isRejected(
      pruneLocalBackups({
        backupsBaseDir,
        numSnapshotsToKeep: 1,
        checkDestination: createBackupDirectoryCheck(root, [], () => undefined),
      })
    );
    assert.deepEqual(await readdir(target), ['keep']);
  });

  (['snapshot', 'files', 'bucket'] as const).forEach(kind => {
    it(`refuses an earlier ${kind} during pruning`, async () => {
      const mediaName = 'ab'.repeat(32);
      const snapshot = await createSnapshot({
        backupsBaseDir,
        snapshotName: 'signal-backup-2026-03-08-12-00-01',
        mediaNames: [],
      });
      const files = path.join(backupsBaseDir, 'files');
      const bucket = path.join(files, 'ab');
      await mkdir(bucket, { recursive: true });
      await writeFile(path.join(bucket, mediaName), 'earlier');
      const root = await identifyBackupRoot(backupsBaseDir);
      const alias = { snapshot, files, bucket }[kind];
      const { identity } = await identifyBackupRoot(alias);
      await assert.isRejected(
        pruneLocalBackups({
          backupsBaseDir,
          numSnapshotsToKeep: kind === 'snapshot' ? 0 : 1,
          checkDestination: createBackupDirectoryCheck(
            root,
            [identity],
            () => undefined
          ),
        }),
        /earlier backup/
      );
      assert.deepEqual(await readdir(snapshot), ['files']);
      assert.deepEqual(await readdir(bucket), [mediaName]);
    });
  });

  it('rechecks the bucket between individual media deletions', async () => {
    const bucket = path.join(backupsBaseDir, 'files', 'ab');
    const earlier = path.join(backupsBaseDir, 'archive');
    const names = ['ab'.repeat(32), 'ab'.repeat(31) + 'cd'];
    await mkdir(bucket, { recursive: true });
    await mkdir(earlier);
    await Promise.all(
      names.map(async name => {
        await writeFile(path.join(bucket, name), 'current');
        await writeFile(path.join(earlier, name), 'earlier');
      })
    );
    const root = await identifyBackupRoot(backupsBaseDir);
    const { identity } = await identifyBackupRoot(earlier);
    const check = createBackupDirectoryCheck(root, [identity], () => undefined);
    await assert.isRejected(
      pruneLocalBackups({
        backupsBaseDir,
        numSnapshotsToKeep: 1,
        checkDestination: async dir => {
          if (dir === bucket && (await readdir(dir)).length === 1) {
            await rename(bucket, path.join(backupsBaseDir, 'detached'));
            await rename(earlier, bucket);
          }
          await check(dir);
        },
      }),
      /earlier backup/
    );
    assert.sameMembers(await readdir(bucket), names);
  });

  ['snapshot', 'media'].forEach(kind => {
    it(`rechecks before deleting a ${kind} on a replacement volume`, async () => {
      const snapshotName = 'signal-backup-2026-03-08-12-00-01';
      await createSnapshot({
        backupsBaseDir,
        snapshotName,
        mediaNames: ['aa'.repeat(32)],
      });
      const root = await identifyBackupRoot(backupsBaseDir);
      const old = `${backupsBaseDir}-old`;
      const orphan = path.join(backupsBaseDir, 'files', 'orphan');
      await writeFile(orphan, 'old');
      let checked = false;
      try {
        await assert.isRejected(
          pruneLocalBackups({
            backupsBaseDir,
            numSnapshotsToKeep: kind === 'media' ? 1 : 0,
            checkDestination: async () => {
              if (checked) {
                await rename(backupsBaseDir, old);
                await createSnapshot({
                  backupsBaseDir,
                  snapshotName,
                  mediaNames: ['af'.repeat(32)],
                });
                await writeFile(orphan, 'other');
              }
              checked = true;
              await checkBackupRoot(root);
            },
          }),
          /directory changed/
        );
        assert.isTrue(await exists(path.join(backupsBaseDir, snapshotName)));
        assert.isTrue(await exists(orphan));
      } finally {
        await rm(old, { recursive: true, force: true });
      }
    });
  });
});

describe('localBackup/prepareBackupFolder', () => {
  let parent: string;
  let previous: string;
  let next: string;
  let target: string;

  async function rejectUnexpectedSnapshot(): Promise<void> {
    throw new Error('Unexpected snapshot');
  }

  async function choose(dir: string, current: string) {
    const folders = await prepareBackupFolder(
      dir,
      { current: await identifyBackupRoot(current), excluded: [] },
      rejectUnexpectedSnapshot
    );
    return folders?.current?.path;
  }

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

  it('rejects a replaced directory between validation and file creation or removal', async () => {
    const root = await identifyBackupRoot(previous);
    const file = path.join(previous, 'main');
    const detached = path.join(parent, 'detached');
    const replaceAfterCheck = async () => {
      await checkBackupRoot(root);
      await rename(previous, detached);
      await rename(next, previous);
    };
    await assert.isRejected(
      openBackupFile(file, replaceAfterCheck),
      /directory changed/
    );
    assert.deepEqual(await readdir(previous), []);
    await rename(previous, next);
    await rename(detached, previous);
    await writeFile(file, 'original');
    await writeFile(path.join(next, 'main'), 'other');
    await assert.isRejected(
      removeBackupFile(file, replaceAfterCheck),
      /directory changed/
    );
    assert.deepEqual(await readdir(previous), ['main']);
    assert.deepEqual(await readdir(detached), ['main']);
  });

  it('rejects an earlier bucket with a new filesystem ID before writing, pruning or deleting', async () => {
    const old = path.join(previous, 'files', 'ab');
    const name = 'ab'.repeat(32);
    await mkdir(old, { recursive: true });
    await writeFile(path.join(old, name), 'earlier');
    const switched = await prepareBackupFolder(
      next,
      {
        current: await identifyBackupRoot(previous),
        excluded: [],
      },
      rejectUnexpectedSnapshot
    );
    if (!switched?.current) {
      throw new Error('Expected to switch folders');
    }
    const root = switched.current;
    const check = createBackupDirectoryCheck(
      root,
      switched.excluded,
      () => undefined
    );
    const files = path.join(root.path, 'files');
    await ensureBackupSubdirectory(files, check);
    const bucket = path.join(files, 'ab');
    // Recreate the bucket so the old directory ID cannot identify it.
    await mkdir(bucket);
    await rename(path.join(old, name), path.join(bucket, name));
    assert.notInclude(
      switched.excluded,
      (await identifyBackupRoot(bucket)).identity
    );
    await assert.isRejected(ensureBackupSubdirectory(bucket, check), /Unowned/);
    await assert.isRejected(
      pruneLocalBackups({
        backupsBaseDir: root.path,
        numSnapshotsToKeep: 2,
        checkDestination: check,
      }),
      /Unowned/
    );
    await assert.isRejected(
      deleteBackupFolder(
        root,
        switched.excluded,
        rejectUnexpectedSnapshot,
        () => undefined
      ),
      /Unowned/
    );
    assert.deepEqual(await readdir(bucket), [name]);
    await rename(bucket, path.join(parent, 'earlier'));
    await deleteBackupFolder(
      root,
      switched.excluded,
      rejectUnexpectedSnapshot,
      () => undefined
    );
    assert.deepEqual(await readdir(next), []);
  });

  async function interruptDirectoryCreation(marked: boolean): Promise<void> {
    const root = {
      ...(await identifyBackupRoot(previous)),
      marker: '.collie-11111111-1111-4111-8111-111111111111',
    };
    const files = path.join(previous, 'files');
    let abandoned: string | undefined;
    const interrupt = createBackupDirectoryCheck(root, [], () => {
      const stage = readdirSync(parent).find(name =>
        name.startsWith('.collie-stage-')
      );
      if (
        stage &&
        existsSync(path.join(parent, stage, root.marker)) === marked
      ) {
        abandoned = path.join(parent, stage);
        throw new Error('Interrupted before publish');
      }
    });
    await assert.isRejected(
      ensureBackupSubdirectory(files, interrupt),
      /Interrupted before publish/
    );
    if (!abandoned) {
      throw new Error('Expected interrupted stage');
    }
    const expected = marked ? [root.marker] : [];
    assert.deepEqual(await readdir(abandoned), expected);
    assert.deepEqual(await readdir(previous), []);
    const freshCheck = createBackupDirectoryCheck(root, [], () => undefined);
    await ensureBackupSubdirectory(files, freshCheck);
    assert.deepEqual(await readdir(files), [root.marker]);
    await deleteBackupFolder(
      root,
      [],
      rejectUnexpectedSnapshot,
      () => undefined
    );
    assert.isFalse(await exists(previous));
    assert.deepEqual(await readdir(abandoned), expected);
  }

  it('retries creation and turns off after interruption between mkdir and marker creation', async () => {
    await interruptDirectoryCreation(false);
  });

  it('retries creation and turns off after interruption between marking and publication', async () => {
    await interruptDirectoryCreation(true);
  });

  it('preserves an empty destination installed just before exclusive publication', async () => {
    const root = {
      ...(await identifyBackupRoot(previous)),
      marker: '.collie-11111111-1111-4111-8111-111111111111',
    };
    const files = path.join(previous, 'files');
    const check = createBackupDirectoryCheck(root, [], () => {
      const stage = readdirSync(parent).find(name =>
        name.startsWith('.collie-stage-')
      );
      if (
        stage &&
        existsSync(path.join(parent, stage, root.marker)) &&
        !existsSync(files)
      ) {
        mkdirSync(files);
      }
    });
    await assert.isRejected(ensureBackupSubdirectory(files, check), /Unowned/);
    assert.deepEqual(await readdir(files), []);
    assert.sameMembers(await readdir(parent), ['new', 'SignalBackups']);
  });

  it('keeps the destination available if the stage loses its marker', async () => {
    const root = {
      ...(await identifyBackupRoot(previous)),
      marker: '.collie-11111111-1111-4111-8111-111111111111',
    };
    const files = path.join(previous, 'files');
    const check = createBackupDirectoryCheck(root, [], () => {
      const stage = readdirSync(parent).find(name =>
        name.startsWith('.collie-stage-')
      );
      if (stage && existsSync(path.join(parent, stage, root.marker))) {
        unlinkSync(path.join(parent, stage, root.marker));
      }
    });
    await assert.isRejected(
      ensureBackupSubdirectory(files, check),
      /staging contents/
    );
    assert.isFalse(existsSync(files));
    await ensureBackupSubdirectory(
      files,
      createBackupDirectoryCheck(root, [], () => undefined)
    );
    assert.deepEqual(await readdir(files), [root.marker]);
  });

  it('leaves a replacement stage unmarked', async () => {
    const root = {
      ...(await identifyBackupRoot(previous)),
      marker: '.collie-11111111-1111-4111-8111-111111111111',
    };
    const files = path.join(previous, 'files');
    let replacement: string | undefined;
    const check = createBackupDirectoryCheck(root, [], () => {
      const stage = readdirSync(parent).find(name =>
        name.startsWith('.collie-stage-')
      );
      if (stage && !replacement) {
        replacement = path.join(parent, stage);
        renameSync(replacement, path.join(parent, 'detached'));
        mkdirSync(replacement);
      }
    });
    await assert.isRejected(
      ensureBackupSubdirectory(files, check),
      /directory changed/
    );
    if (!replacement) {
      throw new Error('Expected to replace stage');
    }
    assert.deepEqual(await readdir(replacement), []);
    assert.deepEqual(await readdir(previous), []);
  });

  async function interruptDirectoryRemoval(replace: boolean): Promise<void> {
    const root = {
      ...(await identifyBackupRoot(previous)),
      marker: '.collie-11111111-1111-4111-8111-111111111111',
    };
    const pathToSnapshot = path.join(
      previous,
      'signal-backup-2026-03-08-12-00-01'
    );
    const check = () => createBackupDirectoryCheck(root, [], () => undefined);
    await ensureBackupSubdirectory(pathToSnapshot, check(), true);
    let retired: string | undefined;
    const interrupt = createBackupDirectoryCheck(root, [], () => {
      const name = readdirSync(previous).find(entry =>
        entry.startsWith(`${root.marker}.remove-`)
      );
      if (name && !existsSync(path.join(previous, name, root.marker))) {
        retired = path.join(previous, name);
        throw new Error('Interrupted after marker unlink');
      }
    });
    await assert.isRejected(
      removeBackupSnapshot(pathToSnapshot, interrupt),
      /Interrupted after marker unlink/
    );
    if (!retired) {
      throw new Error('Expected to interrupt after unlink');
    }
    assert.deepEqual(await readdir(retired), []);
    if (replace) {
      await rename(retired, path.join(parent, 'detached'));
      await mkdir(retired);
      await assert.isRejected(
        deleteBackupFolder(root, [], rejectUnexpectedSnapshot, () => undefined),
        /directory changed/
      );
      assert.deepEqual(await readdir(retired), []);
      return;
    }
    await deleteBackupFolder(
      root,
      [],
      rejectUnexpectedSnapshot,
      () => undefined
    );
    assert.isFalse(await exists(previous));
  }

  it('finishes a retired directory after interruption between marker unlink and rmdir', async () => {
    await interruptDirectoryRemoval(false);
  });

  it('preserves an unmarked replacement at the retired directory name', async () => {
    await interruptDirectoryRemoval(true);
  });

  it('rechecks a snapshot replaced after ownership verification before Turn off', async () => {
    const snapshot = path.join(previous, 'signal-backup-2026-03-08-12-00-01');
    await mkdir(snapshot);
    const files = ['main', 'metadata', 'files'];
    await Promise.all(
      files.map(async name => {
        await writeFile(path.join(snapshot, name), 'current');
        await writeFile(path.join(next, name), 'earlier');
      })
    );
    const root = await identifyBackupRoot(previous);
    const { identity } = await identifyBackupRoot(next);
    await assert.isRejected(
      deleteBackupFolder(
        root,
        [identity],
        async () => {
          await rename(snapshot, path.join(parent, 'detached'));
          await rename(next, snapshot);
        },
        () => undefined
      ),
      /earlier backup/
    );
    assert.sameMembers(await readdir(snapshot), files);
  });

  it('keeps metadata for a deletion retry without adopting an incomplete snapshot', async () => {
    const snapshot = path.join(previous, 'signal-backup-2026-03-08-12-00-01');
    await mkdir(snapshot);
    await Promise.all(
      ['main', 'metadata', 'files'].map(name =>
        writeFile(path.join(snapshot, name), 'current')
      )
    );
    const root = await identifyBackupRoot(previous);
    let verified = 0;
    const verify = async (dir: string) => {
      assert.isTrue(await exists(path.join(dir, 'metadata')));
      verified += 1;
    };
    await assert.isRejected(
      deleteBackupFolder(root, [], verify, () => {
        if (readdirSync(snapshot).length === 1) {
          throw new Error('Interrupted');
        }
      }),
      /Interrupted/
    );
    assert.deepEqual(await readdir(snapshot), ['metadata']);
    await assert.isRejected(
      checkBackupContents(previous, verify),
      /Invalid snapshot/
    );
    await deleteBackupFolder(root, [], verify, () => undefined);
    assert.equal(verified, 2);
    assert.isFalse(await exists(previous));
  });

  it('probes a fresh child and leaves no probe or changes to the old root', async () => {
    await writeFile(path.join(previous, 'snapshot'), 'old');
    const before = await stat(previous);
    assert.isUndefined(await choose(parent, previous));
    assert.equal(await choose(next, previous), await realpath(target));
    assert.deepEqual(await readdir(target), []);
    assert.deepEqual(await readdir(previous), ['snapshot']);
    assert.equal((await stat(previous)).mtimeMs, before.mtimeMs);
  });

  it('rejects both nesting directions before creating anything', async () => {
    const nested = path.join(previous, 'files');
    await mkdir(nested);
    await assert.isRejected(choose(nested, previous));
    await assert.isRejected(choose(parent, nested));
    assert.deepEqual(await readdir(nested), []);
  });

  it('keeps older backup trees off limits after another switch', async () => {
    await mkdir(target);
    const files = path.join(previous, 'files');
    await mkdir(files);
    await assert.isRejected(choose(files, target));
    assert.deepEqual(await readdir(files), []);
  });

  it('rejects an alias into the old folder and a symlink child', async () => {
    const alias = path.join(next, 'alias');
    await symlink(previous, alias, 'junction');
    await assert.isRejected(choose(alias, previous));
    await symlink(previous, target, 'junction');
    await assert.isRejected(choose(next, previous));
    assert.deepEqual(await readdir(previous), []);
  });

  it('remembers a legacy symlink target and a separately exposed descendant after switching', async () => {
    const actual = path.join(parent, 'archive');
    await rename(previous, actual);
    await symlink(actual, previous, 'junction');
    const child = path.join(actual, 'files', 'ab');
    await mkdir(child, { recursive: true });
    const switched = await prepareBackupFolder(
      next,
      {
        current: await identifyBackupRoot(previous),
        excluded: [],
      },
      rejectUnexpectedSnapshot
    );
    assert.isDefined(switched);
    await assert.isRejected(
      prepareBackupFolder(actual, switched, rejectUnexpectedSnapshot),
      /Nested/
    );
    // Present the same directory identity with none of the original ancestors,
    // as when a subdirectory is bind-mounted elsewhere.
    const alias = path.join(parent, 'mounted');
    await rename(child, alias);
    await assert.isRejected(
      prepareBackupFolder(alias, switched, rejectUnexpectedSnapshot),
      /Nested/
    );
    assert.deepEqual(await readdir(alias), []);
    assert.deepEqual(await readdir(actual), ['files']);
  });

  it('refuses a file or a nonempty backup directory', async () => {
    await writeFile(target, 'file');
    await assert.isRejected(choose(next, previous));
    await rm(target);
    await mkdir(target);
    await writeFile(path.join(target, 'foreign'), 'foreign');
    await assert.isRejected(choose(next, previous));
    assert.deepEqual(await readdir(target), ['foreign']);
  });

  it('requires write access even if the directory already exists', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      this.skip();
    }
    await mkdir(target, { mode: 0o500 });
    await assert.isRejected(choose(next, previous));
    await chmod(target, 0o700);
    assert.equal(await choose(next, previous), await realpath(target));
  });

  it('returns undefined without creating the backup directory when canceled before mkdir', async () => {
    let checks = 0;
    const isCanceled = () => {
      checks += 1;
      return checks >= 2;
    };
    const result = await prepareBackupFolder(
      next,
      { current: await identifyBackupRoot(previous), excluded: [] },
      rejectUnexpectedSnapshot,
      isCanceled
    );
    assert.isUndefined(result);
    assert.equal(checks, 2);
    assert.isFalse(existsSync(target));
    assert.deepEqual(await readdir(next), []);
  });

  it('returns undefined without running the write probe when canceled during validation', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      this.skip();
    }
    const snapshotName = 'signal-backup-2026-01-01-00-00-00';
    const snapshotDir = path.join(target, snapshotName);
    await mkdir(snapshotDir, { recursive: true });
    await writeFile(path.join(snapshotDir, 'main'), 'main');
    await writeFile(path.join(snapshotDir, 'metadata'), 'metadata');
    await writeFile(path.join(snapshotDir, 'files'), 'files');
    await chmod(target, 0o500);
    try {
      let canceled = false;
      let reachedVerify = false;
      const result = await prepareBackupFolder(
        next,
        { excluded: [] },
        async () => {
          reachedVerify = true;
          canceled = true;
        },
        () => canceled
      );
      assert.isTrue(reachedVerify);
      assert.isUndefined(result);
      assert.deepEqual(await readdir(target), [snapshotName]);
    } finally {
      await chmod(target, 0o700);
    }
  });
});
