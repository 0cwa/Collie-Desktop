// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { ipcRenderer } from 'electron';

import type { PassphraseLockApiType } from './types.std.ts';
import { LOCKED_EVENT, PassphraseLockIpc } from './types.std.ts';

let isLocked = false;

ipcRenderer.on(PassphraseLockIpc.locked, (_event, value: unknown) => {
  isLocked = value === true;
  // The window is hidden while locked. If anything shows it, show nothing.
  document.documentElement.style.opacity = isLocked ? '0' : '';
  if (isLocked) {
    window.dispatchEvent(new Event(LOCKED_EVENT));
  }
});

export const passphraseLockApi: PassphraseLockApiType = {
  getStatus: () => ipcRenderer.invoke(PassphraseLockIpc.getStatus),
  enable: passphrase =>
    ipcRenderer.invoke(PassphraseLockIpc.enable, passphrase),
  change: (current, next) =>
    ipcRenderer.invoke(PassphraseLockIpc.change, current, next),
  disable: current => ipcRenderer.invoke(PassphraseLockIpc.disable, current),
  setRunning: settings =>
    ipcRenderer.invoke(PassphraseLockIpc.setRunning, settings),
  turnOnFingerprint: current =>
    ipcRenderer.invoke(PassphraseLockIpc.turnOnFingerprint, current),
  checkPassphrase: passphrase =>
    ipcRenderer.invoke(PassphraseLockIpc.checkPassphrase, passphrase),
  lockNow: () => ipcRenderer.invoke(PassphraseLockIpc.lockNow),
  isLocked: () => isLocked,
};
