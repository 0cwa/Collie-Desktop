// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { contextBridge, ipcRenderer } from 'electron';

import type { PassphraseLockWindowApiType } from '../types.std.ts';
import { PassphraseLockIpc } from '../types.std.ts';

const api: PassphraseLockWindowApiType = {
  getInfo: () => ipcRenderer.invoke(PassphraseLockIpc.windowInfo),
  unlock: passphrase =>
    ipcRenderer.invoke(PassphraseLockIpc.unlock, passphrase),
  onFingerprintState: callback => {
    ipcRenderer.on(PassphraseLockIpc.fingerprintState, (_event, state) =>
      callback(state)
    );
  },
  quit: () => ipcRenderer.invoke(PassphraseLockIpc.quit),
};

contextBridge.exposeInMainWorld('PassphraseLockWindow', api);
