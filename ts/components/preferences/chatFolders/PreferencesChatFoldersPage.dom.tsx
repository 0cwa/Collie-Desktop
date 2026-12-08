// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MutableRefObject, ReactNode, JSX } from 'react';
import { ListBox, ListBoxItem, useDragAndDrop } from 'react-aria-components';
import { isEqual, partition } from 'lodash';
import classNames from 'classnames';
import type { LocalizerType } from '../../../types/I18N.std.ts';
import { PreferencesContent } from '../../Preferences.dom.tsx';
import { SettingsRow } from '../../PreferencesUtil.dom.tsx';
import {
  CHAT_FOLDER_PRESETS,
  matchesChatFolderPreset,
  ChatFolderType,
} from '../../../types/ChatFolder.std.ts';
import type {
  ChatFolderId,
  ChatFolderParams,
  ChatFolderPreset,
  ChatFolder,
} from '../../../types/ChatFolder.std.ts';
import { AxoContextMenu } from '../../../axo/menus/AxoContextMenu.dom.tsx';
import { DeleteChatFolderDialog } from './DeleteChatFolderDialog.dom.tsx';
import { strictAssert } from '../../../util/assert.std.ts';
import { tw } from '../../../axo/tw.dom.tsx';
import { UserText } from '../../UserText.dom.tsx';
import { I18n } from '../../I18n.dom.tsx';
import { NavTab, SettingsPage, type Location } from '../../../types/Nav.std.ts';
import { AxoButton } from '../../../axo/AxoButton.dom.tsx';
import type { CurrentChatFolder } from '../../../types/CurrentChatFolders.std.ts';
import { CurrentChatFolders } from '../../../types/CurrentChatFolders.std.ts';
import {
  ItemAvatar,
  ItemBody,
  itemButtonClassName,
  itemClassName,
  itemClickableClassName,
  ItemContent,
  ItemDescription,
  ItemDragHandle,
  ItemTitle,
} from './PreferencesChatFolderItems.dom.tsx';
import {
  getGroupSizeRule,
  getFolderCriteria,
  type CatchAllTabConfig,
  type SmartChatFolders,
} from '../../../types/SmartChatFolders.std.ts';
import { AxoAlertDialog } from '../../../axo/dialogs/AxoAlertDialog.dom.tsx';

import { summarizeCriteria } from '../../criteria/RuleBuilder.dom.tsx';
import { CollieSettingTitle } from '../../CollieSettingTitle.dom.tsx';

function moveChatFolders(
  chatFolders: ReadonlyArray<CurrentChatFolder>,
  target: ChatFolderId,
  moving: Set<ChatFolderId>,
  position: 'before' | 'after'
): ReadonlyArray<CurrentChatFolder> {
  const [toSplice, toInsert] = partition(chatFolders, chatFolder => {
    return !moving.has(chatFolder.id);
  });

  const targetIndex = toSplice.findIndex(chatFolder => {
    return chatFolder.id === target;
  });

  if (targetIndex === -1) {
    return chatFolders;
  }

  const spliceIndex = position === 'before' ? targetIndex : targetIndex + 1;

  return toSplice.toSpliced(spliceIndex, 0, ...toInsert);
}

function hasChatFoldersOrderChanged(
  sortedChatFolders: ReadonlyArray<ChatFolder>,
  chatFoldersReordered: ReadonlyArray<ChatFolder>
): boolean {
  const a = sortedChatFolders.map(chatFolder => chatFolder.id);
  const b = chatFoldersReordered.map(chatFolder => chatFolder.id);
  return !isEqual(a, b);
}

export type PreferencesChatFoldersPageProps = Readonly<{
  i18n: LocalizerType;
  onOpenEditChatFoldersPage: (chatFolderId: ChatFolderId | null) => void;
  changeLocation: (location: Location) => void;
  currentChatFolders: CurrentChatFolders;
  preferences: SmartChatFolders | undefined;
  catchAll: CatchAllTabConfig;
  uncategorizedCount: number;
  onCreateChatFolder: (
    params: ChatFolderParams,
    showToastOnSuccess: boolean
  ) => void;
  onDeleteChatFolder: (chatFolderId: ChatFolderId) => void;
  onUpdateChatFoldersPositions: (
    chatFolderIds: ReadonlyArray<ChatFolderId>
  ) => void;
  previousLocation: Location | null;
  settingsPaneRef: MutableRefObject<HTMLDivElement | null>;
}>;

