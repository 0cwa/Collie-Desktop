// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { itemStorage } from '../textsecure/Storage.preload.ts';
import {
  isLocalCallPermissionAllowed,
  type LocalCallPermissionKey,
} from './callPermissions.std.ts';

export function allowsLocalCallPermission(
  key: LocalCallPermissionKey
): boolean {
  return isLocalCallPermissionAllowed(itemStorage.get(key));
}

export function getLocalCallPermissionGuard(
  key: LocalCallPermissionKey
): () => boolean {
  const generation = itemStorage.getCallPermissionGeneration(key);
  return () =>
    generation === itemStorage.getCallPermissionGeneration(key) &&
    allowsLocalCallPermission(key);
}
