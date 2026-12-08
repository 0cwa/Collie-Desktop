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
import { AxoTextField } from '../../../axo/fields/AxoTextField.dom.tsx';
import { AxoFieldList } from '../../../axo/items/AxoFieldList.dom.tsx';
import { AxoItem } from '../../../axo/items/AxoItem.dom.tsx';
import { AxoList } from '../../../axo/items/AxoList.dom.tsx';
import { AxoRadioGroupList } from '../../../axo/items/AxoRadioGroupList.dom.tsx';
import { AxoSwitchItem } from '../../../axo/items/AxoSwitchItem.dom.tsx';
import { tw } from '../../../axo/tw.dom.tsx';
import { useNavBlocker } from '../../../hooks/useNavBlocker.std.ts';
import { BeforeNavigateResponse } from '../../../services/BeforeNavigate.std.ts';
import { CHAT_FOLDER_NAME_MAX_CHAR_LENGTH } from '../../../types/ChatFolder.std.ts';
import type { LocalizerType } from '../../../types/I18N.std.ts';
import type { CatchAllTabConfig } from '../../../types/SmartChatFolders.std.ts';
import { drop } from '../../../util/drop.std.ts';
import { CollieSettingTitle } from '../../collie/CollieSettingTitle.dom.tsx';
import { PreferencesContent } from '../../Preferences.dom.tsx';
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
        <div className={tw('flex min-w-0 flex-col gap-5 px-6 py-4')}>
          <AxoRadioGroupList.Root
            title={
              <CollieSettingTitle>
                {i18n('icu:SmartChatTabs__EditCatchAll')}
              </CollieSettingTitle>
            }
            value={draft.mode}
            onValueChange={value => {
              if (value === 'all' || value === 'uncategorized') {
                setDraft(previous => ({ ...previous, mode: value }));
              }
            }}
          >
            <AxoRadioGroupList.Item value="all">
              <AxoRadioGroupList.Label>
                {i18n('icu:SmartChatTabs__AllChats')}
              </AxoRadioGroupList.Label>
              <AxoRadioGroupList.Description>
                {i18n('icu:SmartChatTabs__AllChatsHelp')}
              </AxoRadioGroupList.Description>
            </AxoRadioGroupList.Item>
            <AxoRadioGroupList.Item value="uncategorized">
              <AxoRadioGroupList.Label>
                {i18n('icu:SmartChatTabs__UncategorizedOnly')}
              </AxoRadioGroupList.Label>
              <AxoRadioGroupList.Description>
                {i18n('icu:SmartChatTabs__UncategorizedHelp')}
              </AxoRadioGroupList.Description>
            </AxoRadioGroupList.Item>
          </AxoRadioGroupList.Root>

          {draft.mode === 'uncategorized' && (
            <>
              <AxoFieldList.Root
                title={
                  <label htmlFor={nameId}>
                    <CollieSettingTitle>
                      {i18n('icu:SmartChatTabs__TabName')}
                    </CollieSettingTitle>
                  </label>
                }
              >
                <AxoFieldList.Item>
                  <AxoTextField.Root
                    id={nameId}
                    value={draft.customName}
                    onValueChange={value =>
                      setDraft(previous => ({
                        ...previous,
                        customName: value,
                      }))
                    }
                    maxGraphemes={CHAT_FOLDER_NAME_MAX_CHAR_LENGTH}
                    maxBytes={CHAT_FOLDER_NAME_MAX_CHAR_LENGTH * 4}
                  >
                    <AxoTextField.Input
                      placeholder={i18n('icu:SmartChatTabs__Other')}
                    />
                    <AxoTextField.Count />
                    <AxoTextField.Clear />
                  </AxoTextField.Root>
                </AxoFieldList.Item>
              </AxoFieldList.Root>

              <AxoList.Root>
                <AxoList.Body>
                  <AxoItem.Group>
                    <AxoSwitchItem.Root
                      label={
                        <CollieSettingTitle>
                          {i18n('icu:SmartChatTabs__HideWhenEmpty')}
                        </CollieSettingTitle>
                      }
                      description={i18n('icu:SmartChatTabs__HideWhenEmptyHelp')}
                      checked={draft.hideWhenEmpty}
                      onCheckedChange={value =>
                        setDraft(previous => ({
                          ...previous,
                          hideWhenEmpty: value,
                        }))
                      }
                    />
                  </AxoItem.Group>
                </AxoList.Body>
                <AxoList.Footer>
                  <AxoList.FooterDescription>
                    {i18n('icu:SmartChatTabs__UnreadOnlyHelp')}
                  </AxoList.FooterDescription>
                </AxoList.Footer>
              </AxoList.Root>
            </>
          )}

          {saveError && (
            <p
              role="alert"
              className={tw('px-1 type-body-small text-destructive')}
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
        </div>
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
            pending={saving}
            onClick={() => drop(save(onBack))}
          >
            {i18n('icu:Preferences__EditChatFolderPage__SaveButton')}
          </AxoButton.Root>
        </>
      }
    />
  );
}