export function PreferencesChatFoldersPage(
  props: PreferencesChatFoldersPageProps
): JSX.Element {
  const {
    i18n,
    onOpenEditChatFoldersPage,
    onDeleteChatFolder,
    onUpdateChatFoldersPositions,
    previousLocation,
    changeLocation,
    currentChatFolders,
  } = props;
  const [confirmDeleteChatFolder, setConfirmDeleteChatFolder] =
    useState<ChatFolder | null>(null);

  const handleChatFolderCreate = useCallback(() => {
    onOpenEditChatFoldersPage(null);
  }, [onOpenEditChatFoldersPage]);

  const handleChatFolderEdit = useCallback(
    (chatFolder: ChatFolder) => {
      onOpenEditChatFoldersPage(chatFolder.id);
    },
    [onOpenEditChatFoldersPage]
  );

  const handleChatFolderDeleteInit = useCallback((chatFolder: ChatFolder) => {
    setConfirmDeleteChatFolder(chatFolder);
  }, []);

  const handleChatFolderDeleteCancel = useCallback(() => {
    setConfirmDeleteChatFolder(null);
  }, []);

  const handleChatFolderDeleteConfirm = useCallback(() => {
    strictAssert(confirmDeleteChatFolder, 'Missing chat folder to delete');
    onDeleteChatFolder(confirmDeleteChatFolder.id);
  }, [confirmDeleteChatFolder, onDeleteChatFolder]);

  const handleBack = useCallback(() => {
    changeLocation(
      previousLocation ?? {
        tab: NavTab.Settings,
        details: {
          page: SettingsPage.Chats,
        },
      }
    );
  }, [changeLocation, previousLocation]);

  const sortedChatFolders = useMemo(() => {
    return CurrentChatFolders.toSortedArray(currentChatFolders);
  }, [currentChatFolders]);

  const folderChoices = useMemo(
    () =>
      sortedChatFolders
        .filter(folder => folder.folderType === ChatFolderType.CUSTOM)
        .map(folder => ({ id: folder.id, label: folder.name })),
    [sortedChatFolders]
  );

  const [chatFoldersReordered, setChatFoldersReordered] =
    useState(sortedChatFolders);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect react/no-deriving-state-in-effects
    setChatFoldersReordered(sortedChatFolders);
  }, [sortedChatFolders]);

  function applyOrder(next: ReadonlyArray<CurrentChatFolder>): void {
    if (hasChatFoldersOrderChanged(chatFoldersReordered, next)) {
      setChatFoldersReordered(next);
      onUpdateChatFoldersPositions(next.map(folder => folder.id));
    }
  }

  function moveBy(id: ChatFolderId, delta: number): void {
    const index = chatFoldersReordered.findIndex(folder => folder.id === id);
    const target = chatFoldersReordered[index + delta];
    if (index >= 0 && target != null) {
      applyOrder(
        moveChatFolders(
          chatFoldersReordered,
          target.id,
          new Set([id]),
          delta < 0 ? 'before' : 'after'
        )
      );
    }
  }

  const { dragAndDropHooks } = useDragAndDrop({
    getItems: keys =>
      Array.from(keys, key => ({ 'signal-chat-folder-id': String(key) })),
    getAllowedDropOperations() {
      return ['move'];
    },
    acceptedDragTypes: ['signal-chat-folder-id'],
    getDropOperation: () => 'move',
    onReorder: event => {
      const target = event.target.key as ChatFolderId;
      const moving = event.keys as Set<ChatFolderId>;
      const position = event.target.dropPosition;

      if (position !== 'before' && position !== 'after') {
        return;
      }

      applyOrder(
        moveChatFolders(chatFoldersReordered, target, moving, position)
      );
    },
    renderDropIndicator: () => {
      return <div className={tw('-my-px h-0.5 rounded-full bg-inverted')} />;
    },
  });

  const presetItemsConfigs = useMemo(() => {
    const initial: ReadonlyArray<ChatFolderPresetItemConfig> = [
      {
        id: 'UnreadChats',
        title: i18n(
          'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__UnreadFolder__Title'
        ),
        description: i18n(
          'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__UnreadFolder__Description'
        ),
        preset: CHAT_FOLDER_PRESETS.UNREAD_CHATS,
      },
      {
        id: 'DirectChats',
        title: i18n(
          'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__DirectChatsFolder__Title'
        ),
        description: i18n(
          'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__DirectChatsFolder__Description'
        ),
        preset: CHAT_FOLDER_PRESETS.INDIVIDUAL_CHATS,
      },
      {
        id: 'GroupChats',
        title: i18n(
          'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__GroupChatsFolder__Title'
        ),
        description: i18n(
          'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__GroupChatsFolder__Description'
        ),
        preset: CHAT_FOLDER_PRESETS.GROUP_CHATS,
      },
    ];

    const filtered = initial.filter(config => {
      return !sortedChatFolders.some(chatFolder => {
        return (
          getGroupSizeRule(props.preferences, chatFolder.id) == null &&
          getFolderCriteria(props.preferences, chatFolder.id) == null &&
          matchesChatFolderPreset(chatFolder, config.preset)
        );
      });
    });

    return filtered;
  }, [i18n, sortedChatFolders, props.preferences]);

  return (
    <>
      <PreferencesContent
        backButton={
          <button
            type="button"
            aria-label={i18n('icu:goBack')}
            className="Preferences__back-icon"
            onClick={handleBack}
          />
        }
        contents={
          <>
            <p className="Preferences__description Preferences__padding">
              {i18n('icu:Preferences__ChatFoldersPage__Description')}
            </p>
            <SettingsRow
              title={i18n(
                'icu:Preferences__ChatFoldersPage__FoldersSection__Title'
              )}
              className={tw('mt-4')}
            >
              <button
                type="button"
                className={classNames(itemClassName, itemButtonClassName)}
                onClick={handleChatFolderCreate}
              >
                <ItemContent>
                  <ItemAvatar kind="Add" />
                  <ItemTitle>
                    {i18n(
                      'icu:Preferences__ChatFoldersPage__FoldersSection__CreateAFolderButton'
                    )}
                  </ItemTitle>
                </ItemContent>
              </button>
              <ListBox
                selectionMode="single"
                aria-label={i18n(
                  'icu:Preferences__ChatFoldersPage__FoldersSection__Title'
                )}
                data-testid="ChatFoldersList"
                items={chatFoldersReordered}
                dependencies={[
                  props.preferences,
                  props.catchAll,
                  props.uncategorizedCount,
                  sortedChatFolders,
                ]}
                dragAndDropHooks={dragAndDropHooks}
              >
                {chatFolder => {
                  return (
                    <ChatFolderListItem
                      i18n={i18n}
                      chatFolder={chatFolder}
                      preferences={props.preferences}
                      folderChoices={folderChoices}
                      catchAll={props.catchAll}
                      uncategorizedCount={props.uncategorizedCount}
                      onMove={delta => moveBy(chatFolder.id, delta)}
                      canMoveUp={chatFoldersReordered[0]?.id !== chatFolder.id}
                      canMoveDown={
                        chatFoldersReordered.at(-1)?.id !== chatFolder.id
                      }
                      onChatFolderEdit={handleChatFolderEdit}
                      onChatFolderDelete={handleChatFolderDeleteInit}
                    />
                  );
                }}
              </ListBox>
            </SettingsRow>
            {presetItemsConfigs.length > 0 && (
              <SettingsRow
                title={i18n(
                  'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__Title'
                )}
              >
                <ul
                  data-testid="ChatFoldersPresets"
                  className="Preferences__ChatFolders__ChatSelection__List"
                >
                  {presetItemsConfigs.map(presetItemConfig => {
                    return (
                      <ChatFolderPresetItem
                        key={presetItemConfig.id}
                        i18n={i18n}
                        config={presetItemConfig}
                        onCreateChatFolder={props.onCreateChatFolder}
                      />
                    );
                  })}
                </ul>
              </SettingsRow>
            )}
          </>
        }
        contentsRef={props.settingsPaneRef}
        title={i18n('icu:Preferences__ChatFoldersPage__Title')}
      />
      <AxoAlertDialog.Root
        open={confirmDeleteChatFolder != null}
        onOpenChange={handleChatFolderDeleteCancel}
      >
        <DeleteChatFolderDialog
          title={i18n(
            'icu:Preferences__ChatsPage__DeleteChatFolderDialog__Title'
          )}
          description={
            <I18n
              i18n={i18n}
              id="icu:Preferences__ChatsPage__DeleteChatFolderDialog__Description"
              components={{
                chatFolderTitle: (
                  <UserText text={confirmDeleteChatFolder?.name ?? ''} />
                ),
              }}
            />
          }
          deleteText={i18n(
            'icu:Preferences__ChatsPage__DeleteChatFolderDialog__DeleteButton'
          )}
          onConfirm={handleChatFolderDeleteConfirm}
        />
      </AxoAlertDialog.Root>
    </>
  );
}

