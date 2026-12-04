// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { storyAttribution } from '../util/storyAttribution.std.ts';

describe('storyAttribution', () => {
  it('formats the four independent attribution settings', () => {
    assert.strictEqual(storyAttribution(true, true), 'Reposted using Collie');
    assert.strictEqual(storyAttribution(true, false), 'Reposted');
    assert.strictEqual(storyAttribution(false, true), 'Using Collie');
    assert.strictEqual(storyAttribution(false, false), '');
  });
});
