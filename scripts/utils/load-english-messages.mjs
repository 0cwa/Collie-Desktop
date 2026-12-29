// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { rebrandLocaleMessageEntry } from '../../tooling/rebrand-locales-text.std.mjs';

// Keep upstream messages intact, rebrand them dynamically, and add independently
// owned Collie shards without modifying shard text.
export function loadLocaleMessages(
  localeDir,
  locale = path.basename(localeDir)
) {
  const shardDir = path.join(localeDir, 'collie');
  const shards = fs.existsSync(shardDir)
    ? fs
        .readdirSync(shardDir)
        .filter(name => name.endsWith('.json'))
        .sort()
    : [];
  const files = [
    path.join(localeDir, 'messages.json'),
    ...shards.map(name => path.join(shardDir, name)),
  ];
  const result = Object.create(null);
  for (const [index, file] of files.entries()) {
    const isBaseMessages = index === 0;
    const source = fs.readFileSync(file, 'utf8');
    const messages = JSON.parse(source);
    if (!messages || Array.isArray(messages) || typeof messages !== 'object') {
      throw new Error(`Expected an object in ${file}`);
    }
    const tree = ts.parseJsonText(file, source);
    const object = tree.statements[0]?.expression;
    if (!object || !ts.isObjectLiteralExpression(object)) {
      throw new Error(`Expected an object in ${file}`);
    }
    for (const property of object.properties) {
      if (
        !ts.isPropertyAssignment(property) ||
        !ts.isStringLiteral(property.name)
      ) {
        throw new Error(`Invalid message key in ${file}`);
      }
      const key = property.name.text;
      // Weblate can leave an untranslated string blank. Use English instead.
      if (messages[key]?.messageformat === '') {
        continue;
      }
      if (Object.hasOwn(result, key)) {
        throw new Error(`Duplicate locale key ${key} in ${file}`);
      }
      result[key] = isBaseMessages
        ? rebrandLocaleMessageEntry(messages[key], { key, locale })
        : messages[key];
    }
  }
  return result;
}

export { loadLocaleMessages as loadEnglishMessages };
