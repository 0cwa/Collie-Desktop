// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import PQueue from 'p-queue';
import { isEqual } from 'lodash';
import { v4 as generateUuid } from 'uuid';
import { SenderKeyDistributionMessage } from '@signalapp/libsignal-client';
import * as Bytes from '../Bytes.std.ts';
import type { ConversationAttributesType } from '../model-types.std.ts';
import type { SignalService as Proto } from '../protobuf/index.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import type { AciString, ServiceIdString } from '../types/ServiceId.std.ts';
import { isGroupV2, isMe } from './whatTypeOfConversation.dom.ts';
import { isReservedConversation } from './isReservedConversation.dom.ts';
import { isInSystemContacts } from './isInSystemContacts.std.ts';
import { deriveGroupID, deriveGroupSecretParams } from './zkgroup.node.ts';
import {
  evaluateGroupAdmission,
  getEligibleInviterAci,
  getGroupAdmissionSettings,
  getGroupApprovalId,
  hasVerifiedCurrentMembership,
  withGroupAdmissionAllowedPeople,
  withGroupAdmissionMode,
  type GroupAdmissionDocument,
  type GroupAdmissionEvidence,
  type GroupAdmissionInviter,
  type GroupAdmissionMembership,
  type GroupAdmissionMode,
  type GroupAdmissionPolicy,
  type GroupAdmissionRecord,
  type GroupAdmissionReview,
  type GroupApproval,
} from './groupAdmission.std.ts';
import { GroupAdmissionSendError } from '../textsecure/Errors.std.ts';
import {
  activeUpdates,
  getApproval,
  getGroupAdmissionPermission,
  getMemberJoin,
  getOwnDocument,
  getPolicy,
  isCurrentFullMember,
  isSamePolicy,
  isUpdating,
} from './groupAdmissionState.dom.ts';

export {
  isGroupAdmissionHeld,
  getGroupAdmissionPermission,
} from './groupAdmissionState.dom.ts';

const writes = new PQueue({ concurrency: 1 });
export function isGroupAdmissionEnabled(): boolean {
  return getPolicy() != null;
}

async function updateDocument(
  update: (
    current: GroupAdmissionDocument | undefined,
    ownerAci: AciString
  ) => GroupAdmissionDocument | undefined
): Promise<void> {
  const ownerAci = itemStorage.user.getCheckedAci();
  await writes.add(async () => {
    if (itemStorage.user.getAci() !== ownerAci) {
      throw new Error('Group admission account changed');
    }
    const next = update(getOwnDocument(), ownerAci);
    if (next) {
      await itemStorage.putGroupAdmission(next);
    } else {
      await itemStorage.removeGroupAdmission();
    }
  });
}

/** Returns whether review turned on or off, which changes every group. */
export async function setGroupAdmissionMode(
  mode: GroupAdmissionMode
): Promise<boolean> {
  let changedReview = false;
  await updateDocument((current, ownerAci) => {
    const wasOff = getGroupAdmissionSettings(current).mode === 'SIGNAL_DEFAULT';
    changedReview = wasOff !== (mode === 'SIGNAL_DEFAULT');
    return withGroupAdmissionMode(current, {
      mode,
      ownerAci,
      generation: generateUuid(),
    });
  });
  return changedReview;
}

function getEligibleInviter(
  conversationIdOrAci: string
): GroupAdmissionInviter | undefined {
  const person = window.ConversationController.get(conversationIdOrAci);
  const aci =
    person &&
    getEligibleInviterAci({
      isIndividual: person.get('type') === 'private',
      isMe: isMe(person.attributes),
      isBlocked: person.isBlocked(),
      isHidden: person.get('removalStage') != null,
      isUnregistered: person.isUnregistered(),
      isReserved: isReservedConversation(person.attributes),
      serviceId: person.getServiceId(),
    });
  return aci && { aci, isDeviceContact: isInSystemContacts(person.attributes) };
}

/** The identity shown when someone was chosen, not whoever has the chat now. */
export type GroupAdmissionSelection = Readonly<{
  conversationId: string;
  aci: AciString;
}>;

export class GroupAdmissionSelectionChangedError extends Error {
  constructor() {
    super('A chosen group inviter is no longer eligible');
    this.name = 'GroupAdmissionSelectionChangedError';
  }
}

