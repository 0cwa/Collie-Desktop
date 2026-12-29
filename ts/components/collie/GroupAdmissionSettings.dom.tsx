// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useState, type ReactNode } from 'react';
import { AxoClickableItem } from '@signalapp/axo/AxoClickableItem';
import { AxoIconButton } from '@signalapp/axo/AxoIconButton';
import { AxoItem } from '@signalapp/axo/AxoItem';
import { AxoRadioGroupList } from '@signalapp/axo/AxoRadioGroupList';
import { tw } from '@signalapp/axo/tw';
import type { ConversationType } from '../../state/ducks/conversations.preload.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import type { LocalizerType } from '../../types/Util.std.ts';
import type { GroupAdmissionMode } from '../../util/groupAdmission.std.ts';
import { GROUP_ADMISSION_MODES } from '../../util/groupAdmission.std.ts';
import { missingCaseError } from '../../util/missingCaseError.std.ts';
import { Avatar, AvatarSize } from '../Avatar.dom.tsx';
import { UserText } from '../UserText.dom.tsx';
import { PreferencesList } from '../preferences/PreferencesList.dom.tsx';
import {
  getPersonAddress,
  GroupAdmissionPeoplePicker,
  type GroupAdmissionPeoplePickerProps,
} from './GroupAdmissionPeoplePicker.dom.tsx';

export type GroupAdmissionPerson = Readonly<{
  aci: AciString;
  /** Missing when this device has no contact for a chosen identity. */
  conversation: ConversationType | undefined;
  isEligible: boolean;
}>;

export type GroupAdmissionSettingsProps = Readonly<{
  mode: GroupAdmissionMode;
  people: ReadonlyArray<GroupAdmissionPerson>;
  isSaving: boolean;
  onModeChange: (mode: GroupAdmissionMode) => void;
  onRemovePerson: (aci: AciString) => void;
}> &
  Omit<GroupAdmissionPeoplePickerProps, 'onClose'>;

function getModeText(
  i18n: LocalizerType,
  mode: GroupAdmissionMode
): Readonly<{ label: string; description: string }> {
  switch (mode) {
    case 'SIGNAL_DEFAULT':
      return {
        label: i18n('icu:GroupAdmissionSettings__signal-default'),
        description: i18n(
          'icu:GroupAdmissionSettings__signal-default-description'
        ),
      };
    case 'DEVICE_CONTACTS':
      return {
        label: i18n('icu:GroupAdmissionSettings__contacts'),
        description: i18n('icu:GroupAdmissionSettings__contacts-description'),
      };
    case 'SELECTED_PEOPLE':
      return {
        label: i18n('icu:GroupAdmissionSettings__selected'),
        description: i18n('icu:GroupAdmissionSettings__selected-description'),
      };
    case 'ASK_EVERY_TIME':
      return {
        label: i18n('icu:GroupAdmissionSettings__ask'),
        description: i18n('icu:GroupAdmissionSettings__ask-description'),
      };
    default:
      throw missingCaseError(mode);
  }
}

/** Mirrors `GroupPrivacySettingsScreen.kt` in collieim-android. */
export function GroupAdmissionSettings(
  props: GroupAdmissionSettingsProps
): ReactNode {
  const { i18n, mode, people, isSaving, onModeChange } = props;
  const [isChoosing, setIsChoosing] = useState(false);

  return (
    <>
      <AxoRadioGroupList.Root
        title={i18n('icu:GroupAdmissionSettings__title')}
        help={
          mode === 'SIGNAL_DEFAULT'
            ? i18n('icu:GroupAdmissionSettings__help-off')
            : i18n('icu:GroupAdmissionSettings__help-on')
        }
        value={mode}
        disabled={isSaving}
        onValueChange={value => {
          const next = GROUP_ADMISSION_MODES.find(item => item === value);
          if (next) {
            onModeChange(next);
          }
        }}
      >
        {GROUP_ADMISSION_MODES.map(item => {
          const { label, description } = getModeText(i18n, item);
          return (
            <AxoRadioGroupList.Item key={item} value={item}>
              <AxoRadioGroupList.Label>{label}</AxoRadioGroupList.Label>
              <AxoRadioGroupList.Description>
                {description}
              </AxoRadioGroupList.Description>
            </AxoRadioGroupList.Item>
          );
        })}
      </AxoRadioGroupList.Root>

      {mode === 'SELECTED_PEOPLE' && (
        <PreferencesList
          label={i18n('icu:GroupAdmissionSettings__chosen-people')}
          footerDescription={i18n(
            'icu:GroupAdmissionSettings__chosen-people-help'
          )}
        >
          <AxoClickableItem.Root
            label={i18n('icu:GroupAdmissionSettings__choose-people')}
            description={
              people.length === 0
                ? i18n('icu:GroupAdmissionSettings__empty')
                : undefined
            }
            arrow="next"
            disabled={isSaving}
            onClick={() => setIsChoosing(true)}
          />
          {people.map(person => (
            <ChosenPerson key={person.aci} person={person} {...props} />
          ))}
        </PreferencesList>
      )}

      {isChoosing && (
        <GroupAdmissionPeoplePicker
          i18n={i18n}
          theme={props.theme}
          getPreferredBadge={props.getPreferredBadge}
          candidates={props.candidates}
          onAdd={props.onAdd}
          onClose={() => setIsChoosing(false)}
        />
      )}
    </>
  );
}

function ChosenPerson({
  i18n,
  theme,
  getPreferredBadge,
  isSaving,
  onRemovePerson,
  person,
}: GroupAdmissionSettingsProps &
  Readonly<{ person: GroupAdmissionPerson }>): ReactNode {
  const { aci, conversation, isEligible } = person;
  const name =
    conversation?.title ??
    i18n('icu:GroupAdmissionSettings__unavailable-person');
  const address = conversation && getPersonAddress(conversation);

  return (
    <AxoItem.Root>
      <AxoItem.Leading>
        {conversation ? (
          <Avatar
            {...conversation}
            conversationType="direct"
            badge={getPreferredBadge(conversation.badges)}
            i18n={i18n}
            size={AvatarSize.THIRTY_SIX}
            theme={theme}
          />
        ) : (
          <AxoItem.IconAvatar size={36} symbol="person" />
        )}
      </AxoItem.Leading>
      <AxoItem.Content>
        <AxoItem.Label>
          <UserText text={name} />
        </AxoItem.Label>
        {(address != null || !isEligible) && (
          <AxoItem.Description>
            {address != null && <span className={tw('block')}>{address}</span>}
            {!isEligible && (
              <span className={tw('block')}>
                {i18n('icu:GroupAdmissionSettings__ineligible')}
              </span>
            )}
          </AxoItem.Description>
        )}
        <AxoItem.Trailing>
          <AxoIconButton.Root
            size="lg"
            variant="implied-secondary"
            symbol="minus-circle"
            label={i18n('icu:GroupAdmissionSettings__remove-person', { name })}
            disabled={isSaving}
            onClick={() => onRemovePerson(aci)}
          />
        </AxoItem.Trailing>
      </AxoItem.Content>
    </AxoItem.Root>
  );
}
