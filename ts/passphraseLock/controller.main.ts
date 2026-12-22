// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';

import {
  createMainWindowIpcHandler,
  type MainWindowIpcHandler,
} from '../../app/mainWindowIpcSender.std.ts';
import { ConfigDurabilityError } from '../../app/base_config.node.ts';
import type { LoggerType } from '../types/Logging.std.ts';
import type { LocalizerType } from '../types/I18N.std.ts';
import { explodePromise } from '../util/explodePromise.std.ts';
import * as Errors from '../types/errors.std.ts';
import { count as countGraphemes } from '../util/grapheme.std.ts';
import OS from '../util/os/osMain.node.ts';
import { unwrapKey, wrapKey } from './keyWrap.node.ts';
import {
  PASSPHRASE_LOCK_CONFIG_KEY,
  parsePassphraseLockState,
  type PassphraseLockStateType,
} from './state.node.ts';
import {
  MAX_PASSPHRASE_BYTES,
  MAX_PASSPHRASE_GRAPHEMES,
  MIN_PASSPHRASE_GRAPHEMES,
  PassphraseLockIpc,
  type PassphraseLockErrorType,
  type PassphraseLockResultType,
  type PassphraseLockStatusType,
  type PassphraseUnlockResultType,
} from './types.std.ts';

type OptionsType = Readonly<{
  config: Readonly<{
    get: (name: string) => unknown;
    setMany: (values: Readonly<Record<string, unknown>>) => void;
  }>;
  log: LoggerType;
  rootDir: string;
  windowIcon: string;
  getI18n: () => LocalizerType;
  getLocale?: () => Readonly<{ name: string; direction: 'ltr' | 'rtl' }>;
  getTheme: () => Promise<'light' | 'dark'>;
  getAppearance?: () => Readonly<{
    pureBlack: boolean;
    appearancePalette: string;
  }>;
  isKeychainAvailable: () => Promise<boolean>;
  getSqlKey: () => Promise<string>;
  getKeychainConfig: (
    key: string
  ) => Promise<Readonly<Record<string, unknown>> | undefined>;
  withMainWindowIpcSender: MainWindowIpcHandler;
}>;

export type UnlockedKeyType = Readonly<{
  key: string;
  previousKey?: string;
}>;

function parsePhrase(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value, 'utf8') > MAX_PASSPHRASE_BYTES ||
    countGraphemes(value) > MAX_PASSPHRASE_GRAPHEMES
  ) {
    return undefined;
  }
  return value;
}

function isLongEnough(phrase: string): boolean {
  return (
    countGraphemes(phrase.normalize('NFKC').trim()) >= MIN_PASSPHRASE_GRAPHEMES
  );
}

function failure(error: PassphraseLockErrorType): PassphraseLockResultType {
  return { ok: false, error };
}

export class PassphraseLockController {
  readonly #options: OptionsType;

  #updating = false;

  constructor(options: OptionsType) {
    this.#options = options;
  }

