// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AciString } from '../types/ServiceId.std.ts';

export type LocalCallPermissionKey =
  | 'allowIncomingDirectCalls'
  | 'allowIncomingGroupCalls';

export type DeviceCallingPermission = Readonly<{
  allowed: boolean;
  revision: string;
}>;

export type IncomingConversationCallPermission = 'inherit' | 'allow' | 'block';
export type IncomingCallPermissionTarget =
  | Readonly<{ kind: 'contact'; id: AciString }>
  | Readonly<{ kind: 'group'; id: string }>;
export type ConversationCallPermissions = Readonly<{
  ownerAci: AciString;
  overrides: Readonly<
    Record<string, Exclude<IncomingConversationCallPermission, 'inherit'>>
  >;
}>;

export function getIncomingCallPermissionKey(
  target: IncomingCallPermissionTarget
): string {
  return `${target.kind}:${target.id}`;
}

export function getIncomingCallOverride(
  record: ConversationCallPermissions | undefined,
  ownerAci: AciString | undefined,
  target: IncomingCallPermissionTarget
): IncomingConversationCallPermission {
  if (ownerAci === undefined || record?.ownerAci !== ownerAci) {
    return 'inherit';
  }
  const value = record.overrides?.[getIncomingCallPermissionKey(target)];
  return value === 'allow' || value === 'block' ? value : 'inherit';
}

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
