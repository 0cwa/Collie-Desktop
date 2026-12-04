// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { ReadonlyDeep } from 'type-fest';
import { v4 as generateUuid } from 'uuid';
import { throttle } from 'lodash';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';
import {
  ChatFolderParamsSchema,
  ChatFolderType,
  isSameChatFolderParams,
  type ChatFolder,
  type ChatFolderId,
  type ChatFolderParams,
  type GroupSizeRule,
} from '../../types/ChatFolder.std.ts';
import {
  getCurrentChatFolders,
  getSelectedChatFolder,
  getCatchAllTabConfig,
  getChatFolderMatcher,
  getVisibleChatFolders,
} from '../selectors/chatFolders.std.ts';
import { getFilterByUnread } from '../selectors/search.preload.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { runStorageServiceUploadJob } from '../../services/storage.preload.ts';
import { parseStrict } from '../../util/schemas.std.ts';
import { chatFolderCleanupService } from '../../services/expiring/chatFolderCleanupService.dom.ts';
import { drop } from '../../util/drop.std.ts';
import type { ShowToastActionType } from './toast.dom.ts';
import { showToast } from './toast.dom.ts';
import { ToastType } from '../../types/Toast.std.ts';
import type { CurrentChatFolder } from '../../types/CurrentChatFolders.std.ts';
import { CurrentChatFolders } from '../../types/CurrentChatFolders.std.ts';
import { getConversationLookup } from '../selectors/conversations.dom.ts';
import { getOwn } from '../../util/getOwn.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import type { AsyncStateThunk } from '../types.std.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { pruneDeletedChatFolderRules } from '../../services/chatFoldersLoader.dom.ts';
import {
  setGroupSizeRule,
  type CatchAllTabConfig,
} from '../../types/SmartChatFolders.std.ts';

import type { CollieCriteriaSpec } from '../../util/criteria/CollieCriteria.std.ts';

export type ChatFoldersState = ReadonlyDeep<{
  currentChatFolders: CurrentChatFolders;
  selectedChatFolderId: ChatFolderId | null;
  stableSelectedConversationIdInChatFolder: string | null;
}>;

const CHAT_FOLDER_RECORD_REPLACE_ALL =
  'chatFolders/CHAT_FOLDER_RECORD_REPLACE_ALL';
const CHAT_FOLDER_UPDATE_SELECTED_CHAT_FOLDER_ID =
  'chatFolders/UPDATE_SELECTED_CHAT_FOLDER_ID';
const CHAT_FOLDER_UPDATE_STABLE_SELECTED_CONVERSATION_ID_IN_CHAT_FOLDER =
  'chatFolders/CHAT_FOLDER_UPDATE_STABLE_SELECTED_CONVERSATION_ID_IN_CHAT_FOLDER';

export type ChatFolderRecordReplaceAll = ReadonlyDeep<{
  type: typeof CHAT_FOLDER_RECORD_REPLACE_ALL;
  payload: CurrentChatFolders;
}>;

export type ChatFolderUpdateSelectedChatFolderId = ReadonlyDeep<{
  type: typeof CHAT_FOLDER_UPDATE_SELECTED_CHAT_FOLDER_ID;
  payload: ChatFolderId | null;
}>;

export type ChatFolderUpdateStableConversationIdInChatFolder = ReadonlyDeep<{
  type: typeof CHAT_FOLDER_UPDATE_STABLE_SELECTED_CONVERSATION_ID_IN_CHAT_FOLDER;
  payload: string | null;
}>;

export type ChatFolderAction = ReadonlyDeep<
  | ChatFolderRecordReplaceAll
  | ChatFolderUpdateSelectedChatFolderId
  | ChatFolderUpdateStableConversationIdInChatFolder
>;

export function getEmptyState(): ChatFoldersState {
  return {
    currentChatFolders: CurrentChatFolders.createEmpty(),
    selectedChatFolderId: null,
    stableSelectedConversationIdInChatFolder: null,
  };
}

export function getInitialChatFoldersState(
  chatFolders: ReadonlyArray<CurrentChatFolder>
): ChatFoldersState {
  return toNextChatFoldersState(getEmptyState(), {
    currentChatFolders: CurrentChatFolders.fromArray(chatFolders),
  });
}

