// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { BackupsService } from '../../../services/backups/index.preload.ts';
import { AppViewType } from '../../../types/app.std.ts';
import { InstallScreenStep } from '../../../types/InstallScreen.std.ts';
import { TEMP_PATH } from '../../../util/basePaths.preload.ts';

describe('staged local backup', () => {
  let service: BackupsService;
  let snapshot: string;
  let originalIPC: typeof window.IPC;
  let originalAlert: typeof window.alert;
  let alerts: number;

  beforeEach(async () => {
    service = new BackupsService();
    originalIPC = window.IPC;
    originalAlert = window.alert;
    alerts = 0;
    window.IPC = {
      ...originalIPC,
      getMessageAgeLimitDays: async () => undefined,
    };
    window.alert = () => {
      alerts += 1;
    };
    await mkdir(TEMP_PATH, { recursive: true });
    snapshot = await mkdtemp(join(TEMP_PATH, 'restore-'));
    await Promise.all(
      ['main', 'metadata', 'files'].map(file =>
        writeFile(join(snapshot, file), 'synthetic')
      )
    );
    assert.isTrue((await service.stageLocalBackupForImport(snapshot)).success);
  });

  afterEach(async () => {
    window.IPC = originalIPC;
    window.alert = originalAlert;
    await rm(snapshot, { recursive: true, force: true });
  });

  it('stops linking if the archive disappears and accepts a fresh selection', async () => {
    await rename(join(snapshot, 'main'), join(snapshot, 'unavailable'));
    assert.isFalse(await service.confirmStagedLocalBackupBeforeLink());
    assert.isFalse(service.isLocalBackupStaged());
    assert.equal(alerts, 1);

    await rename(join(snapshot, 'unavailable'), join(snapshot, 'main'));
    assert.isTrue((await service.stageLocalBackupForImport(snapshot)).success);
    assert.isTrue(await service.confirmStagedLocalBackupBeforeLink());
    assert.isTrue(service.isLocalBackupStaged());
  });

  it('rejects a directory in place of a required file', async () => {
    await rm(join(snapshot, 'metadata'));
    await mkdir(join(snapshot, 'metadata'));
    assert.isFalse(await service.confirmStagedLocalBackupBeforeLink());
    assert.isFalse(service.isLocalBackupStaged());
  });

  it('stops linking if the archive is no longer readable', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      this.skip();
    }
    await chmod(join(snapshot, 'main'), 0o000);
    assert.isFalse(await service.confirmStagedLocalBackupBeforeLink());
    assert.isFalse(service.isLocalBackupStaged());
  });

  async function checkLateSelection(
    next: InstallScreenStep | AppViewType.Inbox
  ) {
    const originalStore = window.reduxStore;
    const standalone = next === AppViewType.Inbox;
    let appView = standalone ? AppViewType.Standalone : AppViewType.Installer;
    let installer = standalone
      ? { step: InstallScreenStep.NotStarted }
      : { step: InstallScreenStep.QrCodeNotScanned, baton: {} };
    try {
      window.reduxStore = {
        getState: () => ({ app: { appView }, installer }),
      } as typeof window.reduxStore;
      window.IPC.showOpenFolderDialog = async () => {
        if (standalone) {
          appView = AppViewType.Inbox;
        } else {
          installer = { step: next, baton: {} };
        }
        return { canceled: false, dirPath: join(snapshot, 'missing') };
      };
      assert.isTrue(await service.confirmStagedLocalBackupBeforeLink());
      assert.isFalse(
        (await service._internalStageLocalBackupForImport()).success
      );
      assert.isTrue(service.isLocalBackupStaged());
      assert.equal(alerts, 0);
    } finally {
      window.reduxStore = originalStore;
    }
  }

  it('ignores a stale folder after standalone registration opens the inbox', () =>
    checkLateSelection(AppViewType.Inbox));

  for (const step of [
    InstallScreenStep.LinkInProgress,
    InstallScreenStep.Error,
    InstallScreenStep.QrCodeNotScanned,
  ]) {
    it(`ignores the old picker when setup changes to ${step}`, () =>
      checkLateSelection(step));
  }
});
