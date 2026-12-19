// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';

import {
  extractGeoLinks,
  isValidGeoUri,
  mergeGeoAndWebLinks,
} from '../../util/geoLink.std.ts';

describe('geo links', () => {
  it('accepts coordinate, query, altitude, uncertainty, and endpoint forms', () => {
    for (const uri of [
      'GEO:-33.86,151.21',
      'geo:0,0?q=Eiffel+Tower',
      'geo:48.8584,2.2945,35.2;u=4.5?label=Eiffel%20Tower',
      'geo:90,180',
      'geo:-90,-180',
    ]) {
      assert.isTrue(isValidGeoUri(uri), uri);
    }
  });

  it('rejects invalid coordinates, schemes, controls, and malformed encoding', () => {
    for (const uri of [
      'geo:90.01,0',
      'geo:0,180.01',
      'geo:1e2,0',
      'geo:0,0;u=-1',
      'geo:0,0?q=%XX',
      'https://example.com/geo:0,0',
      'geo:0,0\nhttps://example.com',
    ]) {
      assert.isFalse(isValidGeoUri(uri), uri);
    }
  });

  it('extracts complete candidates, preserves offsets, and trims sentence punctuation', () => {
    const text = '📍 geo:-33.86,151.21?z=12, then geo:0,0?q=Eiffel+Tower.';
    const links = extractGeoLinks(text);
    assert.deepEqual(
      links.map(({ start, length, url }) => ({
        text: text.slice(start, start + length),
        url,
      })),
      [
        { text: 'geo:-33.86,151.21?z=12', url: 'geo:-33.86,151.21?z=12' },
        { text: 'geo:0,0?q=Eiffel+Tower', url: 'geo:0,0?q=Eiffel+Tower' },
      ]
    );
  });

  it('rejects geo text glued to words, email names, or formatting controls', () => {
    for (const text of [
      'xgeo:48.2,16.3',
      'user@geo:48.2,16.3',
      'word\u200bgeo:48.2,16.3',
    ]) {
      assert.deepEqual(extractGeoLinks(text), [], text);
    }
  });

  it('keeps merged web and geo ranges ordered and non-overlapping', () => {
    const merged = mergeGeoAndWebLinks(
      [
        { start: 5, length: 10, url: 'geo:0,0?q=place' },
        { start: 30, length: 10, url: 'geo:1,1' },
      ],
      [
        { start: 0, length: 20, url: 'https://example.com' },
        { start: 20, length: 8, url: 'https://example.org' },
      ]
    );
    assert.deepEqual(
      merged.map(({ start, url }) => ({ start, url })),
      [
        { start: 0, url: 'https://example.com' },
        { start: 20, url: 'https://example.org' },
        { start: 30, url: 'geo:1,1' },
      ]
    );
  });
});
