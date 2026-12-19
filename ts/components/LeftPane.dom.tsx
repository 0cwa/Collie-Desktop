// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  Fragment,
  type JSX,
  useEffectEvent,
} from 'react';
import classNames from 'classnames';

import type { ToFindType } from './leftPane/LeftPaneHelper.dom.tsx';
import { FindDirection } from './leftPane/LeftPaneHelper.dom.tsx';
import type { LeftPaneInboxPropsType } from './leftPane/LeftPaneInboxHelper.dom.tsx';
import { LeftPaneInboxHelper } from './leftPane/LeftPaneInboxHelper.dom.tsx';
import type { LeftPaneSearchPropsType } from './leftPane/LeftPaneSearchHelper.dom.tsx';
import { LeftPaneSearchHelper } from './leftPane/LeftPaneSearchHelper.dom.tsx';
import type { LeftPaneArchivePropsType } from './leftPane/LeftPaneArchiveHelper.dom.tsx';
import { LeftPaneArchiveHelper } from './leftPane/LeftPaneArchiveHelper.dom.tsx';
import type { LeftPaneComposePropsType } from './leftPane/LeftPaneComposeHelper.dom.tsx';
import { LeftPaneComposeHelper } from './leftPane/LeftPaneComposeHelper.dom.tsx';
import type { LeftPaneFindByUsernamePropsType } from './leftPane/LeftPaneFindByUsernameHelper.dom.tsx';
import { LeftPaneFindByUsernameHelper } from './leftPane/LeftPaneFindByUsernameHelper.dom.tsx';
import type { LeftPaneFindByPhoneNumberPropsType } from './leftPane/LeftPaneFindByPhoneNumberHelper.dom.tsx';
import { LeftPaneFindByPhoneNumberHelper } from './leftPane/LeftPaneFindByPhoneNumberHelper.dom.tsx';
import type { LeftPaneChooseGroupMembersPropsType } from './leftPane/LeftPaneChooseGroupMembersHelper.dom.tsx';
import { LeftPaneChooseGroupMembersHelper } from './leftPane/LeftPaneChooseGroupMembersHelper.dom.tsx';
import type { LeftPaneSetGroupMetadataPropsType } from './leftPane/LeftPaneSetGroupMetadataHelper.dom.tsx';
import { LeftPaneSetGroupMetadataHelper } from './leftPane/LeftPaneSetGroupMetadataHelper.dom.tsx';

import { LeftPaneMode } from '../types/leftPane.std.ts';
import type { LocalizerType, ThemeType } from '../types/Util.std.ts';
import type { PreferredBadgeSelectorType } from '../state/selectors/badges.preload.ts';
import { usePreviousDeprecated } from '../hooks/usePrevious.std.ts';
import { missingCaseError } from '../util/missingCaseError.std.ts';
import type { DurationInSeconds } from '../util/durations/index.std.ts';
import { WidthBreakpoint, getNavSidebarWidthBreakpoint } from './_util.std.ts';
import type { LookupConversationWithoutServiceIdActionsType } from '../util/lookupConversationWithoutServiceId.preload.ts';
import type { ShowConversationType } from '../state/ducks/conversations.preload.ts';
import type { PropsType as UnsupportedOSDialogPropsType } from '../state/smart/UnsupportedOSDialog.dom.tsx';
import type { SmartPropsType as SmartToastManagerPropsType } from '../state/smart/ToastManager.preload.tsx';

import { ConversationList } from './ConversationList.dom.tsx';
import { ContactCheckboxDisabledReason } from './conversationList/ContactCheckbox.dom.tsx';
import type { PropsType as DialogClockSkewPropsType } from './DialogClockSkew.dom.tsx';
import type { PropsType as DialogExpiredBuildPropsType } from './DialogExpiredBuild.dom.tsx';
import { LeftPaneBanner } from './LeftPaneBanner.dom.tsx';

import type {
  DeleteAvatarFromDiskActionType,
  ReplaceAvatarActionType,
  SaveAvatarToDiskActionType,
} from '../types/Avatar.std.ts';
import { useSizeObserver } from '../hooks/useSizeObserver.dom.tsx';
import { NavSidebar, NavSidebarSearchHeader } from './NavSidebar.dom.tsx';
import { BackupMediaDownloadProgress } from './BackupMediaDownloadProgress.dom.tsx';
import type {
  ServerAlertsType,
  ServerAlert,
} from '../types/ServerAlert.std.ts';
import { getServerAlertDialog } from './ServerAlerts.dom.tsx';
import { NavTab, SettingsPage, ProfileEditorPage } from '../types/Nav.std.ts';
import type { Location } from '../types/Nav.std.ts';
import type { RenderConversationListItemContextMenuProps } from './conversationList/BaseConversationListItem.dom.tsx';
import { AxoDropdownMenu } from '../axo/menus/AxoDropdownMenu.dom.tsx';
import { AxoIconButton } from '../axo/AxoIconButton.dom.tsx';
import type { ChatFolder } from '../types/ChatFolder.std.ts';
import { ProfileAvatar } from './PreferencesNotificationProfiles.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import { CollieSettingTitle } from './CollieSettingTitle.dom.tsx';
import { strictAssert } from '../util/assert.std.ts';
import { isConversationUnread } from '../util/isConversationUnread.std.ts';
import { createKeybindingsHandler, tinykeys } from 'tinykeys';
import { useHasAnyOverlay } from '../hooks/useKeyboardShortcuts.dom.tsx';
import type { SmartGroupHubsViewProps } from '../state/smart/GroupHubs.preload.tsx';
import { ChatListSelectionBar } from './leftPane/ChatListSelectionBar.dom.tsx';
import {
  ChatListSelectionContext,
  useChatListSelection,
} from './leftPane/useChatListSelection.std.ts';