function replaceAllChatFolderRecords(
  currentChatFolders: CurrentChatFolders
): ChatFolderRecordReplaceAll {
  return {
    type: CHAT_FOLDER_RECORD_REPLACE_ALL,
    payload: currentChatFolders,
  };
}

function _refetchChatFolders(): AsyncStateThunk<ChatFolderRecordReplaceAll> {
  return async dispatch => {
    const chatFolders = await DataReader.getCurrentChatFolders();
    const currentChatFolders = CurrentChatFolders.fromArray(chatFolders);
    dispatch(replaceAllChatFolderRecords(currentChatFolders));
    await pruneDeletedChatFolderRules(chatFolders);
  };
}

// Note: 100ms is just the max amount of time before
// users start to perceive a delay
const refetchChatFolders = throttle(_refetchChatFolders, 100);

function createChatFolder(
  chatFolderParams: ChatFolderParams,
  showToastOnSuccess: boolean,
  groupSizeRule: GroupSizeRule | null = null,
  criteria?: CollieCriteriaSpec | null
): AsyncStateThunk<ShowToastActionType> {
  return async (dispatch, getState) => {
    const currentChatFolders = getCurrentChatFolders(getState());
    const size = CurrentChatFolders.size(currentChatFolders);

    const chatFolder: ChatFolder = {
      ...chatFolderParams,
      id: generateUuid() as ChatFolderId,
      position: size,
      deletedAtTimestampMs: 0,
      storageID: null,
      storageVersion: null,
      storageUnknownFields: null,
      storageNeedsSync: true,
    };

    await DataWriter.createChatFolder(chatFolder);
    if (groupSizeRule != null || criteria != null) {
      await updateLocalRule(chatFolder.id, groupSizeRule, criteria);
    }
    runStorageServiceUploadJob({ reason: 'createChatFolder' });
    void dispatch(_refetchChatFolders());

    if (showToastOnSuccess) {
      dispatch(
        showToast({
          toastType: ToastType.ChatFolderCreated,
          parameters: { chatFolderName: chatFolder.name },
        })
      );
    }
  };
}

function createAllChatsChatFolder(): AsyncStateThunk<ChatFolderRecordReplaceAll> {
  return async dispatch => {
    await DataWriter.createAllChatsChatFolder();
    runStorageServiceUploadJob({ reason: 'createAllChatsChatFolder' });
    void dispatch(_refetchChatFolders());
  };
}

function updateChatFolder(
  chatFolderId: ChatFolderId,
  chatFolderParams: ChatFolderParams,
  groupSizeRule?: GroupSizeRule | null,
  criteria?: CollieCriteriaSpec | null
): AsyncStateThunk {
  return async dispatch => {
    const prevChatFolder = await DataReader.getChatFolder(chatFolderId);
    if (
      prevChatFolder?.folderType !== ChatFolderType.CUSTOM ||
      prevChatFolder.deletedAtTimestampMs !== 0
    ) {
      return;
    }

    const params = parseStrict(ChatFolderParamsSchema, chatFolderParams);
    const needsSync = !isSameChatFolderParams(prevChatFolder, params);
    if (needsSync) {
      await DataWriter.updateChatFolder({
        ...prevChatFolder,
        ...params,
        storageNeedsSync: true,
      });
    }
    if (groupSizeRule !== undefined || criteria !== undefined) {
      await updateLocalRule(chatFolderId, groupSizeRule ?? null, criteria);
    }
    if (needsSync) {
      runStorageServiceUploadJob({ reason: 'updateChatFolder' });
      void dispatch(_refetchChatFolders());
    }
  };
}

async function updateLocalRule(
  id: ChatFolderId,
  rule: GroupSizeRule | null,
  criteria?: CollieCriteriaSpec | null
): Promise<void> {
  await itemStorage.updateChatFolderRules(async current => {
    const folder = await DataReader.getChatFolder(id);
    const currentFolder =
      folder?.folderType === ChatFolderType.CUSTOM &&
      folder.deletedAtTimestampMs === 0;
    return setGroupSizeRule(
      current,
      id,
      currentFolder ? rule : null,
      currentFolder ? criteria : null
    );
  });
}

