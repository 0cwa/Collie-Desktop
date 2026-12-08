// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useId, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoScrollArea } from '../../axo/AxoScrollArea.dom.tsx';
import { AxoSymbol } from '../../axo/AxoSymbol.dom.tsx';
import { AxoTabs } from '../../axo/AxoTabs.dom.tsx';
import { AxoItem } from '../../axo/items/AxoItem.dom.tsx';
import { AxoList } from '../../axo/items/AxoList.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { Avatar } from '../../components/Avatar.dom.tsx';
import { GroupHubDirectory } from '../../components/GroupHubDirectory.dom.tsx';
import { GroupHubEditor } from '../../components/GroupHubEditor.dom.tsx';
import { getPublishedGroupHubSettings } from '../../services/publishedGroupHubs.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { PanelType } from '../../types/Panels.std.ts';
import { getGroupHubDirectoryOptions } from '../../util/getGroupHubDirectoryOptions.std.ts';
import {
  getGroupHubsForAci,
  getResolvedGroupHubMembers,
  isJoinedGroupV2,
  updateGroupHubSelection,
  type JoinedGroupV2,
} from '../../util/groupHubs.dom.ts';
import { isConversationUnread } from '../../util/isConversationUnread.std.ts';
import { isDone as isRegistrationDone } from '../../util/registration.dom.ts';
import { useComposerActions } from '../ducks/composer.preload.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useItemsActions } from '../ducks/items.preload.ts';
import { getAllConversations } from '../selectors/conversations.dom.ts';
import { getItems } from '../selectors/items.dom.ts';
import { getSelectedConversationId } from '../selectors/nav.std.ts';
import { getIntl, getUserACI } from '../selectors/user.std.ts';
import { PublishedGroupHubPanel } from './PublishedGroupHubPanel.preload.tsx';

function useLocalGroupHubs() {
  const ourAci = useSelector(getUserACI);
  const items = useSelector(getItems);
  const conversations = useSelector(getAllConversations);
  const selectedConversationId = useSelector(getSelectedConversationId);
  const { putItem } = useItemsActions();
  const { showConversation } = useConversationsActions();

  const joinedGroups = useMemo(
    () => conversations.filter(isJoinedGroupV2),
    [conversations]
  );
  const conversationsByGroupId = useMemo(
    () => new Map(joinedGroups.map(group => [group.groupId, group] as const)),
    [joinedGroups]
  );

  function isCurrentAccount() {
    return (
      ourAci && isRegistrationDone() && itemStorage.user.getAci() === ourAci
    );
  }

  function saveHub(groupId: string, selectedGroupIds: ReadonlyArray<string>) {
    if (!isCurrentAccount()) {
      return false;
    }

    const updatedGroupHubs = updateGroupHubSelection(
      itemStorage.get('groupHubs'),
      ourAci,
      groupId,
      selectedGroupIds,
      new Set(conversationsByGroupId.keys())
    );
    if (!updatedGroupHubs) {
      return false;
    }

    void putItem('groupHubs', updatedGroupHubs);
    return true;
  }

  function openGroup(groupId: string, withHub = false) {
    const conversation = conversationsByGroupId.get(groupId);
    if (conversation && isCurrentAccount()) {
      void showConversation({
        conversationId: conversation.id,
        panel: withHub
          ? {
              type: PanelType.GroupHub,
              args: {
                previousConversationId:
                  selectedConversationId === conversation.id
                    ? undefined
                    : selectedConversationId,
              },
            }
          : undefined,
      });
    }
  }

  return {
    ourAci,
    joinedGroups,
    conversationsByGroupId,
    selectedByGroup: getGroupHubsForAci(items.groupHubs, ourAci),
    followedHubs: ourAci
      ? getPublishedGroupHubSettings(items.publishedGroupHubs, ourAci).following
      : {},
    saveHub,
    openGroup,
  };
}

