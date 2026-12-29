// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeCollieLocaleShards } from '../../../app/collie/localeShards.node.ts';
import type { LocaleMessagesType } from '../../types/I18N.std.ts';

describe('mergeCollieLocaleShards', () => {
  it('rebrands upstream base messages even when a locale has no Collie shard directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'collie-locale-shards-'));
    try {
      const base: LocaleMessagesType = {
        'icu:welcome': { messageformat: 'Welcome to Signal' },
        'icu:translit': { messageformat: 'به سیگنال خوش‌آمدید' },
        'icu:protocol': { messageformat: 'Uses Signal Protocol' },
      };

      const merged = mergeCollieLocaleShards(root, 'fa-IR', base);
      assert.strictEqual(
        (merged['icu:welcome'] as { messageformat?: string } | undefined)
          ?.messageformat,
        'Welcome to Collie'
      );
      assert.strictEqual(
        (merged['icu:translit'] as { messageformat?: string } | undefined)
          ?.messageformat,
        'به Collie خوش‌آمدید'
      );
      assert.strictEqual(
        (merged['icu:protocol'] as { messageformat?: string } | undefined)
          ?.messageformat,
        'Uses Signal Protocol'
      );
      // Must not mutate caller-owned baseMessages in place.
      assert.strictEqual(
        (base['icu:welcome'] as { messageformat?: string } | undefined)
          ?.messageformat,
        'Welcome to Signal'
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rebrands upstream base entries while leaving Collie shard strings unmangled', () => {
    const root = mkdtempSync(join(tmpdir(), 'collie-locale-shards-'));
    try {
      const shardDir = join(root, '_locales', 'en', 'collie');
      mkdirSync(shardDir, { recursive: true });
      writeFileSync(
        join(shardDir, 'feature.json'),
        JSON.stringify({
          'icu:CollieShard__import': {
            messageformat: 'Import from Signal Desktop',
          },
          'icu:CollieShard__blank': {
            messageformat: '',
          },
        })
      );

      const base: LocaleMessagesType = {
        'icu:signalNonProfit': {
          messageformat: 'Signal is a 501c3 nonprofit',
        },
        'icu:about': {
          messageformat: 'About Signal Desktop',
        },
      };

      const merged = mergeCollieLocaleShards(root, 'en', base);
      assert.strictEqual(
        (
          merged['icu:signalNonProfit'] as
            | { messageformat?: string }
            | undefined
        )?.messageformat,
        'Collie is free and open-source software'
      );
      assert.strictEqual(
        (merged['icu:about'] as { messageformat?: string } | undefined)
          ?.messageformat,
        'About Collie Desktop'
      );
      assert.strictEqual(
        (
          merged['icu:CollieShard__import'] as
            | { messageformat?: string }
            | undefined
        )?.messageformat,
        'Import from Signal Desktop'
      );
      assert.isUndefined(merged['icu:CollieShard__blank']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rebrands real repository upstream English and non-English locales at load time', () => {
    const repoRoot = join(__dirname, '..', '..', '..');
    const rawEn = JSON.parse(
      readFileSync(join(repoRoot, '_locales', 'en', 'messages.json'), 'utf-8')
    ) as LocaleMessagesType;
    assert.strictEqual(
      (
        rawEn['icu:aboutSignalDesktop'] as
          | { messageformat?: string }
          | undefined
      )?.messageformat,
      'About Signal Desktop'
    );

    const loadedEn = mergeCollieLocaleShards(repoRoot, 'en', rawEn);
    assert.strictEqual(
      (
        loadedEn['icu:aboutSignalDesktop'] as
          | { messageformat?: string }
          | undefined
      )?.messageformat,
      'About Collie Desktop'
    );
    assert.strictEqual(
      (
        loadedEn['icu:signalNonProfit'] as
          | { messageformat?: string }
          | undefined
      )?.messageformat,
      'Collie is free and open-source software'
    );
    assert.strictEqual(
      (
        loadedEn['icu:CollieSettings__title'] as
          | { messageformat?: string }
          | undefined
      )?.messageformat,
      'Collie'
    );

    const rawFa = JSON.parse(
      readFileSync(
        join(repoRoot, '_locales', 'fa-IR', 'messages.json'),
        'utf-8'
      )
    ) as LocaleMessagesType;
    const loadedFa = mergeCollieLocaleShards(repoRoot, 'fa-IR', rawFa);
    assert.include(
      (
        loadedFa['icu:cameraPermissionNeeded'] as
          | { messageformat?: string }
          | undefined
      )?.messageformat ?? '',
      'Collie'
    );
  });
});