export type ChatFolderPresetId = 'UnreadChats' | 'DirectChats' | 'GroupChats';

type ChatFolderPresetItemConfig = Readonly<{
  id: ChatFolderPresetId;
  title: string;
  description: string;
  preset: ChatFolderPreset;
}>;

type ChatFolderPresetItemProps = Readonly<{
  i18n: LocalizerType;
  config: ChatFolderPresetItemConfig;
  onCreateChatFolder: (
    params: ChatFolderParams,
    showToastOnSuccess: boolean
  ) => void;
}>;

function ChatFolderPresetItem(props: ChatFolderPresetItemProps) {
  const { i18n, config, onCreateChatFolder } = props;
  const { title, preset } = config;

  const handleCreateChatFolder = useCallback(() => {
    onCreateChatFolder({ ...preset, name: title }, true);
  }, [onCreateChatFolder, title, preset]);

  return (
    <li
      data-testid={`ChatFolderPreset--${props.config.id}`}
      className={itemClassName}
    >
      <ItemContent>
        <ItemAvatar kind={props.config.id} />
        <ItemBody>
          <ItemTitle>{props.config.title}</ItemTitle>
          <ItemDescription>{props.config.description}</ItemDescription>
        </ItemBody>
        <AxoButton.Root
          size="md"
          variant="subtle-secondary"
          onClick={handleCreateChatFolder}
        >
          {i18n(
            'icu:Preferences__ChatFoldersPage__SuggestedFoldersSection__AddButton'
          )}
        </AxoButton.Root>
      </ItemContent>
    </li>
  );
}