function updateCatchAllTab(config: CatchAllTabConfig): AsyncStateThunk {
  return async dispatch => {
    await itemStorage.updateChatFolderRules(async current => {
      const firstUse =
        config.mode === 'uncategorized' && !current?.hasUsedUncategorized;
      if (firstUse) {
        const { order, currentAllChatFolder } = CurrentChatFolders.fromArray(
          await DataReader.getCurrentChatFolders()
        );
        if (
          currentAllChatFolder != null &&
          currentAllChatFolder.position === 0 &&
          order.length > 1 &&
          order[0] === currentAllChatFolder.id
        ) {
          await dispatch(
            updateChatFoldersPositions([
              ...order.slice(1),
              currentAllChatFolder.id,
            ])
          );
        }
      }
      return {
        ...current,
        catchAll: config,
        hasUsedUncategorized:
          firstUse || current?.hasUsedUncategorized === true,
      };
    });
  };
}

function deleteChatFolder(chatFolderId: ChatFolderId): AsyncStateThunk {
  return async dispatch => {
    await DataWriter.markChatFolderDeleted(chatFolderId, Date.now(), true);
    runStorageServiceUploadJob({ reason: 'deleteChatFolder' });
    void dispatch(_refetchChatFolders());
    drop(chatFolderCleanupService.trigger('redux: deleted chat folder'));
  };
}

function updateChatFoldersPositions(
  chatFolderIds: ReadonlyArray<ChatFolderId>
): AsyncStateThunk {
  return async dispatch => {
    const currentFolders = CurrentChatFolders.fromArray(
      await DataReader.getCurrentChatFolders()
    );
    const orderedIds = Array.from(
      new Set([...chatFolderIds, ...currentFolders.order])
    ).filter(id => CurrentChatFolders.has(currentFolders, id));
    if (orderedIds.every((id, index) => id === currentFolders.order[index])) {
      return;
    }
    const chatFolders = orderedIds.map((id, index) => ({
      ...CurrentChatFolders.expect(
        currentFolders,
        id,
        'updateChatFoldersPositions'
      ),
      position: index + 1,
    }));
    await DataWriter.updateChatFolderPositions(chatFolders);
    runStorageServiceUploadJob({ reason: 'updateChatFoldersPositions' });
    void dispatch(_refetchChatFolders());
  };
}

function updateSelectedChatFolderId(
  chatFolderId: ChatFolderId | null
): ChatFolderUpdateSelectedChatFolderId {
  return {
    type: CHAT_FOLDER_UPDATE_SELECTED_CHAT_FOLDER_ID,
    payload: chatFolderId,
  };
}

function updateStableSelectedConversationIdInChatFolder(
  conversationId: string | null
): ChatFolderUpdateStableConversationIdInChatFolder {
  return {
    type: CHAT_FOLDER_UPDATE_STABLE_SELECTED_CONVERSATION_ID_IN_CHAT_FOLDER,
    payload: conversationId,
  };
}

function updateChatFolderToggleChat(
  chatFolderId: ChatFolderId,
  conversationId: string,
  toggle: boolean,
  showToastOnSuccess: boolean
): AsyncStateThunk<ShowToastActionType> {
  return async (dispatch, getState) => {
    const currentChatFolders = getCurrentChatFolders(getState());
    const chatFolder = CurrentChatFolders.expect(
      currentChatFolders,
      chatFolderId,
      'updateChatFolderToggleChat'
    );

    await DataWriter.updateChatFolderToggleChat(
      chatFolderId,
      conversationId,
      toggle
    );
    runStorageServiceUploadJob({ reason: 'toggleChatFolderChat' });
    void dispatch(_refetchChatFolders());

    if (showToastOnSuccess) {
      dispatch(
        showToast({
          toastType: toggle
            ? ToastType.ChatFolderAddedChat
            : ToastType.ChatFolderRemovedChat,
          parameters: { chatFolderName: chatFolder.name },
        })
      );
    }
  };
}

function updateChatFolderStateOnTargetConversationChanged(
  conversationId: string | undefined
): AsyncStateThunk<
  | ChatFolderUpdateSelectedChatFolderId
  | ChatFolderUpdateStableConversationIdInChatFolder
