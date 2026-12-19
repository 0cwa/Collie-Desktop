// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { desktopReleaseHistory } from '../../components/desktopReleaseHistory.data.std.ts';
import {
  getDesktopPullRequestUrl,
  selectDesktopRelease,
  validateDesktopReleaseHistory,
} from '../../components/desktopReleaseHistory.std.ts';

describe('Desktop release history', () => {
  const releases = validateDesktopReleaseHistory(desktopReleaseHistory);

  it('orders stable and prerelease versions using semantic version order', () => {
    const records = validateDesktopReleaseHistory([
      { version: '2.0.0', publishedAt: '2026-01-03', entries: [] },
      { version: '2.0.0-alpha.3', publishedAt: '2026-01-02', entries: [] },
      { version: '2.0.0-alpha.2', publishedAt: '2026-01-01', entries: [] },
    ]);
    assert.deepEqual(
      records.map(record => record.version),
      ['2.0.0', '2.0.0-alpha.3', '2.0.0-alpha.2']
    );
  });

  it('selects only the exact installed version, including prerelease suffixes', () => {
    assert.equal(
      selectDesktopRelease('8.40.0-alpha.2', false, releases).kind,
      'available'
    );
    assert.equal(
      selectDesktopRelease('8.40.0-alpha.20', false, releases).kind,
      'unavailable'
    );
  });

  it('distinguishes known empty, development, and unavailable notes', () => {
    const withKnownEmpty = [
      ...releases,
      { version: '8.40.0-alpha.4', publishedAt: '2026-12-13', entries: [] },
    ];
    assert.equal(
      selectDesktopRelease('8.40.0-alpha.4', false, withKnownEmpty).kind,
      'empty'
    );
    assert.equal(
      selectDesktopRelease('8.41.0-alpha.1', true, releases).kind,
      'development'
    );
    assert.equal(
      selectDesktopRelease('8.41.0', false, releases).kind,
      'unavailable'
    );
  });

  it('rejects duplicate versions, unknown topics, and invalid pull request IDs', () => {
    const release = releases[0];
    assert.isDefined(release);
    assert.throws(
      () => validateDesktopReleaseHistory([release, release]),
      /Duplicate/
    );
    assert.throws(
      () =>
        validateDesktopReleaseHistory([
          {
            ...release,
            entries: [{ topic: 'unknown' as never, text: 'Entry' }],
          },
        ]),
      /Invalid Desktop release entry/
    );
    assert.isUndefined(getDesktopPullRequestUrl(0));
    assert.equal(
      getDesktopPullRequestUrl(127),
      'https://github.com/0cwa/Collie-Desktop/pull/127'
    );
  });
});
