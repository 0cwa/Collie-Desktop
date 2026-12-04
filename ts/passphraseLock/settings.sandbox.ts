// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { ipcRenderer } from 'electron';

import type { PassphraseLockApiType } from './types.std.ts';
import { PassphraseLockIpc } from './types.std.ts';

export const passphraseLockApi: PassphraseLockApiType = {
  getStatus: () => ipcRenderer.invoke(PassphraseLockIpc.getStatus),
  enable: passphrase =>
    ipcRenderer.invoke(PassphraseLockIpc.enable, passphrase),
  change: (current, next) =>
    ipcRenderer.invoke(PassphraseLockIpc.change, current, next),
  disable: current => ipcRenderer.invoke(PassphraseLockIpc.disable, current),
};
