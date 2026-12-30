// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { BackupsService } from '../../../services/backups/index.preload.ts';
import { TEMP_PATH } from '../../../util/basePaths.preload.ts';

describe('staged local backup', () => {
  it('stops linking if the archive disappears and accepts a fresh selection', async () => {
    const service = new BackupsService();
    await mkdir(TEMP_PATH, { recursive: true });
    const snapshot = await mkdtemp(join(TEMP_PATH, 'restore-'));
    const originalIPC = window.IPC;
    const originalAlert = window.alert;
    let alerts = 0;
    try {
      window.IPC = {
        ...originalIPC,
        getMessageAgeLimitDays: async () => undefined,
      };
      window.alert = () => {
        alerts += 1;
      };
      await Promise.all(
        ['main', 'metadata', 'files'].map(file =>
          writeFile(join(snapshot, file), 'synthetic')
        )
      );
      assert.isTrue(
        (await service.stageLocalBackupForImport(snapshot)).success
      );
      await rename(join(snapshot, 'main'), join(snapshot, 'unavailable'));

      assert.isFalse(await service.confirmStagedLocalBackupBeforeLink());
      assert.isFalse(service.isLocalBackupStaged());
      assert.equal(alerts, 1);

      await rename(join(snapshot, 'unavailable'), join(snapshot, 'main'));
      assert.isTrue(
        (await service.stageLocalBackupForImport(snapshot)).success
      );
      assert.isTrue(await service.confirmStagedLocalBackupBeforeLink());
      assert.isTrue(service.isLocalBackupStaged());
    } finally {
      window.IPC = originalIPC;
      window.alert = originalAlert;
      await rm(snapshot, { recursive: true, force: true });
    }
  });
});
