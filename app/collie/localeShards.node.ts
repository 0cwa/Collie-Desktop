// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LocaleMessagesType } from '../../ts/types/I18N.std.ts';

/**
 * Merges Collie-owned English locale shards (`_locales/en/collie/*.json`) into
 * unpackaged English messages so dev and mock-linked runs match packaged
 * compact locale builds.
 */
export function mergeCollieEnglishShards(
  rootDir: string,
  baseMessages: LocaleMessagesType
): LocaleMessagesType {
  const shardDir = join(rootDir, '_locales', 'en', 'collie');
  if (!existsSync(shardDir)) {
    return baseMessages;
  }
  const shards = readdirSync(shardDir)
    .filter(name => name.endsWith('.json'))
    .sort();
  if (shards.length === 0) {
    return baseMessages;
  }
  const merged: LocaleMessagesType = { ...baseMessages };
  for (const name of shards) {
    const filePath = join(shardDir, name);
    const parsed = JSON.parse(
      readFileSync(filePath, 'utf-8')
    ) as LocaleMessagesType;
    for (const [key, value] of Object.entries(parsed)) {
      if (Object.hasOwn(merged, key)) {
        throw new Error(`Duplicate locale key ${key} in ${filePath}`);
      }
      merged[key] = value;
    }
  }
  return merged;
}