/** One changed identity rejects everyone, so a replacement is never allowed. */
export async function addGroupAdmissionAllowedPeople(
  selections: ReadonlyArray<GroupAdmissionSelection>
): Promise<void> {
  await updateDocument((current, ownerAci) => {
    for (const { conversationId, aci } of selections) {
      if (getEligibleInviter(conversationId)?.aci !== aci) {
        throw new GroupAdmissionSelectionChangedError();
      }
    }
    return withGroupAdmissionAllowedPeople(current, {
      ownerAci,
      allowedPeople: [
        ...getGroupAdmissionSettings(current).allowedPeople,
        ...selections.map(({ aci }) => aci),
      ],
    });
  });
}

export async function removeGroupAdmissionAllowedPerson(
  aci: AciString
): Promise<void> {
  await updateDocument((current, ownerAci) =>
    withGroupAdmissionAllowedPeople(current, {
      ownerAci,
      allowedPeople: getGroupAdmissionSettings(current).allowedPeople.filter(
        allowed => allowed !== aci
      ),
    })
  );
}

// Capture the policy before creating a new group. Only the authenticated
// creation of this group can approve our initial membership at revision zero.
export function prepareLocalGroupAdmission():
  | ((group: ConversationAttributesType) => Promise<void>)
  | undefined {
  const policy = getPolicy();
  if (!policy) {
    return undefined;
  }
  return async group => {
    const { groupId } = group;
    if (
      !groupId ||
      !isGroupV2(group) ||
      group.revision !== 0 ||
      !isCurrentFullMember(group, policy.ownerAci)
    ) {
      throw new Error(
        'Local group creation must establish own membership at revision zero'
      );
    }
    await writes.add(async () => {
      const current = getPolicy();
      if (!isSamePolicy(current, policy) || current.groups[groupId]) {
        return;
      }
      await itemStorage.putGroupAdmission({
        ...current,
        groups: {
          ...current.groups,
          [groupId]: {
            kind: 'admitted',
            approval: {
              id: generateUuid(),
              revision: 0,
              approvedAt: Date.now(),
              createdLocally: true,
            },
          },
        },
      });
    });
  };
}

function getCurrentMembership(
  group: ConversationAttributesType,
  ownerAci: AciString
): GroupAdmissionMembership | undefined {
  if (group.terminated || group.isTemporary) {
    return undefined;
  }
  if (isCurrentFullMember(group, ownerAci)) {
    const joinedAtRevision = getMemberJoin(group, ownerAci);
    return joinedAtRevision == null
      ? { kind: 'full' }
      : { kind: 'full', joinedAtRevision };
  }
  const ourPni = itemStorage.user.getOptionalPni();
  const invites = group.pendingMembersV2 ?? [];
  const invite =
    invites.find(member => member.serviceId === ownerAci) ??
    invites.find(member => member.serviceId === ourPni);
  if (!invite) {
    return undefined;
  }
  return {
    kind: 'pending',
    serviceId: invite.serviceId,
    addedBy: invite.addedByUserId,
    invitedAt: invite.timestamp,
  };
}

function getReview(
  group: ConversationAttributesType,
  policy: GroupAdmissionPolicy
): GroupAdmissionReview | undefined {
  const { groupId } = group;
  if (!isGroupV2(group) || !groupId || isUpdating(groupId, policy)) {
    return undefined;
  }
  const record = policy.groups?.[groupId];
  if (
    record?.kind === 'held' &&
    record.review &&
    record.review.revision === group.revision &&
    isEqual(
      record.review.membership,
      getCurrentMembership(group, policy.ownerAci)
    )
  ) {
    return record.review;
  }
  return undefined;
}

export function getGroupAdmissionReviewId(
  group: ConversationAttributesType
): string | undefined {
  const policy = getPolicy();
  return policy && getReview(group, policy)?.id;
}

export function getDisplayedGroupAdmission(
  group: ConversationAttributesType,
  displayedReviewId: string
): GroupAdmissionReview {
  const policy = getPolicy();
  const review = policy && getReview(group, policy);
  if (review?.id !== displayedReviewId) {
    throw new Error('Group membership changed before local approval');
  }
  return review;
}

// The caller holds the conversation queue through approval and stock acceptance.
export async function approveGroupAdmission(
  group: ConversationAttributesType,
  displayedReviewId: string
): Promise<void> {
  await writes.add(async () => {
    const policy = getPolicy();
    const review = getDisplayedGroupAdmission(group, displayedReviewId);
    if (!policy || !group.groupId || review.membership.kind !== 'full') {
      throw new Error('Full group membership required for local approval');
    }

    await itemStorage.putGroupAdmission({
      ...policy,
      groups: {
        ...policy.groups,
        [group.groupId]: {
          kind: 'admitted',
          approval: {
            id: review.id,
            revision: review.revision,
            joinedAtRevision: review.membership.joinedAtRevision,
            approvedAt: Date.now(),
          },
        },
      },
    });
  });
}

