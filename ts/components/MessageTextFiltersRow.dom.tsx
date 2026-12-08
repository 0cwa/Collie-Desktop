// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useMemo, useState, type JSX } from 'react';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { AxoFieldGroup } from '../axo/fields/AxoFieldGroup.dom.tsx';
import { AxoTextField } from '../axo/fields/AxoTextField.dom.tsx';
import { AxoClickableItem } from '../axo/items/AxoClickableItem.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import type { LocalizerType } from '../types/Util.std.ts';
import { parseMessageTextFilters } from '../util/messageTextFilters.std.ts';
import { CollieSettingTitle } from './CollieSettingTitle.dom.tsx';

export function MessageTextFiltersRow({
  i18n,
  isGlobal,
  italicTitle = !isGlobal,
  value,
  onSave,
}: Readonly<{
  i18n: LocalizerType;
  isGlobal: boolean;
  italicTitle?: boolean;
  value: string;
  onSave: (value: string) => void;
}>): JSX.Element {
  const [draft, setDraft] = useState<string | undefined>();
  const inputId = useId();
  const labelId = useId();
  const close = () => setDraft(undefined);

  const activeFilterCount = useMemo(
    () => parseMessageTextFilters(value).length,
    [value]
  );

  const title = i18n('icu:MessageTextFilters__title');
  const countLabel =
    activeFilterCount > 0
      ? i18n('icu:MessageTextFilters__active-count', {
          count: activeFilterCount,
        })
      : i18n('icu:MessageTextFilters__none-active');

  return (
    <>
      <AxoClickableItem.Root
        symbol="filter"
        label={
          // The global row lives in Settings > Collie; per-chat rows sit in
          // upstream Conversation Details and keep the Collie italics.
          italicTitle ? <CollieSettingTitle>{title}</CollieSettingTitle> : title
        }
        description={
          isGlobal
            ? i18n('icu:MessageTextFilters__all-chats')
            : i18n('icu:MessageTextFilters__this-chat')
        }
        value={countLabel}
        arrow="next"
        onClick={() => setDraft(value)}
      />
      {draft !== undefined && (
        <AxoDialog.Root open onOpenChange={close}>
          <AxoDialog.Content size="sm" escape="cancel-is-noop">
            <form
              onSubmit={event => {
                event.preventDefault();
                onSave(draft.trim());
                close();
              }}
            >
              <AxoDialog.Header>
                <AxoDialog.Title>{title}</AxoDialog.Title>
                <AxoDialog.Close />
              </AxoDialog.Header>
              <AxoDialog.Body>
                <AxoDialog.Description>
                  {i18n('icu:MessageTextFilters__description')}
                </AxoDialog.Description>
                <div className={tw('mt-3 flex flex-col gap-1.5')}>
                  <label
                    id={labelId}
                    htmlFor={inputId}
                    className={tw('type-body-small font-medium text-primary')}
                  >
                    {i18n('icu:MessageTextFilters__phrases')}
                  </label>
                  <AxoFieldGroup.Root labelledby={labelId}>
                    <AxoTextField.Root
                      id={inputId}
                      value={draft}
                      onValueChange={setDraft}
                      maxGraphemes={4096}
                      maxBytes={16384}
                    >
                      <AxoTextField.TextArea
                        minLines={2}
                        placeholder={i18n(
                          'icu:MessageTextFilters__placeholder'
                        )}
                        spellCheck={false}
                      />
                    </AxoTextField.Root>
                  </AxoFieldGroup.Root>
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
            </form>
          </AxoDialog.Content>
        </AxoDialog.Root>
      )}
    </>
  );
}
