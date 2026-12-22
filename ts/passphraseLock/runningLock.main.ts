// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { app, BrowserWindow, powerMonitor } from 'electron';

import type { LoggerType } from '../types/Logging.std.ts';
import * as Errors from '../types/errors.std.ts';
import { drop } from '../util/drop.std.ts';
import { MINUTE, SECOND } from '../util/durations/index.std.ts';
import { FingerprintUnlock } from './fingerprintUnlock.node.ts';
import {
  openLockWindow,
  type LockWindowOptionsType,
  type LockWindowType,
} from './lockWindow.main.ts';
import {
  decideLock,
  type LockTriggerType,
  type RunningLockSettingsType,
} from './runningLockPolicy.std.ts';
import { watchScreenLock } from './screenLock.node.ts';
import {
  PassphraseLockIpc,
  type PassphraseUnlockResultType,
} from './types.std.ts';

const CHECK_INTERVAL = 5 * SECOND;
// A pause this long between two checks means the computer slept. Not every
// Linux desktop or sandbox tells us so.
const SLEEP_GAP = MINUTE;

type OptionsType = Readonly<{
  log: LoggerType;
  window: LockWindowOptionsType;
  isEnabled: () => boolean;
  getSettings: () => RunningLockSettingsType;
  checkPassphrase: (value: unknown) => Promise<boolean>;
  getMainWindow: () => BrowserWindow | undefined;
  // Windows to leave open, like the one that stops screen sharing.
  shouldKeepOpen: (window: BrowserWindow) => boolean;
  // The tray shows and hides this window.
  setTrayWindow: (window: BrowserWindow | undefined) => void;
  isTrayInUse: () => Promise<boolean>;
  // Without `focus`, the new window must not take the keyboard.
  restart: (options: Readonly<{ focus: boolean }>) => void;
}>;

/** Locks Collie while it is running, on request or by itself. */
export class RunningLock {
  readonly #options: OptionsType;

  #isLocked = false;
  // Counts locks, so that an old answer can't open a newer one.
  #lockId = 0;
  #isRestarting = false;
  #isQuitting = false;
  #isCallActive = false;
  #isChecking = false;
  #lastUse = Date.now();
  #lastCheck = Date.now();
  #lockWindow: LockWindowType | undefined;
  #opening: Promise<void> | undefined;
  #afterUnlock: (() => void) | undefined;
  #noticesScreenLock = process.platform !== 'linux';
  readonly #fingerprint: FingerprintUnlock;

