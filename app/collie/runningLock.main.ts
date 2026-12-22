// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { app } from 'electron';

import type { PassphraseLockController } from '../../ts/passphraseLock/controller.main.ts';
import { RunningLock } from '../../ts/passphraseLock/runningLock.main.ts';
import { appRelaunch } from '../../ts/util/relaunch.main.ts';

type OptionsType = Readonly<{
  passphraseLock: PassphraseLockController;
}> &
  Pick<
    ConstructorParameters<typeof RunningLock>[0],
    'log' | 'getMainWindow' | 'shouldKeepOpen' | 'setTrayWindow' | 'isTrayInUse'
  >;

export function createRunningLock({
  passphraseLock,
  ...options
}: OptionsType): RunningLock {
  const runningLock = new RunningLock({
    ...options,
    window: passphraseLock.windowOptions,
    isEnabled: () => passphraseLock.isEnabled(),
    getSettings: () => passphraseLock.getRunningSettings(),
    checkPassphrase: value => passphraseLock.checkPassphrase(value),
    restart: ({ focus }) => {
      appRelaunch({ startedLocked: !focus });
      app.quit();
    },
  });
  passphraseLock.onLockRequest(() => runningLock.lock('user'));
  return runningLock;
}
