// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ALPHANUMERIC = `${LETTERS}0123456789`;

export function generateUsernameNickname(
  minLength: number,
  maxLength: number
): string {
  const length = Math.min(Math.max(32, minLength), maxLength);
  const bytes = new Uint8Array(1);
  const pick = (alphabet: string): string => {
    // Reject the incomplete final range to avoid modulo bias.
    const limit = 256 - (256 % alphabet.length);
    let value: number;
    do {
      crypto.getRandomValues(bytes);
      value = bytes[0] ?? 0;
    } while (value >= limit);
    return alphabet.charAt(value % alphabet.length);
  };

  let nickname = pick(LETTERS);
  while (nickname.length < length) {
    nickname += pick(ALPHANUMERIC);
  }
  return nickname;
}
