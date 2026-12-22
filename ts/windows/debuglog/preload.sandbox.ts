// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { contextBridge, ipcRenderer } from 'electron';
import type { SaveLogResult } from '../../components/DebugLogWindow.dom.tsx';
import { MinimalSignalContext } from '../minimalContext.sandbox.ts';

const Signal = {
  DebugLogWindowProps: {
    fetchLogs: (): Promise<string> => ipcRenderer.invoke('debug-log:preview'),
    saveLog: (): Promise<SaveLogResult> => ipcRenderer.invoke('debug-log:save'),
    getSavedPath: (): Promise<string | undefined> =>
      ipcRenderer.invoke('debug-log:saved-path'),
    revealSavedFile: (): Promise<void> =>
      ipcRenderer.invoke('debug-log:reveal'),
    openSupport: (): Promise<void> =>
      ipcRenderer.invoke('debug-log:open-support'),
  },
};
contextBridge.exposeInMainWorld('Signal', Signal);
contextBridge.exposeInMainWorld('SignalContext', MinimalSignalContext);
