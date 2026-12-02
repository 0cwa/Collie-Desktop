// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from 'zod';

import * as Bytes from '../Bytes.std.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { itemStorage } from '../textsecure/Storage.preload.ts';
import { serviceIdSchema } from '../types/ServiceId.std.ts';
import {
  decryptServiceId,
  getClientZkGroupCipher,
  verifyNotarySignature,
} from './zkgroup.node.ts';

export const groupSelfRemovalSchema = z.object({
  kind: z.enum(['member', 'invite', 'join-request']),
  serviceId: serviceIdSchema,
});

export type GroupSelfRemoval = z.infer<typeof groupSelfRemovalSchema>;

const removalField = {
  member: 'deleteMembers',
  invite: 'deleteMembersPendingProfileKey',
  'join-request': 'deleteMembersPendingAdminApproval',
} as const;

export function isCurrentSelfRemovalTarget(
  group: ConversationModel,
  { kind, serviceId }: GroupSelfRemoval
): boolean {
  switch (kind) {
    case 'member':
      return group.isMember(serviceId);
    case 'invite':
      return group.isMemberPending(serviceId);
    case 'join-request':
      return group.isMemberAwaitingApproval(serviceId);
    default:
      return false;
  }
}

export function isOwnSelfRemovalTarget({
  kind,
  serviceId,
}: GroupSelfRemoval): boolean {
  return (
    serviceId === itemStorage.user.getAci() ||
    (kind === 'invite' && serviceId === itemStorage.user.getOptionalPni())
  );
}

function isOnlyRequestedRemoval(
  group: ConversationModel,
  target: GroupSelfRemoval,
  actions: Proto.GroupChange.Actions
): boolean {
  const field = removalField[target.kind];
  const [removal] = actions[field];
  const secretParams = group.get('secretParams');
  if (
    !secretParams ||
    !isOwnSelfRemovalTarget(target) ||
    actions[field].length !== 1 ||
    !removal ||
    removal.$unknown.length !== 0
  ) {
    return false;
  }
  // Only base metadata and a single deletion are allowed. Unknown fields also
  // fail closed, without depending on the service's protobuf field order.
  const allowedFields = new Set(['version', 'sourceUserId', 'groupId', field]);
  if (
    Object.entries(actions).some(
      ([key, value]) =>
        !allowedFields.has(key) &&
        value != null &&
        !(Array.isArray(value) && value.length === 0)
    )
  ) {
    return false;
  }
  const cipher = getClientZkGroupCipher(secretParams);
  if (decryptServiceId(cipher, removal.deletedUserId) !== target.serviceId) {
    return false;
  }
  if (actions.sourceUserId.length !== 0) {
    const source = decryptServiceId(cipher, actions.sourceUserId);
    if (
      source !== itemStorage.user.getAci() &&
      source !== itemStorage.user.getOptionalPni()
    ) {
      return false;
    }
  }
  return true;
}

export function isSelfRemovalRequest(
  group: ConversationModel,
  target: GroupSelfRemoval,
  actions: Proto.GroupChange.Actions.Params
): boolean {
  try {
    return isOnlyRequestedRemoval(
      group,
      target,
      Proto.GroupChange.Actions.decode(
        Proto.GroupChange.Actions.encode(actions)
      )
    );
  } catch {
    return false;
  }
}

export function isVerifiedSelfRemoval(
  group: ConversationModel,
  target: GroupSelfRemoval,
  groupChange: Uint8Array<ArrayBuffer>,
  revision: number
): boolean {
  try {
    const {
      $unknown,
      actions: actionBytes,
      serverSignature,
    } = Proto.GroupChange.decode(groupChange);
    if (
      $unknown.length !== 0 ||
      !actionBytes.length ||
      !serverSignature.length
    ) {
      return false;
    }
    verifyNotarySignature(
      window.getServerPublicParams(),
      actionBytes,
      serverSignature
    );
    const actions = Proto.GroupChange.Actions.decode(actionBytes);
    return (
      actions.groupId.length !== 0 &&
      actions.sourceUserId.length !== 0 &&
      Bytes.toBase64(actions.groupId) === group.get('groupId') &&
      actions.version === revision &&
      isOnlyRequestedRemoval(group, target, actions)
    );
  } catch {
    return false;
  }
}
