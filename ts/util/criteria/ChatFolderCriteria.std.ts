// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { ConversationType } from '../../state/ducks/conversations.preload.ts';
import type {
  ChatFolderParams,
  ConversationPropsForChatFolder,
  GroupSizeRule,
} from '../../types/ChatFolder.std.ts';
import { isConversationMuted } from '../isConversationMuted.std.ts';
import { isConversationUnread } from '../isConversationUnread.std.ts';
import { isInSystemContacts } from '../isInSystemContacts.std.ts';
import { compareCriteriaItems } from './CollieCriteria.std.ts';
import type {
  CollieCriteriaSpec,
  Condition,
  CriteriaItem,
  SortSpec,
} from './CollieCriteria.std.ts';

export const DEFAULT_CHAT_SORT: SortSpec = {
  primary: 'default',
  direction: 'desc',
  pinnedFirst: true,
};

export type CriteriaChat = ConversationPropsForChatFolder &
  Partial<
    Pick<
      ConversationType,
      | 'isMe'
      | 'name'
      | 'systemGivenName'
      | 'systemFamilyName'
      | 'title'
      | 'unreadMentionsCount'
      | 'expireTimer'
      | 'shouldShowDraft'
      | 'draftTimestamp'
      | 'lastMessageReceivedAtMs'
      | 'timestamp'
    >
  > &
  Pick<ConversationType, 'isArchived' | 'activeAt' | 'isPinned'>;

export function toChatCriteriaItem(
  chat: CriteriaChat,
  resolveFolderMembership?: CriteriaItem['resolveFolderMembership']
): CriteriaItem {
  const count = chat.membersV2?.length ?? 0;
  let type: string = chat.type;
  if (chat.type === 'direct' && chat.isMe) {
    type = 'note_to_self';
  }
  return {
    id: chat.id,
    domain: 'chat',
    timestamp:
      (chat.shouldShowDraft
        ? chat.draftTimestamp
        : chat.lastMessageReceivedAtMs || chat.timestamp) ?? chat.activeAt,
    resolveFolderMembership,
    values: {
      'chat.type': type,
      'chat.title': chat.title,
      'chat.groupMemberCount':
        chat.type === 'group' && count > 0 ? count : undefined,
      'chat.isUnread':
        isConversationUnread(chat) || (chat.unreadMentionsCount ?? 0) > 0,
      'chat.hasUnreadMention': (chat.unreadMentionsCount ?? 0) > 0,
      'chat.isMuted': isConversationMuted(chat),
      'chat.isPinned': chat.isPinned ?? false,
      'chat.isInContacts': isInSystemContacts(chat),
      'chat.hasDisappearingTimer': (chat.expireTimer ?? 0) > 0,
    },
  };
}

type LegacyFolderFilters = Pick<
  ChatFolderParams,
  | 'showOnlyUnread'
  | 'showMutedChats'
  | 'includeAllIndividualChats'
  | 'includeAllGroupChats'
  | 'includedConversationIds'
  | 'excludedConversationIds'
>;

export type LegacyChatCriteria = Readonly<{
  spec: CollieCriteriaSpec;
  visibility: Pick<LegacyFolderFilters, 'showOnlyUnread' | 'showMutedChats'>;
  // A bounded group rule works locally regardless of the synced stock flag.
  stockIncludeAllGroups: boolean;
}>;

