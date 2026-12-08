// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState, type JSX } from 'react';
import { useSelector } from 'react-redux';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { AxoClickableItem } from '../../axo/items/AxoClickableItem.dom.tsx';
import { AxoItem } from '../../axo/items/AxoItem.dom.tsx';
import { AxoList } from '../../axo/items/AxoList.dom.tsx';
import { AxoRadioGroupList } from '../../axo/items/AxoRadioGroupList.dom.tsx';
import { AxoTextItem } from '../../axo/items/AxoTextItem.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { Avatar } from '../../components/Avatar.dom.tsx';
import { GroupHubDirectory } from '../../components/GroupHubDirectory.dom.tsx';
import { startJoinViaLink } from '../../groups/joinViaLink.preload.ts';
import type { ConversationModel } from '../../models/conversations.preload.ts';
import { observePublishedGroupHubSource } from '../../services/publishedGroupHubSources.std.ts';
import {
  canUsePublishedGroupHub,
  followPublishedGroupHub,
  getPublishedGroupHubPreview,
  getPublishedGroupHubSettings,
  listPublishedGroupHubOrganizers,
  loadPublishedGroupHubDirectory,
  stopFollowingPublishedGroupHub,
  type PublishedGroupHubOrganizer,
  type PublishedGroupHubFollow,
} from '../../services/publishedGroupHubs.preload.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import { drop } from '../../util/drop.std.ts';
import { getGroupHubDirectoryOptions } from '../../util/getGroupHubDirectoryOptions.std.ts';
import { type JoinedGroupV2 } from '../../util/groupHubs.dom.ts';
import {
  parsePublishedGroupHubDirectory,
  type PublishedGroupHubRoom,
} from '../../util/publishedGroupHubDirectory.node.ts';
import { groupInvitesRoute } from '../../util/signalRoutes.std.ts';
import { useComposerActions } from '../ducks/composer.preload.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { getConversationByServiceIdSelector } from '../selectors/conversations.dom.ts';
import { getItems } from '../selectors/items.dom.ts';
import { getIntl } from '../selectors/user.std.ts';

const LargestTimeout = 2 ** 31 - 1;

type DirectoryView = Readonly<{
  follow: PublishedGroupHubFollow;
  result: Awaited<ReturnType<typeof loadPublishedGroupHubDirectory>>;
}>;

