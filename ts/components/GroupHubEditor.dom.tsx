// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import type { LocalizerType } from '../types/I18N.std.ts';
import type { JoinedGroupV2 } from '../util/groupHubs.dom.ts';
import { Checkbox } from './Checkbox.dom.tsx';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { AxoSelect } from '../axo/menus/AxoSelect.dom.tsx';

export type GroupHubEditorProps = Readonly<{
  i18n: LocalizerType;
  joinedGroups: ReadonlyArray<JoinedGroupV2>;
  initialGroupId?: string;
  fixedGroupId?: string;
  selectedByGroup: Readonly<Record<string, ReadonlyArray<string>>>;
  onClose: () => void;
  onSave: (groupId: string, selectedGroupIds: ReadonlyArray<string>) => void;
}>;

export function GroupHubEditor({
  i18n,
  joinedGroups,
  initialGroupId,
  fixedGroupId,
  selectedByGroup,
  onClose,
  onSave,
}: GroupHubEditorProps): JSX.Element {
  const [groupId, setGroupId] = useState(
    fixedGroupId ?? initialGroupId ?? joinedGroups[0]?.groupId ?? ''
  );
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>(
    selectedByGroup[groupId] ?? []
  );
  const ownerGroup = joinedGroups.find(group => group.groupId === groupId);
  const candidates = joinedGroups.filter(group => group.groupId !== groupId);

  function changeOwner(newGroupId: string) {
    setGroupId(newGroupId);
    setSelectedIds(selectedByGroup[newGroupId] ?? []);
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
            {i18n('icu:GroupHubs__Editor__Title')}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          {!fixedGroupId && (
            <div>
              <p>{i18n('icu:GroupHubs__Editor__GeneralGroup')}</p>
              <AxoSelect.Root
                value={groupId || null}
                onValueChange={value => {
                  if (value) {
                    changeOwner(value);
                  }
                }}
              >
                <AxoSelect.Trigger
                  variant="elevated"
                  width="full"
                  placeholder=""
                />
                <AxoSelect.Content position="dropdown">
                  {joinedGroups.map(group => (
                    <AxoSelect.Item key={group.groupId} value={group.groupId}>
                      <AxoSelect.ItemText>{group.title}</AxoSelect.ItemText>
                    </AxoSelect.Item>
                  ))}
                </AxoSelect.Content>
              </AxoSelect.Root>
            </div>
          )}
          {fixedGroupId && ownerGroup ? <p>{ownerGroup.title}</p> : null}
          <AxoDialog.Description>
            {i18n('icu:GroupHubs__OnlyOnThisDevice')}
          </AxoDialog.Description>
          <div>
            {candidates.map(group => (
              <Checkbox
                key={group.groupId}
                name={`group-hub-${group.groupId}`}
                label={group.title}
                checked={selectedIds.includes(group.groupId)}
                onChange={checked => toggleGroup(group.groupId, checked)}
              />
            ))}
          </div>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action variant="subtle-secondary" onClick={onClose}>
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              disabled={!ownerGroup}
              onClick={() => {
                if (ownerGroup) {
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
