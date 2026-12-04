// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { randomBytes } from 'node:crypto';
import { strict as nodeAssert } from 'node:assert';
import { assert } from 'chai';

import type { ScryptParamsType } from '../../passphraseLock/keyWrap.node.ts';
import {
  SCRYPT_PARAMS,
  deriveKey,
  unwrapKey,
  wrapKey,
} from '../../passphraseLock/keyWrap.node.ts';

const FAST: ScryptParamsType = {
  N: 2 ** 10,
  r: 8,
  p: 1,
  maxmem: 32 * 1024 * 1024,
};

function flipHexDigit(hex: string, index: number): string {
  const digit = hex[index] === '0' ? '1' : '0';
  return hex.slice(0, index) + digit + hex.slice(index + 1);
}

describe('passphraseLock/keyWrap', () => {
  const dbKey = randomBytes(32).toString('hex');

  it('round-trips the database key with the production scrypt parameters', async () => {
    const wrapped = await wrapKey(dbKey, 'correct horse battery staple');
    assert.strictEqual(
      await unwrapKey(wrapped, 'correct horse battery staple'),
      dbKey
    );
  });

  it('uses N=2^17, r=8, p=1 by default', () => {
    assert.deepEqual(
      { N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p },
      { N: 131072, r: 8, p: 1 }
    );
    assert.isAtLeast(SCRYPT_PARAMS.maxmem, 128 * SCRYPT_PARAMS.N * 8);
  });

  it('uses a fresh salt and nonce for every wrapped key', async () => {
    const a = await wrapKey(dbKey, 'passphrase one', FAST);
    const b = await wrapKey(dbKey, 'passphrase one', FAST);
    assert.lengthOf(a.salt, 32);
    assert.lengthOf(a.nonce, 24);
    assert.notStrictEqual(a.salt, b.salt);
    assert.notStrictEqual(a.nonce, b.nonce);
    assert.notStrictEqual(a.wrappedKey, b.wrappedKey);
    assert.notInclude(a.wrappedKey, dbKey);
  });

  it('rejects a wrong passphrase and altered ciphertext', async () => {
    const wrapped = await wrapKey(dbKey, 'passphrase one', FAST);
    assert.strictEqual(await unwrapKey(wrapped, 'passphrase one', FAST), dbKey);
    assert.isUndefined(await unwrapKey(wrapped, 'passphrase two', FAST));
    assert.isUndefined(await unwrapKey(wrapped, 'passphrase one ', FAST));
    assert.isUndefined(
      await unwrapKey(
        { ...wrapped, wrappedKey: flipHexDigit(wrapped.wrappedKey, 3) },
        'passphrase one',
        FAST
      )
    );
  });

  it('treats Unicode forms of the same passphrase alike', async () => {
    const wrapped = await wrapKey(dbKey, 'café au lait', FAST);
    assert.strictEqual(await unwrapKey(wrapped, 'café au lait', FAST), dbKey);
  });

  it('requires an exact 32-byte database key', async () => {
    await nodeAssert.rejects(wrapKey('not hex', 'passphrase one', FAST));
    await nodeAssert.rejects(wrapKey('aa'.repeat(31), 'passphrase one', FAST));
  });

  it('derives a deterministic 32-byte wrapping key for one salt', async () => {
    const salt = randomBytes(16);
    const a = await deriveKey('passphrase one', salt, FAST);
    const b = await deriveKey('passphrase one', salt, FAST);
    assert.lengthOf(a, 32);
    assert.isTrue(a.equals(b));
    assert.isFalse(a.equals(await deriveKey('passphrase two', salt, FAST)));
  });
});