export function useGroupHubSummary(): Readonly<{
  canOpenGroupHubs: boolean;
  configuredHubsCount: number;
  canAddHub: boolean;
}> {
  const ourAci = useSelector(getUserACI);
  const items = useSelector(getItems);
  const conversations = useSelector(getAllConversations);

  return useMemo(() => {
    if (!ourAci) {
      return {
        canOpenGroupHubs: false,
        configuredHubsCount: 0,
        canAddHub: false,
      };
    }
    const joinedGroups = conversations.filter(isJoinedGroupV2);
    const selectedByGroup = getGroupHubsForAci(items.groupHubs, ourAci);
    const followedHubs = getPublishedGroupHubSettings(
      items.publishedGroupHubs,
      ourAci
    ).following;
    const configuredHubsCount = joinedGroups.filter(
      group => group.groupId in selectedByGroup || group.id in followedHubs
    ).length;
    const canAddHub = joinedGroups.some(
      group => !(group.groupId in selectedByGroup)
    );
    return {
      canOpenGroupHubs: joinedGroups.length > 0,
      configuredHubsCount,
      canAddHub,
    };
  }, [conversations, items.groupHubs, items.publishedGroupHubs, ourAci]);
}

function getRoomUnreadBadge(
  room: JoinedGroupV2,
  markedUnreadLabel: string
): Readonly<{ count?: number; label: string }> | null {
  if (!isConversationUnread(room)) {
    return null;
  }
  if (room.unreadCount && room.unreadCount > 0) {
    return {
      count: room.unreadCount,
      label: String(room.unreadCount),
    };
  }
  return { label: markedUnreadLabel };
}

function RoomUnreadPill({
  count,
  label,
}: Readonly<{ count?: number; label: string }>) {
  if (count != null) {
    return (
      <span
        aria-label={label}
        className={tw(
          'flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 type-body-small font-semibold text-primary-oncolor tabular-nums'
        )}
      >
        {count}
      </span>
    );
  }
  return (
    <span
      aria-label={label}
      className={tw('size-2.5 shrink-0 rounded-full bg-accent')}
    />
  );
}

export type SmartGroupHubsViewProps = Readonly<{
  isAdding: boolean;
  onStartAdding: () => void;
  onStopAdding: () => void;
}>;

/**
 * Full-height Group Hubs view inside the LeftPane sidebar. Replaces the old
 * permanent top-of-chat-list box so Group Hubs takes zero vertical space above
 * chats while working cleanly at desktop and 360-420px phone widths.
 */
