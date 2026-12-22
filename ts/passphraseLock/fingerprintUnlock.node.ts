// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { BrowserWindow } from 'electron';

import type { LoggerType } from '../types/Logging.std.ts';
import * as Errors from '../types/errors.std.ts';
import { drop } from '../util/drop.std.ts';
import { SECOND } from '../util/durations/index.std.ts';
import { waitForFinger } from './fingerprint.node.ts';
import { PassphraseLockIpc, type FingerprintStateType } from './types.std.ts';

const MAX_MISSES = 3;
// The desktop's lock screen can take a moment to give the reader back.
const MAX_RETRIES = 5;
const RETRY_DELAY = 2 * SECOND;

type OptionsType = Readonly<{
  log: LoggerType;
  isAllowed: () => boolean;
  onMatch: () => void;
}>;

/** Uses the fingerprint reader while the lock window has the focus. */
export class FingerprintUnlock {
  readonly #options: OptionsType;

  #state: FingerprintStateType = 'off';
  #misses = 0;
  #retries = 0;
  #isScreenLocked = false;
  #window: BrowserWindow | undefined;
  #scan: AbortController | undefined;

  constructor(options: OptionsType) {
    this.#options = options;
  }

  get state(): FingerprintStateType {
    return this.#state;
  }

  attach(window: BrowserWindow): void {
    this.#window = window;
    window.on('focus', () => {
      this.#retries = 0;
      this.#update();
    });
    window.on('blur', () => this.#stop());
    window.on('hide', () => this.#stop());
    window.on('closed', () => {
      if (this.#window === window) {
        this.#window = undefined;
        this.#stop();
      }
    });
    this.#update();
  }

  setScreenLocked(isScreenLocked: boolean): void {
    this.#isScreenLocked = isScreenLocked;
    if (isScreenLocked) {
      this.#stop();
    } else {
      this.#retries = 0;
      this.#update();
    }
  }

  /** Forgets the wrong fingers. */
  reset(): void {
    this.#stop();
    this.#window = undefined;
    this.#misses = 0;
    this.#retries = 0;
    this.#state = 'off';
  }

  #update(): void {
    if (
      !this.#scan &&
      this.#misses < MAX_MISSES &&
      !this.#isScreenLocked &&
      this.#window?.isFocused() &&
      this.#options.isAllowed()
    ) {
      drop(this.#start());
    }
  }

  #stop(): void {
    this.#scan?.abort();
    this.#scan = undefined;
  }

  #setState(state: FingerprintStateType): void {
    this.#state = state;
    if (this.#window && !this.#window.isDestroyed()) {
      this.#window.webContents.send(PassphraseLockIpc.fingerprintState, state);
    }
  }

  async #start(): Promise<void> {
    const scan = new AbortController();
    const { signal } = scan;
    this.#scan = scan;
    let isMatch = false;
    try {
      isMatch = await waitForFinger({
        signal,
        onReady: () => {
          if (!signal.aborted && this.#state === 'off') {
            this.#setState('waiting');
          }
        },
        onFailure: failure => {
          if (signal.aborted) {
            return;
          }
          if (failure === 'no-match') {
            this.#misses += 1;
          }
          if (this.#misses >= MAX_MISSES) {
            this.#setState('too-many');
            this.#stop();
          } else {
            this.#setState(failure);
          }
        },
      });
    } catch (error) {
      if (!signal.aborted) {
        // Someone else uses the reader, or it is gone.
        this.#options.log.warn(
          'fingerprint-unlock: could not use the reader',
          Errors.toLogFormat(error)
        );
      }
    }
    if (signal.aborted) {
      return;
    }
    this.#scan = undefined;
    if (isMatch && this.#options.isAllowed()) {
      this.#options.log.info('fingerprint-unlock: matched');
      this.#options.onMatch();
    } else {
      this.#setState('off');
      if (this.#retries < MAX_RETRIES) {
        this.#retries += 1;
        setTimeout(() => this.#update(), RETRY_DELAY);
      }
    }
  }
}
