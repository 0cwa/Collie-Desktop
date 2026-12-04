// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import type { WrappedKeyType } from './keyWrap.node.ts';
import { isHex } from './keyWrap.node.ts';

export const PASSPHRASE_LOCK_CONFIG_KEY = 'passphraseLock';

export type PassphraseLockStateType = Readonly<{
  version: 1;
  salt: string;
  nonce: string;
  wrappedKey: string;
  // Present until SQLCipher has finished a rekey interrupted by exit.
  previous?: WrappedKeyType;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

export function parsePassphraseLockState(
  value: unknown
): PassphraseLockStateType | undefined {
  if (!isRecord(value) || value.version !== 1) {
    return undefined;
  }
  const { salt, nonce, wrappedKey, previous } = value;
  if (!isHex(salt, 16) || !isHex(nonce, 12) || !isHex(wrappedKey, 48)) {
    return undefined;
  }

  let parsedPrevious: WrappedKeyType | undefined;
  if (previous !== undefined) {
    if (
      !isRecord(previous) ||
      !isHex(previous.salt, 16) ||
      !isHex(previous.nonce, 12) ||
      !isHex(previous.wrappedKey, 48)
    ) {
      return undefined;
    }
    parsedPrevious = {
      salt: previous.salt,
      nonce: previous.nonce,
      wrappedKey: previous.wrappedKey,
    };
  }

  return {
    version: 1,
    salt,
    nonce,
    wrappedKey,
    ...(parsedPrevious ? { previous: parsedPrevious } : {}),
  };
}
