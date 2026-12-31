// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { RefObject, JSX } from 'react';
import { useCallback, useEffect, useMemo, useState, memo } from 'react';
import { shallowEqual, useSelector } from 'react-redux';

import { TimelineItem } from '../../components/conversation/TimelineItem.dom.tsx';
import type { WidthBreakpoint } from '../../components/_util.std.ts';
import { cancelSend } from '../../messages/cancelSend.preload.ts';
import { ToastType } from '../../types/Toast.std.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useComposerActions } from '../ducks/composer.preload.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';
import { useLightboxActions } from '../ducks/lightbox.preload.ts';
import { useStoriesActions } from '../ducks/stories.preload.ts';
import { useCallingActions } from '../ducks/calling.preload.ts';
import { getPreferredBadgeSelector } from '../selectors/badges.std.ts';
import { getIntl, getTheme, getPlatform } from '../selectors/user.std.ts';
import {
  getConversationSelector,
  getMessages,
  getSelectedMessageIds,
  getTargetedMessage,
  getTargetedMessageSource,
} from '../selectors/conversations.dom.ts';
import { getSharedGroupNames } from '../../util/sharedGroupNames.dom.ts';
import { useTimelineItem } from '../selectors/timeline.preload.ts';
import { getItems } from '../selectors/items.dom.ts';
import type { StateType } from '../reducer.preload.ts';
import {
  matchesMessageTextFilters,
  parseMessageTextFilters,
} from '../../util/messageTextFilters.std.ts';
import {
  areMessagesInSameGroup,
  shouldCurrentMessageHideMetadata,
  UnreadIndicatorPlacement,
} from '../../util/timelineUtil.std.ts';

import { SmartContactName } from './ContactName.preload.tsx';
import { SmartUniversalTimerNotification } from './UniversalTimerNotification.dom.tsx';
import { isSameDay } from '../../util/timestamp.std.ts';
import { renderAudioAttachment } from './renderAudioAttachment.preload.tsx';
import { renderReactionPicker } from './renderReactionPicker.dom.tsx';
import type { MessageRequestState } from '../../components/conversation/MessageRequestActionsConfirmation.dom.tsx';
import { TargetedMessageSource } from '../ducks/conversationsEnums.std.ts';
import { MessageInteractivity } from '../../components/conversation/Message.dom.tsx';
import { useNavActions } from '../ducks/nav.std.ts';
import { DataReader } from '../../sql/Client.dom.ts';
import { isInternalFeaturesEnabled } from '../../util/isInternalFeaturesEnabled.std.ts';
import type { CollapseSet } from '../../util/CollapseSet.std.ts';
import { isSignalConversation } from '../../util/isReservedConversation.dom.ts';
import { NavTab, SettingsPage } from '../../types/Nav.std.ts';
import { createLogger } from '../../logging/log.std.ts';
import { useStickersActions } from '../ducks/stickers.preload.ts';
import { drop } from '../../util/drop.std.ts';
import { setMessageStarred } from '../../services/starredMessages.dom.ts';
import { subscribeToStarredMessages } from '../../services/starredMessagesEvents.std.ts';
import { getLocalTranslationMessage } from '../../util/localTranslation.std.ts';
import { useMessageTranslation } from '../../services/localTranslation.dom.ts';
import { getSelectedConversationId } from '../selectors/nav.std.ts';

const log = createLogger('TimelineItem');

export type RenderItemProps = Omit<SmartTimelineItemProps, 'renderItem'>;

export type SmartTimelineItemProps = {
  containerElementRef: RefObject<HTMLElement | null>;
  containerWidthBreakpoint: WidthBreakpoint;
  conversationId: string;
  interactivity: MessageInteractivity;
  isBlocked: boolean;
  isGroup: boolean;
  isOldestTimelineItem: boolean;
  item: CollapseSet;
  nextMessageId: undefined | string;
  previousMessageId: undefined | string;
  renderItem: (props: RenderItemProps) => JSX.Element;
  unreadIndicatorPlacement: undefined | UnreadIndicatorPlacement;
};