export function compileLegacyChatCriteria(
  folder: LegacyFolderFilters,
  rule: GroupSizeRule | null
): LegacyChatCriteria {
  const matchGroups: Array<CollieCriteriaSpec['matchGroups'][number]> = [];
  if (folder.includeAllIndividualChats) {
    matchGroups.push({
      id: 'legacy-direct',
      conditions: [
        {
          field: 'chat.type',
          op: 'is_any_of',
          value: ['direct', 'note_to_self'],
        },
      ],
    });
  }
  if (folder.includeAllGroupChats || rule != null) {
    const conditions: Array<Condition> = [
      { field: 'chat.type', op: 'is', value: 'group' },
    ];
    if (rule?.minMembers != null) {
      conditions.push({
        field: 'chat.groupMemberCount',
        op: 'gte',
        value: rule.minMembers,
      });
    }
    if (rule?.maxMembers != null) {
      conditions.push({
        field: 'chat.groupMemberCount',
        op: 'lte',
        value: rule.maxMembers,
      });
    }
    if (rule != null && conditions.length === 1) {
      conditions.push({ field: 'chat.groupMemberCount', op: 'gte', value: 1 });
    }
    matchGroups.push({ id: 'legacy-groups', conditions });
  }
  return {
    spec: {
      schemaVersion: 1,
      domain: 'chat',
      matchGroups,
      except: [],
      alwaysIncludeIds: folder.includedConversationIds,
      alwaysExcludeIds: folder.excludedConversationIds,
      sort: DEFAULT_CHAT_SORT,
    },
    visibility: {
      showOnlyUnread: folder.showOnlyUnread,
      showMutedChats: folder.showMutedChats,
    },
    stockIncludeAllGroups: folder.includeAllGroupChats,
  };
}

// The input is the canonical envelope returned by compileLegacyChatCriteria.
export function restoreLegacyChatCriteria(input: LegacyChatCriteria): {
  filters: LegacyFolderFilters;
  groupSizeRule: GroupSizeRule | null;
} {
  const { spec, visibility, stockIncludeAllGroups } = input;
  const group = spec.matchGroups.find(entry => entry.id === 'legacy-groups');
  const minimum = group?.conditions.find(
    condition => condition.op === 'gte'
  )?.value;
  const maximum = group?.conditions.find(
    condition => condition.op === 'lte'
  )?.value;
  return {
    filters: {
      ...visibility,
      includeAllIndividualChats: spec.matchGroups.some(
        entry => entry.id === 'legacy-direct'
      ),
      includeAllGroupChats: stockIncludeAllGroups,
      includedConversationIds: spec.alwaysIncludeIds,
      excludedConversationIds: spec.alwaysExcludeIds,
    },
    groupSizeRule:
      typeof minimum === 'number' || typeof maximum === 'number'
        ? {
            minMembers:
              typeof minimum === 'number' && minimum !== 1 ? minimum : null,
            maxMembers: typeof maximum === 'number' ? maximum : null,
          }
        : null,
  };
}

export function passesLegacyChatVisibility(
  folder: Pick<LegacyFolderFilters, 'showOnlyUnread' | 'showMutedChats'>,
  chat: CriteriaChat
): boolean {
  return (
    (!folder.showOnlyUnread || isConversationUnread(chat)) &&
    (folder.showMutedChats || !isConversationMuted(chat))
  );
}

export function withFolderExceptions(
  spec: CollieCriteriaSpec,
  folder: LegacyFolderFilters
): CollieCriteriaSpec {
  return {
    ...spec,
    alwaysIncludeIds: folder.includedConversationIds,
    alwaysExcludeIds: folder.excludedConversationIds,
  };
}

export function sortChatsByCriteria<T extends CriteriaChat>(
  chats: ReadonlyArray<T>,
  sort: SortSpec
): Array<T> {
  return chats
    .map(chat => ({ chat, item: toChatCriteriaItem(chat) }))
    .sort((left, right) => compareCriteriaItems(left.item, right.item, sort))
    .map(entry => entry.chat);
}

export function isUnreadOnlyCriteria(spec: CollieCriteriaSpec): boolean {
  return (
    spec.except.some(
      condition =>
        condition.field === 'chat.isUnread' && condition.op === 'is_false'
    ) ||
    (spec.matchGroups.length > 0 &&
      spec.matchGroups.every(group =>
        group.conditions.some(
          condition =>
            condition.op === 'is_true' &&
            (condition.field === 'chat.isUnread' ||
              condition.field === 'chat.hasUnreadMention')
        )
      ))
  );
}
