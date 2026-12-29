// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check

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
 * Rebrand a single locale message entry without mutating the input.
 *
 * @template T
 * @param {T} entry
 * @param {{ key?: string; locale?: string }} [options]
 * @returns {T}
 */
export function rebrandLocaleMessageEntry(entry, options = {}) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return entry;
  }

  const record = /** @type {Record<string, unknown>} */ (entry);
  const hasMessageformat = typeof record.messageformat === 'string';
  const hasMessage = typeof record.message === 'string';
  if (!hasMessageformat && !hasMessage) {
    return entry;
  }

  const nextMessageformat = hasMessageformat
    ? rebrandText(/** @type {string} */ (record.messageformat), options)
    : undefined;
  const nextMessage = hasMessage
    ? rebrandText(/** @type {string} */ (record.message), options)
    : undefined;

  if (
    (!hasMessageformat || nextMessageformat === record.messageformat) &&
    (!hasMessage || nextMessage === record.message)
  ) {
    return entry;
  }

  return /** @type {T} */ ({
    ...record,
    ...(hasMessageformat ? { messageformat: nextMessageformat } : {}),
    ...(hasMessage ? { message: nextMessage } : {}),
  });
}

/**
 * Rebrand an upstream locale messages map without mutating the input.
 *
 * @template {Record<string, unknown>} T
 * @param {T} messages
 * @param {string} [locale]
 * @returns {T}
 */
export function rebrandLocaleMessages(messages, locale) {
  /** @type {Record<string, unknown>} */
  const result = Object.create(null);
  for (const [key, entry] of Object.entries(messages)) {
    result[key] = rebrandLocaleMessageEntry(entry, { key, locale });
  }
  return /** @type {T} */ (result);
}
