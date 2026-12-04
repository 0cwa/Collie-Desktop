// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import {
  useId,
  useRef,
  useState,
  type JSX,
  type MutableRefObject,
} from 'react';
import { AxoButton } from '../../../axo/AxoButton.dom.tsx';
import { AxoSwitch } from '../../../axo/AxoSwitch.dom.tsx';
import { tw } from '../../../axo/tw.dom.tsx';
import { useNavBlocker } from '../../../hooks/useNavBlocker.std.ts';
import { BeforeNavigateResponse } from '../../../services/BeforeNavigate.std.ts';
import { CHAT_FOLDER_NAME_MAX_CHAR_LENGTH } from '../../../types/ChatFolder.std.ts';
import type { LocalizerType } from '../../../types/I18N.std.ts';
import type { CatchAllTabConfig } from '../../../types/SmartChatFolders.std.ts';
import { drop } from '../../../util/drop.std.ts';
import { Input } from '../../Input.dom.tsx';
import { PreferencesContent } from '../../Preferences.dom.tsx';
import { SettingsControl, SettingsRow } from '../../PreferencesUtil.dom.tsx';
import { SaveChangesFolderDialog } from './PreferencesEditChatFoldersPage.dom.tsx';

export function PreferencesCatchAllTabPage({
  i18n,
  config,
  settingsPaneRef,
  onSave,
  onBack,
}: Readonly<{
  i18n: LocalizerType;
  config: CatchAllTabConfig;
  settingsPaneRef: MutableRefObject<HTMLDivElement | null>;
  onSave: (value: CatchAllTabConfig) => Promise<unknown>;
  onBack: () => void;
}>): JSX.Element {
  const [draft, setDraft] = useState(config);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const radioName = useId();
  const nameId = useId();
  const allowNavigation = useRef(false);
  const customName = draft.customName.trim();
  const changed =
    draft.mode !== config.mode ||
    customName !== config.customName ||
    draft.hideWhenEmpty !== config.hideWhenEmpty;
  const blocker = useNavBlocker(
    'PreferencesCatchAllTabPage',
    () => changed && !allowNavigation.current
  );

  async function save(next: () => void): Promise<void> {
    setSaving(true);
    setSaveError(false);
    try {
      await onSave({ ...draft, customName });
    } catch {
      setSaveError(true);
      setSaving(false);
      return;
    }
    setSaving(false);
    allowNavigation.current = true;
    next();
  }

  return (
    <PreferencesContent
      title={i18n('icu:SmartChatTabs__EditCatchAll')}
      contentsRef={settingsPaneRef}
      backButton={
        <button
          type="button"
          className="Preferences__back-icon"
          aria-label={i18n('icu:goBack')}
          onClick={onBack}
        />
      }
      contents={
        <>
          <SettingsRow>
            <div
              className="Preferences__padding"
              role="radiogroup"
              aria-label={i18n('icu:SmartChatTabs__EditCatchAll')}
            >
              {(
                [
                  [
                    'all',
                    i18n('icu:SmartChatTabs__AllChats'),
                    i18n('icu:SmartChatTabs__AllChatsHelp'),
                  ],
                  [
                    'uncategorized',
                    i18n('icu:SmartChatTabs__UncategorizedOnly'),
                    i18n('icu:SmartChatTabs__UncategorizedHelp'),
                  ],
                ] as const
              ).map(([mode, label, description]) => (
                <label
                  key={mode}
                  htmlFor={`${radioName}-${mode}`}
                  aria-labelledby={`${radioName}-${mode}-label`}
                  className={tw(
                    'flex cursor-pointer items-start gap-3 rounded-lg border border-secondary p-3 not-first:mt-2'
                  )}
                >
                  <input
                    id={`${radioName}-${mode}`}
                    type="radio"
                    name={radioName}
                    aria-labelledby={`${radioName}-${mode}-label`}
                    aria-describedby={`${radioName}-${mode}-description`}
                    checked={draft.mode === mode}
                    onChange={() => setDraft(value => ({ ...value, mode }))}
                  />
                  <span className={tw('flex min-w-0 flex-col gap-1')}>
                    <span id={`${radioName}-${mode}-label`}>{label}</span>
                    <span
                      id={`${radioName}-${mode}-description`}
                      className="Preferences__description"
                    >
                      {description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </SettingsRow>
          {draft.mode === 'uncategorized' && (
            <SettingsRow>
              <div className="Preferences__padding">
                <label htmlFor={nameId}>
                  {i18n('icu:SmartChatTabs__TabName')}
                </label>
                <Input
                  i18n={i18n}
                  id={nameId}
                  value={draft.customName}
                  onChange={value =>
                    setDraft(previous => ({ ...previous, customName: value }))
                  }
                  placeholder={i18n('icu:SmartChatTabs__Other')}
                  maxLengthCount={CHAT_FOLDER_NAME_MAX_CHAR_LENGTH}
                  whenToShowRemainingCount={
                    CHAT_FOLDER_NAME_MAX_CHAR_LENGTH - 10
                  }
                />
              </div>
              <SettingsControl
                left={i18n('icu:SmartChatTabs__HideWhenEmpty')}
                description={i18n('icu:SmartChatTabs__HideWhenEmptyHelp')}
                right={
                  <AxoSwitch.Root
                    label={i18n('icu:SmartChatTabs__HideWhenEmpty')}
                    checked={draft.hideWhenEmpty}
                    onCheckedChange={value =>
                      setDraft(previous => ({
                        ...previous,
                        hideWhenEmpty: value,
                      }))
                    }
                  />
                }
              />
              <p className="Preferences__description Preferences__padding">
                {i18n('icu:SmartChatTabs__UnreadOnlyHelp')}
              </p>
            </SettingsRow>
          )}
          {saveError && (
            <p
              role="alert"
              className="Preferences__description Preferences__padding"
            >
              {i18n('icu:SmartChatTabs__SaveError')}
            </p>
          )}
          {blocker.state === 'blocked' && (
            <SaveChangesFolderDialog
              i18n={i18n}
              canSave={!saving}
              onSave={() =>
                drop(
                  save(() =>
                    blocker.respond?.(BeforeNavigateResponse.WaitedForUser)
                  )
                )
              }
              onDiscard={() =>
                blocker.respond?.(BeforeNavigateResponse.WaitedForUser)
              }
              onClose={() =>
                blocker.respond?.(BeforeNavigateResponse.CancelNavigation)
              }
            />
          )}
        </>
      }
      actions={
        <>
          <AxoButton.Root
            size="lg"
            variant="strong-secondary"
            disabled={saving}
            onClick={() => {
              allowNavigation.current = true;
              onBack();
            }}
          >
            {i18n('icu:Preferences__EditChatFolderPage__CancelButton')}
          </AxoButton.Root>
          <AxoButton.Root
            size="lg"
            variant="strong-primary"
            disabled={!changed || saving}
            onClick={() => drop(save(onBack))}
          >
            {i18n('icu:Preferences__EditChatFolderPage__SaveButton')}
          </AxoButton.Root>
        </>
      }
    />
  );
}
