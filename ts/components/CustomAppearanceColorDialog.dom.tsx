// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { CSSProperties, FormEvent, JSX } from 'react';
import { useId, useState } from 'react';
import type { LocalizerType } from '../types/Util.std.ts';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { AxoTextField } from '../axo/fields/AxoTextField.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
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

const QUICK_PRESET_SEEDS: ReadonlyArray<CustomAppearanceColor> = [
  '#96390c',
  '#c46b1a',
  '#2f6b48',
  '#00897b',
  '#2c6da8',
  '#485d92',
  '#7b4d88',
  '#a63a5a',
];

export function CustomAppearanceColorDialog({
  i18n,
  initialColor,
  onClose,
  onSave,
}: Props): JSX.Element {
  const [pickedColor, setPickedColor] = useState<CustomAppearanceColor>(
    initialColor ?? '#485d92'
  );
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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (color != null) {
      onSave(color);
      onClose();
    }
  };

  const previewStyle = {
    '--appearance-seed': pickedColor,
  } as CSSProperties;

  return (
    <AxoDialog.Root open onOpenChange={onClose}>
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <form
          onSubmit={handleSubmit}
          className={tw('flex min-h-0 flex-1 flex-col')}
        >
          <AxoDialog.Header>
            <AxoDialog.Title>
              {i18n('icu:Preferences--customAppearanceColor')}
            </AxoDialog.Title>
            <AxoDialog.Close />
          </AxoDialog.Header>
          <AxoDialog.Body padding="md">
            <div className={tw('flex flex-col gap-4')}>
              <AxoDialog.Description>
                {i18n('icu:Preferences--customAppearanceColorDescription')}
              </AxoDialog.Description>

              {/* Live tonal preview strip */}
              <div
                aria-label={i18n(
                  'icu:Preferences--customAppearanceColorPreview'
                )}
                data-appearance-palette="custom"
                style={previewStyle}
                className={tw(
                  'flex flex-col gap-2 rounded-2xl border border-(--appearance-outline-variant) bg-(--appearance-base) p-3'
                )}
              >
                <div className={tw('flex items-center justify-between gap-2')}>
                  <span
                    className={tw(
                      'inline-flex items-center gap-1.5 rounded-full bg-(--appearance-container) px-2.5 py-1 type-body-small text-(--appearance-text)'
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={tw(
                        'size-2.5 rounded-full bg-(--appearance-accent)'
                      )}
                    />
                    {pickedColor.toUpperCase()}
                  </span>
                  <span
                    aria-hidden="true"
                    className={tw(
                      'rounded-full bg-(--appearance-accent-fill) px-2.5 py-1 type-caption text-primary-oncolor'
                    )}
                  >
                    {i18n('icu:Preferences--customAppearanceColorPreview')}
                  </span>
                </div>
                <div className={tw('flex flex-col gap-1.5')}>
                  <div
                    aria-hidden="true"
                    className={tw(
                      'h-5 w-3/5 self-start rounded-2xl bg-(--appearance-highest)'
                    )}
                  />
                  <div
                    aria-hidden="true"
                    className={tw(
                      'h-5 w-2/3 self-end rounded-2xl bg-(--appearance-bubble)'
                    )}
                  />
                </div>
              </div>

              {/* Quick preset seed dots */}
              <div className={tw('flex flex-col gap-2')}>
                <span className={tw('type-body-small text-secondary')}>
                  {i18n('icu:Preferences--customAppearanceColorPresets')}
                </span>
                <div className={tw('flex flex-wrap gap-2')}>
                  {QUICK_PRESET_SEEDS.map(seed => {
                    const isSelected = seed === pickedColor;
                    return (
                      <button
                        key={seed}
                        type="button"
                        aria-label={seed}
                        aria-pressed={isSelected}
                        onClick={() => updateInput(seed)}
                        style={{ backgroundColor: seed }}
                        className={tw(
                          'flex size-9 cursor-pointer items-center justify-center rounded-full border-2 transition-transform',
                          isSelected
                            ? 'scale-105 border-selected'
                            : 'border-secondary hover:scale-105',
                          'focus-visible:axo-focus-ring focus-visible:outline-none'
                        )}
                      >
                        {isSelected && (
                          <span className={tw('text-primary-oncolor')}>
                            <AxoSymbol.Icon
                              size={14}
                              symbol="check"
                              label={null}
                            />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Native color well */}
              <div className={tw('flex items-center justify-between gap-3')}>
                <label
                  htmlFor={pickerId}
                  className={tw('type-body-medium text-primary')}
                >
                  {i18n('icu:Preferences--customAppearanceColorPicker')}
                </label>
                <input
                  id={pickerId}
                  type="color"
                  className={tw(
                    'h-10 w-16 cursor-pointer rounded-xl border border-secondary bg-control p-1 focus-visible:axo-focus-ring'
                  )}
                  value={pickedColor}
                  onChange={event => updateInput(event.currentTarget.value)}
                />
              </div>

              {/* Axo hex input */}
              <div className={tw('flex flex-col gap-1.5')}>
                <label
                  htmlFor={hexId}
                  className={tw('type-body-medium text-primary')}
                >
                  {i18n('icu:Preferences--customAppearanceColorHex')}
                </label>
                <div dir="ltr">
                  <AxoTextField.Root
                    id={hexId}
                    value={input}
                    onValueChange={updateInput}
                    maxGraphemes={12}
                    maxBytes={48}
                  >
                    <AxoTextField.Input
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={color == null}
                      aria-describedby={hintId}
                      placeholder="#485d92"
                    />
                  </AxoTextField.Root>
                </div>
                {color == null ? (
                  <span
                    id={hintId}
                    role="alert"
                    className={tw('type-body-small text-destructive')}
                  >
                    {i18n('icu:Preferences--customAppearanceColorHexHint')}
                  </span>
                ) : (
                  <span
                    id={hintId}
                    className={tw('type-body-small text-secondary')}
                  >
                    {i18n('icu:Preferences--customAppearanceColorHexHint')}
                  </span>
                )}
              </div>
            </div>
          </AxoDialog.Body>
          <AxoDialog.Footer>
            <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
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
        </form>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