export function getGroupAdmissionEffectGuard(
  group: ConversationAttributesType
): (() => void) | undefined {
  if (!isGroupV2(group)) {
    return undefined;
  }
  const approval = getGroupAdmissionPermission(group);
  const approvalId = approval ? getGroupApprovalId(approval) : approval;
  return () => {
    const current = getGroupAdmissionPermission(group);
    if (current === undefined) {
      return;
    }
    if (
      current === false ||
      (current ? getGroupApprovalId(current) : current) !== approvalId
    ) {
      throw new GroupAdmissionSendError();
    }
  };
}

export function getGroupAdmissionPermissionForConversation(
  conversationId: string
): GroupApproval | false | undefined {
  if (!getPolicy()) {
    return undefined;
  }
  const conversation = window.ConversationController.get(conversationId);
  return getGroupAdmissionPermission(conversation?.attributes);
}

export function getGroupReceiptApprovalTime(
  group: ConversationAttributesType | undefined
): number | false | null | undefined {
  if (group?.groupVersion !== 2) {
    return undefined;
  }
  const approval = getGroupAdmissionPermission(group);
  return approval === false ? false : (approval?.approvedAt ?? null);
}

export function isGroupRepairHeld(
  groupId: string,
  recipient: ServiceIdString,
  timestamp: number,
  expectedDistributionId?: string
): boolean {
  const policy = getPolicy();
  if (policy == null) {
    return false;
  }
  const conversation = window.ConversationController.get(groupId);
  if (
    !conversation ||
    conversation.isBlocked() ||
    window.ConversationController.get(recipient)?.isBlocked() ||
    !conversation.hasMember(recipient) ||
    (expectedDistributionId != null &&
      conversation.get('senderKeyInfo')?.distributionId !==
        expectedDistributionId)
  ) {
    return true;
  }
  const approval = getApproval(conversation.attributes, policy);
  return approval == null || timestamp <= approval.approvedAt;
}

function getSavedGroupContext(proto: Proto.Content.Params) {
  const { content } = proto;
  return (
    content?.dataMessage?.groupV2 ??
    content?.editMessage?.dataMessage?.groupV2 ??
    content?.storyMessage?.group
  );
}

export function getSavedGroupId(
  proto: Proto.Content.Params
): string | undefined {
  const masterKey = getSavedGroupContext(proto)?.masterKey;
  if (masterKey?.length !== 32) {
    return undefined;
  }
  return Bytes.toBase64(deriveGroupID(deriveGroupSecretParams(masterKey)));
}

export function canReplaySavedGroupMessage({
  groupId: jobGroupId,
  proto,
  recipient,
  timestamp,
}: {
  groupId: string | undefined;
  proto: Proto.Content.Params;
  recipient: ServiceIdString;
  timestamp: number;
}): boolean {
  const policy = getPolicy();
  if (policy == null) {
    return true;
  }
  const context = getSavedGroupContext(proto);
  if (!context && !jobGroupId) {
    return true;
  }
  const groupId = getSavedGroupId(proto);
  if (!groupId || (jobGroupId && jobGroupId !== groupId)) {
    return false;
  }
  const conversation = window.ConversationController.get(groupId);
  if (
    conversation == null ||
    conversation.isBlocked() ||
    window.ConversationController.get(recipient)?.isBlocked() ||
    !conversation.hasMember(recipient)
  ) {
    return false;
  }
  if (proto.senderKeyDistributionMessage) {
    try {
      const distribution = SenderKeyDistributionMessage.deserialize(
        proto.senderKeyDistributionMessage
      );
      if (
        distribution.distributionId() !==
        conversation.get('senderKeyInfo')?.distributionId
      ) {
        return false;
      }
    } catch {
      return false;
    }
  }
  const approval = getApproval(conversation.attributes, policy);
  const revision = context?.revision;
  return (
    approval != null &&
    revision != null &&
    revision >= (approval.joinedAtRevision ?? approval.revision) &&
    revision <= approval.revision &&
    timestamp > approval.approvedAt
  );
}

export type GroupAdmissionUpdate = Readonly<{
  evidence: Array<GroupAdmissionEvidence>;
  persist: (
    finalGroup: ConversationAttributesType,
    pendingApprovalId?: string
  ) => Promise<void>;
  finish: () => void;
}>;

