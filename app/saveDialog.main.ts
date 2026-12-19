// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { basename, dirname, extname, join } from 'node:path';

import OS from '../ts/util/os/osMain.node.ts';
import { createLogger } from '../ts/logging/log.std.ts';

const log = createLogger('saveDialog');

export function registerShowSaveDialog(
  getMainWindow: () => BrowserWindow | null
): (
  defaultPath: string,
  keepSelectedName?: boolean
) => Promise<{ canceled: boolean; filePath?: string }> {
  async function showSaveDialog(
    defaultPath: string,
    keepSelectedName = false
  ): Promise<{ canceled: boolean; filePath?: string }> {
    const mainWindow = getMainWindow();
    if (!mainWindow) {
      log.warn('showSaveDialog: no main window');
      return { canceled: true };
    }

    // Workaround KDE portal file dialog default path issue
    const osDefaultPath = OS.isLinuxUsingKDE()
      ? `~/${defaultPath}`
      : defaultPath;
    const { canceled, filePath: selectedFilePath } =
      await dialog.showSaveDialog(mainWindow, {
        defaultPath: osDefaultPath,
        showsTagField: false,
      });
    if (canceled || selectedFilePath == null) {
      return { canceled: true };
    }

    // On Windows, if you change the path from the default, the extension is
    // removed. We want to make sure the extension is always there.
    if (keepSelectedName || extname(selectedFilePath) !== '') {
      return { canceled: false, filePath: selectedFilePath };
    }
    const defaultExt = extname(defaultPath);
    const finalDirname = dirname(selectedFilePath);
    const finalBasename = basename(selectedFilePath, defaultExt);
    return {
      canceled: false,
      filePath: join(finalDirname, `${finalBasename}${defaultExt}`),
    };
  }

  ipcMain.handle(
    'show-save-dialog',
    (_event, { defaultPath, keepSelectedName }) =>
      showSaveDialog(defaultPath, keepSelectedName === true)
  );
  return showSaveDialog;
}
