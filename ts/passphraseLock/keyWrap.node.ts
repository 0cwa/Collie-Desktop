// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
} from 'node:crypto';

export type ScryptParamsType = Readonly<{
  N: number;
  r: number;
  p: number;
  maxmem: number;
}>;

export const SCRYPT_PARAMS: ScryptParamsType = {
  N: 2 ** 17,
  r: 8,
  p: 1,
  maxmem: 256 * 1024 * 1024,
};

const DERIVED_KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;
const CIPHER = 'aes-256-gcm';
const HEX = /^(?:[0-9a-f]{2})+$/;

export type WrappedKeyType = Readonly<{
  salt: string;
  nonce: string;
  wrappedKey: string;
}>;

export function isHex(value: unknown, byteLength?: number): value is string {
  if (typeof value !== 'string' || !HEX.test(value)) {
    return false;
  }
  return byteLength === undefined || value.length === byteLength * 2;
}

export async function deriveKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  params: ScryptParamsType = SCRYPT_PARAMS
): Promise<Buffer<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    scrypt(
      passphrase.normalize('NFKC'),
      salt,
      DERIVED_KEY_LENGTH,
      params,
      (error, key) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(key);
      }
    );
  });
}

export async function wrapKey(
  dbKeyHex: string,
  passphrase: string,
  params: ScryptParamsType = SCRYPT_PARAMS
): Promise<WrappedKeyType> {
  if (!isHex(dbKeyHex, 32)) {
    throw new Error('wrapKey: database key must be 32 bytes of hex');
  }

  const salt = randomBytes(SALT_LENGTH);
  const nonce = randomBytes(NONCE_LENGTH);
  const kek = await deriveKey(passphrase, salt, params);
  const plain = Buffer.from(dbKeyHex, 'hex');
  try {
    const cipher = createCipheriv(CIPHER, kek, nonce, {
      authTagLength: TAG_LENGTH,
    });
    const body = Buffer.concat([
      cipher.update(plain),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return {
      salt: salt.toString('hex'),
      nonce: nonce.toString('hex'),
      wrappedKey: body.toString('hex'),
    };
  } finally {
    kek.fill(0);
    plain.fill(0);
  }
}

export async function unwrapKey(
  wrapped: WrappedKeyType,
  passphrase: string,
  params: ScryptParamsType = SCRYPT_PARAMS
): Promise<string | undefined> {
  if (
    !isHex(wrapped.salt, SALT_LENGTH) ||
    !isHex(wrapped.nonce, NONCE_LENGTH) ||
    !isHex(wrapped.wrappedKey, 32 + TAG_LENGTH)
  ) {
    return undefined;
  }

  const body = Buffer.from(wrapped.wrappedKey, 'hex');
  const ciphertext = body.subarray(0, body.length - TAG_LENGTH);
  const tag = body.subarray(body.length - TAG_LENGTH);
  const kek = await deriveKey(
    passphrase,
    Buffer.from(wrapped.salt, 'hex'),
    params
  );
  try {
    const decipher = createDecipheriv(
      CIPHER,
      kek,
      Buffer.from(wrapped.nonce, 'hex'),
      { authTagLength: TAG_LENGTH }
    );
    decipher.setAuthTag(tag);
    const plain = decipher.update(ciphertext);
    try {
      decipher.final();
      return plain.toString('hex');
    } finally {
      plain.fill(0);
    }
  } catch {
    return undefined;
  } finally {
    kek.fill(0);
  }
}
