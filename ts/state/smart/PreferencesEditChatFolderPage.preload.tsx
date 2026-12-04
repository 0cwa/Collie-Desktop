// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, type JSX } from 'react';
import { useSelector } from 'react-redux';
import type { PreferencesEditChatFolderPageProps } from '../../components/preferences/chatFolders/PreferencesEditChatFoldersPage.dom.tsx';
import { PreferencesEditChatFolderPage } from '../../components/preferences/chatFolders/PreferencesEditChatFoldersPage.dom.tsx';
import { getIntl, getTheme } from '../selectors/user.std.ts';
import type { ChatFolderParams } from '../../types/ChatFolder.std.ts';
import {
  CHAT_FOLDER_DEFAULTS,
  ChatFolderType,
} from '../../types/ChatFolder.std.ts';
import {
  getAllComposableConversations,
  getAllConversations,
  getConversationSelector,
} from '../selectors/conversations.dom.ts';
import { getPreferredBadgeSelector } from '../selectors/badges.preload.ts';
import { useChatFolderActions } from '../ducks/chatFolders.preload.ts';
import {
  getCatchAllTabConfig,
  getChatFolderView,
  getCurrentChatFolders,
  getSmartChatFolders,
} from '../selectors/chatFolders.std.ts';
import { useNavActions } from '../ducks/nav.std.ts';
import { NavTab, SettingsPage, type Location } from '../../types/Nav.std.ts';
import { CurrentChatFolders } from '../../types/CurrentChatFolders.std.ts';
import {
  getFolderCriteria,
  getGroupSizeRule,
} from '../../types/SmartChatFolders.std.ts';
import { PreferencesCatchAllTabPage } from '../../components/preferences/chatFolders/PreferencesCatchAllTabPage.dom.tsx';

export type SmartPreferencesEditChatFolderPageProps = Readonly<{
  previousLocation: Location | null;
  existingChatFolderId: PreferencesEditChatFolderPageProps['existingChatFolderId'];
  initChatFolderParams: ChatFolderParams | null;
  settingsPaneRef: PreferencesEditChatFolderPageProps['settingsPaneRef'];
}>;

export function SmartPreferencesEditChatFolderPage(
  props: SmartPreferencesEditChatFolderPageProps
): JSX.Element | null {
  const { existingChatFolderId, initChatFolderParams } = props;

  const i18n = useSelector(getIntl);
  const theme = useSelector(getTheme);
  const conversations = useSelector(getAllComposableConversations);
  const inboxConversations = useSelector(getAllConversations);
  const conversationSelector = useSelector(getConversationSelector);
  const preferredBadgeSelector = useSelector(getPreferredBadgeSelector);
  const currentChatFolders = useSelector(getCurrentChatFolders);
  const preferences = useSelector(getSmartChatFolders);
  const view = useSelector(getChatFolderView);
  const catchAll = useSelector(getCatchAllTabConfig);
  const {
    createChatFolder,
    updateChatFolder,
    deleteChatFolder,
    updateCatchAllTab,
  } = useChatFolderActions();
  const { changeLocation } = useNavActions();

  const currentFolder =
    existingChatFolderId == null
      ? null
      : CurrentChatFolders.get(currentChatFolders, existingChatFolderId);
  const back = useCallback(() => {
    void changeLocation(
      props.previousLocation ?? {
        tab: NavTab.Settings,
        details: { page: SettingsPage.ChatFolders, previousLocation: null },
      }
    );
  }, [changeLocation, props.previousLocation]);
  const missing = existingChatFolderId != null && currentFolder == null;
  useEffect(() => {
    if (missing) {
      back();
    }
  }, [back, missing]);
  if (missing) {
    return null;
  }
  if (currentFolder?.folderType === ChatFolderType.ALL) {
    return (
      <PreferencesCatchAllTabPage
        i18n={i18n}
        config={catchAll}
        settingsPaneRef={props.settingsPaneRef}
        onSave={updateCatchAllTab}
        onBack={back}
      />
    );
  }

  return (
    <PreferencesEditChatFolderPage
      i18n={i18n}
      previousLocation={props.previousLocation}
      existingChatFolderId={props.existingChatFolderId}
      initChatFolderParams={
        currentFolder ?? initChatFolderParams ?? CHAT_FOLDER_DEFAULTS
      }
      initGroupSizeRule={
        currentFolder == null
          ? null
          : getGroupSizeRule(preferences, currentFolder.id)
      }
      initCriteria={
        currentFolder == null
          ? null
          : getFolderCriteria(preferences, currentFolder.id)
      }
      criteriaChoices={{
        'chat.inFolder': CurrentChatFolders.toSortedArray(currentChatFolders)
          .filter(
            folder =>
              folder.folderType === ChatFolderType.CUSTOM &&
              folder.id !== existingChatFolderId
          )
          .map(folder => ({ id: folder.id, label: folder.name })),
      }}
      toCriteriaItem={chat => view.criteriaItem(chat, existingChatFolderId)}
      inboxConversations={inboxConversations}
      changeLocation={changeLocation}
      conversations={conversations}
      preferredBadgeSelector={preferredBadgeSelector}
      theme={theme}
      settingsPaneRef={props.settingsPaneRef}
      conversationSelector={conversationSelector}
      onCreateChatFolder={createChatFolder}
      onUpdateChatFolder={updateChatFolder}
      onDeleteChatFolder={deleteChatFolder}
    />
  );
}
