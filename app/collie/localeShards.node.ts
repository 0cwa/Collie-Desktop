// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LocaleMessagesType } from '../../ts/types/I18N.std.ts';
import { rebrandLocaleMessages } from '../../tooling/rebrand-locales-text.std.mjs';

/**
 * Dynamically rebrands upstream base messages and merges
 * `_locales/<locale>/collie/*.json` shards into unpackaged messages so dev and
 * test-mock runs match packaged compact-locale builds.
 */
export function mergeCollieLocaleShards(
  rootDir: string,
  locale: string,
  baseMessages: LocaleMessagesType
): LocaleMessagesType {
  const merged: LocaleMessagesType = rebrandLocaleMessages(
    baseMessages,
    locale
  );
  const shardDir = join(rootDir, '_locales', locale, 'collie');
  if (!existsSync(shardDir)) {
    return merged;
  }

  const shards = readdirSync(shardDir)
    .filter(name => name.endsWith('.json'))
    .sort();
  for (const name of shards) {
    const file = join(shardDir, name);
    const shard = JSON.parse(readFileSync(file, 'utf-8')) as LocaleMessagesType;
    for (const [key, value] of Object.entries(shard)) {
      // Weblate can leave an untranslated string blank. Use English instead.
      if ('messageformat' in value && value.messageformat === '') {
        continue;
      }
      if (Object.hasOwn(merged, key)) {
        throw new Error(`Duplicate locale key ${key} in ${file}`);
      }
      merged[key] = value;
    }
  }
  return merged;
}