function ChatFolderListItem(props: {
  i18n: LocalizerType;
  chatFolder: ChatFolder;
  preferences: SmartChatFolders | undefined;
  folderChoices: ReadonlyArray<{ id: string; label: string }>;
  catchAll: CatchAllTabConfig;
  uncategorizedCount: number;
  onMove: (delta: number) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onChatFolderEdit: (chatFolder: ChatFolder) => void;
  onChatFolderDelete: (chatFolder: ChatFolder) => void;
}): JSX.Element {
  const { i18n, chatFolder, onChatFolderEdit } = props;

  const handleClickChatFolder = useCallback(() => {
    onChatFolderEdit(chatFolder);
  }, [chatFolder, onChatFolderEdit]);

  const isAll = chatFolder.folderType === ChatFolderType.ALL;
  const isOther = isAll && props.catchAll.mode === 'uncategorized';
  let name = chatFolder.name;
  if (isOther) {
    name = props.catchAll.customName.trim() || i18n('icu:SmartChatTabs__Other');
  } else if (isAll) {
    name = i18n(
      'icu:Preferences__ChatFoldersPage__FoldersSection__AllChatsFolder__Title'
    );
  }
  const parts: Array<string> = [];
  if (isOther) {
    parts.push(i18n('icu:SmartChatTabs__Uncategorized'));
    if (props.catchAll.hideWhenEmpty) {
      parts.push(i18n('icu:SmartChatTabs__HidesWhenEmpty'));
    }
    parts.push(
      props.catchAll.hideWhenEmpty && props.uncategorizedCount === 0
        ? i18n('icu:SmartChatTabs__HiddenCount')
        : i18n('icu:SmartChatTabs__FolderCount', {
            count: props.uncategorizedCount,
          })
    );
  } else if (isAll) {
    parts.push(i18n('icu:SmartChatTabs__AllChatsSummary'));
  } else {
    const criteria = getFolderCriteria(props.preferences, chatFolder.id);
    if (criteria != null) {
      parts.push(
        summarizeCriteria(i18n, criteria, {
          'chat.inFolder': props.folderChoices,
        })
      );
    } else {
      const rule = getGroupSizeRule(props.preferences, chatFolder.id);
      if (chatFolder.includeAllIndividualChats) {
        parts.push(i18n('icu:SmartChatTabs__DirectMessages'));
      }
      if (rule?.minMembers != null && rule.maxMembers != null) {
        parts.push(
          i18n('icu:SmartChatTabs__RangeGroupSummary', {
            min: rule.minMembers,
            max: rule.maxMembers,
          })
        );
      } else if (rule?.minMembers != null) {
        parts.push(
          i18n('icu:SmartChatTabs__LargeGroupSummary', { min: rule.minMembers })
        );
      } else if (rule?.maxMembers != null) {
        parts.push(
          i18n('icu:SmartChatTabs__SmallGroupSummary', { max: rule.maxMembers })
        );
      } else if (chatFolder.includeAllGroupChats) {
        parts.push(i18n('icu:SmartChatTabs__AllGroupSummary'));
      }
    }
    if (chatFolder.includedConversationIds.length > 0) {
      parts.push(
        i18n('icu:SmartChatTabs__IncludedSummary', {
          count: chatFolder.includedConversationIds.length,
        })
      );
    }
    if (chatFolder.excludedConversationIds.length > 0) {
      parts.push(
        i18n('icu:SmartChatTabs__ExcludedSummary', {
          count: chatFolder.excludedConversationIds.length,
        })
      );
    }
    if (chatFolder.showOnlyUnread) {
      parts.push(i18n('icu:SmartChatTabs__UnreadSummary'));
    }
    if (!chatFolder.showMutedChats) {
      parts.push(i18n('icu:SmartChatTabs__MutedSummary'));
    }
  }

  return (
    <ChatFolderListItemContextMenu
      i18n={i18n}
      chatFolder={chatFolder}
      onChatFolderEdit={props.onChatFolderEdit}
      onChatFolderDelete={props.onChatFolderDelete}
      onMove={props.onMove}
      canMoveUp={props.canMoveUp}
      canMoveDown={props.canMoveDown}
    >
      <ListBoxItem
        id={chatFolder.id}
        data-testid={`ChatFolder--${chatFolder.id}`}
        textValue={name}
        onAction={handleClickChatFolder}
        className={classNames(itemClassName, itemClickableClassName)}
      >
        <ItemContent>
          <ItemAvatar kind="Folder" />
          <ItemBody>
            <ItemTitle>
              {isOther ? (
                <CollieSettingTitle>
                  <UserText text={name} />
                </CollieSettingTitle>
              ) : (
                <UserText text={name} />
              )}
            </ItemTitle>
            <ItemDescription>
              {parts.length > 0
                ? parts.join(' · ')
                : i18n('icu:SmartChatTabs__NoRules')}
            </ItemDescription>
          </ItemBody>
          <ItemDragHandle i18n={i18n} />
        </ItemContent>
      </ListBoxItem>
    </ChatFolderListItemContextMenu>
  );
}

