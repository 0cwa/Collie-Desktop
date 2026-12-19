// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import * as sinon from 'sinon';
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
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

  it('resumes a kept same-key folder, then deletes only that folder', async () => {
    const folder = await switchFolder();
    await itemStorage.put('accountEntropyPool', AccountEntropyPool.generate());
    const snapshotDir = join(folder, 'signal-backup-2026-03-08-12-00-01');
    await mkdir(snapshotDir);
    await writeFile(join(snapshotDir, 'main'), 'fixture');
    await writeFile(join(snapshotDir, 'files'), '');
    await writeLocalBackupMetadata({
      snapshotDir,
      backupId: getBackupId(),
      metadataKey: getLocalBackupMetadataKey(),
    });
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
    await mkdir(media, { recursive: true });
    const foreign = join(media, 'unrelated');
    await writeFile(foreign, 'keep');
    await assert.isRejected(
      backupsService.disableLocalBackups({ deleteExistingBackups: true }),
      /Unexpected backup media file/
    );
    assert.deepEqual(await readdir(media), ['unrelated']);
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