function useDirectory(
  ownerAci: AciString,
  general: JoinedGroupV2,
  follow: PublishedGroupHubFollow | undefined
) {
  const [view, setView] = useState<DirectoryView>();
  useEffect(() => {
    const model = window.ConversationController.get(general.id);
    const messageId = follow?.reference?.messageId;
    if (!model || !follow || !messageId) {
      return undefined;
    }

    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = async () => {
      clearTimeout(timer);
      setView(undefined);
      generation += 1;
      const token = generation;
      let result: DirectoryView['result'];
      try {
        result = await loadPublishedGroupHubDirectory(ownerAci, model, follow);
      } catch {
        result = undefined;
      }
      if (token !== generation) {
        return;
      }
      setView({ follow, result });
      if (result?.expiresAt != null) {
        timer = setTimeout(
          () => drop(reload()),
          Math.min(LargestTimeout, Math.max(0, result.expiresAt - Date.now()))
        );
      }
    };

    const unsubscribe = observePublishedGroupHubSource(messageId, () =>
      drop(reload())
    );
    drop(reload());
    return () => {
      generation += 1;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [follow, general, ownerAci]);
  return view?.follow === follow ? view : undefined;
}

type RoomAction =
  | Readonly<{ kind: 'open' | 'pending'; room: ConversationModel }>
  | Readonly<{ kind: 'name-only' }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'invite' }>;

function getLocalRoomAction(
  ownerAci: AciString,
  row: PublishedGroupHubRoom
): RoomAction {
  const room = row.groupId
    ? window.ConversationController.get(row.groupId)
    : undefined;
  if (room && room.get('groupId') === row.groupId) {
    if (
      room.isBlocked() ||
      room.get('terminated') ||
      room.get('removalStage')
    ) {
      return { kind: 'unavailable' } as const;
    }
    if (room.isMemberAwaitingApproval(ownerAci)) {
      return { kind: 'pending', room } as const;
    }
    if (room.hasMember(ownerAci) && !room.get('left')) {
      return { kind: 'open', room } as const;
    }
  }
  return row.link ? { kind: 'invite' } : { kind: 'name-only' };
}

export function PublishedGroupHubPanel({
  ownerAci,
  general,
  joinedGroups,
}: Readonly<{
  ownerAci: AciString;
  general: JoinedGroupV2;
  joinedGroups: ReadonlyArray<JoinedGroupV2>;
}>): JSX.Element {
  const i18n = useSelector(getIntl);
  const items = useSelector(getItems);
  const getContact = useSelector(getConversationByServiceIdSelector);
  const { publishGroupHubDirectory } = useComposerActions();
  const { showConversation } = useConversationsActions();
  const settings = getPublishedGroupHubSettings(
    items.publishedGroupHubs,
    ownerAci
  );
  const follow = settings.following[general.id];
  const view = useDirectory(ownerAci, general, follow);
  const [isChoosingOrganizer, setIsChoosingOrganizer] = useState(false);
  const [organizers, setOrganizers] =
    useState<ReadonlyArray<PublishedGroupHubOrganizer>>();
  const [selectedMessage, setSelectedMessage] = useState<string>('');
  const [followError, setFollowError] = useState(false);
  const [stopFollowingError, setStopFollowingError] = useState(false);
  const [isChangingFollow, setIsChangingFollow] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [unavailableRoom, setUnavailableRoom] = useState(false);
  const model = window.ConversationController.get(general.id);
  const sourcePublisher = follow && getContact(follow.publisherAci);
  const canDisplay =
    model &&
    follow &&
    model.isAdmin(follow.publisherAci) &&
    !window.ConversationController.get(follow.publisherAci)?.isBlocked() &&
    canUsePublishedGroupHub(ownerAci, model);
  const directory = canDisplay ? view?.result?.directory : undefined;
  const joinedGroupsById = new Map(
    joinedGroups.map(room => [room.id, room] as const)
  );
  const publicationRooms = new Map(
    Array.from(
      getGroupHubDirectoryOptions(
        joinedGroups.filter(room => room.groupId !== general.groupId)
      ),
      ([id, room]) => {
        const isRoomAdmin =
          window.ConversationController.get(id)?.isAdmin(ownerAci);
        return [
          id,
          {
            ...room,
            enabledInviteLink: isRoomAdmin ? room.enabledInviteLink : undefined,
          },
        ] as const;
      }
    )
  );

  async function chooseOrganizer() {
    if (!model) {
      return;
    }
    setOrganizers(undefined);
    setSelectedMessage('');
    setFollowError(false);
    setIsChoosingOrganizer(true);
    try {
      setOrganizers(await listPublishedGroupHubOrganizers(ownerAci, model));
    } catch {
      setOrganizers([]);
      setFollowError(true);
    }
  }

  async function followOrganizer() {
    const selection = organizers?.find(
      entry => entry.sourceMessageId === selectedMessage
    );
    if (!model || !selection) {
      return;
    }
    setFollowError(false);
    setIsChangingFollow(true);
    try {
      if (await followPublishedGroupHub(ownerAci, model, selection)) {
        setIsChoosingOrganizer(false);
      } else {
        setFollowError(true);
      }
    } catch {
      setFollowError(true);
    }
    setIsChangingFollow(false);
  }

  async function openPublishedRoom(row: PublishedGroupHubRoom) {
    setUnavailableRoom(false);
    const latest =
      model && follow
        ? await loadPublishedGroupHubDirectory(ownerAci, model, follow).catch(
            () => undefined
          )
        : undefined;
    if (
      !latest?.directory.rooms.some(
        entry => entry.title === row.title && entry.link === row.link
      )
    ) {
      setUnavailableRoom(true);
      return;
    }
    const action = getLocalRoomAction(ownerAci, row);
    if (action.kind === 'open' || action.kind === 'pending') {
      await showConversation({ conversationId: action.room.id });
    } else if (action.kind === 'invite' && row.link) {
      const match = groupInvitesRoute.fromUrl(row.link);
      if (match && follow?.reference) {
        await startJoinViaLink(match.args.inviteCode, {
          ownerAci,
          conversationId: general.id,
          messageId: follow.reference.messageId,
        });
      }
    }
  }

  async function stopFollowing() {
    setStopFollowingError(false);
    setIsChangingFollow(true);
    try {
      await stopFollowingPublishedGroupHub(ownerAci, general.id);
    } catch {
      setStopFollowingError(true);
    }
    setIsChangingFollow(false);
  }

  return (
    <div className={tw('flex flex-col gap-4 pt-3')}>
      <p className={tw('type-body-small text-secondary')}>
        {i18n('icu:PublishedGroupHub__About')}
      </p>
      {sourcePublisher && follow && (
        <p className={tw('type-body-medium font-semibold text-primary')}>
          {i18n('icu:PublishedGroupHub__Following', {
            organizer: sourcePublisher.title,
            device: String(follow.publisherDevice),
          })}
        </p>
      )}
      <div className={tw('flex flex-wrap gap-2')}>
        <AxoButton.Root
          size="md"
          variant="subtle-secondary"
          onClick={chooseOrganizer}
        >
          {i18n(
            follow
              ? 'icu:PublishedGroupHub__ChangeOrganizer'
              : 'icu:PublishedGroupHub__Follow'
          )}
        </AxoButton.Root>
        {follow && (
          <AxoButton.Root
            size="md"
            variant="implied-secondary"
            disabled={isChangingFollow}
            onClick={() => drop(stopFollowing())}
          >
            {i18n('icu:PublishedGroupHub__StopFollowing')}
          </AxoButton.Root>
        )}
        {model &&
          canUsePublishedGroupHub(ownerAci, model) &&
          general.areWeAdmin && (
            <AxoButton.Root
              size="md"
              variant="subtle-secondary"
              disabled={publicationRooms.size === 0}
              onClick={() => setIsPublishing(true)}
            >
              {i18n('icu:PublishedGroupHub__Publish')}
            </AxoButton.Root>
          )}
      </div>
      {stopFollowingError && (
        <p role="alert" className={tw('type-body-small text-destructive')}>
          {i18n('icu:PublishedGroupHub__StopFollowingFailed')}
        </p>
      )}
      {follow && !directory && (
        <p className={tw('type-body-medium text-secondary')}>
          {i18n(
            follow.reference && canDisplay && !view
              ? 'icu:loading'
              : 'icu:PublishedGroupHub__NoCurrentPublication'
          )}
        </p>
      )}
      {unavailableRoom && (
        <p role="alert" className={tw('type-body-small text-destructive')}>
          {i18n('icu:PublishedGroupHub__RoomUnavailable')}
        </p>
      )}
      {directory && (
        <AxoList.Root>
          <AxoList.Body>
            <AxoItem.Group spacing="sm">
              {directory.rooms.map(row => {
                const action = getLocalRoomAction(ownerAci, row);
                if (
                  action.kind === 'name-only' ||
                  action.kind === 'unavailable'
                ) {
                  return (
                    <AxoTextItem.Root
                      key={row.title}
                      symbol="group"
                      label={row.title}
                      description={i18n(
                        action.kind === 'name-only'
                          ? 'icu:PublishedGroupHub__NameOnly'
                          : 'icu:PublishedGroupHub__RoomUnavailable'
                      )}
                    />
                  );
                }
                const actionLabel = i18n(
                  (
                    {
                      open: 'icu:PublishedGroupHub__Open',
                      pending: 'icu:PublishedGroupHub__ViewRequest',
                      invite: 'icu:PublishedGroupHub__OpenInvite',
                    } as const
                  )[action.kind]
                );
                const joinedRoom =
                  action.kind === 'open' || action.kind === 'pending'
                    ? joinedGroupsById.get(action.room.id)
                    : undefined;
                if (joinedRoom) {
                  return (
                    <AxoItem.Root key={row.title}>
                      <AxoItem.Leading>
                        <Avatar
                          avatarPlaceholderGradient={
                            joinedRoom.avatarPlaceholderGradient
                          }
                          avatarUrl={joinedRoom.avatarUrl}
                          badge={undefined}
                          color={joinedRoom.color}
                          conversationType="group"
                          hasAvatar={joinedRoom.hasAvatar}
                          i18n={i18n}
                          size={36}
                          title={joinedRoom.title}
                        />
                      </AxoItem.Leading>
                      <AxoItem.Content>
                        <AxoItem.Label>
                          <span className={tw('wrap-anywhere')}>
                            {joinedRoom.title}
                          </span>
                        </AxoItem.Label>
                        <AxoItem.Description>{actionLabel}</AxoItem.Description>
                        <AxoItem.HiddenTrigger
                          label={joinedRoom.title}
                          onClick={() => drop(openPublishedRoom(row))}
                        />
                        <AxoItem.Trailing>
                          <AxoItem.Arrow kind="next" />
                        </AxoItem.Trailing>
                      </AxoItem.Content>
                    </AxoItem.Root>
                  );
                }
                return (
                  <AxoClickableItem.Root
                    key={row.title}
                    symbol="group"
                    label={
                      action.kind === 'invite'
                        ? row.title
                        : action.room.getTitle()
                    }
                    description={actionLabel}
                    arrow="next"
                    onClick={() => drop(openPublishedRoom(row))}
                  />
                );
              })}
            </AxoItem.Group>
          </AxoList.Body>
        </AxoList.Root>
      )}
      {isChoosingOrganizer && (
        <AxoDialog.Root
          open
          onOpenChange={open => {
            if (!open && !isChangingFollow) {
              setIsChoosingOrganizer(false);
            }
          }}
        >
          <AxoDialog.Content size="md" escape="cancel-is-noop">
            <AxoDialog.Header>
              <AxoDialog.Title>
                {i18n('icu:PublishedGroupHub__Follow')}
              </AxoDialog.Title>
              <AxoDialog.Close />
            </AxoDialog.Header>
            <div className={tw('shrink-0 px-4 pb-2')}>
              <AxoDialog.Description>
                <p className={tw('type-body-small text-secondary')}>
                  {i18n('icu:PublishedGroupHub__FollowDescription')}
                </p>
              </AxoDialog.Description>
            </div>
            <AxoDialog.Body padding="sm" scrollbarWidth="thin" maxHeight={360}>
              {organizers?.length === 0 && !followError && (
                <p className={tw('px-2 py-3 type-body-medium text-secondary')}>
                  {i18n('icu:PublishedGroupHub__NoOrganizers')}
                </p>
              )}
              {organizers && organizers.length > 0 && (
                <AxoRadioGroupList.Root
                  value={selectedMessage}
                  onValueChange={setSelectedMessage}
                  disabled={isChangingFollow}
                >
                  {organizers.map(({ publisher, sourceMessageId }) => (
                    <AxoRadioGroupList.Item
                      key={sourceMessageId}
                      value={sourceMessageId}
                    >
                      <AxoRadioGroupList.Label>
                        {i18n('icu:PublishedGroupHub__OrganizerDevice', {
                          organizer:
                            getContact(publisher.aci)?.title ??
                            i18n('icu:unknownContact'),
                          device: String(publisher.device),
                        })}
                      </AxoRadioGroupList.Label>
                    </AxoRadioGroupList.Item>
                  ))}
                </AxoRadioGroupList.Root>
              )}
              {followError && (
                <p
                  role="alert"
                  className={tw('mt-3 px-2 type-body-small text-destructive')}
                >
                  {i18n('icu:PublishedGroupHub__FollowFailed')}
                </p>
              )}
            </AxoDialog.Body>
            <AxoDialog.Footer>
              <AxoDialog.Actions>
                <AxoDialog.Action
                  variant="subtle-secondary"
                  disabled={isChangingFollow}
                  onClick={() => setIsChoosingOrganizer(false)}
                >
                  {i18n('icu:cancel')}
                </AxoDialog.Action>
                <AxoDialog.Action
                  variant="strong-primary"
                  pending={isChangingFollow}
                  disabled={!selectedMessage || isChangingFollow}
                  onClick={() => drop(followOrganizer())}
                >
                  {i18n('icu:PublishedGroupHub__FollowAction')}
                </AxoDialog.Action>
              </AxoDialog.Actions>
            </AxoDialog.Footer>
          </AxoDialog.Content>
        </AxoDialog.Root>
      )}
      {isPublishing && model && (
        <GroupHubDirectory
          mode="publish"
          i18n={i18n}
          generalName={general.title}
          groups={publicationRooms}
          onClose={() => setIsPublishing(false)}
          formatPreview={(selection, prior) =>
            getPublishedGroupHubPreview(
              ownerAci,
              model,
              selection,
              prior
                ? parsePublishedGroupHubDirectory(prior)?.revision
                : undefined
            )?.body
          }
          submit={(selection, body) => {
            const revision = parsePublishedGroupHubDirectory(body)?.revision;
            return revision
              ? publishGroupHubDirectory({
                  ownerAci,
                  conversationId: general.id,
                  selection,
                  preview: { body, revision },
                })
              : Promise.resolve(false);
          }}
        />
      )}
    </div>
  );
}
