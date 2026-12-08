// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState, type JSX } from 'react';
import { RadioGroup } from 'radix-ui';
import type { LocalizerType } from '../types/I18N.std.ts';
import type { JoinedGroupV2 } from '../util/groupHubs.dom.ts';
import { AxoCheckbox } from '../axo/AxoCheckbox.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { AxoSearchField } from '../axo/fields/AxoSearchField.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import { Avatar } from './Avatar.dom.tsx';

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
  const [step, setStep] = useState<'general' | 'rooms'>(
    fixedGroupId ? 'rooms' : 'general'
  );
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
  const listLabelId = useId();
  const rowIdPrefix = useId();

  const hasValidGeneral =
    ownerGroup != null &&
    (fixedGroupId != null ||
      generalGroups.some(group => group.groupId === groupId));
  const hasCandidates = candidates.length > 0;
  const canAdvance = hasValidGeneral && hasCandidates;
  const canSave = hasValidGeneral && hasCandidates;

  const search = query.trim().toLocaleLowerCase();
  const visibleGeneralGroups = generalGroups.filter(group =>
    group.title.toLocaleLowerCase().includes(search)
  );
  const visibleCandidates = candidates.filter(group =>
    group.title.toLocaleLowerCase().includes(search)
  );
  const selectionCount = candidates.filter(group =>
    selectedIds.includes(group.groupId)
  ).length;

  function selectGeneral(newGroupId: string) {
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

  const isGeneralStep = step === 'general';
  const showSearch = isGeneralStep
    ? generalGroups.length > 0 && hasCandidates
    : hasCandidates;

  const dialogTitle = (() => {
    if (fixedGroupId && ownerGroup) {
      return i18n('icu:GroupHubs__Editor__Title', {
        groupName: ownerGroup.title,
      });
    }
    if (!isGeneralStep && ownerGroup) {
      return ownerGroup.title;
    }
    return i18n('icu:GroupHubs__Add');
  })();

  const descriptionText =
    !isGeneralStep && ownerGroup
      ? i18n('icu:GroupHubs__Editor__StepRoomsHint', {
          groupName: ownerGroup.title,
        })
      : i18n('icu:GroupHubs__Editor__StepGeneralHint');

  const bodyContent = (() => {
    if (!hasCandidates) {
      return (
        <div className={tw('px-2 py-4')}>
          <p className={tw('type-body-medium text-secondary')}>
            {i18n('icu:GroupHubs__NoOtherRooms')}
          </p>
        </div>
      );
    }

    if (isGeneralStep) {
      return (
        <section aria-labelledby={listLabelId}>
          <h3 id={listLabelId} className={tw('sr-only')}>
            {i18n('icu:GroupHubs__Editor__GeneralGroup')}
          </h3>
          {visibleGeneralGroups.length === 0 ? (
            <p className={tw('px-2 py-4 type-body-medium text-secondary')}>
              {i18n('icu:GroupHubs__NoMatchingRooms')}
            </p>
          ) : (
            <RadioGroup.Root
              aria-labelledby={listLabelId}
              value={groupId}
              onValueChange={selectGeneral}
              className={tw('flex flex-col gap-0.5')}
            >
              {visibleGeneralGroups.map(group => {
                const isSelected = group.groupId === groupId;
                const labelId = `${rowIdPrefix}-general-${group.groupId}`;
                return (
                  <RadioGroup.Item
                    key={group.groupId}
                    value={group.groupId}
                    aria-labelledby={labelId}
                    className={tw(
                      'flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-start transition-colors',
                      'hover:bg-primary focus-visible:axo-focus-ring',
                      isSelected && 'bg-primary'
                    )}
                  >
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
                    <span
                      id={labelId}
                      className={tw(
                        'min-w-0 flex-1 type-body-medium font-medium wrap-anywhere text-primary'
                      )}
                    >
                      {group.title}
                    </span>
                    <span
                      aria-hidden="true"
                      className={tw(
                        'flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                        isSelected
                          ? 'border-transparent bg-accent text-primary-oncolor'
                          : 'border-secondary bg-control'
                      )}
                    >
                      {isSelected && (
                        <AxoSymbol.Icon symbol="check" size={14} label={null} />
                      )}
                    </span>
                  </RadioGroup.Item>
                );
              })}
            </RadioGroup.Root>
          )}
        </section>
      );
    }

    return (
      <section aria-labelledby={listLabelId}>
        <h3 id={listLabelId} className={tw('sr-only')}>
          {i18n('icu:GroupHubs__Rooms')}
        </h3>
        {visibleCandidates.length === 0 ? (
          <p className={tw('px-2 py-4 type-body-medium text-secondary')}>
            {i18n('icu:GroupHubs__NoMatchingRooms')}
          </p>
        ) : (
          <div className={tw('flex flex-col gap-0.5')}>
            {visibleCandidates.map(group => {
              const isChecked = selectedIds.includes(group.groupId);
              const checkboxId = `${rowIdPrefix}-room-${group.groupId}`;
              const labelId = `${checkboxId}-label`;
              return (
                <label
                  key={group.groupId}
                  htmlFor={checkboxId}
                  className={tw(
                    'flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors',
                    'hover:bg-primary',
                    isChecked && 'bg-primary'
                  )}
                >
                  <AxoCheckbox.Root
                    id={checkboxId}
                    labelledby={labelId}
                    variant="round"
                    checked={isChecked}
                    onCheckedChange={checked =>
                      toggleGroup(group.groupId, checked)
                    }
                  />
                  <Avatar
                    avatarPlaceholderGradient={group.avatarPlaceholderGradient}
                    avatarUrl={group.avatarUrl}
                    badge={undefined}
                    color={group.color}
                    conversationType="group"
                    hasAvatar={group.hasAvatar}
                    i18n={i18n}
                    size={36}
                    title={group.title}
                  />
                  <span
                    id={labelId}
                    className={tw(
                      'min-w-0 flex-1 type-body-medium font-medium wrap-anywhere text-primary'
                    )}
                  >
                    {group.title}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </section>
    );
  })();

  return (
    <AxoDialog.Root open onOpenChange={open => !open && onClose()}>
      <AxoDialog.Content size="md" escape="cancel-is-noop">
        <AxoDialog.Header>
          {!fixedGroupId && !isGeneralStep && (
            <AxoDialog.Back
              onClick={() => {
                setStep('general');
                setQuery('');
              }}
            />
          )}
          <AxoDialog.Title>{dialogTitle}</AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>

        <div className={tw('shrink-0 px-4 pb-2')}>
          <AxoDialog.Description>
            <p className={tw('type-body-small text-secondary')}>
              {descriptionText}
            </p>
          </AxoDialog.Description>
        </div>

        {showSearch && (
          <AxoDialog.Search>
            <div className={tw('w-full')}>
              <label htmlFor={filterId} className={tw('sr-only')}>
                {i18n('icu:GroupHubs__FilterRooms')}
              </label>
              <AxoSearchField.Root
                key={step}
                id={filterId}
                value={query}
                onValueChange={setQuery}
              >
                <AxoSearchField.Icon />
                <AxoSearchField.Input
                  autoFocus
                  placeholder={i18n('icu:GroupHubs__FilterRooms')}
                />
                <AxoSearchField.Clear />
              </AxoSearchField.Root>
            </div>
          </AxoDialog.Search>
        )}

        <AxoDialog.Body padding="sm" scrollbarWidth="thin" maxHeight={420}>
          {bodyContent}
        </AxoDialog.Body>

        <AxoDialog.Footer>
          {!isGeneralStep && hasCandidates && (
            <AxoDialog.FooterContent>
              <span
                role="status"
                className={tw('type-body-small text-secondary')}
              >
                {i18n('icu:GroupHubs__RoomsSelected', {
                  count: selectionCount,
                })}
              </span>
            </AxoDialog.FooterContent>
          )}
          <AxoDialog.Actions>
            <AxoDialog.Action variant="subtle-secondary" onClick={onClose}>
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            {isGeneralStep ? (
              <AxoDialog.Action
                variant="strong-primary"
                disabled={!canAdvance}
                onClick={() => {
                  if (canAdvance) {
                    setStep('rooms');
                    setQuery('');
                  }
                }}
              >
                {i18n('icu:GroupHubs__Editor__Next')}
              </AxoDialog.Action>
            ) : (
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
            )}
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
