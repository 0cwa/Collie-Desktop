// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { StarredMessagePreloadData } from '../sql/server/starredMessages.std.ts';

type Rows = ReadonlyArray<StarredMessagePreloadData>;

export function createStarredMessagesLoader(
  read: () => Promise<Rows>,
  display: (rows: Rows) => void
): {
  refresh: () => Promise<void>;
  invalidate: () => void;
} {
  let latestRequest = 0;
  return {
    async refresh() {
      latestRequest += 1;
      const request = latestRequest;
      const rows = await read();
      if (request === latestRequest) {
        display(rows);
      }
    },
    invalidate() {
      latestRequest += 1;
    },
  };
}
