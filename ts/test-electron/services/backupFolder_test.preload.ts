// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import * as sinon from 'sinon';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { AccountEntropyPool } from '@signalapp/libsignal-client/dist/AccountKeys.js';
import { getLocalBackupFolder } from '../../types/LocalExport.std.ts';
import {
  getBackupId,
  getLocalBackupMetadataKey,
} from '../../services/backups/crypto.preload.ts';
import { writeLocalBackupMetadata } from '../../services/backups/util/localBackup.node.ts';
import { AttachmentBackupManager } from '../../jobs/AttachmentBackupManager.preload.ts';
import { runAttachmentBackupJob } from '../../jobs/AttachmentLocalBackupManager.preload.ts';
import {
  getAbsoluteAttachmentPath,
  writeNewAttachmentData,
} from '../../util/migrations.preload.ts';
import { IMAGE_JPEG } from '../../types/MIME.std.ts';
import {
  checkBackupRoot,
  createBackupDirectoryCheck,
  ensureBackupSubdirectory,
  identifyBackupRoot,
} from '../../services/backups/util/backupFolder.node.ts';
import { TEMP_PATH } from '../../util/basePaths.preload.ts';
import { backupsService } from '../../services/backups/index.preload.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

describe('local backup folder change', () => {
  let parent: string;
  let previous: string;
  let next: string;
  const sandbox = sinon.createSandbox();

  beforeEach(async () => {
    await mkdir(TEMP_PATH, { recursive: true });
    parent = await realpath(await mkdtemp(join(TEMP_PATH, 'backup-change-')));
    previous = join(parent, 'SignalBackups');
    next = join(parent, 'new');
    await mkdir(previous);
    await mkdir(next);
    await itemStorage.put('uuid_id', `${generateAci()}.2`);
    await itemStorage.put('chromiumRegistrationDone', '');
    await itemStorage.put('localBackupFolder', previous);
    await itemStorage.put('backupKeyViewedHash', 'viewed');
    await itemStorage.put('lastLocalBackup', {
      backupsFolder: previous,
      timestamp: 123,
      snapshotDir: join(previous, 'snapshot'),
    });
  });

  afterEach(async () => {
    sandbox.restore();
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
    await rm(parent, { recursive: true, force: true });
  });

  it('prevents a second picker, export and disable until cancellation', async () => {
    const dialog = Promise.withResolvers<{ canceled: boolean }>();
    const show = sandbox
      .stub(window.IPC, 'showOpenFolderDialog')
      .returns(dialog.promise);
    const pending = backupsService.pickLocalBackupFolder();
    await assert.isRejected(
      backupsService.pickLocalBackupFolder(),
      /already in progress/
    );
    await assert.isRejected(
      backupsService.disableLocalBackups({ deleteExistingBackups: true }),
      /already in progress/
    );
    await assert.isRejected(
      backupsService.exportLocalBackup({
        backupsBaseDir: previous,
        abortSignal: new AbortController().signal,
        onProgress: () => undefined,
      }),
      /already in progress/
    );
    sinon.assert.calledOnce(show);
    dialog.resolve({ canceled: true });
    assert.isUndefined(await pending);
    show.resolves({ canceled: false, dirPath: parent });
    assert.isUndefined(await backupsService.pickLocalBackupFolder());
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previous
    );
    assert.deepEqual(await readdir(previous), []);
  });

  it('does not open a picker while disabling backups', async () => {
    const show = sandbox.stub(window.IPC, 'showOpenFolderDialog');
    const disabling = backupsService.disableLocalBackups({
      deleteExistingBackups: false,
    });
    await assert.isRejected(
      backupsService.pickLocalBackupFolder(),
      /already in progress/
    );
    await disabling;
    sinon.assert.notCalled(show);
    assert.isUndefined(
      getLocalBackupFolder(itemStorage.get('localBackupFolder'))
    );
  });

  it('keeps the previous folder on disk and in memory when the preference write fails', async () => {
    sandbox
      .stub(window.IPC, 'showOpenFolderDialog')
      .resolves({ canceled: false, dirPath: next });
    await itemStorage.fetch({
      DataReader,
      DataWriter: {
        ...DataWriter,
        createOrUpdateItem: async () => {
          throw new Error('write denied');
        },
      },
    });
    await assert.isRejected(
      backupsService.pickLocalBackupFolder(),
      /write denied/
    );
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previous
    );
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previous
    );
    await backupsService.pickLocalBackupFolder();
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      join(next, 'SignalBackups')
    );
    assert.equal(itemStorage.get('backupKeyViewedHash'), 'viewed');
    assert.equal(itemStorage.get('lastLocalBackup')?.backupsFolder, previous);
  });

  async function switchFolder() {
    sandbox
      .stub(window.IPC, 'showOpenFolderDialog')
      .resolves({ canceled: false, dirPath: next });
    await backupsService.pickLocalBackupFolder();
    await itemStorage.fetch({ DataReader, DataWriter });
    return join(next, 'SignalBackups');
  }

  function exportFrom(backupsBaseDir: string) {
    return backupsService.exportLocalBackup({
      backupsBaseDir,
      abortSignal: new AbortController().signal,
      onProgress: () => undefined,
    });
  }

  it('refuses a missing or replaced root after restart, including deletion', async () => {
    const folder = await switchFolder();
    await rename(folder, join(parent, 'detached'));
    await assert.isRejected(exportFrom(folder));
    assert.deepEqual(await readdir(next), []);
    await mkdir(folder);
    await assert.isRejected(exportFrom(folder), /directory changed/);
    await assert.isRejected(
      backupsService.disableLocalBackups({ deleteExistingBackups: true }),
      /directory changed/
    );
    assert.deepEqual(await readdir(folder), []);
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      folder
    );
  });

  it('does not clean up a different volume after export fails', async () => {
    const folder = await switchFolder();
    sandbox.stub(window.IPC, 'getMessageAgeLimitDays').callsFake(async () => {
      const snapshot = (await readdir(folder)).find(name =>
        name.startsWith('signal-backup-')
      );
      assert.isDefined(snapshot);
      await rename(folder, join(parent, 'detached'));
      await mkdir(join(folder, snapshot), { recursive: true });
      await writeFile(join(folder, snapshot, 'keep'), 'other');
      throw new Error('Synthetic export failure');
    });
    await assert.isRejected(exportFrom(folder), /directory changed/);
    assert.lengthOf(await readdir(folder, { recursive: true }), 2);
  });

  it('refuses the earlier root exposed as the active files directory', async () => {
    const folder = await switchFolder();
    await rename(previous, join(folder, 'files'));
    await assert.isRejected(exportFrom(folder), /earlier backup/);
    assert.deepEqual(await readdir(folder, { recursive: true }), ['files']);
  });

  it('does not clean up an earlier directory substituted for the new snapshot', async () => {
    const earlier = join(previous, 'archive');
    await mkdir(earlier);
    await writeFile(join(earlier, 'main'), 'keep');
    const folder = await switchFolder();
    const alias = join(parent, 'detached');
    sandbox.stub(window.IPC, 'getMessageAgeLimitDays').callsFake(async () => {
      const snapshot = (await readdir(folder)).find(name =>
        name.startsWith('signal-backup-')
      );
      assert.isDefined(snapshot);
      await rename(join(folder, snapshot), alias);
      await rename(earlier, join(folder, snapshot));
      throw new Error('Synthetic export failure');
    });
    await assert.isRejected(exportFrom(folder), /earlier backup/);
    const snapshot = (await readdir(folder)).find(name =>
      name.startsWith('signal-backup-')
    );
    assert.isDefined(snapshot);
    assert.equal(
      await readFile(join(folder, snapshot, 'main'), 'utf8'),
      'keep'
    );
  });

  it('checks again after draining jobs before opening main', async () => {
    const folder = await switchFolder();
    await itemStorage.put('accountEntropyPool', AccountEntropyPool.generate());
    const controller = new AbortController();
    sandbox.stub(AttachmentBackupManager, 'start').resolves();
    sandbox.stub(AttachmentBackupManager, 'stop').callsFake(async () => {
      const snapshot = (await readdir(folder)).find(name =>
        name.startsWith('signal-backup-')
      );
      assert.isDefined(snapshot);
      await rename(folder, join(parent, 'detached'));
      await mkdir(join(folder, snapshot), { recursive: true });
      controller.abort();
    });
    await assert.isRejected(
      backupsService.exportLocalBackup({
        backupsBaseDir: folder,
        abortSignal: controller.signal,
        onProgress: () => undefined,
      }),
      /directory changed/
    );
    assert.lengthOf(await readdir(folder, { recursive: true }), 1);
  });

  it('checks the destination after preparing a media bucket before copying', async () => {
    const folder = await switchFolder();
    const root = await identifyBackupRoot(folder);
    const bucket = join(folder, 'files', 'ab');
    await mkdir(bucket, { recursive: true });
    const attachment = await writeNewAttachmentData(new Uint8Array([1, 2, 3]));
    let swapped = false;
    try {
      await assert.isRejected(
        runAttachmentBackupJob(
          {
            type: 'local',
            isPlaintextExport: false,
            mediaName: 'ab'.repeat(32),
            data: {
              ...attachment,
              size: 3,
              fileName: undefined,
              contentType: IMAGE_JPEG,
            },
          },
          folder,
          async () => {
            await checkBackupRoot(root);
            if (!swapped) {
              swapped = true;
              await rename(folder, join(parent, 'detached'));
              await mkdir(bucket, { recursive: true });
            }
          }
        ),
        /directory changed/
      );
      assert.deepEqual(await readdir(bucket), []);
    } finally {
      await rm(getAbsoluteAttachmentPath(attachment.path), { force: true });
    }
  });

  function getDestinationCheck() {
    const folders = itemStorage.get('localBackupFolder');
    if (!folders || typeof folders === 'string' || !folders.current) {
      throw new Error('Expected a tracked folder');
    }
    return createBackupDirectoryCheck(
      folders.current,
      folders.excluded,
      () => undefined
    );
  }

  async function addSnapshot(folder: string) {
    await itemStorage.put('accountEntropyPool', AccountEntropyPool.generate());
    const snapshotDir = join(folder, 'signal-backup-2026-03-08-12-00-01');
    await ensureBackupSubdirectory(snapshotDir, getDestinationCheck(), true);
    await writeFile(join(snapshotDir, 'main'), 'fixture');
    await writeFile(join(snapshotDir, 'files'), '');
    await writeLocalBackupMetadata({
      snapshotDir,
      backupId: getBackupId(),
      metadataKey: getLocalBackupMetadataKey(),
    });
    return snapshotDir;
  }

  it('retries Turn off after a copy loses its destination, leaving unrelated staging alone', async () => {
    const folder = await switchFolder();
    const check = getDestinationCheck();
    await addSnapshot(folder);
    const files = join(folder, 'files');
    await ensureBackupSubdirectory(files, check);
    const bucket = join(files, 'ab');
    const detached = join(parent, 'detached');
    const mediaName = 'ab'.repeat(32);
    const attachment = await writeNewAttachmentData(new Uint8Array([1, 2, 3]));
    let moved = false;
    try {
      await assert.isRejected(
        runAttachmentBackupJob(
          {
            type: 'local',
            isPlaintextExport: false,
            mediaName,
            data: {
              ...attachment,
              size: 3,
              fileName: undefined,
              contentType: IMAGE_JPEG,
            },
          },
          folder,
          Object.assign(async (dir: string, creating?: boolean) => {
            const temp =
              !moved &&
              dir === bucket &&
              (await readdir(bucket)).find(name => name.includes('.tmp-'));
            if (temp && (await stat(join(bucket, temp))).size > 0) {
              moved = true;
              await rename(folder, detached);
              await mkdir(bucket, { recursive: true });
            }
            await check(dir, creating);
          }, check)
        ),
        /directory changed/
      );
      assert.isTrue(moved);
      assert.deepEqual(await readdir(bucket), []);
      await rename(folder, join(parent, 'replacement'));
      await rename(detached, folder);
      await itemStorage.fetch({ DataReader, DataWriter });
      const leftover = (await readdir(bucket)).find(name =>
        name.includes('.tmp-')
      );
      assert.isDefined(leftover);
      const foreign = join(
        bucket,
        mediaName + '.tmp-00000000-0000-4000-8000-000000000000-0123456789abcdef'
      );
      await writeFile(foreign, 'keep');
      await assert.isRejected(
        backupsService.disableLocalBackups({ deleteExistingBackups: true }),
        /Unexpected backup media file/
      );
      assert.equal(await readFile(foreign, 'utf8'), 'keep');
      await rm(foreign);
      await backupsService.disableLocalBackups({ deleteExistingBackups: true });
      assert.deepEqual(await readdir(next), []);
    } finally {
      await rm(getAbsoluteAttachmentPath(attachment.path), { force: true });
    }
  });

  it('keeps an unmarked switched folder read-only even with a known root ID', async () => {
    const folder = await switchFolder();
    const snapshot = await addSnapshot(folder);
    const { path, identity } = await identifyBackupRoot(folder);
    const earlier = await identifyBackupRoot(previous);
    await itemStorage.put('localBackupFolder', {
      current: { path, identity },
      excluded: [earlier.identity],
    });
    await assert.isRejected(exportFrom(folder), /Unowned/);
    await assert.isRejected(
      backupsService.disableLocalBackups({ deleteExistingBackups: true }),
      /Unowned/
    );
    assert.equal(await readFile(join(snapshot, 'main'), 'utf8'), 'fixture');
    await backupsService.disableLocalBackups({ deleteExistingBackups: false });
  });

  it('refuses an earlier media bucket before deletion and allows retry after detaching it', async () => {
    const old = join(previous, 'files', 'ab');
    const name = 'ab'.repeat(32);
    await mkdir(old, { recursive: true });
    await writeFile(join(old, name), 'earlier');
    const folder = await switchFolder();
    const snapshot = await addSnapshot(folder);
    await ensureBackupSubdirectory(
      join(folder, 'files'),
      getDestinationCheck()
    );
    const alias = join(folder, 'files', 'ab');
    await rename(old, alias);
    await assert.isRejected(
      backupsService.disableLocalBackups({ deleteExistingBackups: true }),
      /earlier backup/
    );
    assert.equal(await readFile(join(alias, name), 'utf8'), 'earlier');
    assert.equal(await readFile(join(snapshot, 'main'), 'utf8'), 'fixture');
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      folder
    );
    await rename(alias, old);
    await backupsService.disableLocalBackups({ deleteExistingBackups: true });
    assert.deepEqual(await readdir(next), []);
    assert.equal(await readFile(join(old, name), 'utf8'), 'earlier');
  });

  it('resumes a kept same-key folder, then deletes only that folder', async () => {
    const folder = await switchFolder();
    await addSnapshot(folder);
    await backupsService.disableLocalBackups({ deleteExistingBackups: false });
    await itemStorage.fetch({ DataReader, DataWriter });
    const key = itemStorage.get('accountEntropyPool');
    assert.isDefined(key);
    await itemStorage.put('accountEntropyPool', AccountEntropyPool.generate());
    await assert.isRejected(backupsService.pickLocalBackupFolder());
    await itemStorage.put('accountEntropyPool', key);
    assert.equal(await backupsService.pickLocalBackupFolder(), folder);
    assert.isUndefined(itemStorage.get('backupKeyViewedHash'));
    const media = join(folder, 'files', 'ab');
    await ensureBackupSubdirectory(
      join(folder, 'files'),
      getDestinationCheck()
    );
    await ensureBackupSubdirectory(media, getDestinationCheck());
    const foreign = join(media, 'unrelated');
    await writeFile(foreign, 'keep');
    await assert.isRejected(
      backupsService.disableLocalBackups({ deleteExistingBackups: true }),
      /Unexpected backup media file/
    );
    assert.equal(await readFile(foreign, 'utf8'), 'keep');
    await rm(foreign);
    await backupsService.disableLocalBackups({ deleteExistingBackups: true });
    assert.deepEqual(await readdir(next), []);
    assert.deepEqual(await readdir(previous), []);
  });

  it('refuses to adopt unrelated files in a legacy path', async () => {
    await writeFile(join(previous, 'private'), 'foreign');
    await assert.isRejected(exportFrom(previous), /Unexpected backup entry/);
    await assert.isRejected(
      backupsService.disableLocalBackups({ deleteExistingBackups: true })
    );
    assert.deepEqual(await readdir(previous), ['private']);
    await backupsService.disableLocalBackups({ deleteExistingBackups: false });
    sandbox
      .stub(window.IPC, 'showOpenFolderDialog')
      .resolves({ canceled: false, dirPath: parent });
    await assert.isRejected(backupsService.pickLocalBackupFolder());
    assert.deepEqual(await readdir(previous), ['private']);
  });

  (['relink', 'folder change', 'unlink', 'account change'] as const).forEach(
    change => {
      it(`discards stale selection after ${change}`, async () => {
        const dialog = Promise.withResolvers<{
          canceled: boolean;
          dirPath: string;
        }>();
        sandbox
          .stub(window.IPC, 'showOpenFolderDialog')
          .returns(dialog.promise);
        const pending = backupsService.pickLocalBackupFolder();
        if (change === 'relink') {
          await itemStorage.fetch({ DataReader, DataWriter });
        } else if (change === 'account change') {
          await itemStorage.put('uuid_id', `${generateAci()}.2`);
        } else if (change === 'unlink') {
          await itemStorage.remove('chromiumRegistrationDone');
        } else {
          await itemStorage.put('localBackupFolder', parent);
        }
        dialog.resolve({ canceled: false, dirPath: next });
        await assert.isRejected(pending, /configuration changed/);
        assert.deepEqual(await readdir(next), []);
        assert.equal(
          getLocalBackupFolder(itemStorage.get('localBackupFolder')),
          change === 'folder change' ? parent : previous
        );
      });
    }
  );
});
