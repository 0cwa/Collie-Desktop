// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { applyAppearancePalette } from './applyAppearancePalette.dom.ts';

async function applyTheme() {
  const { themeSetting, pureBlack, appearancePalette } =
    window.SignalContext.Settings;
  const [themeValue, pureBlackValue, paletteValue] = await Promise.all([
    themeSetting.getValue(),
    pureBlack.getValue(),
    appearancePalette.getValue(),
  ]);
  applyAppearancePalette(paletteValue);
  // Defined in the Axo Tailwind theme.
  // oxlint-disable-next-line signal-desktop/enforce-class-name-has-styles
  document.body.classList.toggle('pure-black', pureBlackValue === true);

  // oxlint-disable-next-line signal-desktop/enforce-class-name-has-styles
  document.body.classList.remove('light-theme');
  document.body.classList.remove('dark-theme');

  let theme: 'light' | 'dark';
  if (themeValue === 'system') {
    theme = window.SignalContext.nativeThemeListener.getSystemTheme();
  } else {
    theme = themeValue;
  }

  if (theme === 'light') {
    // oxlint-disable-next-line signal-desktop/enforce-class-name-has-styles
    document.body.classList.add('light-theme');
  } else if (theme === 'dark') {
    document.body.classList.add('dark-theme');
  }
}

async function applyThemeLoop() {
  // oxlint-disable-next-line no-constant-condition
  while (true) {
    // oxlint-disable-next-line no-await-in-loop
    await window.SignalContext.Settings.waitForChange();

    // oxlint-disable-next-line no-await-in-loop
    await applyTheme();
  }
}

void applyTheme();
void applyThemeLoop();

window.SignalContext.nativeThemeListener.subscribe(() => {
  void applyTheme();
});

export {};
