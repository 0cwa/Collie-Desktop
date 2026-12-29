// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadEnglishMessages,
  loadLocaleMessages,
} from './load-english-messages.mjs';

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

it('rebrands base upstream messages dynamically without mangling Collie shards', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-locales-rebrand-'));
  try {
    const enDir = join(root, 'en');
    mkdirSync(join(enDir, 'collie'), { recursive: true });
    writeFileSync(
      join(enDir, 'messages.json'),
      JSON.stringify({
        'icu:welcome': {
          messageformat:
            'Welcome to Signal (<linkToSignal>signal.org/download</linkToSignal>)',
        },
        'icu:protocol': {
          messageformat: 'Protected by Signal Protocol over signal.group',
        },
        'icu:signalNonProfit': {
          messageformat: 'Signal is a 501c3 nonprofit',
        },
      })
    );
    writeFileSync(
      join(enDir, 'collie', 'feature.json'),
      JSON.stringify({
        'icu:CollieShard__compat': {
          messageformat: 'Compatible with Signal Desktop backups',
        },
      })
    );

    const loaded = loadLocaleMessages(enDir);
    assert.equal(
      loaded['icu:welcome']?.messageformat,
      'Welcome to Collie (<linkToSignal>collie.im</linkToSignal>)'
    );
    assert.equal(
      loaded['icu:protocol']?.messageformat,
      'Protected by Signal Protocol over signal.group'
    );
    assert.equal(
      loaded['icu:signalNonProfit']?.messageformat,
      'Collie is free and open-source software'
    );
    // Collie shard text must pass through verbatim without rebranding.
    assert.equal(
      loaded['icu:CollieShard__compat']?.messageformat,
      'Compatible with Signal Desktop backups'
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
