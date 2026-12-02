// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import PQueue from 'p-queue';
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
  getKnownJoinRevision,
  type GroupAdmissionDocument,
  type GroupAdmissionEvidence,
  type GroupAdmissionRecord,
  type GroupApproval,
} from './groupAdmission.std.ts';

const writes = new PQueue({ concurrency: 1 });
const activeUpdates = new Map<string, { committed: boolean }>();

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

function getApproval(
  group: ConversationAttributesType,
  policy: GroupAdmissionDocument
): GroupApproval | undefined {
  const { groupId } = group;
  if (groupId == null || activeUpdates.get(groupId)?.committed === false) {
    return undefined;
  }
  const record = policy.groups?.[groupId];
  const join = getMemberJoin(group, policy.ownerAci);
  if (
    record?.kind === 'admitted' &&
    join != null &&
    record.approval.joinedAtRevision === join &&
    record.approval.revision === group.revision
  ) {
    return record.approval;
  }
  return undefined;
}

export function isGroupAdmissionHeld(
  group: ConversationAttributesType
): boolean {
  if (group.groupVersion !== 2) {
    return false;
  }
  const policy = getPolicy();
  return (
    policy != null && isGroupV2(group) && getApproval(group, policy) == null
  );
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
  const content = proto.content;
  const context =
    content?.dataMessage?.groupV2 ??
    content?.editMessage?.dataMessage?.groupV2 ??
    content?.storyMessage?.group;
  if (!context && !jobGroupId) {
    return true;
  }
  const masterKey = context?.masterKey;
  if (masterKey?.length !== 32) {
    return false;
  }
  const groupId = Bytes.toBase64(
    deriveGroupID(deriveGroupSecretParams(masterKey))
  );
  if (jobGroupId && jobGroupId !== groupId) {
    return false;
  }
  const conversation = window.ConversationController.get(groupId);
  if (
    conversation == null ||
    conversation.isBlocked() ||
    !conversation.hasMember(recipient)
  ) {
    return false;
  }
  const approval = getApproval(conversation.attributes, policy);
  const revision = context?.revision;
  return (
    approval != null &&
    revision != null &&
    revision >= approval.joinedAtRevision &&
    revision <= approval.revision &&
    timestamp > approval.approvedAt
  );
}

export type GroupAdmissionUpdate = Readonly<{
  evidence: Array<GroupAdmissionEvidence>;
  persist: (finalGroup: ConversationAttributesType) => Promise<void>;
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

  const update = { committed: false };
  if (activeUpdates.has(groupId)) {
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
      if (
        activeUpdates.get(groupId) !== update ||
        current?.ownerAci !== policy.ownerAci
      ) {
        throw new Error('Group admission account or update changed');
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
      };
    });
  } catch (error) {
    finish();
    throw error;
  }

  return {
    evidence,
    async persist(finalGroup) {
      if (finalGroup.groupId !== groupId) {
        throw new Error('Group admission update changed groups');
      }
      await write(() =>
        evaluateGroupAdmission({
          previous,
          previousRevision: group.revision,
          previousJoin: getMemberJoin(group, policy.ownerAci),
          evidence,
          finalRevision: finalGroup.revision,
          finalJoin: getMemberJoin(finalGroup, policy.ownerAci),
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
          now: Date.now(),
        })
      );
      update.committed = true;
    },
    finish,
  };
}
