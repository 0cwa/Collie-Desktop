// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type LocalCallPermissionKey =
  | 'allowIncomingDirectCalls'
  | 'allowIncomingGroupCalls';

// An unset permission preserves stock behavior. An invalid saved value cannot
// grant permission.
export function isLocalCallPermissionAllowed(value: unknown): boolean {
  return value === undefined || value === true;
}
