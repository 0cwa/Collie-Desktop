// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { BodyRange } from '../types/BodyRange.std.ts';

const GEO_TOKEN =
  /geo:-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?(?:,-?\d+(?:\.\d+)?)?(?:;u=\d+(?:\.\d+)?)?(?:\?[^\s<>"\u0000-\u001f\u007f]*)?/giu;
const GEO_COORDINATES =
  /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(-?\d+(?:\.\d+)?))?(?:;u=(\d+(?:\.\d+)?))?(?:\?([^\u0000-\u001f\u007f]*))?$/i;

export type GeoLinkRange = BodyRange<{ url: string }>;

function trimGeoPunctuation(candidate: string): string {
  let result = candidate.replace(/[.,!?;:'"`|<>]+$/u, '');
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ];
  for (const [open, close] of pairs) {
    while (
      result.endsWith(close) &&
      result.split(close).length > result.split(open).length
    ) {
      result = result.slice(0, -1);
    }
  }
  return result;
}

export function isValidGeoUri(value: string): boolean {
  if (value.length > 2048 || /[\p{Cc}\p{Cf}]/u.test(value)) {
    return false;
  }
  const match = GEO_COORDINATES.exec(value);
  if (!match) {
    return false;
  }
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  const altitude = match[3] == null ? undefined : Number(match[3]);
  const uncertainty = match[4] == null ? undefined : Number(match[4]);
  if (
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    (altitude != null && !Number.isFinite(altitude)) ||
    (uncertainty != null && (!Number.isFinite(uncertainty) || uncertainty < 0))
  ) {
    return false;
  }
  const query = match[5];
  if (query != null) {
    if (
      query.length === 0 ||
      !/^[\da-z._~!$&'()*+,;=:@/?%-]+$/iu.test(query) ||
      /%(?![\da-f]{2})/iu.test(query)
    ) {
      return false;
    }
    try {
      // Decode only for validation. Hand off the original spelling, including + and % escapes.
      if (/[\p{Cc}\p{Cf}]/u.test(decodeURIComponent(query))) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

export function extractGeoLinks(text: string): ReadonlyArray<GeoLinkRange> {
  const result: Array<GeoLinkRange> = [];
  for (const match of text.matchAll(GEO_TOKEN)) {
    const raw = match[0];
    const start = match.index;
    if (start == null || !hasGeoBoundary(text, start)) {
      continue;
    }
    const url = trimGeoPunctuation(raw);
    if (!isValidGeoUri(url) || /\p{Cf}/u.test(text[start + url.length] ?? '')) {
      continue;
    }
    result.push({ start, length: url.length, url });
  }
  return result;
}

function hasGeoBoundary(text: string, start: number): boolean {
  if (start === 0) {
    return true;
  }
  const previous = text[start - 1];
  if (previous == null) {
    return false;
  }
  return !/[\p{L}\p{N}\p{Cf}_@]/u.test(previous);
}

export function mergeGeoAndWebLinks(
  geoLinks: ReadonlyArray<GeoLinkRange>,
  webLinks: ReadonlyArray<GeoLinkRange>
): ReadonlyArray<GeoLinkRange> {
  const ordered = [...webLinks, ...geoLinks].sort(
    (left, right) => left.start - right.start || right.length - left.length
  );
  const result: Array<GeoLinkRange> = [];
  for (const range of ordered) {
    const previous = result.at(-1);
    if (previous && range.start < previous.start + previous.length) {
      continue;
    }
    result.push(range);
  }
  return result;
}