export type PropsType = {
  backupMediaDownloadProgress: {
    isBackupMediaEnabled: boolean;
    totalBytes: number;
    downloadedBytes: number;
    isIdle: boolean;
    isPaused: boolean;
    isPausedForCall: boolean;
    downloadBannerDismissed: boolean;
  };
  otherTabsUnreadCount: number;
  hasAnyCurrentCustomChatFolders: boolean;
  hasClockSkewDialog: boolean;
  hasExpiredDialog: boolean;
  hasFailedStorySends: boolean;
  hasNetworkDialog: boolean;
  hasPendingUpdate: boolean;
  hasRelinkDialog: boolean;
  hasUpdateDialog: boolean;
  isUpdateDownloaded: boolean;
  isOnline: boolean;
  unsupportedOSDialogType: 'error' | 'warning' | undefined;
  usernameCorrupted: boolean;
  usernameLinkCorrupted: boolean;

  // These help prevent invalid states. For example, we don't need the list of pinned
  //   conversations if we're trying to start a new conversation. Ideally these would be
  //   at the top level, but this is not supported by react-redux + TypeScript.
  modeSpecificProps:
    | ({
        mode: LeftPaneMode.Inbox;
      } & LeftPaneInboxPropsType)
    | ({
        mode: LeftPaneMode.Search;
      } & LeftPaneSearchPropsType)
    | ({
        mode: LeftPaneMode.Archive;
      } & LeftPaneArchivePropsType)
    | ({
        mode: LeftPaneMode.Compose;
      } & LeftPaneComposePropsType)
    | ({
        mode: LeftPaneMode.FindByUsername;
      } & LeftPaneFindByUsernamePropsType)
    | ({
        mode: LeftPaneMode.FindByPhoneNumber;
      } & LeftPaneFindByPhoneNumberPropsType)
    | ({
        mode: LeftPaneMode.ChooseGroupMembers;
      } & LeftPaneChooseGroupMembersPropsType)
    | ({
        mode: LeftPaneMode.SetGroupMetadata;
      } & LeftPaneSetGroupMetadataPropsType);
  getPreferredBadge: PreferredBadgeSelectorType;
  getServerAlertToShow: (alerts: ServerAlertsType) => ServerAlert | null;
  i18n: LocalizerType;
  isMAS: boolean;
  isNotificationProfileActive: boolean;
  preferredWidthFromStorage: number;
  selectedChatFolder: ChatFolder | null;
  selectedConversationId: undefined | string;
  selectedLocation: Location | undefined;
  targetedMessageId: undefined | string;
  challengeStatus: 'idle' | 'required' | 'pending';
  setChallengeStatus: (status: 'idle') => void;
  crashReportCount: number;
  theme: ThemeType;

  // Action Creators
  blockConversation: (conversationId: string) => void;
  changeLocation: (location: Location) => void;
  clearConversationSearch: () => void;
  clearGroupCreationError: () => void;
  clearSearchQuery: () => void;
  closeMaximumGroupSizeModal: () => void;
  closeRecommendedGroupSizeModal: () => void;
  composeDeleteAvatarFromDisk: DeleteAvatarFromDiskActionType;
  composeReplaceAvatar: ReplaceAvatarActionType;
  composeSaveAvatarToDisk: SaveAvatarToDiskActionType;
  createGroup: () => void;
  dismissBackupMediaDownloadBanner: () => void;
  pauseBackupMediaDownload: () => void;
  resumeBackupMediaDownload: () => void;
  cancelBackupMediaDownload: () => void;
  endConversationSearch: () => void;
  endSearch: () => void;
  navTabsCollapsed: boolean;
  openUsernameReservationModal: () => void;
  onChatFoldersOpenSettings: () => void;
  onOutgoingAudioCallInConversation: (conversationId: string) => void;
  onOutgoingVideoCallInConversation: (conversationId: string) => void;
  removeConversation: (conversationId: string) => void;
  saveAlerts: (alerts: ServerAlertsType) => Promise<void>;
  savePreferredLeftPaneWidth: (_: number) => void;
  searchInConversation: (conversationId: string) => unknown;
  setComposeGroupAvatar: (_: undefined | Uint8Array<ArrayBuffer>) => void;
  setComposeGroupExpireTimer: (_: DurationInSeconds) => void;
  setComposeGroupName: (_: string) => void;
  setComposeSearchTerm: (composeSearchTerm: string) => void;
  setComposeSelectedRegion: (newRegion: string) => void;
  serverAlerts?: ServerAlertsType;
  showArchivedConversations: () => void;
  showChooseGroupMembers: () => void;
  showFindByUsername: () => void;
  showFindByPhoneNumber: () => void;
  showConversation: ShowConversationType;
  preloadConversation: (conversationId: string) => void;
  showInbox: () => void;
  startComposing: () => void;
  startSearch: () => unknown;
  startSettingGroupMetadata: () => void;
  toggleComposeEditingAvatar: () => unknown;
  toggleConversationInChooseMembers: (conversationId: string) => void;
  toggleNavTabsCollapse: (navTabsCollapsed: boolean) => void;
  updateSearchTerm: (query: string) => void;
  updateFilterByUnread: (filterByUnread: boolean) => void;
  updateMessageSearchFilters: (filters: {
    dateFrom?: string;
    dateThrough?: string;
    authorConversationId?: string;
  }) => void;
  archiveConversations: (conversationIds: ReadonlyArray<string>) => void;
  moveConversationsToInbox: (conversationIds: ReadonlyArray<string>) => void;
  markConversationsRead?: (conversationIds: ReadonlyArray<string>) => void;
  markConversationsUnread: (conversationIds: ReadonlyArray<string>) => void;
  canOpenGroupHubs?: boolean;
  configuredHubsCount?: number;
  canAddHub?: boolean;

  // Render Props
  renderGroupHubsView?: (props: SmartGroupHubsViewProps) => JSX.Element;
  renderMessageSearchResult: (id: string) => JSX.Element;
  renderConversationListItemContextMenu: (
    props: RenderConversationListItemContextMenuProps
  ) => JSX.Element;
  renderNetworkStatus: (
    _: Readonly<{ containerWidthBreakpoint: WidthBreakpoint }>
  ) => JSX.Element;
  renderUnsupportedOSDialog: (
    _: Readonly<UnsupportedOSDialogPropsType>
  ) => JSX.Element;
  renderRelinkDialog: (
    _: Readonly<{ containerWidthBreakpoint: WidthBreakpoint }>
  ) => JSX.Element;
  renderUpdateDialog: (
    _: Readonly<{ containerWidthBreakpoint: WidthBreakpoint }>
  ) => JSX.Element;
  renderClockSkewDialog: (_: DialogClockSkewPropsType) => JSX.Element;
  renderCaptchaDialog: (props: { onSkip: () => void }) => JSX.Element;
  renderCrashReportDialog: () => JSX.Element;
  renderExpiredBuildDialog: (_: DialogExpiredBuildPropsType) => JSX.Element;
  renderLeftPaneChatFolders: () => JSX.Element;
  renderNotificationProfilesMenu: () => JSX.Element;
  renderStarredMessagesDialog?: (
    props: Readonly<{
      open: boolean;
      onOpenChange: (open: boolean) => void;
    }>
  ) => JSX.Element | null;
  renderToastManager: (_: Readonly<SmartToastManagerPropsType>) => JSX.Element;
} & LookupConversationWithoutServiceIdActionsType;

