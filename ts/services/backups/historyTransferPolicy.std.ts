// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only

// These facts must be derived from an authenticated backup and the current
// account's database. In particular, an exact match is not a timestamp-only
// match: the caller must resolve the conversation and author first.
export type HistoryTransferMessageFacts = Readonly<{
  hasStableIdentity: boolean;
  sentAt: number;
  expirationAt?: number;
  isViewOnce: boolean;
  isErasedOrDeleted: boolean;
}>;

export type HistoryTransferMatch = Readonly<{
  id: string;
  isViewOnce: boolean;
  isErasedOrDeleted: boolean;
  expirationAt?: number;
}>;

export type HistoryTransferDecision =
  | Readonly<{ type: 'insert' }>
  | Readonly<{ type: 'existing'; id: string }>
  | Readonly<{
      type: 'skip';
      reason: 'unaddressable' | 'retention' | 'erased' | 'ambiguous';
    }>;

function isExpired({
  expirationAt,
  now,
}: Readonly<{ expirationAt?: number; now: number }>): boolean {
  return (
    expirationAt !== undefined &&
    (!Number.isSafeInteger(expirationAt) || expirationAt <= now)
  );
}

/**
 * A read-only decision for one imported message. Existing rows never get a
 * replacement decision. `existing` only identifies a possible media target;
 * it does not authorize restoration of any attachment by itself.
 *
 * The caller must collect every exact local match (including edit timestamps)
 * and consult deletion state in the same database transaction as insertion.
 */
export function decideHistoryTransferMessage({
  source,
  matches,
  hasDeletionRecord,
  now,
  messageAgeCutoff,
}: Readonly<{
  source: HistoryTransferMessageFacts;
  matches: ReadonlyArray<HistoryTransferMatch>;
  hasDeletionRecord: boolean;
  now: number;
  messageAgeCutoff?: number;
}>): HistoryTransferDecision {
  if (
    !source.hasStableIdentity ||
    !Number.isSafeInteger(source.sentAt) ||
    source.sentAt <= 0
  ) {
    return { type: 'skip', reason: 'unaddressable' };
  }
  if (source.isViewOnce || source.isErasedOrDeleted || hasDeletionRecord) {
    return { type: 'skip', reason: 'erased' };
  }
  if (
    !Number.isSafeInteger(now) ||
    now <= 0 ||
    (messageAgeCutoff !== undefined &&
      (!Number.isSafeInteger(messageAgeCutoff) ||
        source.sentAt < messageAgeCutoff)) ||
    isExpired({ expirationAt: source.expirationAt, now })
  ) {
    return { type: 'skip', reason: 'retention' };
  }
  if (matches.length > 1) {
    return { type: 'skip', reason: 'ambiguous' };
  }
  const match = matches[0];
  if (match === undefined) {
    return { type: 'insert' };
  }
  if (match.isViewOnce || match.isErasedOrDeleted) {
    return { type: 'skip', reason: 'erased' };
  }
  if (isExpired({ expirationAt: match.expirationAt, now })) {
    return { type: 'skip', reason: 'retention' };
  }
  return { type: 'existing', id: match.id };
}
