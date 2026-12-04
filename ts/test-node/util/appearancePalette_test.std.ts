// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import {
  APPEARANCE_PALETTES,
  getAppearancePalette,
  getSystemAppearanceColor,
  parseCustomAppearanceColor,
} from '../../util/appearancePalette.std.ts';

describe('appearancePalette', () => {
  it('accepts and normalizes six opaque RGB digits', () => {
    assert.strictEqual(parseCustomAppearanceColor('A1b2C3'), '#a1b2c3');
    assert.strictEqual(parseCustomAppearanceColor('#00FFFF'), '#00ffff');
  });

  it('rejects short hex, alpha, whitespace, and invalid values', () => {
    for (const value of [
      '#abc',
      '#123456ff',
      '#g00000',
      '#fefefe\n',
      ' #123456 ',
      null,
      123456,
      {},
    ]) {
      assert.isUndefined(parseCustomAppearanceColor(value));
    }
  });

  it('reads an opaque seed from the native accent and rejects unavailable values', () => {
    assert.strictEqual(getSystemAppearanceColor('A1B2C380'), '#a1b2c3');
    for (const unavailable of [
      '',
      undefined,
      'abcdef00',
      '#123456',
      '12ff00xy',
    ]) {
      assert.isUndefined(getSystemAppearanceColor(unavailable));
    }
  });

  it('reads legacy presets and falls back on malformed stored choices', () => {
    for (const preset of APPEARANCE_PALETTES) {
      assert.strictEqual(getAppearancePalette(preset), preset);
    }
    assert.strictEqual(getAppearancePalette('#A1B2C3'), '#a1b2c3');
    for (const value of [undefined, 'custom', '123456', '#123456;', '#ff0']) {
      assert.strictEqual(getAppearancePalette(value), 'collie');
    }
  });
});
