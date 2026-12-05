// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { PassphraseLockController } from '../../ts/passphraseLock/controller.main.ts';
import { registerLocalTranslation } from './localTranslation.main.ts';
import { registerDebugLogExport } from './debugLogExport.main.ts';

// Startup has two phases: debug export is available at module initialization;
// settings and translation must wait until the startup unlock and SQL setup.
export function registerCollieEarlyIpc(
  ...args: Parameters<typeof registerDebugLogExport>
): void {
  registerDebugLogExport(...args);
}

export function registerCollieReadyIpc(
  passphraseLock: PassphraseLockController,
  ...args: Parameters<typeof registerLocalTranslation>
): void {
  passphraseLock.installSettingsHandlers();
  registerLocalTranslation(...args);
}
