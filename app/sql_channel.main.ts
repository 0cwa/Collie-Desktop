// Copyright 2018 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ipcMain } from 'electron';

import type { AccountStorageIpc } from './accountStorageIpc.std.ts';

let initialized = false;

const SQL_READ_KEY = 'sql-channel:read';
const SQL_WRITE_KEY = 'sql-channel:write';
const SQL_REMOVE_DB_KEY = 'sql-channel:remove-db';
const ERASE_SQL_KEY = 'erase-sql-key';
const PAUSE_WRITE_ACCESS = 'pause-sql-writes';
const RESUME_WRITE_ACCESS = 'resume-sql-writes';

function wrapResult<Params extends Array<unknown>, T>(
  fn: (...params: Params) => Promise<T>
): (
  ...params: Params
) => Promise<{ ok: true; value: T } | { ok: false; error: Error }> {
  return async function wrappedIpcSqlMethod(...params) {
    try {
      return {
        ok: true,
        value: await fn(...params),
      };
    } catch (error) {
      return {
        ok: false,
        error,
      };
    }
  };
}

export function initialize(storageIpc: AccountStorageIpc): void {
  if (initialized) {
    throw new Error('sqlChannels: already initialized!');
  }
  initialized = true;

  ipcMain.handle(
    SQL_READ_KEY,
    wrapResult(
      storageIpc.handle((storage, callName, serialized) =>
        storage.run(({ sql }) => sql.sqlRead(callName, ...serialized))
      )
    )
  );

  ipcMain.handle(
    SQL_WRITE_KEY,
    wrapResult(
      storageIpc.handle((storage, callName, serialized) =>
        storage.run(({ sql }) => sql.sqlWrite(callName, ...serialized))
      )
    )
  );

  ipcMain.handle(
    SQL_REMOVE_DB_KEY,
    storageIpc.handle(storage => storage.removeDatabase())
  );

  ipcMain.handle(
    ERASE_SQL_KEY,
    storageIpc.handle(storage =>
      storage.erase(({ eraseConfig }) => eraseConfig())
    )
  );

  ipcMain.handle(
    PAUSE_WRITE_ACCESS,
    storageIpc.handle(storage =>
      storage.run(({ sql }) => sql.pauseWriteAccess())
    )
  );

  ipcMain.handle(
    RESUME_WRITE_ACCESS,
    storageIpc.handle(storage =>
      storage.run(({ sql }) => sql.resumeWriteAccess())
    )
  );
}
