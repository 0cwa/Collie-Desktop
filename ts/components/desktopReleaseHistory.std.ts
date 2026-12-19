// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import semver from 'semver';

export type DesktopReleaseHistoryEntryType = Readonly<{
  topic: 'features' | 'privacy' | 'appearance' | 'reliability' | 'packaging';
  text: string;
  pullRequest?: number;
}>;

export type DesktopReleaseHistoryReleaseType = Readonly<{
  version: string;
  publishedAt: string;
  entries: ReadonlyArray<DesktopReleaseHistoryEntryType>;
}>;

export type DesktopReleaseSelectionType =
  | Readonly<{ kind: 'available'; release: DesktopReleaseHistoryReleaseType }>
  | Readonly<{ kind: 'empty'; release: DesktopReleaseHistoryReleaseType }>
  | Readonly<{ kind: 'development' }>
  | Readonly<{ kind: 'unavailable' }>;

const validTopics = new Set([
  'features',
  'privacy',
  'appearance',
  'reliability',
  'packaging',
]);

export function validateDesktopReleaseHistory(
  releases: ReadonlyArray<DesktopReleaseHistoryReleaseType>
): ReadonlyArray<DesktopReleaseHistoryReleaseType> {
  const seenVersions = new Set<string>();
  for (const release of releases) {
    if (
      !semver.valid(release.version) ||
      semver.valid(release.version) !== release.version
    ) {
      throw new TypeError(
        `Invalid Desktop release version: ${release.version}`
      );
    }
    if (seenVersions.has(release.version)) {
      throw new TypeError(
        `Duplicate Desktop release version: ${release.version}`
      );
    }
    seenVersions.add(release.version);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(release.publishedAt) ||
      Number.isNaN(Date.parse(`${release.publishedAt}T00:00:00Z`)) ||
      new Date(`${release.publishedAt}T00:00:00Z`)
        .toISOString()
        .slice(0, 10) !== release.publishedAt
    ) {
      throw new TypeError(
        `Invalid Desktop release date: ${release.publishedAt}`
      );
    }
    for (const entry of release.entries) {
      if (!validTopics.has(entry.topic) || !entry.text.trim()) {
        throw new TypeError(
          `Invalid Desktop release entry in ${release.version}`
        );
      }
      if (
        entry.pullRequest !== undefined &&
        (!Number.isSafeInteger(entry.pullRequest) || entry.pullRequest < 1)
      ) {
        throw new TypeError(
          `Invalid Desktop pull request in ${release.version}`
        );
      }
    }
  }
  return [...releases].sort((left, right) =>
    semver.rcompare(left.version, right.version)
  );
}

export function selectDesktopRelease(
  installedVersion: string | undefined,
  isDevelopmentBuild: boolean,
  releases: ReadonlyArray<DesktopReleaseHistoryReleaseType>
): DesktopReleaseSelectionType {
  const release = releases.find(item => item.version === installedVersion);
  if (release) {
    return release.entries.length > 0
      ? { kind: 'available', release }
      : { kind: 'empty', release };
  }
  return isDevelopmentBuild ? { kind: 'development' } : { kind: 'unavailable' };
}

export function getDesktopPullRequestUrl(
  pullRequest: number
): string | undefined {
  if (!Number.isSafeInteger(pullRequest) || pullRequest < 1) {
    return undefined;
  }
  return `https://github.com/0cwa/Collie-Desktop/pull/${pullRequest}`;
}