function ChatFolderListItemContextMenu(props: {
  i18n: LocalizerType;
  chatFolder: ChatFolder;
  onChatFolderEdit: (chatFolder: ChatFolder) => void;
  onChatFolderDelete: (chatFolder: ChatFolder) => void;
  onMove: (delta: number) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  children: ReactNode;
}) {
  const { i18n, chatFolder, onChatFolderEdit, onChatFolderDelete } = props;

  const handleSelectChatFolderEdit = useCallback(() => {
    onChatFolderEdit(chatFolder);
  }, [chatFolder, onChatFolderEdit]);

  const handleSelectChatFolderDelete = useCallback(() => {
    onChatFolderDelete(chatFolder);
  }, [chatFolder, onChatFolderDelete]);

  return (
    <AxoContextMenu.Root>
      <AxoContextMenu.Trigger>{props.children}</AxoContextMenu.Trigger>
      <AxoContextMenu.Content>
        <AxoContextMenu.Item
          symbol="pencil"
          onSelect={handleSelectChatFolderEdit}
        >
          {chatFolder.folderType === ChatFolderType.ALL ? (
            <CollieSettingTitle>
              {i18n('icu:SmartChatTabs__EditCatchAll')}
            </CollieSettingTitle>
          ) : (
            i18n(
              'icu:Preferences__ChatsPage__ChatFoldersSection__ChatFolderItem__ContextMenu__EditFolder'
            )
          )}
        </AxoContextMenu.Item>
        {props.canMoveUp && (
          <AxoContextMenu.Item onSelect={() => props.onMove(-1)}>
            {i18n('icu:SmartChatTabs__MoveUp')}
          </AxoContextMenu.Item>
        )}
        {props.canMoveDown && (
          <AxoContextMenu.Item onSelect={() => props.onMove(1)}>
            {i18n('icu:SmartChatTabs__MoveDown')}
          </AxoContextMenu.Item>
        )}
        {chatFolder.folderType === ChatFolderType.CUSTOM && (
          <AxoContextMenu.Item
            symbol="trash"
            onSelect={handleSelectChatFolderDelete}
          >
            {i18n(
              'icu:Preferences__ChatsPage__ChatFoldersSection__ChatFolderItem__ContextMenu__DeleteFolder'
            )}
          </AxoContextMenu.Item>
        )}
      </AxoContextMenu.Content>
    </AxoContextMenu.Root>
  );
}
