// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AciString } from '../types/ServiceId.std.ts';
import type { StorageAccessType } from '../types/StorageKeys.std.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import { isGroupV2 } from './whatTypeOfConversation.dom.ts';

export type GroupHubs = StorageAccessType['groupHubs'];
export type JoinedGroupV2 = ConversationType & { groupId: string };

export function getGroupHubsForAci(
  groupHubs: GroupHubs | undefined,
  ourAci: AciString | undefined
): Readonly<Record<string, ReadonlyArray<string>>> {
  if (!ourAci || groupHubs?.ownerAci !== ourAci) {
    return {};
  }
  return groupHubs.byGroupId;
}

export function updateGroupHubSelection(
  groupHubs: GroupHubs | undefined,
  ourAci: AciString | undefined,
  groupId: string,
  selectedGroupIds: ReadonlyArray<string>,
  joinedGroupIds: ReadonlySet<string>
): GroupHubs | undefined {
  if (!ourAci || !joinedGroupIds.has(groupId)) {
    return undefined;
  }

  const byGroupId = getGroupHubsForAci(groupHubs, ourAci);
  const unresolvedIds = (byGroupId[groupId] ?? []).filter(
    id => !joinedGroupIds.has(id)
  );
  const resolvedIds = selectedGroupIds.filter(
    id => id !== groupId && joinedGroupIds.has(id)
  );

  return {
    ownerAci: ourAci,
    byGroupId: {
      ...byGroupId,
      [groupId]: [...new Set([...unresolvedIds, ...resolvedIds])],
    },
  };
}

export function isJoinedGroupV2(
  conversation: ConversationType
): conversation is JoinedGroupV2 {
  return (
    conversation.type === 'group' &&
    conversation.groupId != null &&
    isGroupV2(conversation) &&
    !conversation.isMe &&
    !conversation.left &&
    !conversation.terminated &&
    !conversation.areWePending &&
    !conversation.areWePendingApproval &&
    !conversation.removalStage
  );
}

export function getResolvedGroupHubMembers(
  groupIds: ReadonlyArray<string>,
  conversationsByGroupId: ReadonlyMap<string, JoinedGroupV2>,
  ownerGroupId: string
): Array<JoinedGroupV2> {
  return groupIds.flatMap(groupId => {
    const conversation = conversationsByGroupId.get(groupId);
    if (!conversation || groupId === ownerGroupId) {
      return [];
    }
    return [conversation];
  });
}