  constructor(options: OptionsType) {
    this.#options = options;
    this.#fingerprint = new FingerprintUnlock({
      log: options.log,
      isAllowed: () => {
        const { mode, fingerprint } = options.getSettings();
        return (
          this.#isLocked &&
          !this.#isRestarting &&
          mode === 'cover' &&
          fingerprint
        );
      },
      onMatch: () => this.#uncover(),
    });
  }

  get noticesScreenLock(): boolean {
    return this.#noticesScreenLock;
  }

  start(): void {
    app.on('before-quit', () => {
      this.#isQuitting = true;
    });
    powerMonitor.on('suspend', () => this.lock('computer'));
    powerMonitor.on('lock-screen', () => this.lock('computer'));
    // `lock-screen` does not exist on Linux.
    if (process.platform === 'linux') {
      drop(this.#watchScreenLock());
    }
    app.on('web-contents-created', (_event, contents) => {
      contents.on('input-event', () => this.#noteUse());
    });
    // Collie may have waited at the startup lock for a long time.
    this.#noteUse();
    this.#lastCheck = Date.now();
    setInterval(() => this.#check(), CHECK_INTERVAL);
  }

  attachMainWindow(window: BrowserWindow): void {
    window.webContents.on('input-event', () => this.#noteUse());
    window.webContents.on('before-input-event', (event, input) => {
      if (
        input.type === 'keyDown' &&
        // `code` is for keyboards without Latin letters.
        (/^[a-z]$/i.test(input.key)
          ? input.key.toLowerCase() === 'n'
          : input.code === 'KeyN') &&
        input.shift &&
        !input.alt &&
        (process.platform === 'darwin' ? input.meta : input.control) &&
        this.#options.isEnabled()
      ) {
        event.preventDefault();
        this.lock('user');
      }
    });
    // Some menu items and links show the main window themselves.
    window.on('show', () => {
      if (this.#isLocked) {
        window.hide();
        this.showIfLocked();
      } else {
        this.#noteUse();
      }
    });
    window.webContents.on('did-finish-load', () => {
      window.webContents.send(PassphraseLockIpc.locked, this.#isLocked);
    });
  }

  #noteUse(): void {
    this.#lastUse = Date.now();
  }

  onQuitCanceled(): void {
    this.#isQuitting = false;
    this.#isRestarting = false;
  }

  isLocked(): boolean {
    return this.#isLocked;
  }

  setCallActive(isCallActive: boolean): void {
    const hasEnded = this.#isCallActive && !isCallActive;
    this.#isCallActive = isCallActive;
    this.#noteUse();
    if (hasEnded && this.#isLocked) {
      this.lock('call-ended');
    }
  }

  lock(trigger: LockTriggerType): void {
    const mainWindow = this.#options.getMainWindow();
    if (
      !this.#options.isEnabled() ||
      this.#isRestarting ||
      this.#isQuitting ||
      !mainWindow
    ) {
      return;
    }
    const action = decideLock({
      settings: this.#options.getSettings(),
      trigger,
      isLocked: this.#isLocked,
      isCallActive: this.#isCallActive,
    });
    if (action === 'none') {
      return;
    }

    this.#options.log.info(`running-lock: ${action}, because of: ${trigger}`);
    if (action === 'close') {
      this.#close(mainWindow, trigger === 'user');
    } else {
      this.#cover(mainWindow);
    }
  }

  /** Shows the lock window and returns true if Collie is locked. */
  showIfLocked(): boolean {
    if (this.#isLocked && !this.#isRestarting) {
      drop(this.#showLockWindow({ focus: true }));
    }
    return this.#isLocked;
  }

  /** Runs the latest of these after unlocking. Returns false if not locked. */
  deferIfLocked(callback: () => void): boolean {
    if (!this.#isLocked) {
      return false;
    }
    this.#afterUnlock = callback;
    this.showIfLocked();
    return true;
  }

  async #watchScreenLock(): Promise<void> {
    try {
      await watchScreenLock({
        onReady: isReady => {
          this.#noticesScreenLock = isReady;
        },
        onChange: isScreenLocked => {
          // First: the system's own lock screen may need the reader.
          this.#fingerprint.setScreenLocked(isScreenLocked);
          if (isScreenLocked) {
            this.lock('computer');
          }
        },
      });
    } catch (error) {
      this.#options.log.warn(
        'running-lock: this desktop does not report a locked screen',
        Errors.toLogFormat(error)
      );
    }
  }

  #check(): void {
    const now = Date.now();
    const hasSlept = now - this.#lastCheck > SLEEP_GAP;
    this.#lastCheck = now;
    if (hasSlept) {
      this.lock('computer');
    }
    const { idleMinutes } = this.#options.getSettings();
    if (
      idleMinutes !== 0 &&
      !this.#isLocked &&
      now - this.#lastUse >= idleMinutes * MINUTE
    ) {
      this.lock('idle');
    }
  }

  // Everything here happens at once, before the computer can go to sleep.
  #hideChats(mainWindow: BrowserWindow): void {
    this.#isLocked = true;
    this.#lockId += 1;
    // The page also blanks itself, in case something shows its window.
    mainWindow.webContents.send(PassphraseLockIpc.locked, true);
    mainWindow.webContents.send('set-media-playback-disabled', true);
    mainWindow.webContents.closeDevTools();
    for (const window of BrowserWindow.getAllWindows()) {
      if (
        window !== mainWindow &&
        window !== this.#lockWindow?.window &&
        !this.#options.shouldKeepOpen(window)
      ) {
        window.destroy();
      }
    }
    if (mainWindow.isFullScreen()) {
      // Hiding a full screen window leaves a black screen on macOS.
      mainWindow.once('leave-full-screen', () => {
        if (this.#isLocked) {
          mainWindow.hide();
        }
      });
      mainWindow.setFullScreen(false);
    } else {
      mainWindow.hide();
    }
  }

  #cover(mainWindow: BrowserWindow): void {
    const wasVisible = mainWindow.isVisible();
    const wasFocused = mainWindow.isFocused();
    this.#hideChats(mainWindow);
    drop(
      wasVisible
        ? this.#showLockWindow({ focus: wasFocused })
        : this.#ensureLockWindow()
    );
  }

  #close(mainWindow: BrowserWindow, focus: boolean): void {
    this.#isRestarting = true;
    this.#fingerprint.reset();
    this.#hideChats(mainWindow);
    this.#options.setTrayWindow(undefined);
    this.#options.restart({ focus });
  }

  async #showLockWindow(options: Readonly<{ focus: boolean }>): Promise<void> {
    await this.#ensureLockWindow();
    if (this.#isLocked) {
      this.#lockWindow?.show(options);
    }
  }

  async #ensureLockWindow(): Promise<void> {
    if (this.#lockWindow) {
      return;
    }
    this.#opening ??= this.#openLockWindow();
    try {
      await this.#opening;
    } finally {
      this.#opening = undefined;
    }
  }

  async #openLockWindow(): Promise<void> {
    const lockWindow = await openLockWindow(this.#options.window, {
      unlock: value => this.#unlock(value),
      quit: () => app.quit(),
      getFingerprintState: () => this.#fingerprint.state,
    });
    const { window } = lockWindow;
    this.#lockWindow = lockWindow;
    this.#options.setTrayWindow(window);
    this.#fingerprint.attach(window);

    window.on('close', event => {
      if (this.#isQuitting || !this.#isLocked) {
        return;
      }
      event.preventDefault();
      drop(this.#closeButton(window));
    });
    window.on('closed', () => {
      lockWindow.removeHandlers();
      if (this.#lockWindow === lockWindow) {
        this.#lockWindow = undefined;
        this.#options.setTrayWindow(this.#options.getMainWindow());
      }
    });

    drop(this.#load(lockWindow));
  }

  async #load(lockWindow: LockWindowType): Promise<void> {
    try {
      await lockWindow.load();
    } catch (error) {
      // Collie stays locked. The next attempt to show it opens a new window.
      this.#options.log.error(
        'running-lock: could not load the lock window',
        Errors.toLogFormat(error)
      );
      if (!lockWindow.window.isDestroyed()) {
        lockWindow.window.destroy();
      }
    }
  }

  // Like the main window: keep running if something can show Collie again.
  async #closeButton(window: BrowserWindow): Promise<void> {
    if (process.platform === 'darwin' || (await this.#options.isTrayInUse())) {
      if (!window.isDestroyed()) {
        window.hide();
      }
    } else {
      app.quit();
    }
  }

  async #unlock(value: unknown): Promise<PassphraseUnlockResultType> {
    if (this.#isChecking || !this.#isLocked) {
      return { status: 'busy' };
    }
    this.#isChecking = true;
    const lockId = this.#lockId;
    try {
      if (!(await this.#options.checkPassphrase(value))) {
        return { status: 'wrong' };
      }
    } finally {
      this.#isChecking = false;
    }
    if (!this.#isLocked) {
      // A finger was faster.
      return { status: 'unlocked' };
    }
    // Let the window receive the answer before it goes away.
    setImmediate(() => {
      if (lockId === this.#lockId) {
        this.#uncover();
      }
    });
    return { status: 'unlocked' };
  }

  #uncover(): void {
    if (!this.#isLocked || this.#isRestarting) {
      return;
    }
    const mainWindow = this.#options.getMainWindow();
    const lockWindow = this.#lockWindow;
    const afterUnlock = this.#afterUnlock;
    this.#isLocked = false;
    this.#lockWindow = undefined;
    this.#afterUnlock = undefined;
    this.#fingerprint.reset();
    this.#noteUse();

    this.#options.setTrayWindow(mainWindow);
    mainWindow?.webContents.send(PassphraseLockIpc.locked, false);
    mainWindow?.show();
    if (lockWindow && !lockWindow.window.isDestroyed()) {
      lockWindow.window.destroy();
    }
    this.#options.log.info('running-lock: unlocked');
    afterUnlock?.();
  }
}
