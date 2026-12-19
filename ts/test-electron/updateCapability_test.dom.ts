// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';

describe('update capability in renderer config', () => {
  it('receives the packaged updater capability from main', () => {
    assert.isBoolean(window.SignalContext.config.hasConfiguredUpdater);
    assert.isFalse(window.SignalContext.config.hasConfiguredUpdater);
  });
});
