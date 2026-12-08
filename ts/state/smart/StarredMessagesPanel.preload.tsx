// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  StarredMessagesPanel,
  type StarredMessageCardAttachment,
  type StarredMessageCardItem,
} from '../../components/StarredMessagesPanel.dom.tsx';
import { DataReader } from '../../sql/Client.dom.ts';
import type { StarredMessagePreloadData } from '../../sql/server/starredMessages.std.ts';
import { TargetedMessageSource } from '../ducks/conversationsEnums.std.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useNavActions } from '../ducks/nav.std.ts';
import {
  getConversationByIdSelector,
  getConversationByServiceIdSelector,
  getMe,
  getMessages,
} from '../selectors/conversations.dom.ts';
import { getIntl, getTheme } from '../selectors/user.std.ts';
import { NavTab } from '../../types/Nav.std.ts';
import { drop } from '../../util/drop.std.ts';
import { setMessageStarred } from '../../services/starredMessages.dom.ts';
import { subscribeToStarredMessages } from '../../services/starredMessagesEvents.std.ts';
import { createStarredMessagesLoader } from '../../services/starredMessagesLoader.std.ts';
import { isServiceIdString } from '../../types/ServiceId.std.ts';

export type SmartStarredMessagesPanelProps = Readonly<{
  conversationId?: string;
  hideHeader?: boolean;
  onJumpComplete?: () => void;
}>;

function resolveAttachmentKind(
  row: StarredMessagePreloadData
): StarredMessageCardAttachment['kind'] | null {
  if (row.hasSticker) {
    return 'sticker';
  }
  if (row.attachmentCount <= 0) {
    return null;
  }
  const contentType = row.attachmentContentType?.toLowerCase() ?? '';
  if (contentType.startsWith('image/')) {
    return 'photo';
  }
  if (contentType.startsWith('video/')) {
    return 'video';
  }
  if (contentType.startsWith('audio/')) {
    return 'audio';
  }
  return 'file';
}

