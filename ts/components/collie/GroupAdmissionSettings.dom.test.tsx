// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useState, type ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { renderAxo } from '@signalapp/axo/test-helpers/render';
import { AxoList } from '@signalapp/axo/AxoList';
import messages from '../../../_locales/en/messages.json';
import groupAdmissionMessages from '../../../_locales/en/collie/group-admission.json';
import { Environment, setEnvironment } from '../../environment.std.ts';
import type { ConversationType } from '../../state/ducks/conversations.preload.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import { ThemeType } from '../../types/Util.std.ts';
import { setupI18n } from '../../util/setupI18n.dom.tsx';
import {
  GroupAdmissionSettings,
  type GroupAdmissionSettingsProps,
} from './GroupAdmissionSettings.dom.tsx';

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', { ...messages, ...groupAdmissionMessages });

function makePerson(index: number, title: string): ConversationType {
  return {
    id: `person-${index}`,
    serviceId: `00000000-0000-4000-8000-00000000000${index}` as AciString,
    type: 'direct',
    title,
    titleNoDefault: title,
    searchableTitle: title,
    acceptedMessageRequest: true,
    isMe: false,
    badges: [],
    sharedGroupNames: [],
  } as unknown as ConversationType;
}

const alex = makePerson(1, 'Alex Rivera');
const sam = makePerson(2, 'Sam Okafor');

function Settings(props: Partial<GroupAdmissionSettingsProps>): ReactNode {
  const [mode, setMode] = useState(props.mode ?? 'SIGNAL_DEFAULT');
  return (
    <AxoList.Group>
      <GroupAdmissionSettings
        i18n={i18n}
        theme={ThemeType.light}
        getPreferredBadge={() => undefined}
        people={[]}
        candidates={[alex, sam]}
        isSaving={false}
        onAdd={async () => 'added'}
        onRemovePerson={() => undefined}
        {...props}
        mode={mode}
        onModeChange={next => {
          props.onModeChange?.(next);
          setMode(next);
        }}
      />
    </AxoList.Group>
  );
}

const choose = page.getByRole('button', { name: 'Choose people' });
const picker = page.getByRole('dialog', { name: 'Choose people' });

describe('GroupAdmissionSettings', () => {
  test('offers four modes and only lists people for the chosen-people mode', async () => {
    const onModeChange = vi.fn<GroupAdmissionSettingsProps['onModeChange']>();
    await renderAxo(<Settings onModeChange={onModeChange} />);

    await expect
      .element(page.getByRole('radio', { name: 'Existing Signal behavior' }))
      .toBeChecked();
    for (const [name, mode] of [
      ['Contacts on my phone', 'DEVICE_CONTACTS'],
      ['Ask every time', 'ASK_EVERY_TIME'],
      ['Only people I choose', 'SELECTED_PEOPLE'],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop
      await expect.element(choose).not.toBeInTheDocument();
      const radio = page.getByRole('radio', { name });
      // oxlint-disable-next-line no-await-in-loop
      await radio.click();
      // oxlint-disable-next-line no-await-in-loop
      await expect.element(radio).toBeChecked();
      expect(onModeChange).toHaveBeenLastCalledWith(mode);
    }
    await expect.element(choose).toBeVisible();
    await expect
      .element(page.getByText('No one chosen.', { exact: false }))
      .toBeVisible();
  });

  test('locks every control while a change is saving', async () => {
    await renderAxo(
      <Settings
        mode="SELECTED_PEOPLE"
        isSaving
        people={[
          {
            aci: alex.serviceId as AciString,
            conversation: alex,
            isEligible: true,
          },
        ]}
      />
    );
    await expect
      .element(page.getByRole('radio', { name: 'Ask every time' }))
      .toBeDisabled();
    await expect.element(choose).toBeDisabled();
    await expect
      .element(page.getByRole('button', { name: /^Remove/ }))
      .toBeDisabled();
  });

  test('explains ineligible and unavailable people and can remove them', async () => {
    const onRemovePerson =
      vi.fn<GroupAdmissionSettingsProps['onRemovePerson']>();
    await renderAxo(
      <Settings
        mode="SELECTED_PEOPLE"
        onRemovePerson={onRemovePerson}
        people={[
          {
            aci: sam.serviceId as AciString,
            conversation: undefined,
            isEligible: false,
          },
        ]}
      />
    );
    await expect.element(page.getByText('Unavailable contact')).toBeVisible();
    await expect
      .element(page.getByText('Not currently eligible.', { exact: false }))
      .toBeVisible();
    await page
      .getByRole('button', {
        name: 'Remove Unavailable contact from chosen people',
      })
      .click();
    expect(onRemovePerson).toHaveBeenCalledExactlyOnceWith(sam.serviceId);
  });

  test('searches, then adds the identity that was on screen when chosen', async () => {
    const onAdd = vi
      .fn<GroupAdmissionSettingsProps['onAdd']>()
      .mockResolvedValue('added');
    await renderAxo(<Settings mode="SELECTED_PEOPLE" onAdd={onAdd} />);
    await choose.click();

    const add = picker.getByRole('button', { name: 'Add' });
    await expect.element(add).toBeDisabled();
    await picker.getByRole('searchbox').fill('nobody');
    await expect.element(picker.getByText('No contacts found')).toBeVisible();
    await picker.getByRole('searchbox').fill('Sam');
    await expect
      .element(picker.getByRole('checkbox', { name: 'Alex Rivera' }))
      .not.toBeInTheDocument();
    await picker.getByRole('checkbox', { name: 'Sam Okafor' }).click();
    await expect.element(picker.getByText('1 person selected')).toBeVisible();
    await add.click();

    expect(onAdd).toHaveBeenCalledExactlyOnceWith([
      { conversationId: sam.id, aci: sam.serviceId },
    ]);
    await expect.element(picker).not.toBeInTheDocument();
  });

  test('clears a rejected selection but keeps one that failed to save', async () => {
    const onAdd = vi
      .fn<GroupAdmissionSettingsProps['onAdd']>()
      .mockResolvedValueOnce('save-failed')
      .mockResolvedValueOnce('identity-changed');
    await renderAxo(<Settings mode="SELECTED_PEOPLE" onAdd={onAdd} />);
    await choose.click();
    const row = picker.getByRole('checkbox', { name: 'Alex Rivera' });
    const add = picker.getByRole('button', { name: 'Add' });
    await row.click();

    await add.click();
    await expect
      .element(picker.getByRole('alert'))
      .toHaveTextContent('Couldn’t save your choices. Try again.');
    await expect.element(row).toBeChecked();

    await add.click();
    await expect
      .element(picker.getByRole('alert'))
      .toHaveTextContent(
        'Someone you selected has changed or is no longer available, so no one was added. Choose again.'
      );
    await expect.element(row).not.toBeChecked();
    await expect.element(add).toBeDisabled();
  });
});
