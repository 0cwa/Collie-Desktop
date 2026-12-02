// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { strict as assert } from 'node:assert';
import { generateUsernameNickname } from '../../util/generateUsernameNickname.std.ts';

describe('generateUsernameNickname', () => {
  it('generates a 32 character nickname with a letter first', () => {
    for (let i = 0; i < 100; i += 1) {
      assert.match(
        generateUsernameNickname(3, 32),
        /^[A-Za-z][A-Za-z0-9]{31}$/
      );
    }
  });

  it('respects a minimum above 32', () => {
    assert.match(generateUsernameNickname(40, 50), /^[A-Za-z][A-Za-z0-9]{39}$/);
  });

  it('respects a lower configured maximum', () => {
    assert.match(generateUsernameNickname(3, 20), /^[A-Za-z][A-Za-z0-9]{19}$/);
  });
});
