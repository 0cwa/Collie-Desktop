// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useCallback, useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { DataReader } from '../../sql/Client.preload.ts';
import type { StarredMessagePreloadData } from '../../sql/server/starredMessages.std.ts';
import { TargetedMessageSource } from '../ducks/conversationsEnums.std.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useNavActions } from '../ducks/nav.std.ts';
import {
  getConversationByIdSelector,
  getMessages,
} from '../selectors/conversations.dom.ts';
import { getIntl } from '../selectors/user.std.ts';
import { NavTab } from '../../types/Nav.std.ts';
import { drop } from '../../util/drop.std.ts';
import { subscribeToStarredMessages } from '../../services/starredMessagesEvents.std.ts';
import { createStarredMessagesLoader } from '../../services/starredMessagesLoader.std.ts';

export type SmartStarredMessagesPanelProps = Readonly<{
  conversationId?: string;
}>;

export const SmartStarredMessagesPanel = memo(
  function SmartStarredMessagesPanel(props: SmartStarredMessagesPanelProps) {
    const i18n = useSelector(getIntl);
    const conversationSelector = useSelector(getConversationByIdSelector);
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
          return DataReader.getStarredMessages(props.conversationId);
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
    }, [messages, props.conversationId]);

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
        if (props.conversationId == null) {
          await changeLocation({
            tab: NavTab.Chats,
            details: { conversationId: target.conversationId },
          });
        } else {
          await popPanelForConversation();
        }
        await targetMessage(
          messageId,
          target.conversationId,
          TargetedMessageSource.NavigateToMessage
        );
      },
      [
        changeLocation,
        popPanelForConversation,
        props.conversationId,
        starred,
        targetMessage,
      ]
    );

    return (
      <section
        aria-label={i18n('icu:StarredMessagesPanel__Title')}
        aria-busy={starred == null}
      >
        <h2>{i18n('icu:StarredMessagesPanel__Title')}</h2>
        {starred?.length === 0 && (
          <p>{i18n('icu:StarredMessagesPanel__Empty')}</p>
        )}
        {starred != null && starred.length > 0 && (
          <ul>
            {starred.map(message => {
              const conversation = conversationSelector(message.conversationId);
              return (
                <li key={message.id}>
                  {props.conversationId == null && conversation && (
                    <p>{conversation.title}</p>
                  )}
                  <p>
                    {message.body || i18n('icu:StarredMessagesPanel__NoText')}
                  </p>
                  <AxoButton.Root
                    variant="implied-secondary"
                    size="md"
                    onClick={() => drop(handleJump(message.id))}
                  >
                    {i18n('icu:StarredMessagesPanel__JumpToMessage')}
                  </AxoButton.Root>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }
);