  async unlockAtStartup(
    openDatabase: (keys: UnlockedKeyType) => Promise<void>
  ): Promise<void> {
    if (!this.isEnabled()) {
      return;
    }

    const i18n = this.#options.getI18n();
    const state = this.#readState();
    if (!state) {
      dialog.showMessageBoxSync({
        type: 'error',
        message: i18n('icu:Preferences__passphrase-lock__unreadable-title'),
        detail: i18n('icu:Preferences__passphrase-lock__unreadable-body'),
        noLink: true,
      });
      app.exit(1);
      return new Promise<void>(() => undefined);
    }

    const { promise, resolve } = explodePromise<void>();
    const theme = await this.#options.getTheme();
    const appearance = this.#options.getAppearance?.() ?? {
      pureBlack: false,
      appearancePalette: 'collie',
    };
    const locale = this.#options.getLocale?.() ?? {
      name: 'en',
      direction: 'ltr' as const,
    };
    const window = this.#createLockWindow(theme, appearance);
    const url = pathToFileURL(
      join(this.#options.rootDir, 'passphrase_lock.html')
    ).href;
    const withLockDocument = createMainWindowIpcHandler(
      () => window,
      () => url
    );
    let status: 'waiting' | 'busy' | 'failed' | 'unlocked' = 'waiting';
    let hadDatabaseError = false;

    window.on('closed', () => {
      if (status !== 'unlocked') {
        app.exit(hadDatabaseError || status === 'failed' ? 1 : 0);
      }
    });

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
      }))
    );
    ipcMain.handle(
      PassphraseLockIpc.quit,
      withLockDocument(() => {
        if (!window.isDestroyed()) {
          window.close();
        }
      })
    );
    ipcMain.handle(
      PassphraseLockIpc.unlock,
      withLockDocument(
        async (value: unknown): Promise<PassphraseUnlockResultType> => {
          if (status === 'busy' || status === 'unlocked') {
            return { status: 'busy' };
          }
          const phrase = parsePhrase(value);
          if (!phrase) {
            return { status: 'wrong' };
          }

          status = 'busy';
          try {
            const key = await unwrapKey(state, phrase);
            if (key === undefined) {
              return { status: 'wrong' };
            }

            let previousKey: string | undefined;
            if (state.previous) {
              previousKey = await unwrapKey(state.previous, phrase);
              if (previousKey === undefined) {
                return { status: 'recovery-error' };
              }
            }

            try {
              if (state.previous) {
                // Confirm recovery metadata is durable before the worker can
                // change which key opens the database.
                this.#writeState(state);
              }
              await openDatabase({ key, previousKey });
            } catch (error) {
              hadDatabaseError = true;
              status = 'failed';
              this.#options.log.error(
                'passphrase-lock: unable to open the existing database',
                Errors.toLogFormat(error)
              );
              return { status: 'database-error' };
            }

            if (state.previous) {
              try {
                this.#writeState({ ...state, previous: undefined });
              } catch (error) {
                // The database has been opened with the new key. Keep recovery
                // metadata if cleanup failed, so a later startup can retry it.
                this.#options.log.error(
                  'passphrase-lock: could not complete recovery state cleanup',
                  Errors.toLogFormat(error)
                );
              }
            }

            status = 'unlocked';
            resolve();
            setImmediate(() => {
              if (!window.isDestroyed()) {
                window.destroy();
              }
            });
            return { status: 'unlocked' };
          } finally {
            if (status === 'busy') {
              status = 'waiting';
            }
          }
        }
      )
    );

    try {
      await window.loadURL(url);
      await promise;
    } catch (error) {
      this.#options.log.error(
        'passphrase-lock: unlock window failed',
        Errors.toLogFormat(error)
      );
      app.exit(1);
      await new Promise<void>(() => undefined);
    } finally {
      ipcMain.removeHandler(PassphraseLockIpc.windowInfo);
      ipcMain.removeHandler(PassphraseLockIpc.unlock);
      ipcMain.removeHandler(PassphraseLockIpc.quit);
    }
  }

  installSettingsHandlers(): void {
    const { log, withMainWindowIpcSender } = this.#options;
    ipcMain.handle(
      PassphraseLockIpc.getStatus,
      withMainWindowIpcSender(() => this.#getStatus())
    );

    const handle = (
      channel: string,
      fn: (...args: Array<unknown>) => Promise<PassphraseLockResultType>
    ) => {
      ipcMain.handle(
        channel,
        withMainWindowIpcSender(async (...args) => {
          if (this.#updating) {
            return failure('busy');
          }
          this.#updating = true;
          try {
            return await fn(...args);
          } catch (error) {
            log.error(
              'passphrase-lock: settings update failed',
              Errors.toLogFormat(error)
            );
            if (error instanceof ConfigDurabilityError) {
              return {
                ok: false,
                error: 'durability-uncertain',
                status: await this.#getStatus(),
              };
            }
            return failure('failed');
          } finally {
            this.#updating = false;
          }
        })
      );
    };

    handle(PassphraseLockIpc.enable, phrase => this.#enable(phrase));
    handle(PassphraseLockIpc.change, (current, next) =>
      this.#change(current, next)
    );
    handle(PassphraseLockIpc.disable, current => this.#disable(current));
  }

  isEnabled(): boolean {
    return this.#options.config.get(PASSPHRASE_LOCK_CONFIG_KEY) !== undefined;
  }

  #readState(): PassphraseLockStateType | undefined {
    return parsePassphraseLockState(
      this.#options.config.get(PASSPHRASE_LOCK_CONFIG_KEY)
    );
  }

  #writeState(state: PassphraseLockStateType): void {
    this.#options.config.setMany({
      [PASSPHRASE_LOCK_CONFIG_KEY]: state,
      encryptedKey: undefined,
      key: undefined,
      safeStorageBackend: undefined,
      portalKeyBootId: undefined,
    });
  }

  async #getStatus(): Promise<PassphraseLockStatusType> {
    return {
      enabled: this.isEnabled(),
      available: await this.#options.isKeychainAvailable(),
      pending: this.#readState()?.previous !== undefined,
    };
  }

  async #ok(): Promise<PassphraseLockResultType> {
    return { ok: true, status: await this.#getStatus() };
  }

  async #stageRekey(
    oldKey: string,
    phrase: string
  ): Promise<PassphraseLockResultType> {
    const nextKey = randomBytes(32).toString('hex');
    // Run the two memory-hard derivations serially. Both keys must be
    // recoverable using only the new phrase before startup can rekey.
    const next = await wrapKey(nextKey, phrase);
    const previous = await wrapKey(oldKey, phrase);
    this.#writeState({ version: 1, ...next, previous });
    return this.#ok();
  }

  async #enable(value: unknown): Promise<PassphraseLockResultType> {
    const phrase = parsePhrase(value);
    if (!phrase || !isLongEnough(phrase)) {
      return failure('too-short');
    }
    if (this.isEnabled()) {
      return failure('failed');
    }
    if (!(await this.#options.isKeychainAvailable())) {
      return failure('unsupported');
    }
    return this.#stageRekey(await this.#options.getSqlKey(), phrase);
  }

  async #change(
    current: unknown,
    next: unknown
  ): Promise<PassphraseLockResultType> {
    const state = this.#readState();
    if (!state) {
      return failure('failed');
    }
    if (state.previous) {
      return failure('recovery-pending');
    }
    const currentPhrase = parsePhrase(current);
    const nextPhrase = parsePhrase(next);
    if (!currentPhrase) {
      return failure('wrong-passphrase');
    }
    if (!nextPhrase || !isLongEnough(nextPhrase)) {
      return failure('too-short');
    }
    const key = await unwrapKey(state, currentPhrase);
    if (key === undefined) {
      return failure('wrong-passphrase');
    }
    return this.#stageRekey(key, nextPhrase);
  }

  async #disable(current: unknown): Promise<PassphraseLockResultType> {
    const state = this.#readState();
    if (!state) {
      return failure('failed');
    }
    if (state.previous) {
      return failure('recovery-pending');
    }
    if (!(await this.#options.isKeychainAvailable())) {
      return failure('unsupported');
    }
    const phrase = parsePhrase(current);
    const key = phrase ? await unwrapKey(state, phrase) : undefined;
    if (key === undefined) {
      return failure('wrong-passphrase');
    }

    const keychain = await this.#options.getKeychainConfig(key);
    if (keychain === undefined) {
      return failure('unsupported');
    }
    this.#options.config.setMany({
      ...keychain,
      [PASSPHRASE_LOCK_CONFIG_KEY]: undefined,
    });
    return this.#ok();
  }

  #createLockWindow(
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
      title: this.#options.getI18n()(
        'icu:Preferences__passphrase-lock__unlock-title'
      ),
      autoHideMenuBar: true,
      backgroundColor,
      icon: this.#options.windowIcon,
      show: false,
      webPreferences: {
        devTools: false,
        spellcheck: false,
        nodeIntegration: false,
        sandbox: true,
        contextIsolation: true,
        preload: join(
          this.#options.rootDir,
          'bundles',
          'preload',
          'passphraseLock.js'
        ),
      },
    });
    window.removeMenu();
    window.webContents.on('will-frame-navigate', event =>
      event.preventDefault()
    );
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const show = () => {
      window.show();
      window.focus();
    };
    if (OS.isLinux() && OS.isWaylandEnabled()) {
      window.webContents.once('did-finish-load', show);
    } else {
      window.once('ready-to-show', show);
    }
    return window;
  }
}
