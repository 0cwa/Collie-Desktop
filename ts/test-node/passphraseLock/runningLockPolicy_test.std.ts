// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';

import {
  decideLock,
  DEFAULT_RUNNING_LOCK_SETTINGS,
  parseRunningLockSettings,
} from '../../passphraseLock/runningLockPolicy.std.ts';

const COVER = { ...DEFAULT_RUNNING_LOCK_SETTINGS, withComputer: true };
const CLOSE = { ...COVER, mode: 'close' as const };
const IDLE = { isLocked: false, isCallActive: false };

describe('runningLockPolicy', () => {
  it('accepts its own settings and rejects anything else', () => {
    assert.deepEqual(parseRunningLockSettings(CLOSE), CLOSE);
    assert.isUndefined(parseRunningLockSettings(undefined));
    assert.isUndefined(parseRunningLockSettings({ ...CLOSE, mode: 'off' }));
    assert.isUndefined(parseRunningLockSettings({ ...CLOSE, idleMinutes: 2 }));
    assert.isUndefined(parseRunningLockSettings({ mode: 'cover' }));
  });

  it('uses the chosen mode when no call is active', () => {
    for (const trigger of ['user', 'idle', 'computer'] as const) {
      assert.equal(decideLock({ settings: COVER, trigger, ...IDLE }), 'cover');
      assert.equal(decideLock({ settings: CLOSE, trigger, ...IDLE }), 'close');
    }
  });

  it('follows the computer only when asked to', () => {
    assert.equal(
      decideLock({
        settings: DEFAULT_RUNNING_LOCK_SETTINGS,
        trigger: 'computer',
        ...IDLE,
      }),
      'none'
    );
  });

  it('never hangs up: it covers a call and closes when the call ends', () => {
    const call = { isLocked: false, isCallActive: true };
    assert.equal(
      decideLock({ settings: CLOSE, trigger: 'idle', ...call }),
      'none'
    );
    assert.equal(
      decideLock({ settings: CLOSE, trigger: 'user', ...call }),
      'cover'
    );
    assert.equal(
      decideLock({
        settings: CLOSE,
        trigger: 'call-ended',
        isLocked: true,
        isCallActive: false,
      }),
      'close'
    );
    assert.equal(
      decideLock({
        settings: COVER,
        trigger: 'call-ended',
        isLocked: true,
        isCallActive: false,
      }),
      'none'
    );
  });
});
