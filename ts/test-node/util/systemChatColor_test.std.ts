// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { getSystemChatAccent } from '../../util/systemChatColor.std.ts';

describe('getSystemChatAccent', () => {
  it('returns undefined for unavailable, malformed and transparent colors so CSS falls back to the active palette', () => {
    for (const value of [
      undefined,
      '',
      '#123456',
      'not-an-accent',
      '12345600',
    ]) {
      assert.isUndefined(getSystemChatAccent(value));
    }
  });

  it('keeps already readable colors', () => {
    assert.equal(getSystemChatAccent('215A47FF'), '#215a47');
  });

  it('darkens high luminance accents with the outgoing text contrast in mind', () => {
    const gray = getSystemChatAccent('ffffffff');
    assert.isDefined(gray);
    const match = gray?.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
    assert.isNotNull(match);
    assert.equal(match?.[1], match?.[2]);
    assert.equal(match?.[2], match?.[3]);

    const background = Number(match?.[1]) / 255;
    const text = 0.9 + 0.1 * background;
    const luminance = (channel: number) => ((channel + 0.055) / 1.055) ** 2.4;
    assert.isAtLeast(
      (luminance(text) + 0.05) / (luminance(background) + 0.05),
      4.5
    );
  });
});
