// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type LocalCallPermissionKey =
  | 'allowIncomingDirectCalls'
  | 'allowIncomingGroupCalls';

export type DeviceCallingPermission = Readonly<{
  allowed: boolean;
  revision: string;
}>;

export function isDeviceCallingAllowed(value: unknown): boolean {
  return (
    value === undefined ||
    (value != null &&
      typeof value === 'object' &&
      'allowed' in value &&
      value.allowed === true &&
      'revision' in value &&
      typeof value.revision === 'string' &&
      value.revision.length > 0)
  );
}

// An unset permission preserves stock behavior. An invalid saved value cannot
// grant permission.
export function isLocalCallPermissionAllowed(value: unknown): boolean {
  return value === undefined || value === true;
}
