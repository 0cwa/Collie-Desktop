// Copyright 2018 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  unlinkSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { sync as writeFileSync } from 'write-file-atomic';

import lodash from 'lodash';
import lodashFp from 'lodash/fp.js';
import { strictAssert } from '../ts/util/assert.std.ts';
import { createLogger } from '../ts/logging/log.std.ts';

const { set } = lodashFp;

const { get } = lodash;

const log = createLogger('base_config');

const ENCODING = 'utf8';

type InternalConfigType = Record<string, unknown>;

export class ConfigDurabilityError extends Error {
  constructor(cause: unknown) {
    super('Config was replaced but its directory sync failed', { cause });
    this.name = 'ConfigDurabilityError';
  }
}

export type ConfigType = {
  set: (keyPath: string, value: unknown) => void;
  setMany: (values: Readonly<Record<string, unknown>>) => void;
  get: (keyPath: string) => unknown;
  remove: () => void;

  // Test-only
  _getCachedValue: () => InternalConfigType | undefined;
};

export function start({
  name,
  targetPath,
  throwOnFilesystemErrors,
}: Readonly<{
  name: string;
  targetPath: string;
  throwOnFilesystemErrors: boolean;
}>): ConfigType {
  let cachedValue: InternalConfigType = Object.create(null);
  let incomingJson: string | undefined;

  try {
    incomingJson = readFileSync(targetPath, ENCODING);
    cachedValue = incomingJson ? JSON.parse(incomingJson) : undefined;
    log.info(`config/get: Successfully read ${name} config file`);

    if (!cachedValue) {
      log.info(
        `config/start: ${name} config value was falsy, cache is now empty object`
      );
      cachedValue = Object.create(null);
    }
  } catch (error) {
    if (throwOnFilesystemErrors && error.code !== 'ENOENT') {
      throw error;
    }

    if (incomingJson) {
      log.info(
        `config/start: ${name} config file was malformed, starting afresh`
      );
    } else {
      log.info(
        `config/start: Did not find ${name} config file (or it was empty), cache is now empty object`
      );
    }
    cachedValue = Object.create(null);
  }

  function ourGet(keyPath: string): unknown {
    return get(cachedValue, keyPath);
  }

  function writeValues(
    values: Readonly<Record<string, unknown>>,
    syncDirectory: boolean
  ): void {
    let newCachedValue = cachedValue;
    for (const [keyPath, value] of Object.entries(values)) {
      newCachedValue = set(keyPath, value, newCachedValue);
    }

    log.info(`config/set: Saving ${name} config to disk`);

    if (!throwOnFilesystemErrors) {
      cachedValue = newCachedValue;
    }
    const outgoingJson = JSON.stringify(newCachedValue, null, '  ');
    try {
      writeFileSync(targetPath, outgoingJson, ENCODING);
      cachedValue = newCachedValue;
      if (syncDirectory && process.platform === 'linux') {
        // write-file-atomic flushes the file before rename. Flush the rename
        // too before SQLCipher can commit under a new key.
        try {
          const fd = openSync(dirname(targetPath), 'r');
          try {
            fsyncSync(fd);
          } finally {
            closeSync(fd);
          }
        } catch (error) {
          throw new ConfigDurabilityError(error);
        }
      }
      log.info(`config/set: Saved ${name} config to disk`);
    } catch (err: unknown) {
      if (throwOnFilesystemErrors) {
        throw err;
      } else {
        log.warn(
          `config/set: Failed to save ${name} config to disk; only updating in-memory data`
        );
      }
    }
  }

  function ourSet(keyPath: string, value: unknown): void {
    writeValues({ [keyPath]: value }, false);
  }

  function remove(): void {
    log.info(`config/remove: Deleting ${name} config from disk`);
    try {
      unlinkSync(targetPath);
      log.info(`config/remove: Deleted ${name} config from disk`);
    } catch (err: unknown) {
      const errCode: unknown = get(err, 'code');
      if (throwOnFilesystemErrors) {
        strictAssert(errCode === 'ENOENT', 'Expected deletion of no file');
        log.info(`config/remove: No ${name} config on disk, did nothing`);
      } else {
        log.warn(
          `config/remove: Got ${String(
            errCode
          )} when removing ${name} config from disk`
        );
      }
    }
    cachedValue = Object.create(null);
  }

  return {
    set: ourSet,
    setMany: values => writeValues(values, true),
    get: ourGet,
    remove,
    _getCachedValue: () => cachedValue,
  };
}