export const SmartGroupHubsView = memo(function SmartGroupHubsView({
  isAdding,
  onStartAdding,
  onStopAdding,
}: SmartGroupHubsViewProps) {
  const i18n = useSelector(getIntl);
  const {
    ourAci,
    joinedGroups,
    conversationsByGroupId,
    selectedByGroup,
    followedHubs,
    saveHub,
    openGroup,
  } = useLocalGroupHubs();

  const configuredGroups = joinedGroups.filter(
    group => group.groupId in selectedByGroup || group.id in followedHubs
  );
  const otherGroups = joinedGroups.filter(
    group => !(group.groupId in selectedByGroup)
  );

  if (!ourAci) {
    return null;
  }

  return (
    <section
      className={tw('flex min-h-0 flex-1 flex-col')}
      aria-label={i18n('icu:GroupHubs__Title')}
      data-testid="GroupHubsView"
    >
      <div className={tw('min-h-0 flex-1')}>
        <AxoScrollArea.Root
          scrollbarWidth="thin"
          scrollbarVisibility="as-needed"
        >
          <AxoScrollArea.Hint edge="top" />
          <AxoScrollArea.Viewport>
            <AxoScrollArea.Content>
              {configuredGroups.length === 0 ? (
                <div
                  className={tw(
                    'flex flex-col items-center justify-center gap-3 px-6 py-12 text-center'
                  )}
                >
                  <div
                    className={tw(
                      'flex size-12 items-center justify-center rounded-full bg-primary text-secondary'
                    )}
                  >
                    <AxoSymbol.Icon symbol="group" size={24} label={null} />
                  </div>
                  <p className={tw('type-body-medium text-secondary')}>
                    {i18n(
                      joinedGroups.length === 0
                        ? 'icu:GroupHubs__JoinGroupFirst'
                        : 'icu:GroupHubs__EmptyList'
                    )}
                  </p>
                  <p className={tw('type-body-small text-secondary')}>
                    {i18n('icu:GroupHubs__OnlyOnThisDevice')}
                  </p>
                  {otherGroups.length > 0 && (
                    <div className={tw('pt-2')}>
                      <AxoButton.Root
                        size="md"
                        variant="strong-primary"
                        symbol="plus"
                        onClick={onStartAdding}
                      >
                        {i18n('icu:GroupHubs__Add')}
                      </AxoButton.Root>
                    </div>
                  )}
                </div>
              ) : (
                <div className={tw('flex flex-col gap-2 px-3 pt-1 pb-4')}>
                  <p className={tw('px-2 type-body-small text-secondary')}>
                    {i18n('icu:GroupHubs__OnlyOnThisDevice')}
                  </p>
                  <AxoItem.Group spacing="sm">
                    {configuredGroups.map(group => {
                      const rooms = getResolvedGroupHubMembers(
                        selectedByGroup[group.groupId] ?? [],
                        conversationsByGroupId,
                        group.groupId
                      );
                      const unreadRoomsTotal = rooms.reduce(
                        (total, room) => total + (room.unreadCount ?? 0),
                        0
                      );
                      const hasMarkedUnread = rooms.some(
                        room => room.markedUnread && !room.unreadCount
                      );
                      const description = followedHubs[group.id]
                        ? i18n('icu:PublishedGroupHub__Title')
                        : i18n('icu:GroupHubs__RoomCount', {
                            count: rooms.length,
                          });
                      let hubUnreadPill = null;
                      if (unreadRoomsTotal > 0) {
                        hubUnreadPill = (
                          <RoomUnreadPill
                            count={unreadRoomsTotal}
                            label={String(unreadRoomsTotal)}
                          />
                        );
                      } else if (hasMarkedUnread) {
                        hubUnreadPill = (
                          <RoomUnreadPill
                            label={i18n('icu:GroupHubs__MarkedUnread')}
                          />
                        );
                      }
                      return (
                        <AxoItem.Root key={group.groupId}>
                          <AxoItem.Leading>
                            <Avatar
                              avatarPlaceholderGradient={
                                group.avatarPlaceholderGradient
                              }
                              avatarUrl={group.avatarUrl}
                              badge={undefined}
                              color={group.color}
                              conversationType="group"
                              hasAvatar={group.hasAvatar}
                              i18n={i18n}
                              size={36}
                              title={group.title}
                            />
                          </AxoItem.Leading>
                          <AxoItem.Content>
                            <AxoItem.Label>
                              <span className={tw('wrap-anywhere')}>
                                {group.title}
                              </span>
                            </AxoItem.Label>
                            <AxoItem.Description>
                              {description}
                            </AxoItem.Description>
                            <AxoItem.HiddenTrigger
                              label={group.title}
                              onClick={() => openGroup(group.groupId, true)}
                            />
                            <AxoItem.Trailing>
                              <div className={tw('flex items-center gap-2')}>
                                {hubUnreadPill}
                                <AxoItem.Arrow kind="next" />
                              </div>
                            </AxoItem.Trailing>
                          </AxoItem.Content>
                        </AxoItem.Root>
                      );
                    })}
                  </AxoItem.Group>
                </div>
              )}
            </AxoScrollArea.Content>
          </AxoScrollArea.Viewport>
        </AxoScrollArea.Root>
      </div>
      {isAdding && otherGroups.length > 0 && (
        <GroupHubEditor
          key={ourAci}
          i18n={i18n}
          joinedGroups={joinedGroups}
          generalGroups={otherGroups}
          selectedByGroup={selectedByGroup}
          onClose={onStopAdding}
          onSave={(groupId, selectedGroupIds) => {
            if (saveHub(groupId, selectedGroupIds)) {
              onStopAdding();
              openGroup(groupId, true);
            }
          }}
        />
      )}
    </section>
  );
});

