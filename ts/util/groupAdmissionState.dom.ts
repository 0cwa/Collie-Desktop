// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ConversationAttributesType } from '../model-types.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import type { AciString } from '../types/ServiceId.std.ts';
import { isGroupV2 } from './whatTypeOfConversation.dom.ts';
import {
  getGroupAdmissionPolicy,
  getKnownJoinRevision,
  type GroupAdmissionDocument,
  type GroupAdmissionPolicy,
  type GroupApproval,
} from './groupAdmission.std.ts';

export const activeUpdates = new Map<
  string,
  { policy: GroupAdmissionPolicy; committed: boolean }
>();

/** Includes a list of chosen people kept while review is off. */
export function getOwnDocument(): GroupAdmissionDocument | undefined {
  const document = itemStorage.get('groupAdmission');
  return document != null && document.ownerAci === itemStorage.user.getAci()
    ? document
    : undefined;
}

export function getPolicy(): GroupAdmissionPolicy | undefined {
  return getGroupAdmissionPolicy(getOwnDocument());
}

export function isSamePolicy(
  current: GroupAdmissionPolicy | undefined,
  previous: GroupAdmissionPolicy
): current is GroupAdmissionPolicy {
  return (
    current != null &&
    current.ownerAci === previous.ownerAci &&
    current.generation === previous.generation
  );
}

export function isUpdating(
  groupId: string,
  policy: GroupAdmissionPolicy
): boolean {
  const update = activeUpdates.get(groupId);
  return update?.committed === false && isSamePolicy(update.policy, policy);
}

export function getMemberJoin(
  group: ConversationAttributesType,
  ownerAci: AciString
): number | undefined {
  if (group.left || group.terminated) {
    return undefined;
  }
  return getKnownJoinRevision(
    group.membersV2?.find(member => member.aci === ownerAci)?.joinedAtVersion,
    group.revision
  );
}

export function isCurrentFullMember(
  group: ConversationAttributesType,
  ownerAci: AciString
): boolean {
  return (
    !group.left &&
    !group.terminated &&
    !group.isTemporary &&
    Boolean(group.membersV2?.some(member => member.aci === ownerAci))
  );
}

export function getApproval(
  group: ConversationAttributesType,
  policy: GroupAdmissionPolicy
): GroupApproval | undefined {
  const { groupId } = group;
  if (groupId == null || isUpdating(groupId, policy)) {
    return undefined;
  }
  const record = policy.groups?.[groupId];
  const join = getMemberJoin(group, policy.ownerAci);
  if (
    record?.kind === 'admitted' &&
    isCurrentFullMember(group, policy.ownerAci) &&
    record.approval.joinedAtRevision === join &&
    record.approval.revision === group.revision
  ) {
    return record.approval;
  }
  return undefined;
}

export function isGroupAdmissionHeld(
  group: ConversationAttributesType | undefined
): boolean {
  return getGroupAdmissionPermission(group) === false;
}

export function getGroupAdmissionPermission(
  group: ConversationAttributesType | undefined
): GroupApproval | false | undefined {
  if (group?.groupVersion !== 2) {
    return undefined;
  }
  const policy = getPolicy();
  if (!policy || !isGroupV2(group)) {
    return undefined;
  }
  return getApproval(group, policy) ?? false;
}