export async function beginGroupAdmissionUpdate(
  group: ConversationAttributesType
): Promise<GroupAdmissionUpdate | undefined> {
  const policy = getPolicy();
  const { groupId } = group;
  if (!policy || !groupId || !isGroupV2(group)) {
    return undefined;
  }

  const update = { policy, committed: false };
  const active = activeUpdates.get(groupId);
  if (active && isSamePolicy(active.policy, policy)) {
    throw new Error('Already processing a group admission decision');
  }
  activeUpdates.set(groupId, update);
  const finish = () => {
    if (activeUpdates.get(groupId) === update) {
      activeUpdates.delete(groupId);
    }
  };

  const evidence: Array<GroupAdmissionEvidence> = [];
  let previous: GroupAdmissionRecord | undefined;
  const write = async (
    getRecord: (current: GroupAdmissionPolicy) => GroupAdmissionRecord
  ) => {
    await writes.add(async () => {
      const current = getPolicy();
      if (itemStorage.user.getAci() !== policy.ownerAci) {
        throw new Error('Group admission account changed');
      }
      if (
        activeUpdates.get(groupId) !== update ||
        !isSamePolicy(current, policy)
      ) {
        // A setting change superseded this decision. Continue processing the
        // group state and evaluate effects against the current policy.
        return;
      }
      const record = getRecord(current);
      await itemStorage.putGroupAdmission({
        ...current,
        groups: { ...current.groups, [groupId]: record },
      });
    });
  };

  try {
    await write(current => {
      previous = current.groups?.[groupId];
      return {
        kind: 'updating',
        approval: previous?.kind === 'held' ? undefined : previous?.approval,
        review: previous?.kind === 'admitted' ? undefined : previous?.review,
      };
    });
  } catch (error) {
    finish();
    throw error;
  }

  return {
    evidence,
    async persist(finalGroup, pendingApprovalId) {
      if (finalGroup.groupId !== groupId) {
        throw new Error('Group admission update changed groups');
      }
      await write(current => {
        const now = Date.now();
        const finalJoin = getMemberJoin(finalGroup, policy.ownerAci);
        const previousReview =
          previous?.kind === 'admitted' ? undefined : previous?.review;
        const membership = getCurrentMembership(finalGroup, policy.ownerAci);
        const revision = finalGroup.revision;
        const [change] = evidence;
        if (
          pendingApprovalId &&
          previousReview?.id === pendingApprovalId &&
          previousReview.revision === group.revision &&
          previousReview.membership.kind === 'pending' &&
          isEqual(
            previousReview.membership,
            getCurrentMembership(group, policy.ownerAci)
          ) &&
          change?.kind === 'change' &&
          change.source === 'service-mutation' &&
          !change.incomplete &&
          change.promotedInvitee === previousReview.membership.serviceId &&
          revision === previousReview.revision + 1 &&
          change.revision === revision &&
          (finalJoin == null || finalJoin === revision) &&
          evidence
            .slice(1)
            .every(
              observation =>
                observation.kind === 'snapshot' &&
                observation.revision === revision &&
                observation.confirmedFullMember &&
                (observation.joinedAtRevision == null ||
                  observation.joinedAtRevision === revision)
            ) &&
          membership?.kind === 'full'
        ) {
          return {
            kind: 'admitted',
            approval: {
              id: previousReview.id,
              revision,
              joinedAtRevision: finalJoin,
              approvedAt: now,
            },
          };
        }

        const previousJoin = getMemberJoin(group, policy.ownerAci);
        const record = evaluateGroupAdmission({
          previous,
          previousRevision: group.revision,
          previousJoin,
          evidence,
          finalRevision: finalGroup.revision,
          finalJoin,
          // The choice may have changed since this update began.
          settings: current,
          getInviter(aci) {
            const inviter = getEligibleInviter(aci);
            return inviter?.aci === aci ? inviter : undefined;
          },
          now,
          newApprovalId: generateUuid(),
        });
        const previousApproval =
          previous?.kind === 'held' ? undefined : previous?.approval;
        const before = getCurrentMembership(group, policy.ownerAci);
        const previouslyVerified =
          (previousReview != null &&
            previousReview.revision === group.revision &&
            isEqual(previousReview.membership, before)) ||
          (previousApproval != null &&
            previousApproval.revision === group.revision &&
            before?.kind === 'full' &&
            previousApproval.joinedAtRevision === before.joinedAtRevision);
        if (
          record.kind === 'held' &&
          revision != null &&
          membership &&
          hasVerifiedCurrentMembership({
            previousRevision: group.revision,
            previouslyVerified,
            evidence,
            finalRevision: revision,
          })
        ) {
          return {
            kind: 'held',
            review: {
              id:
                previousReview?.revision === revision &&
                isEqual(previousReview.membership, membership)
                  ? previousReview.id
                  : generateUuid(),
              revision,
              membership,
            },
          };
        }
        return record;
      });
      update.committed = true;
    },
    finish,
  };
}
