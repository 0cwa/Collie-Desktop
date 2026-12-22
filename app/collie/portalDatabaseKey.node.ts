// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

// Keeps the Flatpak's database key encrypted with the secret that
// org.freedesktop.portal.Secret gives this app alone, so the package needs no
// access to the whole keyring.

import { readFileSync } from 'node:fs';
import type { SafeStorage } from 'electron';

import type { LoggerType } from '../../ts/types/Logging.std.ts';
import * as Errors from '../../ts/types/errors.std.ts';
import { PortalKeyUnavailableError } from '../../ts/types/PortalKeyUnavailableError.std.ts';

export const PORTAL_BACKEND = 'secret_portal';

// Off in Chromium, which otherwise only decrypts with the portal's secret.
export const PORTAL_FEATURE = 'SecretPortalKeyProviderUseForEncryption';

// Marks text encrypted with the portal's secret. Without the portal, Electron
// falls back to a key that is the same on every computer and reports no error.
const PORTAL_TAG = 'v12';

type OptionsType = Readonly<{
  config: Readonly<{
    get: (name: string) => unknown;
    setMany: (values: Readonly<Record<string, unknown>>) => void;
  }>;
  safeStorage: Pick<SafeStorage, 'encryptStringAsync' | 'decryptStringAsync'>;
  generateKey: () => string;
  log: Pick<LoggerType, 'info' | 'warn'>;
  getBootId?: () => string | undefined;
}>;

function readBootId(): string | undefined {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  } catch {
    return undefined;
  }
}

export class PortalDatabaseKey {
  readonly #options: OptionsType;
  readonly #getBootId: () => string | undefined;

  constructor(options: OptionsType) {
    this.#options = options;
    this.#getBootId = options.getBootId ?? readBootId;
  }

  // A key that only another keyring backend can decrypt stays with that backend.
  canManageKey(): boolean {
    const { config } = this.#options;
    return (
      typeof config.get('key') === 'string' ||
      typeof config.get('encryptedKey') !== 'string' ||
      config.get('safeStorageBackend') === PORTAL_BACKEND
    );
  }

  async isAvailable(): Promise<boolean> {
    return (await this.getConfig('availability check')) !== undefined;
  }

  // The plain key stays beside the encrypted one until a later boot decrypts
  // it. Some keyrings return a new secret each time or forget it at logout.
  async getConfig(
    key: string
  ): Promise<Readonly<Record<string, unknown>> | undefined> {
    const { log, safeStorage } = this.#options;
    try {
      const encrypted = await safeStorage.encryptStringAsync(key);
      if (encrypted.subarray(0, PORTAL_TAG.length).toString() !== PORTAL_TAG) {
        log.info('portalDatabaseKey: the secret portal is not available');
        return undefined;
      }
      const encryptedKey = encrypted.toString('hex');
      if ((await this.#decrypt(encryptedKey)) !== key) {
        return undefined;
      }
      return {
        key,
        encryptedKey,
        safeStorageBackend: PORTAL_BACKEND,
        portalKeyBootId: this.#getBootId(),
      };
    } catch (error) {
      log.warn(
        'portalDatabaseKey: encryption failed',
        Errors.toLogFormat(error)
      );
      return undefined;
    }
  }

  async getKey(): Promise<string> {
    const { config, generateKey, log } = this.#options;
    const savedKey = config.get('key');
    const encryptedKey = config.get('encryptedKey');
    const decrypted =
      typeof encryptedKey === 'string' &&
      config.get('safeStorageBackend') === PORTAL_BACKEND
        ? await this.#decrypt(encryptedKey)
        : undefined;

    if (typeof savedKey !== 'string' && typeof encryptedKey === 'string') {
      if (decrypted === undefined) {
        throw new PortalKeyUnavailableError();
      }
      return decrypted;
    }

    if (typeof savedKey === 'string' && decrypted === savedKey) {
      const sealedBootId = config.get('portalKeyBootId');
      const bootId = this.#getBootId();
      if (
        typeof sealedBootId === 'string' &&
        bootId !== undefined &&
        bootId !== sealedBootId
      ) {
        log.info('portalDatabaseKey: removing the plain key');
        this.#trySave({ key: undefined, portalKeyBootId: undefined });
      }
      return savedKey;
    }

    if (typeof savedKey === 'string') {
      const portalConfig = await this.getConfig(savedKey);
      if (portalConfig !== undefined) {
        log.info('portalDatabaseKey: saving the encrypted key');
        this.#trySave(portalConfig);
      }
      return savedKey;
    }

    // A new key that cannot be saved must not be used for a database.
    const key = generateKey();
    config.setMany((await this.getConfig(key)) ?? { key });
    return key;
  }

  // For changes the app can start without, such as when the disk is full.
  #trySave(values: Readonly<Record<string, unknown>>): void {
    const { config, log } = this.#options;
    try {
      config.setMany(values);
    } catch (error) {
      log.warn('portalDatabaseKey: saving failed', Errors.toLogFormat(error));
    }
  }

  async #decrypt(encryptedKey: string): Promise<string | undefined> {
    const { log, safeStorage } = this.#options;
    try {
      const { result } = await safeStorage.decryptStringAsync(
        Buffer.from(encryptedKey, 'hex')
      );
      return result;
    } catch (error) {
      log.warn(
        'portalDatabaseKey: decryption failed',
        Errors.toLogFormat(error)
      );
      return undefined;
    }
  }
}
