// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.
// oxlint-disable no-console -- This is a command-line check.

// Checks that translations of Collie's own strings can stand in for the English:
// they parse, and they use the same placeholders and tags.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse, TYPE } from '@formatjs/icu-messageformat-parser';

const localesDir = join(import.meta.dirname, '..', '..', '_locales');

/** The placeholders and tags in a message, whichever plural form uses them. */
function names(elements, found = new Set()) {
  for (const element of elements) {
    if (element.type !== TYPE.literal && element.type !== TYPE.pound) {
      found.add(element.value);
    }
    for (const option of Object.values(element.options ?? {})) {
      names(option.value, found);
    }
    names(element.children ?? [], found);
  }
  return found;
}

function readShards(locale) {
  const dir = join(localesDir, locale, 'collie');
  return existsSync(dir)
    ? readdirSync(dir).map(name => [
        name,
        JSON.parse(readFileSync(join(dir, name), 'utf8')),
      ])
    : [];
}

const english = new Map(readShards('en'));
let checked = 0;
for (const locale of readdirSync(localesDir)) {
  for (const [name, shard] of readShards(locale)) {
    for (const [key, { messageformat }] of Object.entries(shard)) {
      const source = english.get(name)?.[key]?.messageformat;
      // A removed English string leaves its translations behind for a while.
      if (source == null || messageformat === '') {
        continue;
      }
      checked += 1;
      const where = `_locales/${locale}/collie/${name} ${key}`;
      try {
        const expected = names(parse(source));
        const actual = names(parse(messageformat));
        if (!isDeepStrictEqual(actual, expected)) {
          console.error(
            `${where}: uses {${[...actual].join(', ')}}, expected {${[...expected].join(', ')}}`
          );
          process.exitCode = 1;
        }
      } catch (error) {
        console.error(`${where}: ${error.message}`);
        process.exitCode = 1;
      }
    }
  }
}
console.log(`Checked ${checked} messages.`);
if (checked === 0) {
  process.exitCode = 1;
}
