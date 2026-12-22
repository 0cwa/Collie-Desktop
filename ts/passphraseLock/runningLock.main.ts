// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { app, BrowserWindow, powerMonitor } from 'electron';

import type { LoggerType } from '../types/Logging.std.ts';
import * as Errors from '../types/errors.std.ts';
import { drop } from '../util/drop.std.ts';
import { MINUTE, SECOND } from '../util/durations/index.std.ts';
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
  #isRestarting = false;
  #isQuitting = false;
  #isCallActive = false;
  #isChecking = false;
  #lastUse = Date.now();
  #lastCheck = Date.now();
  #lockWindow: LockWindowType | undefined;
  #opening: Promise<void> | undefined;
  #afterUnlock: (() => void) | undefined;

  constructor(options: OptionsType) {
    this.#options = options;
  }

  start(): void {
    app.on('before-quit', () => {
      this.#isQuitting = true;
    });
    // `lock-screen` does not exist on Linux.
    powerMonitor.on('suspend', () => this.lock('computer'));
    powerMonitor.on('lock-screen', () => this.lock('computer'));
    setInterval(() => this.#check(), CHECK_INTERVAL);
  }

  attachMainWindow(window: BrowserWindow): void {
    window.webContents.on('input-event', () => {
      this.#lastUse = Date.now();
    });
    window.webContents.on('before-input-event', (event, input) => {
      if (
        input.type === 'keyDown' &&
        input.code === 'KeyN' &&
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
      }
    });
    window.webContents.on('did-finish-load', () => {
      window.webContents.send(PassphraseLockIpc.locked, this.#isLocked);
    });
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
    this.#lastUse = Date.now();
    if (hasEnded && this.#isLocked) {
      this.lock('call-ended');
    }
  }

  lock(trigger: LockTriggerType): void {
    if (
      !this.#options.isEnabled() ||
      this.#isRestarting ||
      this.#isQuitting ||
      !this.#options.getMainWindow()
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
      this.#isRestarting = true;
      this.#options.restart({ focus: trigger === 'user' });
    } else {
      this.#cover();
    }
  }

  /** Shows the lock window and returns true if Collie is locked. */
  showIfLocked(): boolean {
    if (this.#isLocked) {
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

  #cover(): void {
    const mainWindow = this.#options.getMainWindow();
    if (!mainWindow) {
      return;
    }
    const wasVisible = mainWindow.isVisible();
    const wasFocused = mainWindow.isFocused();

    this.#isLocked = true;
    // The page also blanks itself, in case something shows its window.
    mainWindow.webContents.send(PassphraseLockIpc.locked, true);
    mainWindow.webContents.send('set-media-playback-disabled', true);
    for (const window of BrowserWindow.getAllWindows()) {
      if (window !== mainWindow && !this.#options.shouldKeepOpen(window)) {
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

    drop(
      wasVisible
        ? this.#showLockWindow({ focus: wasFocused })
        : this.#ensureLockWindow()
    );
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
    });
    const { window } = lockWindow;
    this.#lockWindow = lockWindow;
    this.#options.setTrayWindow(window);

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
    try {
      if (!(await this.#options.checkPassphrase(value))) {
        return { status: 'wrong' };
      }
    } finally {
      this.#isChecking = false;
    }
    // Let the window receive the answer before it goes away.
    setImmediate(() => this.#uncover());
    return { status: 'unlocked' };
  }

  #uncover(): void {
    const mainWindow = this.#options.getMainWindow();
    const lockWindow = this.#lockWindow;
    const afterUnlock = this.#afterUnlock;
    this.#isLocked = false;
    this.#lockWindow = undefined;
    this.#afterUnlock = undefined;
    this.#lastUse = Date.now();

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
