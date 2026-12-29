// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useId, useMemo, useState, type ReactNode } from 'react';
import { AxoCheckbox } from '@signalapp/axo/AxoCheckbox';
import { AxoDialog } from '@signalapp/axo/AxoDialog';
import { AxoSearchField } from '@signalapp/axo/AxoSearchField';
import { tw } from '@signalapp/axo/tw';
import type { ConversationType } from '../../state/ducks/conversations.preload.ts';
import type { PreferredBadgeSelectorType } from '../../state/selectors/badges.std.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import type { LocalizerType, ThemeType } from '../../types/Util.std.ts';
import { filterAndSortConversations } from '../../util/filterAndSortConversations.std.ts';
import { isAciString } from '../../util/isAciString.std.ts';
import { Avatar, AvatarSize } from '../Avatar.dom.tsx';
import { UserText } from '../UserText.dom.tsx';

export type GroupAdmissionAddResult =
  | 'added'
  | 'identity-changed'
  | 'save-failed';

export type GroupAdmissionPeoplePickerProps = Readonly<{
  i18n: LocalizerType;
  theme: ThemeType;
  getPreferredBadge: PreferredBadgeSelectorType;
  candidates: ReadonlyArray<ConversationType>;
  onAdd: (
    selections: ReadonlyArray<
      Readonly<{ conversationId: string; aci: AciString }>
    >
  ) => Promise<GroupAdmissionAddResult>;
  onClose: () => void;
}>;

export function getPersonAddress(person: ConversationType): string | undefined {
  const address = person.phoneNumber ?? person.username;
  return address === person.title ? undefined : address;
}

export function GroupAdmissionPeoplePicker({
  i18n,
  theme,
  getPreferredBadge,
  candidates,
  onAdd,
  onClose,
}: GroupAdmissionPeoplePickerProps): ReactNode {
  const [query, setQuery] = useState('');
  // The identity at the moment of choosing. Saving rejects any later change.
  const [selected, setSelected] = useState<ReadonlyMap<string, AciString>>(
    () => new Map()
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<
    Exclude<GroupAdmissionAddResult, 'added'> | undefined
  >();
  const searchId = useId();
  const rowIdPrefix = useId();

  const visible = useMemo(
    () =>
      filterAndSortConversations(
        candidates,
        query,
        undefined,
        false,
        undefined
      ),
    [candidates, query]
  );

  function toggle(person: ConversationType, checked: boolean) {
    const { id, serviceId } = person;
    setError(undefined);
    setSelected(current => {
      const next = new Map(current);
      if (checked && isAciString(serviceId)) {
        next.set(id, serviceId);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  async function add() {
    setIsSaving(true);
    setError(undefined);
    const result = await onAdd(
      Array.from(selected, ([conversationId, aci]) => ({ conversationId, aci }))
    );
    if (result === 'added') {
      onClose();
      return;
    }
    if (result === 'identity-changed') {
      setSelected(new Map());
    }
    setError(result);
    setIsSaving(false);
  }

  const status = (() => {
    if (error === 'identity-changed') {
      return i18n('icu:GroupAdmissionPeoplePicker__identity-changed');
    }
    if (error === 'save-failed') {
      return i18n('icu:GroupAdmissionPeoplePicker__save-failed');
    }
    return i18n('icu:GroupAdmissionPeoplePicker__selected', {
      count: selected.size,
    });
  })();

  return (
    <AxoDialog.Root
      open
      onOpenChange={open => {
        if (!open && !isSaving) {
          onClose();
        }
      }}
    >
      <AxoDialog.Content size="md" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:GroupAdmissionPeoplePicker__title')}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <div className={tw('shrink-0 px-4 pb-2')}>
          <AxoDialog.Description>
            <p className={tw('type-body-small text-secondary')}>
              {i18n('icu:GroupAdmissionPeoplePicker__description')}
            </p>
          </AxoDialog.Description>
        </div>
        {candidates.length > 0 && (
          <AxoDialog.Search>
            <div className={tw('w-full')}>
              <label htmlFor={searchId} className={tw('sr-only')}>
                {i18n('icu:GroupAdmissionPeoplePicker__search')}
              </label>
              <AxoSearchField.Root
                id={searchId}
                value={query}
                onValueChange={setQuery}
              >
                <AxoSearchField.Icon />
                <AxoSearchField.Input
                  autoFocus
                  placeholder={i18n('icu:GroupAdmissionPeoplePicker__search')}
                />
                <AxoSearchField.Clear />
              </AxoSearchField.Root>
            </div>
          </AxoDialog.Search>
        )}
        <AxoDialog.Body padding="sm" scrollbarWidth="thin" maxHeight={420}>
          {visible.length === 0 ? (
            <p className={tw('px-2 py-4 type-body-medium text-secondary')}>
              {candidates.length === 0
                ? i18n('icu:GroupAdmissionPeoplePicker__no-contacts')
                : i18n('icu:GroupAdmissionPeoplePicker__no-results')}
            </p>
          ) : (
            <div className={tw('flex flex-col gap-0.5')}>
              {visible.map(person => {
                const checkboxId = `${rowIdPrefix}-${person.id}`;
                const labelId = `${checkboxId}-label`;
                const address = getPersonAddress(person);
                return (
                  <label
                    key={person.id}
                    htmlFor={checkboxId}
                    className={tw(
                      'flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2',
                      'hover:bg-primary',
                      // Long contact lists only lay out the rows on screen.
                      '[contain-intrinsic-size:auto_52px] [content-visibility:auto]',
                      selected.has(person.id) && 'bg-primary'
                    )}
                  >
                    <AxoCheckbox.Root
                      id={checkboxId}
                      labelledby={labelId}
                      variant="round"
                      disabled={isSaving}
                      checked={selected.has(person.id)}
                      onCheckedChange={checked => toggle(person, checked)}
                    />
                    <Avatar
                      {...person}
                      conversationType="direct"
                      badge={getPreferredBadge(person.badges)}
                      i18n={i18n}
                      size={AvatarSize.THIRTY_SIX}
                      theme={theme}
                    />
                    <span className={tw('min-w-0 flex-1')}>
                      <span
                        id={labelId}
                        className={tw(
                          'block type-body-medium font-medium wrap-anywhere text-primary'
                        )}
                      >
                        <UserText text={person.title} />
                      </span>
                      {address != null && (
                        <span
                          className={tw(
                            'block type-body-small wrap-anywhere text-secondary'
                          )}
                        >
                          {address}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.FooterContent>
            <span
              role={error == null ? 'status' : 'alert'}
              className={tw(
                'type-body-small',
                error == null ? 'text-secondary' : 'text-destructive'
              )}
            >
              {status}
            </span>
          </AxoDialog.FooterContent>
          <AxoDialog.Actions>
            <AxoDialog.Action
              variant="subtle-secondary"
              disabled={isSaving}
              onClick={onClose}
            >
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              disabled={isSaving || selected.size === 0}
              onClick={add}
            >
              {i18n('icu:GroupAdmissionPeoplePicker__add')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
