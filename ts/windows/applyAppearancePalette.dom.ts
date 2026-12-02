// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { getAppearancePalette } from '../util/appearancePalette.std.ts';

export function applyAppearancePalette(value: unknown): void {
  const palette = getAppearancePalette(value);
  if (palette === 'collie') {
    delete document.documentElement.dataset.appearancePalette;
  } else {
    document.documentElement.dataset.appearancePalette = palette;
  }
}
