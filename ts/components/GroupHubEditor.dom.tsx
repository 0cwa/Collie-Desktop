// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useId, useState, type JSX } from 'react';
import type { LocalizerType } from '../types/I18N.std.ts';
import type { JoinedGroupV2 } from '../util/groupHubs.dom.ts';
import { Checkbox } from './Checkbox.dom.tsx';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { AxoSearchField } from '../axo/fields/AxoSearchField.dom.tsx';
import { AxoSelect } from '../axo/menus/AxoSelect.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';

export type GroupHubEditorProps = Readonly<{
  i18n: LocalizerType;
  joinedGroups: ReadonlyArray<JoinedGroupV2>;
  generalGroups?: ReadonlyArray<JoinedGroupV2>;
  fixedGroupId?: string;
  selectedByGroup: Readonly<Record<string, ReadonlyArray<string>>>;
  onClose: () => void;
  onSave: (groupId: string, selectedGroupIds: ReadonlyArray<string>) => void;
}>;

export function GroupHubEditor({
  i18n,
  joinedGroups,
  generalGroups = joinedGroups,
  fixedGroupId,
  selectedByGroup,
  onClose,
  onSave,
}: GroupHubEditorProps): JSX.Element {
  const [groupId, setGroupId] = useState(
    fixedGroupId ?? generalGroups[0]?.groupId ?? ''
  );
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>(
    selectedByGroup[groupId] ?? []
  );
  const [query, setQuery] = useState('');
  const ownerGroup = joinedGroups.find(group => group.groupId === groupId);
  const candidates = joinedGroups.filter(group => group.groupId !== groupId);
  const filterId = useId();
  const generalLabelId = useId();
  const roomsLabelId = useId();
  const canSave =
    ownerGroup != null &&
    candidates.length > 0 &&
    (fixedGroupId != null ||
      generalGroups.some(group => group.groupId === groupId));
  const hasFilter = candidates.length > 8;
  const search = query.trim().toLocaleLowerCase();
  const visibleCandidates = candidates.filter(group =>
    group.title.toLocaleLowerCase().includes(search)
  );
  const selectionCount = candidates.filter(group =>
    selectedIds.includes(group.groupId)
  ).length;
  const focusOnMount = useCallback(
    (element: HTMLButtonElement | HTMLInputElement | null) => element?.focus(),
    []
  );

  function changeOwner(newGroupId: string) {
    setGroupId(newGroupId);
    setSelectedIds(selectedByGroup[newGroupId] ?? []);
    setQuery('');
  }

  function toggleGroup(candidateId: string, checked: boolean) {
    setSelectedIds(current =>
      checked
        ? [...new Set([...current, candidateId])]
        : current.filter(id => id !== candidateId)
    );
  }

  return (
    <AxoDialog.Root open onOpenChange={onClose}>
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {fixedGroupId && ownerGroup
              ? i18n('icu:GroupHubs__Editor__Title', {
                  groupName: ownerGroup.title,
                })
              : i18n('icu:GroupHubs__Add')}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            {i18n('icu:GroupHubs__OnlyOnThisDevice')}
          </AxoDialog.Description>
          {!fixedGroupId && (
            <div>
              <p
                id={generalLabelId}
                className={tw(
                  'mb-1 type-body-medium font-semibold text-primary'
                )}
              >
                {i18n('icu:GroupHubs__Editor__GeneralGroup')}
              </p>
              <AxoSelect.Root
                labelledby={generalLabelId}
                value={groupId || null}
                onValueChange={value => {
                  if (value) {
                    changeOwner(value);
                  }
                }}
              >
                <AxoSelect.Trigger
                  ref={focusOnMount}
                  variant="elevated"
                  width="full"
                  placeholder=""
                />
                <AxoSelect.Content position="dropdown">
                  {generalGroups.map(group => (
                    <AxoSelect.Item key={group.groupId} value={group.groupId}>
                      <AxoSelect.ItemText>{group.title}</AxoSelect.ItemText>
                    </AxoSelect.Item>
                  ))}
                </AxoSelect.Content>
              </AxoSelect.Root>
            </div>
          )}
          {candidates.length === 0 ? (
            <p className={tw('type-body-medium text-secondary')}>
              {i18n('icu:GroupHubs__NoOtherRooms')}
            </p>
          ) : (
            <section aria-labelledby={roomsLabelId} className={tw('mt-3')}>
              <h3
                id={roomsLabelId}
                className={tw('type-body-medium font-semibold text-primary')}
              >
                {i18n('icu:GroupHubs__Rooms')}
              </h3>
              {hasFilter && (
                <div className={tw('mt-2 mb-3')}>
                  <label htmlFor={filterId} className={tw('sr-only')}>
                    {i18n('icu:GroupHubs__FilterRooms')}
                  </label>
                  <AxoSearchField.Root
                    id={filterId}
                    value={query}
                    onValueChange={setQuery}
                  >
                    <AxoSearchField.Icon />
                    <AxoSearchField.Input
                      autoFocus={fixedGroupId != null}
                      placeholder={i18n('icu:GroupHubs__FilterRooms')}
                    />
                    <AxoSearchField.Clear />
                  </AxoSearchField.Root>
                </div>
              )}
              {visibleCandidates.length === 0 && (
                <p className={tw('type-body-medium text-secondary')}>
                  {i18n('icu:GroupHubs__NoMatchingRooms')}
                </p>
              )}
              {visibleCandidates.map((group, index) => (
                <Checkbox
                  key={group.groupId}
                  ref={
                    fixedGroupId && !hasFilter && index === 0
                      ? focusOnMount
                      : undefined
                  }
                  name={`group-hub-${group.groupId}`}
                  label={group.title}
                  checked={selectedIds.includes(group.groupId)}
                  onChange={checked => toggleGroup(group.groupId, checked)}
                />
              ))}
              {hasFilter && (
                <p
                  role="status"
                  className={tw('mt-3 type-body-small text-secondary')}
                >
                  {i18n('icu:GroupHubs__RoomsSelected', {
                    count: selectionCount,
                  })}
                </p>
              )}
            </section>
          )}
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action variant="subtle-secondary" onClick={onClose}>
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              disabled={!canSave}
              onClick={() => {
                if (canSave) {
                  onSave(groupId, selectedIds);
                }
              }}
            >
              {i18n('icu:save')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
