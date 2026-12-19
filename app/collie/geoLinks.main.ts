// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { ipcMain, shell } from 'electron';

import { isValidGeoUri } from '../../ts/util/geoLink.std.ts';
import { strictAssert } from '../../ts/util/assert.std.ts';
import type { MainWindowIpcHandler } from '../mainWindowIpcSender.std.ts';

export function registerGeoLinkIpc(
  withMainWindowIpcSender: MainWindowIpcHandler
): void {
  ipcMain.handle(
    'collie:open-geo-link',
    withMainWindowIpcSender(async (rawUri: unknown) => {
      strictAssert(
        typeof rawUri === 'string' && isValidGeoUri(rawUri),
        'Invalid geo URI'
      );
      try {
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
