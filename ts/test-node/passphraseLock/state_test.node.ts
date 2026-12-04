// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { assert } from 'chai';

import { wrapKey } from '../../passphraseLock/keyWrap.node.ts';
import { parsePassphraseLockState } from '../../passphraseLock/state.node.ts';

describe('passphraseLock/state', () => {
  const base = {
    version: 1 as const,
    salt: 'ab'.repeat(16),
    nonce: 'cd'.repeat(12),
    wrappedKey: 'ef'.repeat(48),
  };

  it('parses valid state and previous key metadata', async () => {
    const previous = await wrapKey(
      'cd'.repeat(32),
      'a sufficiently long passphrase',
      {
        N: 2 ** 10,
        r: 8,
        p: 1,
        maxmem: 32 * 1024 * 1024,
      }
    );
    assert.deepEqual(parsePassphraseLockState({ ...base, previous }), {
      ...base,
      previous,
    });
  });

  it('fails closed on malformed state or a damaged recovery key', () => {
    assert.isUndefined(parsePassphraseLockState(undefined));
    assert.isUndefined(parsePassphraseLockState({ ...base, version: 2 }));
    assert.isUndefined(
      parsePassphraseLockState({
        ...base,
        previous: { salt: '00', nonce: '00', wrappedKey: '00' },
      })
    );
  });
});
