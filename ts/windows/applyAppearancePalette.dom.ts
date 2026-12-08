// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type AppearancePalette,
  getAppearancePalette,
  getSystemAppearanceColor,
} from '../util/appearancePalette.std.ts';

let currentPalette: AppearancePalette = 'collie';
let stopFollowingSystemAccent: (() => void) | undefined;

function syncSystemAccentSeed(): ReturnType<typeof getSystemAppearanceColor> {
  const { systemAccent } = window.SignalContext;
  stopFollowingSystemAccent ??= systemAccent.subscribe(() => {
    applyAppearancePalette(currentPalette);
  });

  const systemColor = getSystemAppearanceColor(systemAccent.getValue());
  const root = document.documentElement;
  if (systemColor != null) {
    root.style.setProperty('--appearance-system-seed', systemColor);
    root.dataset.systemAccent = 'available';
  } else {
    root.style.removeProperty('--appearance-system-seed');
    root.dataset.systemAccent = 'none';
  }
  return systemColor;
}

export function applyAppearancePalette(value: unknown): void {
  const palette = getAppearancePalette(value);
  currentPalette = palette;

  const systemColor = syncSystemAccentSeed();
  const root = document.documentElement;

  if (palette.startsWith('#')) {
    root.style.setProperty('--appearance-seed', palette);
    root.dataset.appearancePalette = 'custom';
    return;
  }

  if (palette === 'system') {
    if (systemColor != null) {
      root.style.setProperty('--appearance-seed', systemColor);
    } else {
      root.style.removeProperty('--appearance-seed');
    }
    root.dataset.appearancePalette = 'system';
    return;
  }

  root.style.removeProperty('--appearance-seed');
  root.dataset.appearancePalette = palette;
}
