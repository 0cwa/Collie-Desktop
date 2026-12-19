// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import * as sinon from 'sinon';
import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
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
    assert.equal(itemStorage.get('localBackupFolder'), previous);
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
    assert.isUndefined(itemStorage.get('localBackupFolder'));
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
    assert.equal(itemStorage.get('localBackupFolder'), previous);
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.equal(itemStorage.get('localBackupFolder'), previous);
    await backupsService.pickLocalBackupFolder();
    await itemStorage.fetch({ DataReader, DataWriter });
    assert.equal(
      itemStorage.get('localBackupFolder'),
      join(next, 'SignalBackups')
    );
    assert.equal(itemStorage.get('backupKeyViewedHash'), 'viewed');
    assert.equal(itemStorage.get('lastLocalBackup')?.backupsFolder, previous);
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
          itemStorage.get('localBackupFolder'),
          change === 'folder change' ? parent : previous
        );
      });
    }
  );
});