function renderContact(contactId: string): JSX.Element {
  return <SmartContactName contactId={contactId} />;
}

function renderUniversalTimerNotification(): JSX.Element {
  return <SmartUniversalTimerNotification />;
}
export const SmartTimelineItem = memo(function SmartTimelineItem(
  props: SmartTimelineItemProps
): JSX.Element {
  const {
    containerElementRef,
    containerWidthBreakpoint,
    conversationId,
    interactivity,
    isBlocked,
    isGroup,
    isOldestTimelineItem,
    item,
    nextMessageId,
    previousMessageId,
    renderItem,
    unreadIndicatorPlacement,
  } = props;

  const messageId = item.id;
  const [starState, setStarState] = useState<{
    messageId: string;
    starred: boolean;
  }>();
  const hasLoadedStar = starState?.messageId === messageId;
  const isStarred = hasLoadedStar && starState.starred;
  const onToggleStarred = useCallback(async () => {
    const result = await setMessageStarred(messageId, !isStarred);
    if (result) {
      setStarState({ messageId, starred: !isStarred });
    }
  }, [isStarred, messageId]);
  const i18n = useSelector(getIntl);
  const getPreferredBadge = useSelector(getPreferredBadgeSelector);
  const theme = useSelector(getTheme);
  const platform = useSelector(getPlatform);
  const selectedMessageIds = useSelector(getSelectedMessageIds);

  const itemFromSelector = useTimelineItem(messageId, conversationId);
  const globalTextFilters = useSelector(
    (state: StateType) => getItems(state).messageTextFilters?.global
  );
  const chatTextFilters = useSelector(
    (state: StateType) =>
      getItems(state).messageTextFilters?.conversations?.[conversationId]
  );
  const filterRules = useMemo(
    () =>
      parseMessageTextFilters(globalTextFilters ?? '', chatTextFilters ?? ''),
    [globalTextFilters, chatTextFilters]
  );
  const messageData =
    itemFromSelector?.type === 'message' ? itemFromSelector.data : undefined;
  const cancelTimestamp = messageData?.cancelSendTimestamp;
  const onCancelSend = useCallback(async () => {
    if (cancelTimestamp == null) {
      return;
    }
    const result = await cancelSend(messageId, cancelTimestamp).catch(
      () => 'unavailable' as const
    );
    window.reduxActions.toast.showToast({
      toastType: ToastType.CancelSend,
      parameters: { result, edit: Boolean(messageData?.isEditedMessage) },
    });
  }, [messageId, cancelTimestamp, messageData?.isEditedMessage]);
  const canStarMessage = Boolean(
    messageData &&
    (messageData.direction === 'incoming' ||
      messageData.direction === 'outgoing') &&
    !messageData.isTapToView &&
    !messageData.isTapToViewExpired &&
    !messageData.isErased &&
    !messageData.isStory &&
    !messageData.deletedForEveryone
  );
  useEffect(() => {
    let active = true;
    async function refreshStarred(): Promise<void> {
      const value =
        canStarMessage && (await DataReader.isMessageStarred(messageId));
      if (active) {
        setStarState({ messageId, starred: value });
      }
    }
    if (canStarMessage) {
      drop(refreshStarred());
    }
    const unsubscribe = canStarMessage
      ? subscribeToStarredMessages(removedIds => {
          if (removedIds.includes(messageId)) {
            setStarState({ messageId, starred: false });
          } else {
            drop(refreshStarred());
          }
        })
      : undefined;
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [canStarMessage, messageId]);
  const previousItem = useTimelineItem(previousMessageId, conversationId);
  const nextItem = useTimelineItem(nextMessageId, conversationId);
  const [matchesTextFilter, previousMatchesTextFilter, nextMatchesTextFilter] =
    useSelector((state: StateType) => {
      if (
        interactivity !== MessageInteractivity.Normal ||
        filterRules.length === 0
      ) {
        return [false, false, false];
      }
      const messages = getMessages(state);
      function matches(id: string | undefined, type: string | undefined) {
        const message = id == null ? undefined : messages[id];
        return (
          type === 'message' &&
          message != null &&
          matchesMessageTextFilters(message, filterRules)
        );
      }
      return [
        matches(messageId, itemFromSelector?.type),
        matches(previousMessageId, previousItem?.type),
        matches(nextMessageId, nextItem?.type),
      ];
    }, shallowEqual);
  useEffect(() => {
    if (matchesTextFilter) {
      // The placeholder also completes opening a conversation with only
      // filtered messages in the timeline.
      window.ConversationController.onConvoMessageMount(conversationId);
    }
  }, [conversationId, matchesTextFilter]);
  const translationSource = useSelector((state: StateType) => {
    if (
      !messageData ||
      matchesTextFilter ||
      isBlocked ||
      selectedMessageIds != null ||
      interactivity !== MessageInteractivity.Normal ||
      conversationId !== getSelectedConversationId(state)
    ) {
      return undefined;
    }
    const conversation = getConversationSelector(state)(conversationId);
    if (!conversation?.acceptedMessageRequest || conversation.left) {
      return undefined;
    }
    return getLocalTranslationMessage(getMessages(state)[messageId]);
  }, shallowEqual);
  const {
    result: translationResult,
    onTranslate,
    onHide: onHideTranslation,
  } = useMessageTranslation(conversationId, messageId, translationSource);
  const targetedMessage = useSelector(getTargetedMessage);
  const targetedMessageSource = useSelector(getTargetedMessageSource);
  const isTargeted = Boolean(
    interactivity !== MessageInteractivity.Hidden &&
    targetedMessage &&
    messageId === targetedMessage.id &&
    targetedMessageSource !== TargetedMessageSource.Reset
  );
  const isNextItemCallingNotification = nextItem?.type === 'callHistory';

  const shouldCollapseAbove =
    !matchesTextFilter &&
    !previousMatchesTextFilter &&
    item.type === 'none' &&
    areMessagesInSameGroup(
      previousItem,
      unreadIndicatorPlacement === UnreadIndicatorPlacement.JustAbove,
      itemFromSelector
    );
  const shouldCollapseBelow =
    !matchesTextFilter &&
    !nextMatchesTextFilter &&
    item.type === 'none' &&
    areMessagesInSameGroup(
      itemFromSelector,
      unreadIndicatorPlacement === UnreadIndicatorPlacement.JustBelow,
      nextItem
    );
  const shouldHideMetadata =
    item.type === 'none' &&
    shouldCurrentMessageHideMetadata(
      shouldCollapseBelow,
      itemFromSelector,
      nextItem
    );
  const shouldRenderDateHeader =
    isOldestTimelineItem ||
    Boolean(
      itemFromSelector &&
      previousItem &&
      // This comparison avoids strange header behavior for out-of-order messages.
      itemFromSelector.timestamp > previousItem.timestamp &&
      !isSameDay(previousItem.timestamp, itemFromSelector.timestamp)
    );

  const processedTimelineItem =
    item.type !== 'none' && itemFromSelector
      ? {
          type: 'collapseSet' as const,
          data: item,
          timestamp: itemFromSelector.timestamp,
        }
      : itemFromSelector;

  const isSelected =
    selectedMessageIds?.includes(messageId) ||
    (item.type !== 'none' &&
      item.messages.some(message => selectedMessageIds?.includes(message.id)));

  const {
    blockGroupLinkRequests,
    cancelAttachmentDownload,
    clearTargetedMessage: clearSelectedMessage,
    copyMessageText,
    doubleCheckMissingQuoteReference,
    kickOffAttachmentDownload,
    markAttachmentAsCorrupted,
    messageExpanded,
    onPinnedMessageRemove,
    openGiftBadge,
    retryDeleteForEveryone,
    retryMessageSend,
    saveAttachment,
    saveAttachments,
    sendPollVote,
    setMessageToEdit,
    showAttachmentDownloadStillInProgressToast,
    showConversation,
    showExpiredIncomingTapToViewToast,
    showExpiredOutgoingTapToViewToast,
    showMediaNoLongerAvailableToast,
    showSpoiler,
    startConversationWithSharedContact,
    targetMessage,
    toggleSelectMessage,
  } = useConversationsActions();

  const { changeLocation, pushPanelForConversation } = useNavActions();

  const {
    endPoll,
    reactToMessage,
    scrollToPinnedMessage,
    scrollToPollMessage,
    replyPrivately,
    scrollToQuotedMessage,
    setQuoteByMessageId,
  } = useComposerActions();

  const {
    showContactModal,
    showEditHistoryModal,
    showPinMessageDialog,
    showTapToViewNotAvailableModal,
    toggleMessageRequestActionsConfirmation,
    toggleDeleteMessagesModal,
    toggleEditNicknameAndNoteModal,
    toggleForwardMessagesModal,
    toggleSafetyNumberModal,
  } = useGlobalModalActions();
  const { showLightbox, showLightboxForViewOnceMedia } = useLightboxActions();
  const { viewStory } = useStoriesActions();
  const {
    onOutgoingAudioCallInConversation,
    onOutgoingVideoCallInConversation,
    returnToActiveCall,
  } = useCallingActions();
  const { markStickerAsFavorite } = useStickersActions();

  const onOpenEditNicknameAndNoteModal = useCallback(
    (contactId: string) => {
      toggleEditNicknameAndNoteModal({ conversationId: contactId });
    },
    [toggleEditNicknameAndNoteModal]
  );

  const onOpenMessageRequestActionsConfirmation = useCallback(
    (state: MessageRequestState) => {
      toggleMessageRequestActionsConfirmation({ conversationId, state });
    },
    [conversationId, toggleMessageRequestActionsConfirmation]
  );

  const handleClickCtaButton = useCallback(
    (callToActionId: string) => {
      if (callToActionId === 'donate') {
        void changeLocation({
          tab: NavTab.Settings,
          details: {
            page: SettingsPage.DonationsDonateFlow,
          },
        });
      } else {
        log.error(
          `handleClickCtaButton: Invalid message callToActionId ${callToActionId}`
        );
      }
    },
    [changeLocation]
  );

  const handleDebugMessage = useCallback(async () => {
    if (!isInternalFeaturesEnabled()) {
      return;
    }
    const message = await DataReader.getMessageById(messageId);
    // oxlint-disable-next-line no-console
    console.debug(message);
    await window.navigator.clipboard.writeText(
      JSON.stringify(message, null, 2)
    );
  }, [messageId]);

  const isSignalConvo = isSignalConversation({ id: conversationId });
  return (
    <TimelineItem
      item={processedTimelineItem}
      textFilterKey={
        matchesTextFilter
          ? JSON.stringify([
              conversationId,
              messageId,
              globalTextFilters,
              chatTextFilters,
            ])
          : undefined
      }
      isStarred={isStarred}
      canStarMessage={canStarMessage && hasLoadedStar}
      onToggleStarred={onToggleStarred}
      translationResult={translationResult}
      onTranslate={onTranslate}
      onHideTranslation={onHideTranslation}
      id={messageId}
      containerElementRef={containerElementRef}
      containerWidthBreakpoint={containerWidthBreakpoint}
      conversationId={conversationId}
      getPreferredBadge={getPreferredBadge}
      getSharedGroupNames={getSharedGroupNames}
      isNextItemCallingNotification={isNextItemCallingNotification}
      isTargeted={isTargeted}
      isSelectMode={selectedMessageIds != null}
      isSelected={isSelected}
      isSignalConversation={isSignalConvo}
      renderAudioAttachment={renderAudioAttachment}
      renderContact={renderContact}
      renderReactionPicker={renderReactionPicker}
      renderUniversalTimerNotification={renderUniversalTimerNotification}
      shouldCollapseAbove={shouldCollapseAbove}
      shouldCollapseBelow={shouldCollapseBelow}
      shouldHideMetadata={shouldHideMetadata}
      shouldRenderDateHeader={shouldRenderDateHeader}
      showEditHistoryModal={showEditHistoryModal}
      i18n={i18n}
      interactivity={interactivity}
      isBlocked={isBlocked}
      isGroup={isGroup}
      theme={theme}
      platform={platform}
      blockGroupLinkRequests={blockGroupLinkRequests}
      clearTargetedMessage={clearSelectedMessage}
      doubleCheckMissingQuoteReference={doubleCheckMissingQuoteReference}
      cancelAttachmentDownload={cancelAttachmentDownload}
      kickOffAttachmentDownload={kickOffAttachmentDownload}
      markAttachmentAsCorrupted={markAttachmentAsCorrupted}
      markStickerAsFavorite={markStickerAsFavorite}
      messageExpanded={messageExpanded}
      openGiftBadge={openGiftBadge}
      pushPanelForConversation={pushPanelForConversation}
      endPoll={endPoll}
      reactToMessage={reactToMessage}
      copyMessageText={copyMessageText}
      handleClickCtaButton={handleClickCtaButton}
      handleDebugMessage={handleDebugMessage}
      onOpenEditNicknameAndNoteModal={onOpenEditNicknameAndNoteModal}
      onOpenMessageRequestActionsConfirmation={
        onOpenMessageRequestActionsConfirmation
      }
      onOutgoingAudioCallInConversation={onOutgoingAudioCallInConversation}
      onOutgoingVideoCallInConversation={onOutgoingVideoCallInConversation}
      showPinMessageDialog={showPinMessageDialog}
      onPinnedMessageRemove={onPinnedMessageRemove}
      scrollToPinnedMessage={scrollToPinnedMessage}
      retryDeleteForEveryone={retryDeleteForEveryone}
      onCancelSend={cancelTimestamp == null ? undefined : onCancelSend}
      retryMessageSend={retryMessageSend}
      sendPollVote={sendPollVote}
      renderItem={renderItem}
      returnToActiveCall={returnToActiveCall}
      saveAttachment={saveAttachment}
      saveAttachments={saveAttachments}
      scrollToPollMessage={scrollToPollMessage}
      scrollToQuotedMessage={scrollToQuotedMessage}
      targetMessage={targetMessage}
      targetedMessage={targetedMessage}
      setQuoteByMessageId={setQuoteByMessageId}
      replyPrivately={replyPrivately}
      setMessageToEdit={setMessageToEdit}
      showContactModal={showContactModal}
      showConversation={showConversation}
      showAttachmentDownloadStillInProgressToast={
        showAttachmentDownloadStillInProgressToast
      }
      showExpiredIncomingTapToViewToast={showExpiredIncomingTapToViewToast}
      showExpiredOutgoingTapToViewToast={showExpiredOutgoingTapToViewToast}
      showLightbox={showLightbox}
      showLightboxForViewOnceMedia={showLightboxForViewOnceMedia}
      showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
      showSpoiler={showSpoiler}
      showTapToViewNotAvailableModal={showTapToViewNotAvailableModal}
      startConversationWithSharedContact={startConversationWithSharedContact}
      toggleDeleteMessagesModal={toggleDeleteMessagesModal}
      toggleForwardMessagesModal={toggleForwardMessagesModal}
      toggleSafetyNumberModal={toggleSafetyNumberModal}
      viewStory={viewStory}
      toggleSelectMessage={toggleSelectMessage}
    />
  );
});
