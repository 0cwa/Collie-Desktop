// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { isNotUpdatable } from './version.std.ts';

export type UpdateRuntimeType = Readonly<{
  version: string;
  isPackaged: boolean;
  updatesEnabled: boolean;
  platform: NodeJS.Platform;
  isAppImage: boolean;
  isMacAppStore: boolean;
}>;

export function hasConfiguredUpdater({
  version,
  isPackaged,
  updatesEnabled,
  platform,
  isAppImage,
  isMacAppStore,
}: UpdateRuntimeType): boolean {
  if (
    !isPackaged ||
    !updatesEnabled ||
    isMacAppStore ||
    isNotUpdatable(version)
  ) {
    return false;
  }

  return (
    platform === 'win32' ||
    platform === 'darwin' ||
    (platform === 'linux' && isAppImage)
  );
}
