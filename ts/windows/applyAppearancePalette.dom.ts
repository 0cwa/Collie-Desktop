// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { getAppearancePalette } from '../util/appearancePalette.std.ts';

export function applyAppearancePalette(value: unknown): void {
  const palette = getAppearancePalette(value);
  const root = document.documentElement;
  if (palette.startsWith('#')) {
    root.style.setProperty('--appearance-seed', palette);
    root.dataset.appearancePalette = 'custom';
    return;
  }

  root.style.removeProperty('--appearance-seed');
  if (palette === 'collie') {
    delete root.dataset.appearancePalette;
  } else {
    root.dataset.appearancePalette = palette;
  }
}
