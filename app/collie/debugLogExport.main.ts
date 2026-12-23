// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { dialog, ipcMain, shell } from 'electron';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import writeFileAtomic from 'write-file-atomic';

import { COLLIE_SUPPORT_URL } from '../../ts/types/support.std.ts';
import { createLogger } from '../../ts/logging/log.std.ts';
import { strictAssert } from '../../ts/util/assert.std.ts';
import {
  hasLostFileAccess,
  saveInNewSandbox,
} from '../../ts/util/lostFileAccess.node.ts';
import OS from '../../ts/util/os/osMain.node.ts';
import { createMainWindowIpcHandler } from '../mainWindowIpcSender.std.ts';

const log = createLogger('debugLogExport');

type ExportState = {
  logText?: Promise<string>;
  saving: boolean;
  savedPath?: string;
};

export function registerDebugLogExport(
  getWindow: () => BrowserWindow | undefined,
  documentUrl: string,
  prepareLog: (userAgent: string) => Promise<string>
): void {
  const states = new WeakMap<BrowserWindow, ExportState>();
  const getOwner = createMainWindowIpcHandler(
    getWindow,
    () => documentUrl
  )(() => {
    const owner = getWindow();
    strictAssert(owner, 'Debug log window required');
    return owner;
  });

  function getState(owner: BrowserWindow): ExportState {
    let state = states.get(owner);
    if (!state) {
      state = { saving: false };
      states.set(owner, state);
    }
    return state;
  }

  function getLog(owner: BrowserWindow): Promise<string> {
    const state = getState(owner);
    state.logText ??= prepareLog(owner.webContents.getUserAgent());
    return state.logText;
  }

  ipcMain.handle('debug-log:preview', event => {
    const owner = getOwner(event);
    return getLog(owner);
  });

  ipcMain.handle('debug-log:save', async (event: IpcMainInvokeEvent) => {
    const owner = getOwner(event);
    const state = getState(owner);
    if (state.saving) {
      return false;
    }

    state.saving = true;
    try {
      const logText = await getLog(owner);
      getOwner(event);
      // The KDE portal expects a path with a directory.
      const defaultPath = OS.isLinuxUsingKDE()
        ? '~/collie-debug-log.txt'
        : 'collie-debug-log.txt';
      const { canceled, filePath } = await dialog.showSaveDialog(owner, {
        defaultPath,
        filters: [{ name: 'Text', extensions: ['txt'] }],
        showsTagField: false,
      });
      if (canceled || !filePath) {
        return false;
      }

      getOwner(event);
      if (extname(filePath).toLowerCase() !== '.txt') {
        throw new Error('Debug log requires a .txt file');
      }
      if (await hasLostFileAccess(filePath)) {
        await saveInNewSandbox(filePath, Readable.from([logText]));
      } else {
        await writeFileAtomic(filePath, logText, {
          encoding: 'utf8',
          mode: 0o600,
        });
      }
      state.savedPath = filePath;
      return true;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      // Leave out the message because it can contain the chosen path.
      log.warn(`saving failed: ${code ?? 'no error code'}`);
      // See lostFileAccess.node.ts. Only a restart helps if that failed as well.
      if (code === 'ENOTCONN') {
        return 'file-access-lost';
      }
      throw error;
    } finally {
      state.saving = false;
    }
  });

  ipcMain.handle('debug-log:reveal', event => {
    const { savedPath, saving } = getState(getOwner(event));
    if (!saving && savedPath) {
      shell.showItemInFolder(savedPath);
    }
  });

  ipcMain.handle('debug-log:saved-path', event => {
    const { savedPath } = getState(getOwner(event));
    return savedPath;
  });

  ipcMain.handle('debug-log:open-support', async event => {
    getOwner(event);
    await shell.openExternal(COLLIE_SUPPORT_URL);
  });
}
