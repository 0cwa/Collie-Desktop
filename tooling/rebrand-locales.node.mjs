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

const PROTECTED_PATTERNS = [
  /<\/?[A-Za-z][A-Za-z0-9_-]*>/g,
  /Signal Protocol/g,
  /\bsignal\.(?:group|me|art|link)\b/gi,
];

/**
 * Replace user-facing Signal brand mentions with Collie while preserving
 * ICU tags (`<linkToSignal>`), technical protocol names (`Signal Protocol`),
 * protocol domains (`signal.group`, `signal.me`, `signal.art`, `signal.link`),
 * and generic lowercase English words (`cellular signal`).
 *
 * @param {string} input
 * @param {{ key?: string; locale?: string }} [options]
 * @returns {string}
 */
export function rebrandText(input, options = {}) {
  const { key, locale } = options;

  if (key === 'icu:signalNonProfit' && locale === 'en') {
    return 'Collie is free and open-source software';
  }

  /** @type {Array<string>} */
  const placeholders = [];
  let text = input;

  for (const pattern of PROTECTED_PATTERNS) {
    text = text.replace(pattern, match => {
      const token = `\uE000PROTECTED_${placeholders.length}\uE001`;
      placeholders.push(match);
      return token;
    });
  }

  text = text.replace(
    /https?:\/\/signal\.org\/download\/?/gi,
    'https://collie.im'
  );
  text = text.replace(/\bsignal\.org\/download\b/gi, 'collie.im');
  text = text.replace(
    /https?:\/\/signal\.org\/donate\/?/gi,
    'https://liberapay.com/Collie'
  );
  text = text.replace(/\bsignal\.org\/donate\b/gi, 'liberapay.com/Collie');

  if (key === 'icu:databaseError__safeStorageBackendChangeWithPreviousFlag') {
    text = text.replace(/\bsignal\b/g, 'collie-desktop');
  }

  // Replace Latin brand name (handles inflected forms across European locales
  // and occasional upstream casing typos like SIgnal or SIGNAL).
  text = text.replace(/Signal|SIgnal|SIGNAL/g, 'Collie');

  // Replace non-Latin transliterations used in Arabic, Persian, and Tamil locales.
  text = text.replace(/سيجنال/g, 'Collie');
  text = text.replace(/سیگنال/g, 'Collie');
  text = text.replace(/சிக்னல்/g, 'Collie');
  text = text.replace(/சிக்னல/g, 'Collie-');

  text = text.replace(/\uE000PROTECTED_(\d+)\uE001/g, (_, idx) => {
    return placeholders[Number(idx)] ?? '';
  });

  return text;
}

/**
 * Rebrand all locale message JSON files and packaging string files in repoRoot.
 *
 * @param {string} repoRoot
 */
export function rebrandRepositoryLocales(repoRoot) {
  const localesDir = join(repoRoot, '_locales');
  const localeEntries = readdirSync(localesDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();

  let updatedFiles = 0;
  let updatedMessages = 0;

  for (const locale of localeEntries) {
    const filePath = join(localesDir, locale, 'messages.json');
    let raw;
    try {
      raw = readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }

    const parsed = JSON.parse(raw);
    let fileChanged = false;

    for (const [key, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      if (typeof entry.messageformat === 'string') {
        const next = rebrandText(entry.messageformat, { key, locale });
        if (next !== entry.messageformat) {
          entry.messageformat = next;
          fileChanged = true;
          updatedMessages += 1;
        }
      }
      if (typeof entry.message === 'string') {
        const next = rebrandText(entry.message, { key, locale });
        if (next !== entry.message) {
          entry.message = next;
          fileChanged = true;
          updatedMessages += 1;
        }
      }
    }

    if (fileChanged) {
      writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
      updatedFiles += 1;
    }
  }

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
    const next = raw
      .split('\n')
      .map(line => (line.startsWith('LangString ') ? rebrandText(line) : line))
      .join('\n');
    if (next !== raw) {
      writeFileSync(nsisPath, next, 'utf8');
      updatedFiles += 1;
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
      }
    }
  } catch {
    // Optional dir
  }

  return { updatedFiles, updatedMessages };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const repoRoot = process.argv[2] ?? process.cwd();
  const { updatedFiles, updatedMessages } = rebrandRepositoryLocales(repoRoot);
  process.stdout.write(
    `Rebranded ${updatedMessages} messages across ${updatedFiles} files.\n`
  );
}
