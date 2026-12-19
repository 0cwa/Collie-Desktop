// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

export type UpdateRuntimeType = Readonly<{
  isPackaged: boolean;
  updatesEnabled: boolean;
  platform: NodeJS.Platform;
  isAppImage: boolean;
  isMacAppStore: boolean;
}>;

export function hasConfiguredUpdater({
  isPackaged,
  updatesEnabled,
  platform,
  isAppImage,
  isMacAppStore,
}: UpdateRuntimeType): boolean {
  if (!isPackaged || !updatesEnabled || isMacAppStore) {
    return false;
  }

  return (
    platform === 'win32' ||
    platform === 'darwin' ||
    (platform === 'linux' && isAppImage)
  );
}
