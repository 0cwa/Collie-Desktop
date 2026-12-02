// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import PQueue from 'p-queue';
import { isEqual } from 'lodash';
import { v4 as generateUuid } from 'uuid';
import { SenderKeyDistributionMessage } from '@signalapp/libsignal-client';
import * as Bytes from '../Bytes.std.ts';
import type { ConversationAttributesType } from '../model-types.std.ts';
import type { SignalService as Proto } from '../protobuf/index.std.ts';
import { itemStorage } from '../textsecure/Storage.preload.ts';
import type { AciString, ServiceIdString } from '../types/ServiceId.std.ts';
import { isGroupV2 } from './whatTypeOfConversation.dom.ts';
import { isInSystemContacts } from './isInSystemContacts.std.ts';
import { deriveGroupID, deriveGroupSecretParams } from './zkgroup.node.ts';
import {
  evaluateGroupAdmission,
  getGroupApprovalId,
  getKnownJoinRevision,
  hasVerifiedCurrentMembership,
  type GroupAdmissionDocument,
  type GroupAdmissionEvidence,
  type GroupAdmissionMembership,
  type GroupAdmissionRecord,
  type GroupAdmissionReview,
  type GroupApproval,
} from './groupAdmission.std.ts';
import { GroupAdmissionSendError } from '../textsecure/Errors.std.ts';

const writes = new PQueue({ concurrency: 1 });
const activeUpdates = new Map<
  string,
  { policy: GroupAdmissionDocument; committed: boolean }
>();

function getPolicy(): GroupAdmissionDocument | undefined {
  const policy = itemStorage.get('groupAdmission');
  if (
    policy?.mode === 'contacts' &&
    policy.ownerAci === itemStorage.user.getAci()
  ) {
    return policy;
  }
  return undefined;
}

export function isGroupAdmissionEnabled(): boolean {
  return getPolicy() != null;
}

function isSamePolicy(
  current: GroupAdmissionDocument | undefined,
  previous: GroupAdmissionDocument
): current is GroupAdmissionDocument {
  return (
    current != null &&
    current.ownerAci === previous.ownerAci &&
    current.generation === previous.generation
  );
}

export async function setGroupAdmissionEnabled(
  enabled: boolean
): Promise<boolean> {
  const ownerAci = itemStorage.user.getCheckedAci();
  return (
    (await writes.add(async () => {
      if (itemStorage.user.getAci() !== ownerAci) {
        throw new Error('Group admission account changed');
      }
      if (enabled === isGroupAdmissionEnabled()) {
        return false;
      }
      if (enabled) {
        await itemStorage.putGroupAdmission({
          generation: generateUuid(),
          groups: {},
          mode: 'contacts',
          ownerAci,
        });
      } else {
        await itemStorage.removeGroupAdmission();
      }
      return true;
    })) ?? false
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

function isUpdating(groupId: string, policy: GroupAdmissionDocument): boolean {
  const update = activeUpdates.get(groupId);
  return update?.committed === false && isSamePolicy(update.policy, policy);
}

function getMemberJoin(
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

function isCurrentFullMember(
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

function getApproval(
  group: ConversationAttributesType,
  policy: GroupAdmissionDocument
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

function getReview(
  group: ConversationAttributesType,
  policy: GroupAdmissionDocument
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

export function isGroupAdmissionHeld(
  group: ConversationAttributesType | undefined
): boolean {
  return getGroupAdmissionPermission(group) === false;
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
    getRecord: (current: GroupAdmissionDocument) => GroupAdmissionRecord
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
      await write(() => {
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
          isAddressBookContact(aci) {
            const contact = window.ConversationController.get(aci);
            return Boolean(
              contact &&
              contact.getServiceId() === aci &&
              !contact.isBlocked() &&
              !contact.get('removalStage') &&
              isInSystemContacts(contact.attributes)
            );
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
