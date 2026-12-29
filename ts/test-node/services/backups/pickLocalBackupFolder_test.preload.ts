// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import * as sinon from 'sinon';
import { existsSync, linkSync, readdirSync, statSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { LOCKED_EVENT } from '../../../passphraseLock/types.std.ts';
import { backupsService } from '../../../services/backups/index.preload.ts';
import { LOCAL_BACKUP_DIR_NAME } from '../../../services/backups/util/localBackup.node.ts';
import type { Storage } from '../../../textsecure/Storage.dom.ts';
import { itemStorage } from '../../../textsecure/Storage.dom.ts';
import { generateAci } from '../../../test-helpers/serviceIdUtils.std.ts';
import { getLocalBackupFolder } from '../../../types/LocalExport.std.ts';
import { TEMP_PATH } from '../../../util/basePaths.preload.ts';

describe('pickLocalBackupFolder lock cancellation', () => {
  const sandbox = sinon.createSandbox();
  let rootDir: string;
  let previousDir: string;
  let nextDir: string;
  let locked: boolean;
  let createOrUpdateItemSpy: sinon.SinonSpy;
  let originalIPC: typeof window.IPC;
  let originalAddEventListener: typeof window.addEventListener | undefined;
  let originalRemoveEventListener:
    | typeof window.removeEventListener
    | undefined;
  let originalDispatchEvent: typeof window.dispatchEvent | undefined;
  let eventTarget: EventTarget;

  beforeEach(async () => {
    await mkdir(TEMP_PATH, { recursive: true });
    rootDir = await mkdtemp(join(TEMP_PATH, 'collie-picker-lock-'));
    previousDir = join(rootDir, LOCAL_BACKUP_DIR_NAME);
    nextDir = join(rootDir, 'next');
    await mkdir(previousDir, { recursive: true });
    await mkdir(nextDir, { recursive: true });

    locked = false;
    eventTarget = new EventTarget();
    originalIPC = window.IPC;
    originalAddEventListener = window.addEventListener;
    originalRemoveEventListener = window.removeEventListener;
    originalDispatchEvent = window.dispatchEvent;

    window.addEventListener = eventTarget.addEventListener.bind(eventTarget);
    window.removeEventListener =
      eventTarget.removeEventListener.bind(eventTarget);
    window.dispatchEvent = eventTarget.dispatchEvent.bind(eventTarget);
    window.IPC = {
      ...originalIPC,
      showOpenFolderDialog: async () => ({ canceled: true }),
      passphraseLock: {
        ...originalIPC?.passphraseLock,
        isLocked: () => locked,
      },
    };

    const aci = generateAci();
    const items = new Map<string, unknown>([
      ['uuid_id', `${aci}.2`],
      ['chromiumRegistrationDone', ''],
      ['localBackupFolder', previousDir],
    ]);
    const fakeReader = {
      getAllItems: async () => Object.fromEntries(items.entries()),
    } as unknown as Parameters<Storage['fetch']>[0]['DataReader'];
    createOrUpdateItemSpy = sandbox.spy(
      async ({ id, value }: { id: string; value: unknown }) => {
        items.set(id, value);
      }
    );
    const fakeWriter = {
      createOrUpdateItem: createOrUpdateItemSpy,
      removeItemById: async (id: string) => {
        items.delete(id);
      },
    } as unknown as Parameters<Storage['fetch']>[0]['DataWriter'];

    await itemStorage.fetch({
      DataReader: fakeReader,
      DataWriter: fakeWriter,
    });
    createOrUpdateItemSpy.resetHistory();
  });

  afterEach(async () => {
    sandbox.restore();
    window.IPC = originalIPC;
    if (originalAddEventListener) {
      window.addEventListener = originalAddEventListener;
    } else {
      Reflect.deleteProperty(window, 'addEventListener');
    }
    if (originalRemoveEventListener) {
      window.removeEventListener = originalRemoveEventListener;
    } else {
      Reflect.deleteProperty(window, 'removeEventListener');
    }
    if (originalDispatchEvent) {
      window.dispatchEvent = originalDispatchEvent;
    } else {
      Reflect.deleteProperty(window, 'dispatchEvent');
    }
    await rm(rootDir, { recursive: true, force: true });
  });

  it('returns undefined without opening dialog when already locked or aborted', async () => {
    const show = sandbox
      .stub(window.IPC, 'showOpenFolderDialog')
      .resolves({ canceled: false, dirPath: nextDir });

    locked = true;
    assert.isUndefined(await backupsService.pickLocalBackupFolder());
    sinon.assert.notCalled(show);

    locked = false;
    const controller = new AbortController();
    controller.abort();
    assert.isUndefined(
      await backupsService.pickLocalBackupFolder(controller.signal)
    );
    sinon.assert.notCalled(show);
    sinon.assert.notCalled(createOrUpdateItemSpy);
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previousDir
    );
    assert.deepEqual(await readdir(nextDir), []);
  });

  it('skips folder preparation and durable write when signal aborts before dialog resolves', async () => {
    const dialog = Promise.withResolvers<{
      canceled: boolean;
      dirPath: string;
    }>();
    sandbox.stub(window.IPC, 'showOpenFolderDialog').returns(dialog.promise);

    const controller = new AbortController();
    const pending = backupsService.pickLocalBackupFolder(controller.signal);

    controller.abort();
    dialog.resolve({ canceled: false, dirPath: nextDir });

    assert.isUndefined(await pending);
    assert.isFalse(existsSync(join(nextDir, LOCAL_BACKUP_DIR_NAME)));
    assert.deepEqual(await readdir(nextDir), []);
    sinon.assert.notCalled(createOrUpdateItemSpy);
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previousDir
    );
  });

  it('skips folder preparation and durable write when LOCKED_EVENT fires even if unlocked before dialog resolves', async () => {
    const dialog = Promise.withResolvers<{
      canceled: boolean;
      dirPath: string;
    }>();
    sandbox.stub(window.IPC, 'showOpenFolderDialog').returns(dialog.promise);

    const pending = backupsService.pickLocalBackupFolder();

    locked = true;
    window.dispatchEvent(new Event(LOCKED_EVENT));
    locked = false;
    dialog.resolve({ canceled: false, dirPath: nextDir });

    assert.isUndefined(await pending);
    assert.isFalse(existsSync(join(nextDir, LOCAL_BACKUP_DIR_NAME)));
    assert.deepEqual(await readdir(nextDir), []);
    sinon.assert.notCalled(createOrUpdateItemSpy);
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previousDir
    );
  });

  it('skips durable write if canceled after folder selection completes in updateLocalBackupFolder', async () => {
    const result = await itemStorage.updateLocalBackupFolder(
      async () => {
        locked = true;
        return {
          current: {
            path: join(nextDir, LOCAL_BACKUP_DIR_NAME),
            identity: 'new-id',
          },
          excluded: [],
        };
      },
      () => locked
    );

    assert.isUndefined(result);
    sinon.assert.notCalled(createOrUpdateItemSpy);
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previousDir
    );
  });

  it('still prepares and persists the selected folder when unlocked and not aborted', async () => {
    sandbox
      .stub(window.IPC, 'showOpenFolderDialog')
      .resolves({ canceled: false, dirPath: nextDir });

    const expected = join(nextDir, LOCAL_BACKUP_DIR_NAME);
    const selected = await backupsService.pickLocalBackupFolder(
      new AbortController().signal
    );

    assert.equal(selected, expected);
    assert.isTrue(existsSync(expected));
    sinon.assert.calledOnce(createOrUpdateItemSpy);
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      expected
    );
  });

  it('skips mkdir and durable write when LOCKED_EVENT fires inside prepareBackupFolder before directory creation', async () => {
    let dialogResolved = false;
    let postDialogChecks = 0;
    let dispatchedLock = false;
    window.IPC.passphraseLock = {
      ...window.IPC.passphraseLock,
      isLocked: () => {
        if (dialogResolved) {
          postDialogChecks += 1;
          // 1: after dialog, 2: after readBackupFolders, 3: prepare entry, 4: before mkdir
          if (postDialogChecks === 4) {
            dispatchedLock = true;
            locked = true;
            window.dispatchEvent(new Event(LOCKED_EVENT));
            locked = false;
          }
        }
        return locked;
      },
    };
    sandbox.stub(window.IPC, 'showOpenFolderDialog').callsFake(async () => {
      dialogResolved = true;
      return { canceled: false, dirPath: nextDir };
    });

    const selected = await backupsService.pickLocalBackupFolder();

    assert.isTrue(dispatchedLock);
    assert.isUndefined(selected);
    assert.isFalse(existsSync(join(nextDir, LOCAL_BACKUP_DIR_NAME)));
    assert.deepEqual(await readdir(nextDir), []);
    sinon.assert.notCalled(createOrUpdateItemSpy);
    assert.equal(
      getLocalBackupFolder(itemStorage.get('localBackupFolder')),
      previousDir
    );
  });

  ['lock', 'abort'].forEach(reason => {
    it(`closes and removes an opened probe without writing on ${reason}`, async () => {
      const target = join(nextDir, LOCAL_BACKUP_DIR_NAME);
      await mkdir(target);
      const witness = join(rootDir, 'probe-witness');
      const controller = new AbortController();
      sandbox.stub(window.IPC, 'showOpenFolderDialog').resolves({
        canceled: false,
        dirPath: nextDir,
      });
      sandbox.stub(window.IPC.passphraseLock, 'isLocked').callsFake(() => {
        const probe = readdirSync(target).find(name =>
          name.startsWith('.write-test-')
        );
        if (probe) {
          // Keep the inode observable after cleanup to detect even a late write.
          linkSync(join(target, probe), witness);
          if (reason === 'lock') {
            window.dispatchEvent(new Event(LOCKED_EVENT));
          } else {
            controller.abort();
          }
        }
        return false;
      });

      const selected = await backupsService.pickLocalBackupFolder(
        controller.signal
      );

      assert.isUndefined(selected);
      assert.equal(statSync(witness).size, 0);
      assert.deepEqual(await readdir(target), []);
      sinon.assert.notCalled(createOrUpdateItemSpy);
      assert.equal(
        getLocalBackupFolder(itemStorage.get('localBackupFolder')),
        previousDir
      );
    });
  });

  it('skips write probe and durable write when LOCKED_EVENT fires inside prepareBackupFolder before probing', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      this.skip();
    }
    const target = join(nextDir, LOCAL_BACKUP_DIR_NAME);
    await mkdir(target, { mode: 0o500 });
    try {
      let dialogResolved = false;
      let postDialogChecks = 0;
      let dispatchedLock = false;
      window.IPC.passphraseLock = {
        ...window.IPC.passphraseLock,
        isLocked: () => {
          if (dialogResolved) {
            postDialogChecks += 1;
            // 1: after dialog, 2: after readBackupFolders, 3: prepare entry, 4: before mkdir, 5: before probe
            if (postDialogChecks === 5) {
              dispatchedLock = true;
              locked = true;
              window.dispatchEvent(new Event(LOCKED_EVENT));
              locked = false;
            }
          }
          return locked;
        },
      };
      sandbox.stub(window.IPC, 'showOpenFolderDialog').callsFake(async () => {
        dialogResolved = true;
        return { canceled: false, dirPath: nextDir };
      });

      const selected = await backupsService.pickLocalBackupFolder();

      assert.isTrue(dispatchedLock);
      assert.isUndefined(selected);
      assert.deepEqual(await readdir(target), []);
      sinon.assert.notCalled(createOrUpdateItemSpy);
      assert.equal(
        getLocalBackupFolder(itemStorage.get('localBackupFolder')),
        previousDir
      );
    } finally {
      await chmod(target, 0o700);
    }
  });
});
