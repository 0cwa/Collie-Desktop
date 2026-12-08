// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

// Fine enough to place every bucket on one local day in any time zone
// (offsets are multiples of 15 minutes), while capping a month at ~3000 rows.
export const JUMP_TO_DATE_ACTIVITY_BUCKET_MS = 15 * 60 * 1000;

export type JumpToDateActivity = Readonly<{
  oldestTimestamp: number | undefined;
  activeBuckets: ReadonlyArray<number>;
}>;