> {
  return async (dispatch, getState) => {
    if (conversationId == null) {
      // Clear out the stable conversation id since it has been closed.
      dispatch(updateStableSelectedConversationIdInChatFolder(null));
      return;
    }

    const state = getState();
    const selectedChatFolder = getSelectedChatFolder(state);
    const match = getChatFolderMatcher(state);
    const uncategorizedMode =
      getCatchAllTabConfig(state).mode === 'uncategorized';
    const filterByUnread = getFilterByUnread(state);

    if (selectedChatFolder == null && !filterByUnread) {
      return;
    }

    const conversationLookup = getConversationLookup(state);
    const conversation = getOwn(conversationLookup, conversationId);
    strictAssert(conversation != null, 'Target conversation not found');

    const inSelectedFolder =
      selectedChatFolder == null || match(selectedChatFolder, conversation);

    if (inSelectedFolder) {
      // Make sure the targetted conversation doesn't disappear from the view
      // while its open (in case it gets marked read for example, or moved out
      // of the chat folder).
      if (
        !uncategorizedMode ||
        selectedChatFolder?.folderType !== ChatFolderType.ALL
      ) {
        dispatch(
          updateStableSelectedConversationIdInChatFolder(conversationId)
        );
      }
      return;
    }

    if (uncategorizedMode) {
      const folder = getVisibleChatFolders(state).find(candidate =>
        match(candidate, conversation)
      );
      if (folder != null) {
        dispatch(updateSelectedChatFolderId(folder.id));
        if (folder.folderType !== ChatFolderType.ALL) {
          dispatch(
            updateStableSelectedConversationIdInChatFolder(conversationId)
          );
        }
      }
      return;
    }

    const currentChatFolders = getCurrentChatFolders(state);
    const { currentAllChatFolder } = currentChatFolders;

    dispatch(updateSelectedChatFolderId(currentAllChatFolder?.id ?? null));
    dispatch(updateStableSelectedConversationIdInChatFolder(conversationId));
  };
}

export const actions = {
  refetchChatFolders,
  createChatFolder,
  createAllChatsChatFolder,
  updateChatFolder,
  updateCatchAllTab,
  deleteChatFolder,
  updateChatFoldersPositions,
  updateSelectedChatFolderId,
  updateChatFolderToggleChat,
  updateChatFolderStateOnTargetConversationChanged,
};

export const useChatFolderActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

function getDefaultSelectedChatFolderId(
  currentChatFolders: CurrentChatFolders
): ChatFolderId | null {
  // Default to the first chat folder in the list rather than "All chats"
  return CurrentChatFolders.at(currentChatFolders, 0)?.id ?? null;
}

function toNextChatFoldersState(
  prevState: ChatFoldersState,
  changes: Partial<ChatFoldersState>
): ChatFoldersState {
  const nextState = { ...prevState, ...changes };

  // Ensure that the `selectedChatFolderId` is not referencing a chat folder
  // that is no longer current
  if (nextState.selectedChatFolderId != null) {
    const isSelectedChatFolderIdCurrent = CurrentChatFolders.has(
      nextState.currentChatFolders,
      nextState.selectedChatFolderId
    );

    if (!isSelectedChatFolderIdCurrent) {
      nextState.selectedChatFolderId = null;
    }
  }

  // Ensure `selectedChatFolderId` is set if `currentChatFolders` isnt empty
  // Components should still handle if `selectedChatFolderId` is `null` though
  // But some of them could assume they should render "All chats"
  nextState.selectedChatFolderId ??= getDefaultSelectedChatFolderId(
    nextState.currentChatFolders
  );

  // Ensure `stableSelectedConversationIdInChatFolder`
  // is reset if `selectedChatFolderId` is null or has been changed
  if (
    nextState.selectedChatFolderId == null ||
    nextState.selectedChatFolderId !== prevState.selectedChatFolderId
  ) {
    nextState.stableSelectedConversationIdInChatFolder = null;
  }

  return nextState;
}

export function reducer(
  state: ChatFoldersState = getEmptyState(),
  action: ChatFolderAction
): ChatFoldersState {
  switch (action.type) {
    case CHAT_FOLDER_RECORD_REPLACE_ALL:
      return toNextChatFoldersState(state, {
        currentChatFolders: action.payload,
      });
    case CHAT_FOLDER_UPDATE_SELECTED_CHAT_FOLDER_ID:
      return toNextChatFoldersState(state, {
        selectedChatFolderId: action.payload,
      });
    case CHAT_FOLDER_UPDATE_STABLE_SELECTED_CONVERSATION_ID_IN_CHAT_FOLDER:
      return toNextChatFoldersState(state, {
        stableSelectedConversationIdInChatFolder: action.payload,
      });
    default:
      return state;
  }
}
