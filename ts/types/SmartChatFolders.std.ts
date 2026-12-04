// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import { getOwn } from '../util/getOwn.std.ts';
import {
  ChatFolderType,
  isConversationInChatFolder,
  type ChatFolder,
  type ChatFolderId,
  type ChatFolderParams,
  type ConversationPropsForChatFolder,
  type GroupSizeRule,
} from './ChatFolder.std.ts';
import {
  CurrentChatFolders,
  type CurrentChatFolder,
} from './CurrentChatFolders.std.ts';

export type CatchAllTabConfig = Readonly<{
  mode: 'all' | 'uncategorized';
  customName: string;
  hideWhenEmpty: boolean;
}>;

export type SmartChatFolders = Readonly<{
  rules?: Readonly<Record<string, Readonly<{ groupSizeRule: GroupSizeRule }>>>;
  catchAll?: CatchAllTabConfig;
  hasUsedUncategorized?: boolean;
}>;

export const DEFAULT_CATCH_ALL_TAB: CatchAllTabConfig = {
  mode: 'all',
  customName: '',
  hideWhenEmpty: true,
};

export function parseGroupSizeRule(
  minimum: string,
  maximum: string
): GroupSizeRule | null | undefined {
  const minMembers = minimum === '' ? null : Number(minimum);
  const maxMembers = maximum === '' ? null : Number(maximum);
  if (
    (minMembers != null &&
      (!/^\d+$/.test(minimum) ||
        !Number.isSafeInteger(minMembers) ||
        minMembers < 2)) ||
    (maxMembers != null &&
      (!/^\d+$/.test(maximum) ||
        !Number.isSafeInteger(maxMembers) ||
        maxMembers < 2)) ||
    (minMembers != null && maxMembers != null && minMembers > maxMembers)
  ) {
    return undefined;
  }
  return minMembers == null && maxMembers == null
    ? null
    : { minMembers, maxMembers };
}

type InboxChat = ConversationPropsForChatFolder &
  Pick<ConversationType, 'isArchived' | 'activeAt' | 'isPinned'>;

export type ChatFolderMatcher = (
  folder: ChatFolder,
  conversation: InboxChat
) => boolean;

export function isInboxChat(conversation: InboxChat): boolean {
  return (
    !conversation.isArchived &&
    Boolean(conversation.activeAt || conversation.isPinned)
  );
}

export function getGroupSizeRule(
  preferences: SmartChatFolders | undefined,
  id: ChatFolderId
): GroupSizeRule | null {
  if (preferences?.rules == null) {
    return null;
  }
  return getOwn(preferences.rules, id)?.groupSizeRule ?? null;
}

export function setGroupSizeRule(
  preferences: SmartChatFolders | undefined,
  id: ChatFolderId,
  rule: GroupSizeRule | null
): SmartChatFolders | undefined {
  const rules = { ...preferences?.rules };
  if (rule != null) {
    rules[id] = { ...rules[id], groupSizeRule: rule };
  } else if (Object.hasOwn(rules, id)) {
    delete rules[id];
  } else {
    return preferences;
  }
  return { ...preferences, rules };
}

export function pruneSmartChatFolderRules(
  preferences: SmartChatFolders | undefined,
  folders: ReadonlyArray<CurrentChatFolder>
): SmartChatFolders | undefined {
  if (preferences?.rules == null) {
    return preferences;
  }
  const currentIds = new Set<string>(
    folders
      .filter(folder => folder.folderType === ChatFolderType.CUSTOM)
      .map(folder => folder.id)
  );
  const entries = Object.entries(preferences.rules);
  const kept = entries.filter(([id]) => currentIds.has(id));
  return kept.length === entries.length
    ? preferences
    : { ...preferences, rules: Object.fromEntries(kept) };
}

export function createChatFolderView(
  folders: CurrentChatFolders,
  preferences: SmartChatFolders | undefined,
  conversations: ReadonlyArray<InboxChat>
): Readonly<{
  match: ChatFolderMatcher;
  visibleFolders: ReadonlyArray<CurrentChatFolder>;
  uncategorizedCount: number;
}> {
  const currentFolders = CurrentChatFolders.toSortedArray(folders);
  const catchAll = preferences?.catchAll ?? DEFAULT_CATCH_ALL_TAB;
  const matchCustom: ChatFolderMatcher = (folder, conversation) => {
    const groupSizeRule = getGroupSizeRule(preferences, folder.id);
    const usesSmartRules =
      folder.folderType === ChatFolderType.CUSTOM &&
      (groupSizeRule != null || catchAll.mode === 'uncategorized');
    if (usesSmartRules && !isInboxChat(conversation)) {
      return false;
    }
    return isConversationInChatFolder(folder, conversation, {
      groupSizeRule,
      useActiveMuteStatus: usesSmartRules,
    });
  };
  if (catchAll.mode === 'all') {
    return {
      match: matchCustom,
      visibleFolders: currentFolders,
      uncategorizedCount: 0,
    };
  }

  const categories = currentFolders.filter(
    folder =>
      folder.folderType === ChatFolderType.CUSTOM && !folder.showOnlyUnread
  );
  const isUncategorized = (conversation: InboxChat): boolean =>
    isInboxChat(conversation) &&
    !categories.some(folder => matchCustom(folder, conversation));
  const uncategorizedCount = conversations.filter(isUncategorized).length;
  return {
    match: (folder, conversation) =>
      folder.folderType === ChatFolderType.ALL
        ? isUncategorized(conversation)
        : matchCustom(folder, conversation),
    visibleFolders:
      catchAll.hideWhenEmpty && uncategorizedCount === 0
        ? currentFolders.filter(
            folder => folder.folderType !== ChatFolderType.ALL
          )
        : currentFolders,
    uncategorizedCount,
  };
}

export function countChatFolderMatches(
  params: ChatFolderParams,
  rule: GroupSizeRule | null,
  conversations: ReadonlyArray<InboxChat>
): { direct: number; groups: number } {
  let direct = 0;
  let groups = 0;
  for (const conversation of conversations) {
    if (
      isInboxChat(conversation) &&
      isConversationInChatFolder(params, conversation, {
        groupSizeRule: rule,
        useActiveMuteStatus: true,
      })
    ) {
      if (conversation.type === 'direct') {
        direct += 1;
      } else {
        groups += 1;
      }
    }
  }
  return { direct, groups };
}
