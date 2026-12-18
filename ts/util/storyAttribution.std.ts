// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

/** The visible compatibility label, before any caption separator. */
export function storyAttribution(
  includeRepostedLabel: boolean,
  includeUsingCollieAttribution: boolean
): string {
  if (includeRepostedLabel) {
    return includeUsingCollieAttribution ? 'Reposted using Collie' : 'Reposted';
  }
  return includeUsingCollieAttribution ? 'Using Collie' : '';
}