export const SmartStarredMessagesPanel = memo(
  function SmartStarredMessagesPanel({
    conversationId,
    hideHeader = false,
    onJumpComplete,
  }: SmartStarredMessagesPanelProps) {
    const i18n = useSelector(getIntl);
    const theme = useSelector(getTheme);
    const conversationSelector = useSelector(getConversationByIdSelector);
    const conversationByServiceIdSelector = useSelector(
      getConversationByServiceIdSelector
    );
    const me = useSelector(getMe);
    const messages = useSelector(getMessages);
    const [starred, setStarred] =
      useState<ReadonlyArray<StarredMessagePreloadData>>();
    const { targetMessage } = useConversationsActions();
    const { changeLocation, popPanelForConversation } = useNavActions();

    useEffect(() => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const { refresh, invalidate } = createStarredMessagesLoader(
        () => {
          clearTimeout(timeout);
          return DataReader.getStarredMessages(conversationId);
        },
        rows => {
          const now = Date.now();
          const visibleRows = rows.filter(({ id, expiresAt }) => {
            const loadedMessage = messages[id];
            return (
              !loadedMessage?.deletedForEveryone &&
              !loadedMessage?.isErased &&
              (expiresAt == null || expiresAt > now)
            );
          });
          setStarred(visibleRows);
          const nextRefresh = visibleRows.reduce(
            (deadline, { expiresAt }) =>
              Math.min(deadline, expiresAt ?? deadline),
            now + 30_000
          );
          timeout = setTimeout(
            () => {
              // Hide expired text before making the next round trip to SQL.
              const refreshedAt = Date.now();
              setStarred(current =>
                current?.filter(
                  ({ expiresAt }) =>
                    expiresAt == null || expiresAt > refreshedAt
                )
              );
              drop(refresh());
            },
            Math.max(0, nextRefresh - Date.now())
          );
        }
      );

      const unsubscribe = subscribeToStarredMessages(removedIds => {
        if (removedIds.length > 0) {
          const removed = new Set(removedIds);
          setStarred(current => current?.filter(row => !removed.has(row.id)));
        }
        drop(refresh());
      });
      drop(refresh());
      return () => {
        invalidate();
        clearTimeout(timeout);
        unsubscribe();
      };
    }, [messages, conversationId]);

    const handleJump = useCallback(
      async (messageId: string) => {
        // Recheck the live row before acting on a result that may have gone stale.
        if (!(await DataReader.isMessageStarred(messageId))) {
          setStarred(current => current?.filter(item => item.id !== messageId));
          return;
        }
        const target = starred?.find(item => item.id === messageId);
        if (target == null) {
          return;
        }
        if (conversationId == null) {
          await changeLocation({
            tab: NavTab.Chats,
            details: { conversationId: target.conversationId },
          });
        } else {
          await popPanelForConversation();
        }
        onJumpComplete?.();
        await targetMessage(
          messageId,
          target.conversationId,
          TargetedMessageSource.NavigateToMessage
        );
      },
      [
        changeLocation,
        conversationId,
        onJumpComplete,
        popPanelForConversation,
        starred,
        targetMessage,
      ]
    );

    const handleUnstar = useCallback(async (messageId: string) => {
      const result = await setMessageStarred(messageId, false);
      if (result) {
        setStarred(current => current?.filter(item => item.id !== messageId));
      }
    }, []);

    const items = useMemo<ReadonlyArray<StarredMessageCardItem> | undefined>(
      () =>
        starred?.map(row => {
          const conversation = conversationSelector(row.conversationId);
          const loadedMessage = messages[row.id];
          const isOutgoing = row.type === 'outgoing';
          const senderFromServiceId =
            row.sourceServiceId && isServiceIdString(row.sourceServiceId)
              ? conversationByServiceIdSelector(row.sourceServiceId)
              : undefined;
          const sender = isOutgoing
            ? me
            : (senderFromServiceId ??
              (conversation?.type === 'direct' ? conversation : undefined));

          const senderTitle = isOutgoing
            ? i18n('icu:you')
            : (sender?.title ??
              conversation?.title ??
              i18n('icu:unknownContact'));

          const showContextConversation =
            conversationId == null &&
            conversation != null &&
            (conversation.type === 'group' || isOutgoing);

          const attachmentKind = resolveAttachmentKind(row);
          const loadedAttachment = loadedMessage?.attachments?.[0];
          const thumbnailUrl =
            loadedAttachment?.thumbnail?.url ??
            (attachmentKind === 'photo' ? loadedAttachment?.url : undefined);

          const attachment: StarredMessageCardAttachment | undefined =
            attachmentKind
              ? {
                  kind: attachmentKind,
                  fileName: row.attachmentFileName,
                  thumbnailUrl: thumbnailUrl ?? null,
                  extraCount: Math.max(0, row.attachmentCount - 1),
                }
              : undefined;

          let senderConversationType: 'direct' | 'group' = 'direct';
          if (sender == null && conversation?.type === 'group') {
            senderConversationType = 'group';
          }

          return {
            id: row.id,
            conversationId: row.conversationId,
            senderTitle,
            senderProfileName: sender?.profileName,
            senderAvatarUrl: sender?.avatarUrl ?? conversation?.avatarUrl,
            senderAvatarPlaceholderGradient:
              sender?.avatarPlaceholderGradient ??
              conversation?.avatarPlaceholderGradient,
            senderColor: sender?.color ?? conversation?.color,
            senderConversationType,
            senderNoteToSelf: Boolean(isOutgoing && conversation?.isMe),
            contextConversationTitle: showContextConversation
              ? conversation.title
              : undefined,
            body: row.body,
            sentAt: row.sentAt ?? loadedMessage?.timestamp ?? null,
            attachment,
          };
        }),
      [
        conversationByServiceIdSelector,
        conversationId,
        conversationSelector,
        i18n,
        me,
        messages,
        starred,
      ]
    );

    return (
      <StarredMessagesPanel
        i18n={i18n}
        theme={theme}
        items={items}
        isScopedToConversation={conversationId != null}
        hideHeader={hideHeader}
        onJumpToMessage={messageId => drop(handleJump(messageId))}
        onUnstarMessage={messageId => drop(handleUnstar(messageId))}
      />
    );
  }
);
