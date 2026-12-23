// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnglishMessages } from './load-english-messages.mjs';

it('loads sorted shards and rejects duplicate keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'collie-locales-'));
  try {
    mkdirSync(join(dir, 'collie'));
    writeFileSync(
      join(dir, 'messages.json'),
      '{"upstream":{"messageformat":"original"}}'
    );
    writeFileSync(
      join(dir, 'collie', 'z.json'),
      '{"z":{"messageformat":"last"}}'
    );
    writeFileSync(
      join(dir, 'collie', 'a.json'),
      '{"a":{"messageformat":"first"}}'
    );
    assert.deepEqual(Object.keys(loadEnglishMessages(dir)), [
      'upstream',
      'a',
      'z',
    ]);
    writeFileSync(join(dir, 'collie', 'z.json'), '{"z":{"messageformat":""}}');
    assert.deepEqual(Object.keys(loadEnglishMessages(dir)), ['upstream', 'a']);
    writeFileSync(join(dir, 'collie', 'z.json'), '{"upstream":{},"z":{}}');
    assert.throws(
      () => loadEnglishMessages(dir),
      /Duplicate locale key upstream/
    );
    writeFileSync(join(dir, 'collie', 'z.json'), '{"z":{},"z":{}}');
    assert.throws(() => loadEnglishMessages(dir), /Duplicate locale key z/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
