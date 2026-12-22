// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';

import {
  PORTAL_BACKEND,
  PortalDatabaseKey,
} from '../../../app/collie/portalDatabaseKey.node.ts';
import { PortalKeyUnavailableError } from '../../types/PortalKeyUnavailableError.std.ts';

const KEY = 'ab'.repeat(32);

// Same tags and errors as Electron 45: without the portal it encrypts with a
// fixed key tagged v10, and cannot decrypt v12.
function fakeSafeStorage(getPortal: () => string) {
  return {
    encryptStringAsync: async (text: string) => {
      const secret = getPortal();
      return Buffer.from(
        secret === 'missing' ? `v10${text}` : `v12${secret}:${text}`
      );
    },
    decryptStringAsync: async (encrypted: Buffer<ArrayBuffer>) => {
      const prefix = `v12${getPortal()}:`;
      const text = encrypted.toString();
      if (!text.startsWith(prefix)) {
        throw new Error('Error while decrypting the ciphertext');
      }
      return { result: text.slice(prefix.length), shouldReEncrypt: false };
    },
  };
}

describe('PortalDatabaseKey', () => {
  let config: Record<string, unknown>;
  let portal: string;
  let bootId: string | undefined;
  let isDiskFull: boolean;

  beforeEach(() => {
    config = {};
    portal = 'secret';
    bootId = 'boot 1';
    isDiskFull = false;
  });

  // A new instance stands for a new start of the app.
  function start() {
    return new PortalDatabaseKey({
      config: {
        get: name => config[name],
        setMany: values => {
          if (isDiskFull) {
            throw new Error('ENOSPC');
          }
          config = JSON.parse(JSON.stringify({ ...config, ...values }));
        },
      },
      safeStorage: fakeSafeStorage(() => portal),
      generateKey: () => KEY,
      log: { info: () => undefined, warn: () => undefined },
      getBootId: () => bootId,
    });
  }

  it('drops the plain key only when a later boot decrypts it', async () => {
    config = { key: KEY };
    assert.strictEqual(await start().getKey(), KEY);
    assert.strictEqual(config.key, KEY);
    assert.strictEqual(config.safeStorageBackend, PORTAL_BACKEND);

    assert.strictEqual(await start().getKey(), KEY);
    assert.strictEqual(config.key, KEY, 'same boot');

    bootId = 'boot 2';
    assert.strictEqual(await start().getKey(), KEY);
    assert.isUndefined(config.key);
    assert.strictEqual(await start().getKey(), KEY);
  });

  it('generates and saves a key for a new profile', async () => {
    assert.strictEqual(await start().getKey(), KEY);
    assert.strictEqual(config.key, KEY);
    assert.isString(config.encryptedKey);
  });

  it('keeps only the plain key when there is no portal', async () => {
    portal = 'missing';
    assert.strictEqual(await start().getKey(), KEY);
    bootId = 'boot 2';
    assert.strictEqual(await start().getKey(), KEY);
    assert.deepEqual(config, { key: KEY });
    assert.isFalse(await start().isAvailable());
    assert.isUndefined(await start().getConfig(KEY));
  });

  it('keeps the plain key while the portal returns a new secret each time', async () => {
    for (let boot = 0; boot < 3; boot += 1) {
      portal = `secret ${boot}`;
      bootId = `boot ${boot}`;
      // oxlint-disable-next-line no-await-in-loop
      assert.strictEqual(await start().getKey(), KEY);
      assert.strictEqual(config.key, KEY);
    }
  });

  it('keeps the plain key if the boot cannot be identified', async () => {
    bootId = undefined;
    await start().getKey();
    bootId = 'boot 2';
    await start().getKey();
    assert.strictEqual(config.key, KEY);
  });

  it('keeps the encrypted key and the plain key while the portal is away', async () => {
    await start().getKey();
    const before = config;
    portal = 'missing';
    bootId = 'boot 2';
    assert.strictEqual(await start().getKey(), KEY);
    assert.deepEqual(config, before);
  });

  it('fails without changing the config when only the portal has the key', async () => {
    await start().getKey();
    bootId = 'boot 2';
    await start().getKey();
    const before = config;
    portal = 'missing';
    let error: unknown;
    try {
      await start().getKey();
    } catch (caught) {
      error = caught;
    }
    assert.instanceOf(error, PortalKeyUnavailableError);
    assert.deepEqual(config, before);

    portal = 'secret';
    assert.strictEqual(await start().getKey(), KEY);
  });

  it('starts with the saved key when the config cannot be written', async () => {
    config = { key: KEY };
    isDiskFull = true;
    assert.strictEqual(await start().getKey(), KEY);

    isDiskFull = false;
    await start().getKey();
    bootId = 'boot 2';
    isDiskFull = true;
    assert.strictEqual(await start().getKey(), KEY);
    assert.strictEqual(config.key, KEY);
  });

  it('does not use a new key that cannot be saved', async () => {
    isDiskFull = true;
    let error: unknown;
    try {
      await start().getKey();
    } catch (caught) {
      error = caught;
    }
    assert.instanceOf(error, Error);
  });

  it('leaves a key that only another backend can decrypt', () => {
    config = { encryptedKey: 'aa', safeStorageBackend: 'kwallet6' };
    assert.isFalse(start().canManageKey());
    config = { ...config, key: KEY };
    assert.isTrue(start().canManageKey());
  });
});
