// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState, type JSX } from 'react';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { AxoTextField } from '../axo/fields/AxoTextField.dom.tsx';
import { AxoClickableItem } from '../axo/items/AxoClickableItem.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import type { LocalizerType } from '../types/Util.std.ts';
import { CollieSettingTitle } from './CollieSettingTitle.dom.tsx';

export function MessageTextFiltersRow({
  i18n,
  isGlobal,
  value,
  onSave,
}: Readonly<{
  i18n: LocalizerType;
  isGlobal: boolean;
  value: string;
  onSave: (value: string) => void;
}>): JSX.Element {
  const [draft, setDraft] = useState<string | undefined>();
  const inputId = useId();
  const close = () => setDraft(undefined);

  return (
    <>
      <AxoClickableItem.Root
        label={
          // The global row lives in Settings > Collie; per-chat rows sit in
          // upstream Conversation Details and keep the Collie italics.
          isGlobal ? (
            i18n('icu:MessageTextFilters__title')
          ) : (
            <CollieSettingTitle>
              {i18n('icu:MessageTextFilters__title')}
            </CollieSettingTitle>
          )
        }
        description={
          isGlobal
            ? i18n('icu:MessageTextFilters__all-chats')
            : i18n('icu:MessageTextFilters__this-chat')
        }
        onClick={() => setDraft(value)}
      />
      {draft !== undefined && (
        <AxoDialog.Root open onOpenChange={close}>
          <AxoDialog.Content size="sm" escape="cancel-is-noop">
            <AxoDialog.Header>
              <AxoDialog.Title>
                {i18n('icu:MessageTextFilters__title')}
              </AxoDialog.Title>
              <AxoDialog.Close />
            </AxoDialog.Header>
            <AxoDialog.Body>
              <AxoDialog.Description>
                {i18n('icu:MessageTextFilters__description')}
              </AxoDialog.Description>
              <div className={tw('mt-3')}>
                <label htmlFor={inputId}>
                  {i18n('icu:MessageTextFilters__phrases')}
                </label>
                <AxoTextField.Root
                  id={inputId}
                  value={draft}
                  onValueChange={setDraft}
                  maxGraphemes={4096}
                  maxBytes={16384}
                >
                  <AxoTextField.TextArea
                    minLines={2}
                    placeholder=""
                    spellCheck={false}
                  />
                </AxoTextField.Root>
              </div>
            </AxoDialog.Body>
            <AxoDialog.Footer>
              <AxoDialog.Actions width="fill">
                <AxoDialog.Action variant="subtle-secondary" onClick={close}>
                  {i18n('icu:cancel')}
                </AxoDialog.Action>
                <AxoDialog.Action
                  variant="strong-primary"
                  onClick={() => {
                    onSave(draft.trim());
                    close();
                  }}
                >
                  {i18n('icu:save')}
                </AxoDialog.Action>
              </AxoDialog.Actions>
            </AxoDialog.Footer>
          </AxoDialog.Content>
        </AxoDialog.Root>
      )}
    </>
  );
}