export const SmartGroupHubPanel = memo(function SmartGroupHubPanel({
  conversationId,
}: Readonly<{ conversationId: string }>) {
  const i18n = useSelector(getIntl);
  const {
    ourAci,
    joinedGroups,
    conversationsByGroupId,
    selectedByGroup,
    followedHubs,
    saveHub,
    openGroup,
  } = useLocalGroupHubs();
  const { stageGroupHubDirectory } = useComposerActions();
  const [isEditing, setIsEditing] = useState(false);
  const [isPreparingMessage, setIsPreparingMessage] = useState(false);
  const titleId = useId();
  const general = joinedGroups.find(group => group.id === conversationId);
  const [tab, setTab] = useState(
    followedHubs[conversationId] &&
      general &&
      !(general.groupId in selectedByGroup)
      ? 'published'
      : 'local'
  );

  if (!general || !ourAci) {
    return (
      <p className={tw('mx-4 my-8 type-body-medium text-secondary')}>
        {i18n('icu:GroupHubs__Unavailable')}
      </p>
    );
  }

  const rooms = getResolvedGroupHubMembers(
    selectedByGroup[general.groupId] ?? [],
    conversationsByGroupId,
    general.groupId
  );
  const canSendMessage =
    general.acceptedMessageRequest &&
    !general.isBlocked &&
    (!general.announcementsOnly || general.areWeAdmin);

  return (
    <section
      className={tw('mx-auto flex w-full max-w-[600px] flex-col pt-4 pb-8')}
      aria-labelledby={titleId}
    >
      <div className={tw('flex items-center gap-3')}>
        <Avatar
          avatarPlaceholderGradient={general.avatarPlaceholderGradient}
          avatarUrl={general.avatarUrl}
          badge={undefined}
          color={general.color}
          conversationType="group"
          hasAvatar={general.hasAvatar}
          i18n={i18n}
          size={48}
          title={general.title}
        />
        <div className={tw('min-w-0 flex-1')}>
          <h2
            id={titleId}
            className={tw('type-title-large wrap-anywhere text-primary')}
          >
            {general.title}
          </h2>
          <p className={tw('type-body-small text-secondary')}>
            {i18n('icu:GroupHubs__RoomCount', { count: rooms.length })}
          </p>
        </div>
      </div>

      <div className={tw('mt-5')}>
        <AxoTabs.Root value={tab} onValueChange={setTab}>
          <AxoTabs.List>
            <AxoTabs.Trigger value="local">
              {i18n('icu:PublishedGroupHub__LocalTab')}
            </AxoTabs.Trigger>
            <AxoTabs.Trigger value="published">
              {i18n('icu:PublishedGroupHub__Title')}
            </AxoTabs.Trigger>
          </AxoTabs.List>
          <AxoTabs.Content value="published">
            <PublishedGroupHubPanel
              ownerAci={ourAci}
              general={general}
              joinedGroups={joinedGroups}
            />
          </AxoTabs.Content>
          <AxoTabs.Content value="local">
            <p className={tw('mt-3 type-body-small text-secondary')}>
              {i18n('icu:GroupHubs__OnlyOnThisDevice')}
            </p>

            <div
              className={tw('mt-4 flex shrink-0 flex-wrap items-center gap-2')}
            >
              <AxoButton.Root
                size="md"
                symbol="pencil"
                variant={
                  rooms.length === 0 ? 'strong-primary' : 'subtle-secondary'
                }
                disabled={joinedGroups.length === 1}
                onClick={() => setIsEditing(true)}
              >
                {i18n('icu:GroupHubs__EditRooms')}
              </AxoButton.Root>
              {canSendMessage && (
                <AxoButton.Root
                  size="md"
                  symbol="share"
                  variant="subtle-secondary"
                  disabled={rooms.length === 0}
                  onClick={() => setIsPreparingMessage(true)}
                >
                  {i18n('icu:GroupHubDirectory__Open')}
                </AxoButton.Root>
              )}
            </div>

            <div className={tw('mt-6')}>
              <AxoList.Root>
                <AxoList.Header>
                  <AxoList.Label>{i18n('icu:GroupHubs__Rooms')}</AxoList.Label>
                </AxoList.Header>
                {rooms.length === 0 ? (
                  <p
                    className={tw('px-1 py-2 type-body-medium text-secondary')}
                  >
                    {i18n(
                      joinedGroups.length === 1
                        ? 'icu:GroupHubs__NoOtherRooms'
                        : 'icu:GroupHubs__Empty'
                    )}
                  </p>
                ) : (
                  <AxoList.Body>
                    <AxoItem.Group spacing="sm">
                      {rooms.map(room => {
                        const unreadBadge = getRoomUnreadBadge(
                          room,
                          i18n('icu:GroupHubs__MarkedUnread')
                        );
                        return (
                          <AxoItem.Root key={room.groupId}>
                            <AxoItem.Leading>
                              <Avatar
                                avatarPlaceholderGradient={
                                  room.avatarPlaceholderGradient
                                }
                                avatarUrl={room.avatarUrl}
                                badge={undefined}
                                color={room.color}
                                conversationType="group"
                                hasAvatar={room.hasAvatar}
                                i18n={i18n}
                                size={36}
                                title={room.title}
                              />
                            </AxoItem.Leading>
                            <AxoItem.Content>
                              <AxoItem.Label>
                                <span className={tw('wrap-anywhere')}>
                                  {room.title}
                                </span>
                              </AxoItem.Label>
                              <AxoItem.HiddenTrigger
                                label={i18n('icu:GroupHubs__OpenRoom', {
                                  roomName: room.title,
                                })}
                                onClick={() => openGroup(room.groupId)}
                              />
                              <AxoItem.Trailing>
                                <div className={tw('flex items-center gap-2')}>
                                  {unreadBadge && (
                                    <RoomUnreadPill
                                      count={unreadBadge.count}
                                      label={unreadBadge.label}
                                    />
                                  )}
                                  <AxoItem.Arrow kind="next" />
                                </div>
                              </AxoItem.Trailing>
                            </AxoItem.Content>
                          </AxoItem.Root>
                        );
                      })}
                    </AxoItem.Group>
                  </AxoList.Body>
                )}
              </AxoList.Root>
            </div>

            {isEditing && (
              <GroupHubEditor
                key={`${ourAci}:${general.groupId}`}
                i18n={i18n}
                joinedGroups={joinedGroups}
                fixedGroupId={general.groupId}
                selectedByGroup={selectedByGroup}
                onClose={() => setIsEditing(false)}
                onSave={(groupId, selectedGroupIds) => {
                  if (saveHub(groupId, selectedGroupIds)) {
                    setIsEditing(false);
                  }
                }}
              />
            )}
            {isPreparingMessage && (
              <GroupHubDirectory
                key={`${ourAci}:${general.groupId}`}
                i18n={i18n}
                mode="share"
                generalName={general.title}
                groups={getGroupHubDirectoryOptions(rooms)}
                onClose={() => setIsPreparingMessage(false)}
                submit={(selection, preview) =>
                  stageGroupHubDirectory({
                    ownerAci: ourAci,
                    generalGroupId: general.groupId,
                    selection,
                    preview,
                  })
                }
              />
            )}
          </AxoTabs.Content>
        </AxoTabs.Root>
      </div>
    </section>
  );
});