export function LeftPane({
  backupMediaDownloadProgress,
  otherTabsUnreadCount,
  blockConversation,
  cancelBackupMediaDownload,
  challengeStatus,
  changeLocation,
  clearConversationSearch,
  clearGroupCreationError,
  clearSearchQuery,
  closeMaximumGroupSizeModal,
  closeRecommendedGroupSizeModal,
  composeDeleteAvatarFromDisk,
  composeReplaceAvatar,
  composeSaveAvatarToDisk,
  crashReportCount,
  createGroup,
  endConversationSearch,
  endSearch,
  getPreferredBadge,
  getServerAlertToShow,
  hasAnyCurrentCustomChatFolders,
  hasClockSkewDialog,
  hasExpiredDialog,
  hasFailedStorySends,
  hasNetworkDialog,
  hasPendingUpdate,
  hasRelinkDialog,
  hasUpdateDialog,
  i18n,
  lookupConversationWithoutServiceId,
  isMAS,
  isNotificationProfileActive,
  isOnline,
  isUpdateDownloaded,
  modeSpecificProps,
  navTabsCollapsed,
  onChatFoldersOpenSettings,
  onOutgoingAudioCallInConversation,
  onOutgoingVideoCallInConversation,

  openUsernameReservationModal,
  pauseBackupMediaDownload,
  preferredWidthFromStorage,
  preloadConversation,
  removeConversation,
  renderCaptchaDialog,
  renderClockSkewDialog,
  renderCrashReportDialog,
  renderExpiredBuildDialog,
  renderLeftPaneChatFolders,
  renderMessageSearchResult,
  renderConversationListItemContextMenu,
  renderNetworkStatus,
  renderNotificationProfilesMenu,
  renderStarredMessagesDialog,
  renderUnsupportedOSDialog,
  renderRelinkDialog,
  renderUpdateDialog,
  renderToastManager,
  resumeBackupMediaDownload,
  saveAlerts,
  savePreferredLeftPaneWidth,
  searchInConversation,
  selectedChatFolder,
  selectedConversationId,
  targetedMessageId,
  toggleNavTabsCollapse,
  selectedLocation,
  setChallengeStatus,
  setComposeGroupAvatar,
  setComposeGroupExpireTimer,
  setComposeGroupName,
  setComposeSearchTerm,
  setComposeSelectedRegion,
  setIsFetchingUUID,
  showArchivedConversations,
  showChooseGroupMembers,
  showFindByUsername,
  showFindByPhoneNumber,
  showConversation,
  showInbox,
  showUserNotFoundModal,
  serverAlerts,
  startComposing,
  startSearch,
  startSettingGroupMetadata,
  theme,
  toggleComposeEditingAvatar,
  toggleConversationInChooseMembers,
  unsupportedOSDialogType,
  usernameCorrupted,
  usernameLinkCorrupted,
  updateSearchTerm,
  dismissBackupMediaDownloadBanner,
  updateFilterByUnread,
  updateMessageSearchFilters,
  archiveConversations,
  moveConversationsToInbox,
  markConversationsRead,
  markConversationsUnread,
  canOpenGroupHubs = false,
  configuredHubsCount = 0,
  canAddHub = false,
  renderGroupHubsView,
}: PropsType): JSX.Element {
  const selection = useChatListSelection();
  const moreActionsRef = useRef<HTMLButtonElement>(null);
  const wasSelecting = useRef(false);
  useLayoutEffect(() => {
    if (
      wasSelecting.current &&
      !selection.isSelecting &&
      document.activeElement === document.body
    ) {
      moreActionsRef.current?.focus();
    }
    wasSelecting.current = selection.isSelecting;
  }, [selection.isSelecting]);
  const [showGroupHubs, setShowGroupHubs] = useState(false);
  const [isAddingGroupHub, setIsAddingGroupHub] = useState(false);
  const canBulkSelect =
    modeSpecificProps.mode === LeftPaneMode.Inbox ||
    (modeSpecificProps.mode === LeftPaneMode.Archive &&
      !('conversationResults' in modeSpecificProps));
  const bulkActionIsArchive = modeSpecificProps.mode === LeftPaneMode.Inbox;
  const visibleConversations = useMemo(() => {
    if (modeSpecificProps.mode === LeftPaneMode.Inbox) {
      return [
        ...modeSpecificProps.pinnedConversations,
        ...modeSpecificProps.conversations,
      ];
    }
    if (modeSpecificProps.mode === LeftPaneMode.Archive) {
      return modeSpecificProps.archivedConversations;
    }
    return [];
  }, [modeSpecificProps]);
  const visibleConversationIds = useMemo(
    () => new Set(visibleConversations.map(conversation => conversation.id)),
    [visibleConversations]
  );
  const hiddenBulkSelectionCount = Array.from(selection.selectedIds).filter(
    id => !visibleConversationIds.has(id)
  ).length;
  const allVisibleSelected =
    visibleConversations.length > 0 &&
    visibleConversations.every(conversation =>
      selection.selectedIds.has(conversation.id)
    );
  const hasSelectedUnread = visibleConversations.some(
    conversation =>
      selection.selectedIds.has(conversation.id) &&
      isConversationUnread(conversation)
  );
  // Changing views invalidates IDs from the previous Inbox/Archived list.
  const { stop: stopSelection } = selection;
  const previousModeForSelectionRef = useRef(modeSpecificProps.mode);
  useEffect(() => {
    if (previousModeForSelectionRef.current !== modeSpecificProps.mode) {
      previousModeForSelectionRef.current = modeSpecificProps.mode;
      stopSelection();
      setShowGroupHubs(false);
      setIsAddingGroupHub(false);
    }
  }, [modeSpecificProps.mode, stopSelection]);

  const handleToggleAllVisible = useCallback(() => {
    const next = new Set(selection.selectedIds);
    if (allVisibleSelected) {
      for (const conversation of visibleConversations) {
        next.delete(conversation.id);
      }
    } else {
      for (const conversation of visibleConversations) {
        next.add(conversation.id);
      }
    }
    selection.setSelected(next);
  }, [allVisibleSelected, selection, visibleConversations]);

  const handleBulkArchive = useCallback(() => {
    const ids = [...selection.selectedIds];
    if (bulkActionIsArchive) {
      archiveConversations(ids);
    } else {
      moveConversationsToInbox(ids);
    }
    selection.stop();
  }, [
    archiveConversations,
    bulkActionIsArchive,
    moveConversationsToInbox,
    selection,
  ]);

  const handleBulkMarkRead = useCallback(() => {
    markConversationsRead?.([...selection.selectedIds]);
    selection.stop();
  }, [markConversationsRead, selection]);

  const handleBulkMarkUnread = useCallback(() => {
    markConversationsUnread([...selection.selectedIds]);
    selection.stop();
  }, [markConversationsUnread, selection]);

  const handleCloseGroupHubs = useCallback(() => {
    setShowGroupHubs(false);
    setIsAddingGroupHub(false);
  }, []);
  const previousModeSpecificProps = usePreviousDeprecated(
    modeSpecificProps,
    modeSpecificProps
  );

  const hasOverlay = useHasAnyOverlay();

  const [shouldRecomputeRowHeights, setShouldRecomputeRowHeights] =
    useState(false);

  const markShouldRecomputeRowHeights = useCallback(() => {
    setShouldRecomputeRowHeights(true);
  }, []);

  const resetShouldRecomputeRowHeights = useCallback(() => {
    setShouldRecomputeRowHeights(false);
  }, []);

  // The left pane can be in various modes: the inbox, the archive, the composer, etc.
  //   Ideally, this would render subcomponents such as `<LeftPaneInbox>` or
  //   `<LeftPaneArchive>` (and if there's a way to do that cleanly, we should refactor
  //   this).
  //
  // But doing that presents two problems:
  //
  // 1. Different components render the same logical inputs (the main header's search),
  //    but React doesn't know that they're the same, so you can lose focus as you change
  //    modes.
  // 2. These components render virtualized lists, which are somewhat slow to initialize.
  //    Switching between modes can cause noticeable hiccups.
  //
  // To get around those problems, we use "helpers" which all correspond to the same
  //   interface.
  //
  // Unfortunately, there's a little bit of repetition here because TypeScript isn't quite
  //   smart enough.
  let helper:
    | LeftPaneInboxHelper
    | LeftPaneSearchHelper
    | LeftPaneArchiveHelper
    | LeftPaneComposeHelper
    | LeftPaneFindByUsernameHelper
    | LeftPaneFindByPhoneNumberHelper
    | LeftPaneChooseGroupMembersHelper
    | LeftPaneSetGroupMetadataHelper;
  switch (modeSpecificProps.mode) {
    case LeftPaneMode.Inbox: {
      const inboxHelper = new LeftPaneInboxHelper(modeSpecificProps);
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        inboxHelper.shouldRecomputeRowHeights(previousModeSpecificProps)
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = inboxHelper;
      break;
    }
    case LeftPaneMode.Search: {
      const searchHelper = new LeftPaneSearchHelper(modeSpecificProps);
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        searchHelper.shouldRecomputeRowHeights(previousModeSpecificProps)
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = searchHelper;
      break;
    }
    case LeftPaneMode.Archive: {
      const archiveHelper = new LeftPaneArchiveHelper(modeSpecificProps);
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        archiveHelper.shouldRecomputeRowHeights(previousModeSpecificProps)
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = archiveHelper;
      break;
    }
    case LeftPaneMode.Compose: {
      const composeHelper = new LeftPaneComposeHelper(modeSpecificProps);
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        composeHelper.shouldRecomputeRowHeights(previousModeSpecificProps)
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = composeHelper;
      break;
    }
    case LeftPaneMode.FindByUsername: {
      const findByUsernameHelper = new LeftPaneFindByUsernameHelper(
        modeSpecificProps
      );
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        findByUsernameHelper.shouldRecomputeRowHeights(
          previousModeSpecificProps
        )
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = findByUsernameHelper;
      break;
    }
    case LeftPaneMode.FindByPhoneNumber: {
      const findByPhoneNumberHelper = new LeftPaneFindByPhoneNumberHelper(
        modeSpecificProps
      );
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        findByPhoneNumberHelper.shouldRecomputeRowHeights(
          previousModeSpecificProps
        )
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = findByPhoneNumberHelper;
      break;
    }
    case LeftPaneMode.ChooseGroupMembers: {
      const chooseGroupMembersHelper = new LeftPaneChooseGroupMembersHelper(
        modeSpecificProps
      );
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        chooseGroupMembersHelper.shouldRecomputeRowHeights(
          previousModeSpecificProps
        )
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = chooseGroupMembersHelper;
      break;
    }
    case LeftPaneMode.SetGroupMetadata: {
      const setGroupMetadataHelper = new LeftPaneSetGroupMetadataHelper(
        modeSpecificProps
      );
      if (
        previousModeSpecificProps.mode === modeSpecificProps.mode &&
        setGroupMetadataHelper.shouldRecomputeRowHeights(
          previousModeSpecificProps
        )
      ) {
        markShouldRecomputeRowHeights();
      }
      helper = setGroupMetadataHelper;
      break;
    }
    default:
      throw missingCaseError(modeSpecificProps);
  }

  const onEscapeShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (hasOverlay) {
      return;
    }

    if (showGroupHubs) {
      event.preventDefault();
      event.stopPropagation();
      handleCloseGroupHubs();
      return;
    }

    if (selection.isSelecting) {
      event.preventDefault();
      event.stopPropagation();
      selection.stop();
      return;
    }

    const backAction = helper.getBackAction({
      showInbox,
      startComposing,
      showChooseGroupMembers,
    });

    if (backAction) {
      event.preventDefault();
      event.stopPropagation();
      backAction();
    }
  });

  useEffect(() => {
    return tinykeys(
      document,
      {
        Escape: onEscapeShortcut,
      },
      {
        // Override default ignore so shortcuts work while textboxes are focused
        ignore: () => false,
      }
    );
  }, []);

  const onStartComposingShortcut = useEffectEvent((event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    startComposing();
  });

  function handleSelectChatShortcut(
    event: KeyboardEvent,
    target: { conversationId: string; messageId?: string } | undefined,
    options: { clearSearch: boolean }
  ) {
    event.preventDefault();
    event.stopPropagation();
    if (target != null) {
      if (options.clearSearch) {
        clearSearchQuery();
      }
      showConversation(target);
    }
  }

  function handleSelectChatInDirectionShortcut(
    event: KeyboardEvent,
    toFind: ToFindType
  ) {
    const target = helper.getConversationAndMessageInDirection(
      toFind,
      selectedConversationId,
      targetedMessageId
    );
    handleSelectChatShortcut(event, target, { clearSearch: false });
  }

  const onSelectChatNumberShortcut = useEffectEvent((event: KeyboardEvent) => {
    const number = Number(event.key);
    strictAssert(Number.isInteger(number), `${event.key} is not an integer`);
    const index = number - 1; // 1-9 becomes 0-8
    strictAssert(index >= 0 && index <= 8, `Index ${index} is out of range`);
    const target = helper.getConversationAndMessageAtIndex(index);
    handleSelectChatShortcut(event, target, { clearSearch: true });
  });

  const onSelectPrevChatShortcut = useEffectEvent((event: KeyboardEvent) => {
    handleSelectChatInDirectionShortcut(event, {
      direction: FindDirection.Up,
      unreadOnly: false,
    });
  });

  const onSelectNextChatShortcut = useEffectEvent((event: KeyboardEvent) => {
    handleSelectChatInDirectionShortcut(event, {
      direction: FindDirection.Down,
      unreadOnly: false,
    });
  });

  const onSelectPrevUnreadChatShortcut = useEffectEvent(
    (event: KeyboardEvent) => {
      handleSelectChatInDirectionShortcut(event, {
        direction: FindDirection.Up,
        unreadOnly: true,
      });
    }
  );

  const onSelectNextUnreadChatShortcut = useEffectEvent(
    (event: KeyboardEvent) => {
      handleSelectChatInDirectionShortcut(event, {
        direction: FindDirection.Down,
        unreadOnly: true,
      });
    }
  );

  const onHelperKeydown = useEffectEvent((event: KeyboardEvent) => {
    helper.onKeyDown(event, {
      searchInConversation,
      selectedConversationId,
      startSearch,
    });
  });

  useEffect(() => {
    const handler = createKeybindingsHandler(
      {
        '$mod+N': onStartComposingShortcut,
        '$mod+([1-9])': onSelectChatNumberShortcut,
        'Alt+ArrowUp': onSelectPrevChatShortcut,
        'Alt+ArrowDown': onSelectNextChatShortcut,
        'Alt+Shift+ArrowUp': onSelectPrevUnreadChatShortcut,
        'Alt+Shift+ArrowDown': onSelectNextUnreadChatShortcut,
        '$mod+Shift+[': onSelectPrevChatShortcut,
        '$mod+Shift+]': onSelectNextChatShortcut,
        'Control+Shift+Tab': onSelectPrevChatShortcut,
        'Control+Tab': onSelectNextChatShortcut,
      },
      {
        // Override default ignore so shortcuts work while textboxes are focused
        ignore: () => false,
      }
    );

    function onKeydown(event: KeyboardEvent) {
      // Check if media editor is visible and if so, do not handle the keydown event.
      if (document.querySelector('.MediaEditor')?.checkVisibility()) {
        return;
      }

      // Check if any overlay is open and if so, do not handle the keydown event.
      if (hasOverlay) {
        return;
      }

      handler(event);
      onHelperKeydown(event);
    }

    document.addEventListener('keydown', onKeydown);
    return () => {
      document.removeEventListener('keydown', onKeydown);
    };
  }, [hasOverlay]);

  const isEmpty = helper.getRowCount() === 0;

  const preRowsNode = helper.getPreRowsNode({
    clearConversationSearch,
    clearGroupCreationError,
    clearSearchQuery,
    closeMaximumGroupSizeModal,
    closeRecommendedGroupSizeModal,
    composeDeleteAvatarFromDisk,
    composeReplaceAvatar,
    composeSaveAvatarToDisk,
    createGroup,
    i18n,
    removeSelectedContact: toggleConversationInChooseMembers,
    renderLeftPaneChatFolders,
    setComposeGroupAvatar,
    setComposeGroupExpireTimer,
    setComposeGroupName,
    toggleComposeEditingAvatar,
  });
  const footerContents = helper.getFooterContents({
    createGroup,
    i18n,
    startSettingGroupMetadata,
    lookupConversationWithoutServiceId,
    showUserNotFoundModal,
    setIsFetchingUUID,
    showInbox,
    showConversation,
  });

  const getRow = useMemo(() => helper.getRow.bind(helper), [helper]);

  const onSelectConversation = useCallback(
    (conversationId: string, messageId?: string) => {
      showConversation({
        conversationId,
        messageId,
        switchToAssociatedView: true,
      });
    },
    [showConversation]
  );

  // We ensure that the listKey differs between some modes (e.g. inbox/archived), ensuring
  //   that AutoSizer properly detects the new size of its slot in the flexbox. The
  //   archive explainer text at the top of the archive view causes problems otherwise.
  //   It also ensures that we scroll to the top when switching views.
  const listKey = preRowsNode ? 1 : 0;

  const measureRef = useRef<HTMLDivElement>(null);
  const measureSize = useSizeObserver(measureRef);

  const previousMeasureSize = usePreviousDeprecated(null, measureSize);

  const widthBreakpoint = getNavSidebarWidthBreakpoint(
    measureSize && !measureSize.hidden
      ? measureSize.width
      : preferredWidthFromStorage
  );

  const commonDialogProps = {
    i18n,
    containerWidthBreakpoint: widthBreakpoint,
  };

  // Control scroll position
  const previousSelectedConversationId = usePreviousDeprecated(
    selectedConversationId,
    selectedConversationId
  );

  const isScrollable = helper.isScrollable();

  let rowIndexToScrollTo: undefined | number;

  const hasChangedModes =
    previousModeSpecificProps?.mode !== modeSpecificProps.mode;

  const hasSwitchedToInbox =
    hasChangedModes && modeSpecificProps.mode === LeftPaneMode.Inbox;

  const hasChangedConversations =
    previousSelectedConversationId !== selectedConversationId;

  const hasJustMounted = previousMeasureSize == null;
  if (isScrollable) {
    const rowIndexForSelectedConversation = helper.getRowIndexToScrollTo(
      selectedConversationId
    );
    if (hasSwitchedToInbox) {
      rowIndexToScrollTo = rowIndexForSelectedConversation;
    } else if (
      modeSpecificProps.mode === LeftPaneMode.Inbox &&
      (hasChangedConversations || hasJustMounted)
    ) {
      rowIndexToScrollTo = rowIndexForSelectedConversation;
    } else if (hasChangedModes) {
      rowIndexToScrollTo = 0;
    }
  } else {
    rowIndexToScrollTo = 0;
  }

  const maybeServerAlert = getServerAlertDialog(
    serverAlerts,
    getServerAlertToShow,
    saveAlerts,
    commonDialogProps
  );
  // Yellow dialogs
  let maybeYellowDialog: JSX.Element | undefined;

  if (unsupportedOSDialogType === 'warning') {
    maybeYellowDialog = renderUnsupportedOSDialog({
      type: 'warning',
      ...commonDialogProps,
    });
  } else if (hasNetworkDialog) {
    maybeYellowDialog = renderNetworkStatus(commonDialogProps);
  } else if (hasRelinkDialog) {
    maybeYellowDialog = renderRelinkDialog(commonDialogProps);
  } else if (maybeServerAlert) {
    maybeYellowDialog = maybeServerAlert;
  }

  // Update dialog
  let maybeUpdateDialog: JSX.Element | undefined;
  if (hasUpdateDialog && (!hasNetworkDialog || isUpdateDownloaded)) {
    maybeUpdateDialog = renderUpdateDialog(commonDialogProps);
  }

  // Red dialogs
  let maybeRedDialog: JSX.Element | undefined;
  if (unsupportedOSDialogType === 'error') {
    maybeRedDialog = renderUnsupportedOSDialog({
      type: 'error',
      ...commonDialogProps,
    });
  } else if (hasExpiredDialog) {
    maybeRedDialog = renderExpiredBuildDialog({
      ...commonDialogProps,
      isMAS,
    });
  } else if (hasClockSkewDialog) {
    maybeRedDialog = renderClockSkewDialog(commonDialogProps);
  }

  const dialogs = new Array<{ key: string; dialog: JSX.Element }>();

  if (maybeRedDialog) {
    dialogs.push({ key: 'red', dialog: maybeRedDialog });
    if (maybeUpdateDialog) {
      dialogs.push({ key: 'update', dialog: maybeUpdateDialog });
    } else if (maybeYellowDialog) {
      dialogs.push({ key: 'yellow', dialog: maybeYellowDialog });
    }
  } else {
    if (maybeUpdateDialog) {
      dialogs.push({ key: 'update', dialog: maybeUpdateDialog });
    }
    if (maybeYellowDialog) {
      dialogs.push({ key: 'yellow', dialog: maybeYellowDialog });
    }
  }

  let maybeBanner: JSX.Element | undefined;
  if (usernameCorrupted) {
    maybeBanner = (
      <LeftPaneBanner
        actionText={i18n('icu:LeftPane--corrupted-username--action-text')}
        onClick={() => {
          openUsernameReservationModal();
          changeLocation({
            tab: NavTab.Settings,
            details: {
              page: SettingsPage.Profile,
              state: ProfileEditorPage.Username,
            },
          });
        }}
      >
        {i18n('icu:LeftPane--corrupted-username--text')}
      </LeftPaneBanner>
    );
  } else if (usernameLinkCorrupted) {
    maybeBanner = (
      <LeftPaneBanner
        actionText={i18n('icu:LeftPane--corrupted-username-link--action-text')}
        onClick={() => {
          changeLocation({
            tab: NavTab.Settings,
            details: {
              page: SettingsPage.Profile,
              state: ProfileEditorPage.UsernameLink,
            },
          });
        }}
      >
        {i18n('icu:LeftPane--corrupted-username-link--text')}
      </LeftPaneBanner>
    );
  }

  if (maybeBanner) {
    dialogs.push({ key: 'banner', dialog: maybeBanner });
  }

  const hideHeader =
    modeSpecificProps.mode === LeftPaneMode.Archive ||
    modeSpecificProps.mode === LeftPaneMode.Compose ||
    modeSpecificProps.mode === LeftPaneMode.FindByUsername ||
    modeSpecificProps.mode === LeftPaneMode.FindByPhoneNumber ||
    modeSpecificProps.mode === LeftPaneMode.ChooseGroupMembers ||
    modeSpecificProps.mode === LeftPaneMode.SetGroupMetadata;

  const [isStarredMessagesOpen, setIsStarredMessagesOpen] = useState(false);

  const showBackupMediaDownloadProgress =
    !hideHeader &&
    backupMediaDownloadProgress.isBackupMediaEnabled &&
    !backupMediaDownloadProgress.downloadBannerDismissed;

  const hasDialogs = dialogs.length ? !hideHeader : false;

  const isShowingGroupHubs =
    showGroupHubs &&
    modeSpecificProps.mode === LeftPaneMode.Inbox &&
    renderGroupHubsView != null;

  if (isShowingGroupHubs) {
    return (
      <NavSidebar
        title={i18n('icu:GroupHubs__Title')}
        onBack={handleCloseGroupHubs}
        i18n={i18n}
        otherTabsUnreadCount={otherTabsUnreadCount}
        hasFailedStorySends={hasFailedStorySends}
        hasPendingUpdate={hasPendingUpdate}
        navTabsCollapsed={navTabsCollapsed}
        onToggleNavTabsCollapse={toggleNavTabsCollapse}
        preferredLeftPaneWidth={preferredWidthFromStorage}
        requiresFullWidth
        savePreferredLeftPaneWidth={savePreferredLeftPaneWidth}
        renderToastManager={renderToastManager}
        actions={
          canAddHub ? (
            <AxoIconButton.Root
              variant="implied-secondary"
              size="sm"
              symbol="plus"
              label={i18n('icu:GroupHubs__Add')}
              onClick={() => setIsAddingGroupHub(true)}
            />
          ) : undefined
        }
      >
        <div className={tw('flex min-h-0 flex-1 flex-col')}>
          {renderGroupHubsView({
            isAdding: isAddingGroupHub,
            onStartAdding: () => setIsAddingGroupHub(true),
            onStopAdding: () => setIsAddingGroupHub(false),
          })}
        </div>
      </NavSidebar>
    );
  }

  return (
    <NavSidebar
      title={i18n('icu:LeftPane--chats')}
      hideHeader={hideHeader || selection.isSelecting}
      i18n={i18n}
      otherTabsUnreadCount={otherTabsUnreadCount}
      hasFailedStorySends={hasFailedStorySends}
      hasPendingUpdate={hasPendingUpdate}
      navTabsCollapsed={navTabsCollapsed}
      onToggleNavTabsCollapse={toggleNavTabsCollapse}
      preferredLeftPaneWidth={preferredWidthFromStorage}
      requiresFullWidth={helper.requiresFullWidth() || selection.isSelecting}
      savePreferredLeftPaneWidth={savePreferredLeftPaneWidth}
      renderToastManager={renderToastManager}
      actions={
        <>
          {isNotificationProfileActive && (
            <AxoDropdownMenu.Root>
              <AxoDropdownMenu.Trigger>
                <button
                  type="button"
                  className={tw('rounded-full focus-visible:axo-focus-ring')}
                >
                  <ProfileAvatar i18n={i18n} size="medium-small" />
                </button>
              </AxoDropdownMenu.Trigger>
              <AxoDropdownMenu.Content>
                {renderNotificationProfilesMenu()}
              </AxoDropdownMenu.Content>
            </AxoDropdownMenu.Root>
          )}
          {configuredHubsCount > 0 && renderGroupHubsView != null && (
            <AxoIconButton.Root
              variant="implied-secondary"
              size="sm"
              symbol="group"
              label={i18n('icu:GroupHubs__Title')}
              onClick={() => setShowGroupHubs(true)}
            />
          )}
          <AxoIconButton.Root
            variant="implied-secondary"
            size="sm"
            symbol="compose"
            label={i18n('icu:newConversation')}
            onClick={startComposing}
          />
          <AxoDropdownMenu.Root>
            <AxoDropdownMenu.Trigger>
              <AxoIconButton.Root
                variant="implied-secondary"
                size="sm"
                ref={moreActionsRef}
                symbol="more"
                label={i18n('icu:LeftPane__MoreActionsLabel')}
              />
            </AxoDropdownMenu.Trigger>
            <AxoDropdownMenu.Content>
              {canBulkSelect && (
                <AxoDropdownMenu.Item
                  symbol="check-circle"
                  onSelect={() => selection.start()}
                >
                  {i18n('icu:selectConversations')}
                </AxoDropdownMenu.Item>
              )}
              {canOpenGroupHubs && renderGroupHubsView != null && (
                <AxoDropdownMenu.Item
                  symbol="group"
                  onSelect={() => setShowGroupHubs(true)}
                >
                  {i18n('icu:GroupHubs__Title')}
                </AxoDropdownMenu.Item>
              )}
              <AxoDropdownMenu.Item
                symbol="archive"
                onSelect={showArchivedConversations}
              >
                {i18n('icu:avatarMenuViewArchive')}
              </AxoDropdownMenu.Item>
              {renderStarredMessagesDialog && (
                <AxoDropdownMenu.Item
                  symbol="star"
                  onSelect={() => setIsStarredMessagesOpen(true)}
                >
                  <CollieSettingTitle>
                    {i18n('icu:StarredMessagesPanel__Title')}
                  </CollieSettingTitle>
                </AxoDropdownMenu.Item>
              )}
              {!hasAnyCurrentCustomChatFolders && (
                <AxoDropdownMenu.Item
                  symbol="folder-plus"
                  onSelect={onChatFoldersOpenSettings}
                >
                  {i18n('icu:LeftPane__MoreActionsMenu__AddChatFolder')}
                </AxoDropdownMenu.Item>
              )}
              {hasAnyCurrentCustomChatFolders && (
                <AxoDropdownMenu.Item
                  symbol="folder-settings"
                  onSelect={onChatFoldersOpenSettings}
                >
                  {i18n('icu:LeftPane__MoreActionsMenu__FolderSettings')}
                </AxoDropdownMenu.Item>
              )}
              <AxoDropdownMenu.Sub>
                <AxoDropdownMenu.SubTrigger symbol="moon">
                  {i18n('icu:NotificationProfileMenuItem')}
                </AxoDropdownMenu.SubTrigger>
                <AxoDropdownMenu.SubContent>
                  {renderNotificationProfilesMenu()}
                </AxoDropdownMenu.SubContent>
              </AxoDropdownMenu.Sub>
            </AxoDropdownMenu.Content>
          </AxoDropdownMenu.Root>
        </>
      }
    >
      <nav
        className={classNames(
          'module-left-pane',
          modeSpecificProps.mode === LeftPaneMode.ChooseGroupMembers &&
            'module-left-pane--mode-choose-group-members',
          modeSpecificProps.mode === LeftPaneMode.Compose &&
            'module-left-pane--mode-compose'
        )}
      >
        {selection.isSelecting ? (
          <ChatListSelectionBar
            i18n={i18n}
            selectedCount={selection.selectedIds.size}
            hiddenCount={hiddenBulkSelectionCount}
            visibleCount={visibleConversations.length}
            allVisibleSelected={allVisibleSelected}
            isArchive={!bulkActionIsArchive}
            hasUnread={hasSelectedUnread}
            onClose={selection.stop}
            onToggleAll={handleToggleAllVisible}
            onArchive={handleBulkArchive}
            onMarkRead={handleBulkMarkRead}
            onMarkUnread={handleBulkMarkUnread}
          />
        ) : (
          <div className="module-left-pane__header">
            {helper.getHeaderContents({
              i18n,
              showInbox,
              startComposing,
              showChooseGroupMembers,
            })}
          </div>
        )}
        {(widthBreakpoint === WidthBreakpoint.Wide ||
          modeSpecificProps.mode !== LeftPaneMode.Inbox) && (
          <NavSidebarSearchHeader>
            {helper.getSearchInput({
              clearConversationSearch,
              clearSearchQuery,
              endConversationSearch,
              endSearch,
              i18n,
              onChangeComposeSearchTerm: event => {
                setComposeSearchTerm(event.target.value);
              },
              updateSearchTerm,
              onChangeComposeSelectedRegion: setComposeSelectedRegion,
              showConversation,
              lookupConversationWithoutServiceId,
              showUserNotFoundModal,
              setIsFetchingUUID,
              showInbox,
              updateFilterByUnread,
              updateMessageSearchFilters,
            })}
          </NavSidebarSearchHeader>
        )}

        {hasDialogs ? (
          <div className="module-left-pane__dialogs">
            {dialogs.map(({ key, dialog }) => (
              <Fragment key={key}>{dialog}</Fragment>
            ))}
          </div>
        ) : null}
        {showBackupMediaDownloadProgress ? (
          <BackupMediaDownloadProgress
            i18n={i18n}
            widthBreakpoint={widthBreakpoint}
            isOnline={isOnline}
            {...backupMediaDownloadProgress}
            handleClose={dismissBackupMediaDownloadBanner}
            handlePause={pauseBackupMediaDownload}
            handleResume={resumeBackupMediaDownload}
            handleCancel={cancelBackupMediaDownload}
          />
        ) : null}
        {preRowsNode && <Fragment key={0}>{preRowsNode}</Fragment>}
        <div className="module-left-pane__list--measure" ref={measureRef}>
          {isEmpty &&
            helper.getEmptyViewNode({
              i18n,
              selectedChatFolder,
              selectedLocation,
              changeLocation,
            })}
          {!isEmpty && (
            <div className="module-left-pane__list--wrapper">
              <div
                aria-live="polite"
                className="module-left-pane__list"
                data-supertab
                key={listKey}
                role="presentation"
                tabIndex={-1}
              >
                <ChatListSelectionContext.Provider
                  value={canBulkSelect ? selection.start : null}
                >
                  <ConversationList
                    key={modeSpecificProps.mode}
                    dimensions={
                      measureSize?.hidden === false ? measureSize : undefined
                    }
                    getPreferredBadge={getPreferredBadge}
                    getRow={getRow}
                    i18n={i18n}
                    hasDialogPadding={hasDialogs}
                    onClickArchiveButton={showArchivedConversations}
                    onClickContactCheckbox={(
                      conversationId: string,
                      disabledReason: undefined | ContactCheckboxDisabledReason
                    ) => {
                      switch (disabledReason) {
                        case undefined:
                          toggleConversationInChooseMembers(conversationId);
                          break;
                        case ContactCheckboxDisabledReason.AlreadyAdded:
                        case ContactCheckboxDisabledReason.MaximumContactsSelected:
                          // These are no-ops.
                          break;
                        default:
                          throw missingCaseError(disabledReason);
                      }
                    }}
                    onClickClearFilterButton={() => {
                      updateFilterByUnread(false);
                    }}
                    resetShouldRecomputeRowHeights={
                      resetShouldRecomputeRowHeights
                    }
                    showUserNotFoundModal={showUserNotFoundModal}
                    setIsFetchingUUID={setIsFetchingUUID}
                    lookupConversationWithoutServiceId={
                      lookupConversationWithoutServiceId
                    }
                    showConversation={showConversation}
                    blockConversation={blockConversation}
                    onPreloadConversation={preloadConversation}
                    onSelectConversation={onSelectConversation}
                    onOutgoingAudioCallInConversation={
                      onOutgoingAudioCallInConversation
                    }
                    onOutgoingVideoCallInConversation={
                      onOutgoingVideoCallInConversation
                    }
                    removeConversation={removeConversation}
                    renderMessageSearchResult={renderMessageSearchResult}
                    renderConversationListItemContextMenu={
                      renderConversationListItemContextMenu
                    }
                    rowCount={helper.getRowCount()}
                    scrollToRowIndex={rowIndexToScrollTo}
                    scrollable={isScrollable}
                    shouldRecomputeRowHeights={shouldRecomputeRowHeights}
                    showChooseGroupMembers={showChooseGroupMembers}
                    showFindByUsername={showFindByUsername}
                    showFindByPhoneNumber={showFindByPhoneNumber}
                    theme={theme}
                    bulkSelectedIds={
                      selection.isSelecting ? selection.selectedIds : undefined
                    }
                    onToggleBulkSelection={
                      selection.isSelecting ? selection.toggle : undefined
                    }
                  />
                </ChatListSelectionContext.Provider>
              </div>
            </div>
          )}
        </div>
        {footerContents && (
          <div className="module-left-pane__footer">{footerContents}</div>
        )}

        {challengeStatus !== 'idle' &&
          renderCaptchaDialog({
            onSkip() {
              setChallengeStatus('idle');
            },
          })}
        {crashReportCount > 0 && renderCrashReportDialog()}
        {renderStarredMessagesDialog?.({
          open: isStarredMessagesOpen,
          onOpenChange: setIsStarredMessagesOpen,
        })}
      </nav>
    </NavSidebar>
  );
}
