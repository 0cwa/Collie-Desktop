// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';

import type { MainSQL } from '../../ts/sql/main.main.ts';
import { getInstalledLocalTranslationFiles } from '../localTranslationProvider.main.ts';
import { runLocalTranslation } from '../localTranslationWorker.node.ts';
import { userConfig } from '../user_config.main.ts';
import { registerLocalTranslationSession } from './localTranslationSession.std.ts';

export function registerLocalTranslation(
  sql: MainSQL,
  getMainWindow: () => BrowserWindow | undefined
): void {
  registerLocalTranslationSession({
    sql,
    getMainWindow,
    ipc: ipcMain,
    getInstalledFiles: getInstalledLocalTranslationFiles,
    runTranslation: runLocalTranslation,
    getMessageAgeLimitDays: () => userConfig.get('messageAgeLimitDays'),
  });
}
