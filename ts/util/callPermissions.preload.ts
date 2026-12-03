// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { itemStorage } from '../textsecure/Storage.preload.ts';
import {
  getIncomingCallOverride,
  isDeviceCallingAllowed,
  isLocalCallPermissionAllowed,
  type IncomingCallPermissionTarget,
  type IncomingConversationCallPermission,
  type LocalCallPermissionKey,
} from './callPermissions.std.ts';

export function allowsDeviceCalling(): boolean {
  return isDeviceCallingAllowed(itemStorage.get('deviceCallingPermission'));
}

export function getDeviceCallingRevision(): string | undefined {
  return itemStorage.get('deviceCallingPermission')?.revision;
}

export function canRunCallWork(revision: string | undefined): boolean {
  return allowsDeviceCalling() && getDeviceCallingRevision() === revision;
}

export function getDeviceCallingGuard(): () => boolean {
  const revision = getDeviceCallingRevision();
  return () => canRunCallWork(revision);
}

export class DeviceCallingPermissionError extends Error {
  constructor() {
    super('Calling is disabled or its device permission changed');
    this.name = 'DeviceCallingPermissionError';
  }
}

export function requireDeviceCalling(canUse = allowsDeviceCalling): void {
  if (!canUse()) {
    throw new DeviceCallingPermissionError();
  }
}

export function allowsLocalCallPermission(
  key: LocalCallPermissionKey,
  target?: IncomingCallPermissionTarget
): boolean {
  if (!allowsDeviceCalling()) {
    return false;
  }
  const kind = key === 'allowIncomingDirectCalls' ? 'contact' : 'group';
  const override = getLocalIncomingCallOverride(
    target?.kind === kind ? target : undefined
  );
  return override === 'inherit'
    ? isLocalCallPermissionAllowed(itemStorage.get(key))
    : override === 'allow';
}

export function getLocalIncomingCallOverride(
  target?: IncomingCallPermissionTarget
): IncomingConversationCallPermission {
  return target
    ? getIncomingCallOverride(
        itemStorage.get('conversationCallPermissions'),
        itemStorage.user.getAci(),
        target
      )
    : 'inherit';
}

export function getLocalCallPermissionGuard(
  key: LocalCallPermissionKey,
  target?: IncomingCallPermissionTarget
): () => boolean {
  const generation = itemStorage.getCallPermissionGeneration(key);
  const canUseCalling = getDeviceCallingGuard();
  const ownerAci = itemStorage.user.getAci();
  return () =>
    canUseCalling() &&
    generation === itemStorage.getCallPermissionGeneration(key) &&
    ownerAci === itemStorage.user.getAci() &&
    allowsLocalCallPermission(key, target);
}

export function getIncomingGroupCallGuard(
  groupId: string | undefined
): () => boolean {
  return getLocalCallPermissionGuard(
    'allowIncomingGroupCalls',
    groupId ? { kind: 'group', id: groupId } : undefined
  );
}
