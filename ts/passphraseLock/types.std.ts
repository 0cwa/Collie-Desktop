// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

export const MIN_PASSPHRASE_GRAPHEMES = 12;
export const MAX_PASSPHRASE_GRAPHEMES = 1024;
export const MAX_PASSPHRASE_BYTES = 4096;

export type PassphraseLockStatusType = Readonly<{
  available: boolean;
  enabled: boolean;
  pending: boolean;
}>;

export type PassphraseLockErrorType =
  | 'wrong-passphrase'
  | 'too-short'
  | 'busy'
  | 'unsupported'
  | 'recovery-pending'
  | 'durability-uncertain'
  | 'failed';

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
}>;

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
    }>
  >;
  unlock: (passphrase: string) => Promise<PassphraseUnlockResultType>;
  quit: () => Promise<void>;
}>;

export const PassphraseLockIpc = {
  getStatus: 'passphrase-lock:get-status',
  enable: 'passphrase-lock:enable',
  change: 'passphrase-lock:change',
  disable: 'passphrase-lock:disable',
  windowInfo: 'passphrase-lock:window-info',
  unlock: 'passphrase-lock:unlock',
  quit: 'passphrase-lock:quit',
} as const;

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    PassphraseLockWindow?: PassphraseLockWindowApiType;
  }
}
