// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import type { RunningLockSettingsType } from './runningLockPolicy.std.ts';

export const MIN_PASSPHRASE_GRAPHEMES = 12;
export const MAX_PASSPHRASE_GRAPHEMES = 1024;
export const MAX_PASSPHRASE_BYTES = 4096;

export type PassphraseLockStatusType = Readonly<{
  available: boolean;
  enabled: boolean;
  pending: boolean;
  running: RunningLockSettingsType;
  // Whether the system tells Collie that its screen locks, not only sleeps.
  noticesScreenLock: boolean;
  // Whether there is a fingerprint reader with an enrolled finger.
  hasFingerprint: boolean;
}>;

export type PassphraseLockErrorType =
  | 'wrong-passphrase'
  | 'too-short'
  | 'busy'
  | 'unsupported'
  | 'recovery-pending'
  | 'durability-uncertain'
  | 'failed';

export type PassphraseCheckResultType = Readonly<
  { ok: true } | { ok: false; error: PassphraseLockErrorType }
>;

export type PassphraseLockResultType = Readonly<
  | { ok: true; status: PassphraseLockStatusType }
  | {
      ok: false;
      error: PassphraseLockErrorType;
      status?: PassphraseLockStatusType;
    }
>;

export type PassphraseUnlockResultType = Readonly<
  | { status: 'unlocked' }
  | { status: 'wrong' }
  | { status: 'busy' }
  | { status: 'database-error' }
  | { status: 'recovery-error' }
>;

export type PassphraseLockApiType = Readonly<{
  getStatus: () => Promise<PassphraseLockStatusType>;
  enable: (passphrase: string) => Promise<PassphraseLockResultType>;
  change: (current: string, next: string) => Promise<PassphraseLockResultType>;
  disable: (current: string) => Promise<PassphraseLockResultType>;
  setRunning: (
    settings: RunningLockSettingsType
  ) => Promise<PassphraseLockResultType>;
  turnOnFingerprint: (current: string) => Promise<PassphraseLockResultType>;
  checkPassphrase: (passphrase: string) => Promise<PassphraseCheckResultType>;
  lockNow: () => Promise<void>;
  // Whether Collie is locked while it runs.
  isLocked: () => boolean;
}>;

// `off`: there is nothing to say about fingerprints.
export type FingerprintStateType =
  | 'off'
  | 'waiting'
  | 'retry'
  | 'no-match'
  | 'too-many';

export type PassphraseLockWindowApiType = Readonly<{
  getInfo: () => Promise<
    Readonly<{
      theme: 'light' | 'dark';
      pureBlack: boolean;
      appearancePalette: string;
      locale: string;
      direction: 'ltr' | 'rtl';
      title: string;
      prompt: string;
      placeholder: string;
      unlock: string;
      checking: string;
      wrong: string;
      databaseError: string;
      recoveryError: string;
      show: string;
      hide: string;
      quit: string;
      retry: string;
      fingerprint: Readonly<
        Record<Exclude<FingerprintStateType, 'off'>, string>
      >;
      fingerprintState: FingerprintStateType;
    }>
  >;
  onFingerprintState: (callback: (state: FingerprintStateType) => void) => void;
  unlock: (passphrase: string) => Promise<PassphraseUnlockResultType>;
  quit: () => Promise<void>;
}>;

// Sent to the page when Collie locks.
export const LOCKED_EVENT = 'collie-locked';

export const PassphraseLockIpc = {
  getStatus: 'passphrase-lock:get-status',
  enable: 'passphrase-lock:enable',
  change: 'passphrase-lock:change',
  disable: 'passphrase-lock:disable',
  setRunning: 'passphrase-lock:set-running',
  turnOnFingerprint: 'passphrase-lock:turn-on-fingerprint',
  checkPassphrase: 'passphrase-lock:check-passphrase',
  lockNow: 'passphrase-lock:lock-now',
  locked: 'passphrase-lock:locked',
  windowInfo: 'passphrase-lock:window-info',
  fingerprintState: 'passphrase-lock:fingerprint-state',
  unlock: 'passphrase-lock:unlock',
  quit: 'passphrase-lock:quit',
} as const;

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    PassphraseLockWindow?: PassphraseLockWindowApiType;
  }
}
