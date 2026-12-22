// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, ipcMain } from 'electron';

import { createMainWindowIpcHandler } from '../../app/mainWindowIpcSender.std.ts';
import type { LocalizerType } from '../types/I18N.std.ts';
import OS from '../util/os/osMain.node.ts';
import {
  PassphraseLockIpc,
  type FingerprintStateType,
  type PassphraseUnlockResultType,
} from './types.std.ts';

export type LockWindowOptionsType = Readonly<{
  rootDir: string;
  windowIcon: string;
  getI18n: () => LocalizerType;
  getLocale?: () => Readonly<{ name: string; direction: 'ltr' | 'rtl' }>;
  getTheme: () => Promise<'light' | 'dark'>;
  getAppearance?: () => Readonly<{
    pureBlack: boolean;
    appearancePalette: string;
  }>;
}>;

type HandlersType = Readonly<{
  unlock: (value: unknown) => Promise<PassphraseUnlockResultType>;
  quit: (window: BrowserWindow) => void;
  getFingerprintState?: () => FingerprintStateType;
}>;

export type LockWindowType = Readonly<{
  window: BrowserWindow;
  // Resolves once the page has loaded.
  load: () => Promise<void>;
  // Shows the window as soon as it can be drawn. Without `focus`, it doesn't
  // take the keyboard from the app that is in use.
  show: (options: Readonly<{ focus: boolean }>) => void;
  removeHandlers: () => void;
}>;

function createLockWindow(
  options: LockWindowOptionsType,
  theme: 'light' | 'dark',
  appearance: Readonly<{ pureBlack: boolean; appearancePalette: string }>
): BrowserWindow {
  let backgroundColor = '#fafafa';
  if (theme === 'dark') {
    if (appearance.pureBlack) {
      backgroundColor = '#000000';
    } else if (appearance.appearancePalette === 'collie') {
      backgroundColor = '#24130d';
    } else {
      backgroundColor = '#191919';
    }
  } else if (appearance.appearancePalette === 'collie') {
    backgroundColor = '#fff8f0';
  }

  const window = new BrowserWindow({
    width: 440,
    height: 440,
    minWidth: 340,
    minHeight: 320,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    title: options.getI18n()('icu:Preferences__passphrase-lock__unlock-title'),
    autoHideMenuBar: true,
    backgroundColor,
    icon: options.windowIcon,
    show: false,
    webPreferences: {
      devTools: false,
      spellcheck: false,
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      preload: join(options.rootDir, 'bundles', 'preload', 'passphraseLock.js'),
    },
  });
  window.removeMenu();
  window.webContents.on('will-frame-navigate', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return window;
}

/** Only one lock window can exist at a time: its IPC channels are shared. */
export async function openLockWindow(
  options: LockWindowOptionsType,
  handlers: HandlersType
): Promise<LockWindowType> {
  const i18n = options.getI18n();
  const theme = await options.getTheme();
  const appearance = options.getAppearance?.() ?? {
    pureBlack: false,
    appearancePalette: 'collie',
  };
  const locale = options.getLocale?.() ?? {
    name: 'en',
    direction: 'ltr' as const,
  };
  const window = createLockWindow(options, theme, appearance);
  const url = pathToFileURL(join(options.rootDir, 'passphrase_lock.html')).href;
  const withLockDocument = createMainWindowIpcHandler(
    () => window,
    () => url
  );

  ipcMain.handle(
    PassphraseLockIpc.windowInfo,
    withLockDocument(() => ({
      theme,
      pureBlack: appearance.pureBlack,
      appearancePalette: appearance.appearancePalette,
      locale: locale.name,
      direction: locale.direction,
      title: i18n('icu:Preferences__passphrase-lock__unlock-title'),
      prompt: i18n('icu:Preferences__passphrase-lock__unlock-prompt'),
      placeholder: i18n(
        'icu:Preferences__passphrase-lock__passphrase-placeholder'
      ),
      unlock: i18n('icu:Preferences__passphrase-lock__unlock-button'),
      checking: i18n('icu:Preferences__passphrase-lock__checking'),
      wrong: i18n('icu:Preferences__passphrase-lock__wrong'),
      recoveryError: i18n('icu:Preferences__passphrase-lock__recovery-error'),
      databaseError: i18n('icu:Preferences__passphrase-lock__database-error'),
      show: i18n('icu:Preferences__passphrase-lock__show'),
      hide: i18n('icu:Preferences__passphrase-lock__hide'),
      quit: i18n('icu:Preferences__passphrase-lock__quit'),
      retry: i18n('icu:Preferences__passphrase-lock__retry'),
      fingerprint: {
        waiting: i18n('icu:PassphraseLock__fingerprint-waiting'),
        retry: i18n('icu:PassphraseLock__fingerprint-retry'),
        'no-match': i18n('icu:PassphraseLock__fingerprint-no-match'),
        'too-many': i18n('icu:PassphraseLock__fingerprint-too-many'),
      },
      fingerprintState: handlers.getFingerprintState?.() ?? 'off',
    }))
  );
  ipcMain.handle(
    PassphraseLockIpc.quit,
    withLockDocument(() => handlers.quit(window))
  );
  ipcMain.handle(PassphraseLockIpc.unlock, withLockDocument(handlers.unlock));

  let isDrawable = false;
  let showWhenDrawable: (() => void) | undefined;
  const onDrawable = () => {
    isDrawable = true;
    showWhenDrawable?.();
  };
  if (OS.isLinux() && OS.isWaylandEnabled()) {
    window.webContents.once('did-finish-load', onDrawable);
  } else {
    window.once('ready-to-show', onDrawable);
  }

  return {
    window,
    load: () => window.loadURL(url),
    show: ({ focus }) => {
      showWhenDrawable = () => {
        if (window.isDestroyed()) {
          return;
        }
        if (!focus) {
          window.showInactive();
          return;
        }
        if (window.isMinimized()) {
          window.restore();
        }
        window.show();
        window.focus();
      };
      if (isDrawable) {
        showWhenDrawable();
      }
    },
    removeHandlers: () => {
      ipcMain.removeHandler(PassphraseLockIpc.windowInfo);
      ipcMain.removeHandler(PassphraseLockIpc.unlock);
      ipcMain.removeHandler(PassphraseLockIpc.quit);
    },
  };
}
