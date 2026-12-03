// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { itemStorage } from '../textsecure/Storage.preload.ts';
import {
  isDeviceCallingAllowed,
  isLocalCallPermissionAllowed,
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
  key: LocalCallPermissionKey
): boolean {
  return (
    allowsDeviceCalling() && isLocalCallPermissionAllowed(itemStorage.get(key))
  );
}

export function getLocalCallPermissionGuard(
  key: LocalCallPermissionKey
): () => boolean {
  const generation = itemStorage.getCallPermissionGeneration(key);
  const canUseCalling = getDeviceCallingGuard();
  return () =>
    canUseCalling() &&
    generation === itemStorage.getCallPermissionGeneration(key) &&
    isLocalCallPermissionAllowed(itemStorage.get(key));
}
