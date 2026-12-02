// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoClickableItem } from '../../axo/items/AxoClickableItem.dom.tsx';
import { AxoItem } from '../../axo/items/AxoItem.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { GroupHubEditor } from '../../components/GroupHubEditor.dom.tsx';
import { GroupHubDirectory } from '../../components/GroupHubDirectory.dom.tsx';
import { useComposerActions } from '../ducks/composer.preload.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useItemsActions } from '../ducks/items.preload.ts';
import { getAllConversations } from '../selectors/conversations.dom.ts';
import { getItems } from '../selectors/items.dom.ts';
import { getIntl, getUserACI } from '../selectors/user.std.ts';
import { itemStorage } from '../../textsecure/Storage.preload.ts';
import { isDone as isRegistrationDone } from '../../util/registration.preload.ts';
import { getGroupHubDirectoryOptions } from '../../util/getGroupHubDirectoryOptions.preload.ts';
import {
  getGroupHubsForAci,
  getResolvedGroupHubMembers,
  isJoinedGroupV2,
  updateGroupHubSelection,
} from '../../util/groupHubs.dom.ts';

export const SmartGroupHubs = memo(function SmartGroupHubs() {
  const i18n = useSelector(getIntl);
  const ourAci = useSelector(getUserACI);
  const allConversations = useSelector(getAllConversations);
  const items = useSelector(getItems);
  const { putItem } = useItemsActions();
  const { stageGroupHubDirectory } = useComposerActions();
  const { showConversation } = useConversationsActions();
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editorGroupId, setEditorGroupId] = useState<string | undefined>();
  const [directoryGroupId, setDirectoryGroupId] = useState<string>();

  const joinedGroups = useMemo(
    () => allConversations.filter(isJoinedGroupV2),
    [allConversations]
  );
  const conversationsByGroupId = useMemo(
    () => new Map(joinedGroups.map(group => [group.groupId, group] as const)),
    [joinedGroups]
  );
  const selectedByGroup = getGroupHubsForAci(items.groupHubs, ourAci);
  const configuredGroups = Object.keys(selectedByGroup).flatMap(groupId => {
    const group = conversationsByGroupId.get(groupId);
    return group ? [group] : [];
  });
  const initialGroupId =
    editorGroupId ?? configuredGroups[0]?.groupId ?? joinedGroups[0]?.groupId;
  const directoryGroup = configuredGroups.find(
    group => group.groupId === directoryGroupId
  );

  function openEditor(groupId?: string) {
    setEditorGroupId(groupId);
    setIsEditorOpen(true);
  }

  function saveHub(groupId: string, selectedGroupIds: ReadonlyArray<string>) {
    if (
      !ourAci ||
      !isRegistrationDone() ||
      itemStorage.user.getAci() !== ourAci
    ) {
      return;
    }

    const updatedGroupHubs = updateGroupHubSelection(
      itemStorage.get('groupHubs'),
      ourAci,
      groupId,
      selectedGroupIds,
      new Set(conversationsByGroupId.keys())
    );
    if (updatedGroupHubs) {
      void putItem('groupHubs', updatedGroupHubs);
    }
    setIsEditorOpen(false);
  }

  function openGroup(groupId: string) {
    const conversation = conversationsByGroupId.get(groupId);
    if (
      conversation &&
      isRegistrationDone() &&
      itemStorage.user.getAci() === ourAci
    ) {
      void showConversation({ conversationId: conversation.id });
    }
  }

  if (!ourAci || joinedGroups.length === 0) {
    return null;
  }

  return (
    <section
      className={tw('px-4 pb-2')}
      aria-label={i18n('icu:GroupHubs__Title')}
    >
      <div className={tw('flex items-center justify-between gap-2')}>
        <h2 className={tw('type-body-medium font-semibold text-primary')}>
          {i18n('icu:GroupHubs__Title')}
        </h2>
        <AxoButton.Root
          size="sm"
          variant="implied-secondary"
          onClick={() => openEditor()}
        >
          {i18n('icu:GroupHubs__Manage')}
        </AxoButton.Root>
      </div>
      <p className={tw('type-caption text-secondary')}>
        {i18n('icu:GroupHubs__OnlyOnThisDevice')}
      </p>
      <div className={tw('max-h-40 overflow-y-auto')}>
        {configuredGroups.map(ownerGroup => {
          const members = getResolvedGroupHubMembers(
            selectedByGroup[ownerGroup.groupId] ?? [],
            conversationsByGroupId,
            ownerGroup.groupId
          );
          return (
            <div key={ownerGroup.groupId} className={tw('mt-2')}>
              <AxoItem.Group spacing="sm">
                <AxoClickableItem.Root
                  symbol="group"
                  label={ownerGroup.title}
                  onClick={() => openGroup(ownerGroup.groupId)}
                  accessory={
                    <AxoButton.Root
                      size="sm"
                      variant="implied-secondary"
                      onClick={() => openEditor(ownerGroup.groupId)}
                    >
                      {i18n('icu:GroupHubs__EditForGroup', {
                        groupName: ownerGroup.title,
                      })}
                    </AxoButton.Root>
                  }
                />
                {members.length > 0 && (
                  <AxoClickableItem.Root
                    label={i18n('icu:GroupHubDirectory__Open', {
                      groupName: ownerGroup.title,
                    })}
                    onClick={() => setDirectoryGroupId(ownerGroup.groupId)}
                  />
                )}
                {members.map(group => (
                  <AxoClickableItem.Root
                    key={group.groupId}
                    symbol="group"
                    label={group.title}
                    arrow="next"
                    onClick={() => openGroup(group.groupId)}
                  />
                ))}
              </AxoItem.Group>
            </div>
          );
        })}
      </div>
      {isEditorOpen && (
        <GroupHubEditor
          key={`${ourAci}:${initialGroupId ?? 'no-group'}`}
          i18n={i18n}
          joinedGroups={joinedGroups}
          initialGroupId={initialGroupId}
          fixedGroupId={editorGroupId}
          selectedByGroup={selectedByGroup}
          onClose={() => setIsEditorOpen(false)}
          onSave={saveHub}
        />
      )}
      {directoryGroup && (
        <GroupHubDirectory
          key={`${ourAci}:${directoryGroup.groupId}`}
          i18n={i18n}
          generalName={directoryGroup.title}
          groups={getGroupHubDirectoryOptions(
            getResolvedGroupHubMembers(
              selectedByGroup[directoryGroup.groupId] ?? [],
              conversationsByGroupId,
              directoryGroup.groupId
            )
          )}
          onClose={() => setDirectoryGroupId(undefined)}
          stageDraft={(selection, preview) =>
            stageGroupHubDirectory({
              ownerAci: ourAci,
              generalGroupId: directoryGroup.groupId,
              selection,
              preview,
            })
          }
        />
      )}
    </section>
  );
});
