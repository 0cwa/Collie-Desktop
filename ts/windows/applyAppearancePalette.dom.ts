// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  getAppearancePalette,
  getSystemAppearanceColor,
} from '../util/appearancePalette.std.ts';

let stopFollowingSystemAccent: (() => void) | undefined;

export function applyAppearancePalette(value: unknown): void {
  let palette = getAppearancePalette(value);
  if (palette === 'system') {
    const { systemAccent } = window.SignalContext;
    stopFollowingSystemAccent ??= systemAccent.subscribe(() => {
      applyAppearancePalette('system');
    });
    palette = getSystemAppearanceColor(systemAccent.getValue()) ?? 'collie';
  } else {
    stopFollowingSystemAccent?.();
    stopFollowingSystemAccent = undefined;
  }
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
