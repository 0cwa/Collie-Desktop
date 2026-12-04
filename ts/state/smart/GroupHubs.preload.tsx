// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useId, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoTabs } from '../../axo/AxoTabs.dom.tsx';
import { AxoClickableItem } from '../../axo/items/AxoClickableItem.dom.tsx';
import { AxoItem } from '../../axo/items/AxoItem.dom.tsx';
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
} from '../../util/groupHubs.dom.ts';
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

export const SmartGroupHubs = memo(function SmartGroupHubs() {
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
  const [isExpanded, setIsExpanded] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const groupListId = useId();
  const configuredGroups = joinedGroups.filter(
    group => group.groupId in selectedByGroup || group.id in followedHubs
  );
  const otherGroups = joinedGroups.filter(
    group => !(group.groupId in selectedByGroup)
  );

  if (!ourAci || joinedGroups.length === 0) {
    return null;
  }

  return (
    <section
      className={tw('px-4 pb-2')}
      aria-label={i18n('icu:GroupHubs__Title')}
    >
      <div className={tw('flex min-h-9 items-center justify-between gap-2')}>
        <h2 className={tw('type-body-medium font-semibold text-primary')}>
          {configuredGroups.length > 0 ? (
            <AxoButton.Root
              size="sm"
              variant="implied-secondary"
              arrow={isExpanded ? 'collapse' : 'expand'}
              expanded={isExpanded}
              controls={groupListId}
              onClick={() => setIsExpanded(expanded => !expanded)}
            >
              {i18n('icu:GroupHubs__Title')}
            </AxoButton.Root>
          ) : (
            i18n('icu:GroupHubs__Title')
          )}
        </h2>
        {otherGroups.length > 0 && (
          <AxoButton.Root
            size="sm"
            variant="implied-secondary"
            onClick={() => setIsAdding(true)}
          >
            {i18n('icu:GroupHubs__Add')}
          </AxoButton.Root>
        )}
      </div>
      <div
        id={groupListId}
        hidden={!isExpanded}
        className={tw('max-h-36 overflow-y-auto')}
      >
        <AxoItem.Group spacing="sm">
          {configuredGroups.map(group => (
            <AxoClickableItem.Root
              key={group.groupId}
              symbol="group"
              label={group.title}
              description={
                followedHubs[group.id]
                  ? i18n('icu:PublishedGroupHub__Title')
                  : i18n('icu:GroupHubs__RoomCount', {
                      count: getResolvedGroupHubMembers(
                        selectedByGroup[group.groupId] ?? [],
                        conversationsByGroupId,
                        group.groupId
                      ).length,
                    })
              }
              arrow="next"
              onClick={() => openGroup(group.groupId, true)}
            />
          ))}
        </AxoItem.Group>
      </div>
      {isAdding && otherGroups.length > 0 && (
        <GroupHubEditor
          key={ourAci}
          i18n={i18n}
          joinedGroups={joinedGroups}
          generalGroups={otherGroups}
          selectedByGroup={selectedByGroup}
          onClose={() => setIsAdding(false)}
          onSave={(groupId, selectedGroupIds) => {
            if (saveHub(groupId, selectedGroupIds)) {
              setIsAdding(false);
              setIsExpanded(true);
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
      className={tw(
        'mx-auto flex h-full max-w-[600px] flex-col px-2 pt-6 pb-5'
      )}
      aria-labelledby={titleId}
    >
      <h2
        id={titleId}
        className={tw('type-title-large wrap-anywhere text-primary')}
      >
        {general.title}
      </h2>
      <div className={tw('mt-4 min-h-0 flex-1 overflow-y-auto')}>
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
            <p className={tw('mt-3 type-body-medium text-secondary')}>
              {i18n('icu:GroupHubs__OnlyOnThisDevice')}
            </p>

            <div
              className={tw('mt-5 flex shrink-0 flex-wrap items-center gap-2')}
            >
              <AxoButton.Root
                size="md"
                variant="implied-secondary"
                onClick={() => openGroup(general.groupId)}
              >
                {i18n('icu:GroupHubs__OpenChat')}
              </AxoButton.Root>
              <AxoButton.Root
                size="md"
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
                  variant="implied-secondary"
                  disabled={rooms.length === 0}
                  onClick={() => setIsPreparingMessage(true)}
                >
                  {i18n('icu:GroupHubDirectory__Open')}
                </AxoButton.Root>
              )}
            </div>

            <h3
              className={tw(
                'mt-7 mb-2 type-body-medium font-semibold text-primary'
              )}
            >
              {i18n('icu:GroupHubs__Rooms')}
            </h3>
            {rooms.length === 0 ? (
              <p className={tw('type-body-medium text-secondary')}>
                {i18n(
                  joinedGroups.length === 1
                    ? 'icu:GroupHubs__NoOtherRooms'
                    : 'icu:GroupHubs__Empty'
                )}
              </p>
            ) : (
              <div className={tw('min-h-0 overflow-y-auto p-1')}>
                <AxoItem.Group spacing="sm">
                  {rooms.map(room => (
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
                          size={32}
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
                          <AxoItem.Arrow kind="next" />
                        </AxoItem.Trailing>
                      </AxoItem.Content>
                    </AxoItem.Root>
                  ))}
                </AxoItem.Group>
              </div>
            )}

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
