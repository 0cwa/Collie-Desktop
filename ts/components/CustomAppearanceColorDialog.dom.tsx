// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { useId, useState } from 'react';
import type { LocalizerType } from '../types/Util.std.ts';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import {
  type CustomAppearanceColor,
  parseCustomAppearanceColor,
} from '../util/appearancePalette.std.ts';

type Props = Readonly<{
  i18n: LocalizerType;
  initialColor: CustomAppearanceColor | undefined;
  onClose: () => void;
  onSave: (color: CustomAppearanceColor) => void;
}>;

export function CustomAppearanceColorDialog({
  i18n,
  initialColor,
  onClose,
  onSave,
}: Props): JSX.Element {
  const [pickedColor, setPickedColor] = useState(initialColor ?? '#485d92');
  const [input, setInput] = useState<string>(pickedColor);
  const pickerId = useId();
  const hexId = useId();
  const hintId = useId();
  const color = parseCustomAppearanceColor(input);

  const updateInput = (value: string) => {
    setInput(value);
    const parsed = parseCustomAppearanceColor(value);
    if (parsed != null) {
      setPickedColor(parsed);
    }
  };

  return (
    <AxoDialog.Root open onOpenChange={onClose}>
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:Preferences--customAppearanceColor')}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body padding="md">
          <div className={tw('flex flex-col gap-3')}>
            <AxoDialog.Description>
              {i18n('icu:Preferences--customAppearanceColorDescription')}
            </AxoDialog.Description>
            <div className={tw('flex items-center justify-between gap-3')}>
              <label htmlFor={pickerId}>
                {i18n('icu:Preferences--customAppearanceColorPicker')}
              </label>
              <input
                id={pickerId}
                type="color"
                className={tw(
                  'h-9 w-14 cursor-pointer rounded-md focus-visible:axo-focus-ring'
                )}
                value={pickedColor}
                onChange={event => updateInput(event.currentTarget.value)}
              />
            </div>
            <div className={tw('flex flex-col gap-1')}>
              <label htmlFor={hexId}>
                {i18n('icu:Preferences--customAppearanceColorHex')}
              </label>
              <input
                id={hexId}
                type="text"
                dir="ltr"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={color == null}
                aria-describedby={hintId}
                className={tw(
                  'rounded-md border border-secondary bg-control px-3 py-2 text-primary focus-visible:axo-focus-ring'
                )}
                value={input}
                onChange={event => updateInput(event.currentTarget.value)}
              />
              <span
                id={hintId}
                className={tw('type-body-small text-secondary')}
              >
                {i18n('icu:Preferences--customAppearanceColorHexHint')}
              </span>
            </div>
          </div>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action variant="subtle-secondary" onClick={onClose}>
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              disabled={color == null}
              onClick={() => {
                if (color != null) {
                  onSave(color);
                  onClose();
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
