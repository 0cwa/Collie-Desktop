// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createSelector } from 'reselect';
import type { StateType } from '../reducer.preload.ts';
import type { StateSelector } from '../types.std.ts';
import type { ChatFoldersState } from '../ducks/chatFolders.preload.ts';
import type { CurrentChatFolder } from '../../types/CurrentChatFolders.std.ts';
import { CurrentChatFolders } from '../../types/CurrentChatFolders.std.ts';
import { ChatFolderType } from '../../types/ChatFolder.std.ts';
import {
  createChatFolderView,
  DEFAULT_CATCH_ALL_TAB,
  getFolderCriteria,
  type SmartChatFolders,
} from '../../types/SmartChatFolders.std.ts';

function getChatFoldersState(state: StateType): ChatFoldersState {
  return state.chatFolders;
}

export const getCurrentChatFolders: StateSelector<CurrentChatFolders> =
  createSelector(getChatFoldersState, state => {
    return state.currentChatFolders;
  });

export const getCurrentChatFoldersCount: StateSelector<number> = createSelector(
  getCurrentChatFolders,
  currentChatFolders => {
    return CurrentChatFolders.size(currentChatFolders);
  }
);

export const getHasAnyCurrentCustomChatFolders: StateSelector<boolean> =
  createSelector(getCurrentChatFolders, currentChatFolders => {
    return currentChatFolders.hasAnyCurrentCustomChatFolders;
  });

export const getSmartChatFolders = (
  state: StateType
): SmartChatFolders | undefined => state.items.collieChatFolderRules;

export const getCatchAllTabConfig = createSelector(
  getSmartChatFolders,
  preferences => preferences?.catchAll ?? DEFAULT_CATCH_ALL_TAB
);

const getFolderConversations = createSelector(
  (state: StateType) => state.conversations.conversationLookup,
  lookup => Object.values(lookup)
);

export const getChatFolderView = createSelector(
  getCurrentChatFolders,
  getSmartChatFolders,
  getFolderConversations,
  createChatFolderView
);

export const getChatFolderMatcher = createSelector(
  getChatFolderView,
  view => view.match
);

export const getVisibleChatFolders = createSelector(
  getChatFolderView,
  view => view.visibleFolders
);

export const getRequestedChatFolderId = createSelector(
  getChatFoldersState,
  state => state.selectedChatFolderId
);

export const getSelectedChatFolder: StateSelector<CurrentChatFolder | null> =
  createSelector(
    getRequestedChatFolderId,
    getVisibleChatFolders,
    (id, folders) =>
      folders.find(folder => folder.id === id) ?? folders[0] ?? null
  );

export const getIsUncategorizedTabSelected = createSelector(
  getSelectedChatFolder,
  getCatchAllTabConfig,
  (folder, config) =>
    folder?.folderType === ChatFolderType.ALL && config.mode === 'uncategorized'
);

export const getStableSelectedConversationIdInChatFolder: StateSelector<
  string | null
> = createSelector(
  getChatFoldersState,
  getSelectedChatFolder,
  getIsUncategorizedTabSelected,
  (state, selected, isUncategorized) =>
    !isUncategorized &&
    (state.selectedChatFolderId == null ||
      state.selectedChatFolderId === selected?.id)
      ? state.stableSelectedConversationIdInChatFolder
      : null
);

export const getSelectedChatFolderSort = createSelector(
  getSmartChatFolders,
  getSelectedChatFolder,
  (preferences, folder) =>
    folder == null ? undefined : getFolderCriteria(preferences, folder.id)?.sort
);
