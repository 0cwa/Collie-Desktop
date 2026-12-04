// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { getOwn } from '../util/getOwn.std.ts';
import {
  ChatFolderType,
  isConversationInChatFolder,
  type ChatFolder,
  type ChatFolderId,
  type ChatFolderParams,
  type GroupSizeRule,
} from './ChatFolder.std.ts';
import {
  CurrentChatFolders,
  type CurrentChatFolder,
} from './CurrentChatFolders.std.ts';
import {
  compileLegacyChatCriteria,
  isUnreadOnlyCriteria,
  passesLegacyChatVisibility,
  toChatCriteriaItem,
  withFolderExceptions,
  type CriteriaChat,
} from '../util/criteria/ChatFolderCriteria.std.ts';
import {
  matchesCriteria,
  isValidCriteriaSpec,
  type CollieCriteriaSpec,
  type CriteriaItem,
} from '../util/criteria/CollieCriteria.std.ts';

export type CatchAllTabConfig = Readonly<{
  mode: 'all' | 'uncategorized';
  customName: string;
  hideWhenEmpty: boolean;
}>;

export type SmartChatFolders = Readonly<{
  rules?: Readonly<
    Record<
      string,
      Readonly<{
        groupSizeRule?: GroupSizeRule;
        criteria?: CollieCriteriaSpec;
      }>
    >
  >;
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

type InboxChat = CriteriaChat;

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

export function getFolderCriteria(
  preferences: SmartChatFolders | undefined,
  id: ChatFolderId
): CollieCriteriaSpec | null {
  const criteria = getOwn(preferences?.rules ?? {}, id)?.criteria;
  return criteria?.domain === 'chat' && isValidCriteriaSpec(criteria)
    ? criteria
    : null;
}

export function setGroupSizeRule(
  preferences: SmartChatFolders | undefined,
  id: ChatFolderId,
  rule: GroupSizeRule | null,
  criteria?: CollieCriteriaSpec | null
): SmartChatFolders | undefined {
  const rules = { ...preferences?.rules };
  const entry = rules[id];
  const nextCriteria =
    criteria === undefined ? entry?.criteria : (criteria ?? undefined);
  if (rule != null || nextCriteria != null) {
    rules[id] = {
      ...entry,
      groupSizeRule: rule ?? undefined,
      // Standard exceptions still belong to the stock folder record.
      criteria:
        nextCriteria == null
          ? undefined
          : {
              ...nextCriteria,
              alwaysIncludeIds: [],
              alwaysExcludeIds: [],
            },
    };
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
  matchMembership: ChatFolderMatcher;
  criteriaItem: (
    chat: InboxChat,
    folderId: ChatFolderId | null
  ) => CriteriaItem;
  visibleFolders: ReadonlyArray<CurrentChatFolder>;
  uncategorizedCount: number;
}> {
  const currentFolders = CurrentChatFolders.toSortedArray(folders);
  const catchAll = preferences?.catchAll ?? DEFAULT_CATCH_ALL_TAB;
  const customFolders = currentFolders.filter(
    folder => folder.folderType === ChatFolderType.CUSTOM
  );
  const advanced = new Map(
    customFolders.map(folder => [
      folder.id,
      getFolderCriteria(preferences, folder.id),
    ])
  );
  const compiled = new Map(
    customFolders.map(folder => [
      folder.id,
      withFolderExceptions(
        advanced.get(folder.id) ??
          compileLegacyChatCriteria(
            folder,
            getGroupSizeRule(preferences, folder.id)
          ).spec,
        folder
      ),
    ])
  );
  const usesSmartRules = (folder: ChatFolder): boolean =>
    folder.folderType === ChatFolderType.CUSTOM &&
    (advanced.get(folder.id) != null ||
      getGroupSizeRule(preferences, folder.id) != null ||
      catchAll.mode === 'uncategorized');

  function criteriaItem(
    conversation: InboxChat,
    path: ReadonlySet<ChatFolderId>,
    onUnavailable?: () => void
  ): CriteriaItem {
    return toChatCriteriaItem(conversation, ids => {
      const requested =
        ids ??
        customFolders
          .filter(folder => !path.has(folder.id))
          .map(folder => folder.id);
      const membership: Array<string> = [];
      for (const id of requested) {
        const folder = CurrentChatFolders.get(folders, id as ChatFolderId);
        if (
          folder?.folderType !== ChatFolderType.CUSTOM ||
          path.has(folder.id)
        ) {
          onUnavailable?.();
          return undefined;
        }
        let unavailable = false;
        const included = evaluateMembership(folder, conversation, path, () => {
          unavailable = true;
        });
        if (unavailable) {
          onUnavailable?.();
          return undefined;
        }
        if (
          included &&
          isInboxChat(conversation) &&
          passesLegacyChatVisibility(folder, conversation)
        ) {
          membership.push(id);
        }
      }
      return membership;
    });
  }

  function evaluateMembership(
    folder: ChatFolder,
    conversation: InboxChat,
    path: ReadonlySet<ChatFolderId>,
    onUnavailable?: () => void
  ): boolean {
    const spec = compiled.get(folder.id);
    return (
      spec == null ||
      matchesCriteria(
        criteriaItem(
          conversation,
          new Set([...path, folder.id]),
          onUnavailable
        ),
        spec
      )
    );
  }

  const matchMembership: ChatFolderMatcher = (folder, conversation) => {
    let unavailable = false;
    const matched = evaluateMembership(folder, conversation, new Set(), () => {
      unavailable = true;
    });
    return matched && !unavailable;
  };

  const matchCustom: ChatFolderMatcher = (folder, conversation) => {
    if (!usesSmartRules(folder)) {
      return isConversationInChatFolder(folder, conversation);
    }
    return (
      isInboxChat(conversation) &&
      matchMembership(folder, conversation) &&
      passesLegacyChatVisibility(folder, conversation)
    );
  };

  function createPreviewItem(
    conversation: InboxChat,
    folderId: ChatFolderId | null
  ): CriteriaItem {
    return criteriaItem(
      conversation,
      new Set(folderId == null ? [] : [folderId])
    );
  }

  if (catchAll.mode === 'all') {
    return {
      match: matchCustom,
      matchMembership,
      criteriaItem: createPreviewItem,
      visibleFolders: currentFolders,
      uncategorizedCount: 0,
    };
  }

  const categories = customFolders.filter(folder => {
    const criteria = advanced.get(folder.id);
    return (
      !folder.showOnlyUnread &&
      (criteria == null || !isUnreadOnlyCriteria(criteria))
    );
  });
  const isUncategorized = (conversation: InboxChat): boolean =>
    isInboxChat(conversation) &&
    !categories.some(folder => matchCustom(folder, conversation));
  const uncategorizedCount = conversations.filter(isUncategorized).length;
  return {
    match: (folder, conversation) =>
      folder.folderType === ChatFolderType.ALL
        ? isUncategorized(conversation)
        : matchCustom(folder, conversation),
    matchMembership,
    criteriaItem: createPreviewItem,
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
  const { spec, visibility } = compileLegacyChatCriteria(params, rule);
  let direct = 0;
  let groups = 0;
  for (const conversation of conversations) {
    if (
      isInboxChat(conversation) &&
      matchesCriteria(toChatCriteriaItem(conversation), spec) &&
      passesLegacyChatVisibility(visibility, conversation)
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
