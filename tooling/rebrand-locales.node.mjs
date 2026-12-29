// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import {
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import {
  rebrandLocaleMessageEntry,
  rebrandLocaleMessages,
  rebrandText,
} from './rebrand-locales-text.std.mjs';

export { rebrandLocaleMessageEntry, rebrandLocaleMessages, rebrandText };

/**
 * Rebrand static packaging and store metadata files in repoRoot.
 *
 * Upstream `_locales/<locale>/messages.json` files are intentionally kept
 * unmutated in Git and rebranded dynamically at load and build time via
 * `rebrandLocaleMessageEntry()` / `rebrandLocaleMessages()`.
 *
 * @param {string} repoRoot
 */
export function rebrandRepositoryLocales(repoRoot) {
  let updatedFiles = 0;
  let updatedMessages = 0;

  // Rebrand MAS metadata files under _locales/en/
  const masTextFiles = [
    '_locales/en/mas-title.txt',
    '_locales/en/mas-subtitle.txt',
    '_locales/en/mas-description.txt',
  ];
  for (const relPath of masTextFiles) {
    const absPath = join(repoRoot, relPath);
    try {
      const raw = readFileSync(absPath, 'utf8');
      const next = rebrandText(raw, { locale: 'en' });
      if (next !== raw) {
        writeFileSync(absPath, next, 'utf8');
        updatedFiles += 1;
        updatedMessages += 1;
      }
    } catch {
      // Optional file
    }
  }

  const masInfoPlistPath = join(repoRoot, '_locales/en/mas-info-plist.json');
  try {
    const raw = readFileSync(masInfoPlistPath, 'utf8');
    const parsed = JSON.parse(raw);
    let changed = false;
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.messageformat === 'string') {
        const next = rebrandText(entry.messageformat, { key, locale: 'en' });
        if (next !== entry.messageformat) {
          entry.messageformat = next;
          changed = true;
          updatedMessages += 1;
        }
      }
    }
    if (changed) {
      writeFileSync(
        masInfoPlistPath,
        `${JSON.stringify(parsed, null, 2)}\n`,
        'utf8'
      );
      updatedFiles += 1;
    }
  } catch {
    // Optional file
  }

  // Rebrand Windows NSIS installer strings
  const nsisPath = join(repoRoot, 'build/SignalStrings.nsh');
  try {
    const raw = readFileSync(nsisPath, 'utf8');
    let lineUpdates = 0;
    const next = raw
      .split('\n')
      .map(line => {
        if (!line.startsWith('LangString ')) {
          return line;
        }
        const rebranded = rebrandText(line);
        if (rebranded !== line) {
          lineUpdates += 1;
        }
        return rebranded;
      })
      .join('\n');
    if (next !== raw) {
      writeFileSync(nsisPath, next, 'utf8');
      updatedFiles += 1;
      updatedMessages += lineUpdates;
    }
  } catch {
    // Optional file
  }

  // Rebrand Linux PolicyKit vendor templates
  const policyDir = join(repoRoot, 'build/policy-templates');
  try {
    for (const name of readdirSync(policyDir)) {
      if (!name.endsWith('.policy')) {
        continue;
      }
      const absPath = join(policyDir, name);
      const raw = readFileSync(absPath, 'utf8');
      const next = raw.replace(
        /<vendor>Signal Desktop<\/vendor>/g,
        '<vendor>Collie Desktop</vendor>'
      );
      if (next !== raw) {
        writeFileSync(absPath, next, 'utf8');
        updatedFiles += 1;
        updatedMessages += 1;
      }
    }
  } catch {
    // Optional dir
  }

  return { updatedFiles, updatedMessages };
}

function isDirectCliRun() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return (
      import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
    );
  } catch {
    return false;
  }
}

if (isDirectCliRun()) {
  const repoRoot = process.argv[2] ?? process.cwd();
  const { updatedFiles, updatedMessages } = rebrandRepositoryLocales(repoRoot);
  process.stdout.write(
    `Rebranded ${updatedMessages} messages across ${updatedFiles} files.\n`
  );
}
