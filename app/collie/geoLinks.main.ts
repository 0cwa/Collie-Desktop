// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { ipcMain, shell } from 'electron';
import childProcess from 'node:child_process';
import { once } from 'node:events';

import { isValidGeoUri } from '../../ts/util/geoLink.std.ts';
import { strictAssert } from '../../ts/util/assert.std.ts';
import type { MainWindowIpcHandler } from '../mainWindowIpcSender.std.ts';

export function registerGeoLinkIpc(
  withMainWindowIpcSender: MainWindowIpcHandler,
  shutdownSignal: AbortSignal
): void {
  ipcMain.handle(
    'collie:open-geo-link',
    withMainWindowIpcSender(async (rawUri: unknown) => {
      strictAssert(
        typeof rawUri === 'string' && isValidGeoUri(rawUri),
        'Invalid geo URI'
      );
      try {
        if (process.platform === 'linux') {
          // Electron can resolve as soon as the opener starts. GIO waits for
          // the launch result, including the portal's Response in Flatpak.
          const opener = childProcess.spawn('gio', ['open', rawUri], {
            stdio: 'ignore',
            signal: shutdownSignal,
            timeout: 120_000,
          });
          const [code] = await once(opener, 'exit');
          return code === 0;
        }
        await shell.openExternal(rawUri);
        return true;
      } catch {
        // A missing OS handler is expected on some systems. The renderer offers
        // a local copy action; location data must not enter application logs.
        return false;
      }
    })
  );
}
