// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import {
  resolveChatPrivacyPolicy,
  updateChatPrivacyOverride,
} from '../../util/chatPrivacyPolicy.std.ts';

describe('chat privacy policy', () => {
  it('inherits both settings with no override', () => {
    assert.deepEqual(resolveChatPrivacyPolicy(undefined, true), {
      send: true,
      show: true,
    });
    assert.deepEqual(resolveChatPrivacyPolicy(undefined, false), {
      send: false,
      show: false,
    });
  });

  it('allows independent custom consent even when the global setting is off', () => {
    const custom = { send: true, show: false };
    assert.equal(
      updateChatPrivacyOverride(undefined, custom, false, false),
      undefined
    );
    const explicit = updateChatPrivacyOverride(undefined, custom, false, true);
    assert.ok(explicit);
    assert.deepEqual(resolveChatPrivacyPolicy(explicit, false), custom);
  });

  it('invalidates queued sends across revocation and preserves the generation in inherit mode', () => {
    const paused = updateChatPrivacyOverride(
      undefined,
      { send: false, show: true },
      true,
      false
    );
    assert.ok(paused);
    assert.equal(paused.sendGeneration, 1);
    assert.equal(
      updateChatPrivacyOverride(paused, undefined, true, false),
      undefined
    );
    const resumed = updateChatPrivacyOverride(paused, undefined, true, true);
    assert.ok(resumed);
    assert.equal(resumed.custom, undefined);
    assert.equal(resumed.sendGeneration, 2);
  });

  it('does not invalidate queued sends for a show-only change', () => {
    const shown = updateChatPrivacyOverride(
      { custom: { send: true, show: false }, sendGeneration: 7 },
      { send: true, show: true },
      true,
      false
    );
    assert.equal(shown?.sendGeneration, 7);
  });
});
