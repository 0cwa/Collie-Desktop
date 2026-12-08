// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { CSSProperties, JSX, KeyboardEvent } from 'react';
import { memo, useCallback, useRef } from 'react';
import { AxoItem } from '../axo/items/AxoItem.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import { CollieSettingTitle } from './CollieSettingTitle.dom.tsx';
import type { LocalizerType } from '../types/Util.std.ts';
import {
  APPEARANCE_PALETTES,
  type AppearancePalette,
  type CustomAppearanceColor,
  type PresetAppearancePalette,
  parseCustomAppearanceColor,
} from '../util/appearancePalette.std.ts';

type PaletteOptionId = PresetAppearancePalette | 'custom';

const PALETTE_OPTIONS: ReadonlyArray<PaletteOptionId> = [
  ...APPEARANCE_PALETTES,
  'custom',
];

const PALETTE_LABELS = {
  collie: 'icu:appearancePaletteCollie',
  system: 'icu:appearancePaletteSystemAccent',
  blue: 'icu:appearancePaletteBlue',
  teal: 'icu:appearancePaletteTeal',
  plum: 'icu:appearancePalettePlum',
  slate: 'icu:appearancePaletteSlate',
  custom: 'icu:Preferences--customAppearanceColorOption',
} as const satisfies Record<PaletteOptionId, string>;

const DEFAULT_CUSTOM_PREVIEW_COLOR: CustomAppearanceColor = '#7b4d88';

export type AppearancePalettePickerProps = Readonly<{
  i18n: LocalizerType;
  appearancePalette: AppearancePalette | undefined;
  onSelectPalette: (palette: PresetAppearancePalette) => void;
  onOpenCustomColor: () => void;
}>;

/**
 * Inline wrapping visual swatch grid for the app's appearance color palette,
 * matching `collieim-android`'s `PalettePicker.kt`. Each disc previews its
 * live light/dark roles (`--appearance-base`, `--appearance-accent`,
 * `--appearance-secondary-container`, `--appearance-tertiary`) via CSS.
 */
export const AppearancePalettePicker = memo(function AppearancePalettePicker({
  i18n,
  appearancePalette,
  onSelectPalette,
  onOpenCustomColor,
}: AppearancePalettePickerProps): JSX.Element {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const disabled = appearancePalette === undefined;
  const customColor = parseCustomAppearanceColor(appearancePalette);
  let selectedOption: PaletteOptionId = 'collie';
  if (customColor != null) {
    selectedOption = 'custom';
  } else if (appearancePalette != null && !appearancePalette.startsWith('#')) {
    selectedOption = appearancePalette as PresetAppearancePalette;
  }

  const activeName = i18n(PALETTE_LABELS[selectedOption]);
  const activeSubtitle =
    customColor != null ? `${activeName} · ${customColor}` : activeName;

  const handleOptionActivate = useCallback(
    (option: PaletteOptionId) => {
      if (disabled) {
        return;
      }
      if (option === 'custom') {
        onOpenCustomColor();
      } else {
        onSelectPalette(option);
      }
    },
    [disabled, onOpenCustomColor, onSelectPalette]
  );

  const handleKeyDown = useCallback(
    (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
      let nextIndex: number | undefined;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        nextIndex = (index + 1) % PALETTE_OPTIONS.length;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        nextIndex =
          (index - 1 + PALETTE_OPTIONS.length) % PALETTE_OPTIONS.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = PALETTE_OPTIONS.length - 1;
      }

      if (nextIndex === undefined) {
        return;
      }

      event.preventDefault();
      const nextOption = PALETTE_OPTIONS[nextIndex];
      buttonRefs.current[nextIndex]?.focus();
      if (nextOption != null && nextOption !== 'custom') {
        onSelectPalette(nextOption);
      }
    },
    [onSelectPalette]
  );

  return (
    <AxoItem.Root disabled={disabled}>
      <AxoItem.Leading>
        <AxoItem.Icon symbol="palette" />
      </AxoItem.Leading>
      <AxoItem.Content>
        <AxoItem.Label>
          <CollieSettingTitle>
            {i18n('icu:Preferences--appearancePalette')}
          </CollieSettingTitle>
        </AxoItem.Label>
        <AxoItem.Description>
          <span>{activeSubtitle}</span>
          {appearancePalette === 'system' && (
            <span className={tw('mt-0.5 block')}>
              {i18n('icu:appearancePaletteSystemAccentDescription')}
            </span>
          )}
        </AxoItem.Description>
      </AxoItem.Content>
      <div
        role="radiogroup"
        aria-label={i18n('icu:Preferences--appearancePalette')}
        className={tw('col-span-full flex flex-wrap gap-1.5 pt-2.5 pb-1')}
      >
        {PALETTE_OPTIONS.map((option, index) => {
          const isSelected = option === selectedOption;
          const label = i18n(PALETTE_LABELS[option]);
          const swatchStyle =
            option === 'custom'
              ? ({
                  '--appearance-seed':
                    customColor ?? DEFAULT_CUSTOM_PREVIEW_COLOR,
                } as CSSProperties)
              : undefined;

          return (
            <button
              key={option}
              ref={node => {
                buttonRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={label}
              disabled={disabled}
              tabIndex={isSelected ? 0 : -1}
              data-appearance-palette={option}
              style={swatchStyle}
              onClick={() => handleOptionActivate(option)}
              onKeyDown={event => handleKeyDown(index, event)}
              className={tw(
                'flex max-w-[96px] min-w-[74px] flex-1 basis-[78px] cursor-pointer flex-col items-center gap-1.5',
                'rounded-2xl px-1.5 py-2 text-center transition-colors',
                'hover:bg-primary active:bg-primary-pressed',
                'focus-visible:axo-focus-ring focus-visible:outline-none',
                'disabled:cursor-default disabled:opacity-50'
              )}
            >
              <span
                aria-hidden="true"
                className={tw(
                  'relative flex size-[58px] items-center justify-center rounded-full border-[2.5px] transition-colors',
                  isSelected ? 'border-selected' : 'border-transparent'
                )}
              >
                <svg
                  viewBox="0 0 48 48"
                  width="48"
                  height="48"
                  className={tw('block size-12 shrink-0')}
                >
                  {/* Surface disc */}
                  <circle
                    cx="24"
                    cy="24"
                    r="23"
                    fill="var(--appearance-base)"
                  />
                  {/* Primary accent top half */}
                  <path
                    d="M 7.5 24 A 16.5 16.5 0 0 1 40.5 24 Z"
                    fill="var(--appearance-accent)"
                  />
                  {/* Secondary container bottom-left quarter */}
                  <path
                    d="M 24 24 L 24 40.5 A 16.5 16.5 0 0 1 7.5 24 Z"
                    fill="var(--appearance-secondary-container)"
                  />
                  {/* Tertiary bottom-right quarter */}
                  <path
                    d="M 24 24 L 40.5 24 A 16.5 16.5 0 0 1 24 40.5 Z"
                    fill="var(--appearance-tertiary)"
                  />
                  {/* Contrast ring */}
                  <circle
                    cx="24"
                    cy="24"
                    r="23"
                    fill="none"
                    stroke="var(--appearance-outline-variant)"
                    strokeWidth="1.25"
                  />
                </svg>
                {isSelected && (
                  <span
                    className={tw(
                      'absolute flex size-6 items-center justify-center rounded-full',
                      'border-[1.5px] border-(--axo-color-label-primary-oncolor)',
                      'bg-accent text-primary-oncolor'
                    )}
                  >
                    <AxoSymbol.Icon size={14} symbol="check" label={null} />
                  </span>
                )}
                {option === 'custom' && !isSelected && (
                  <span
                    className={tw(
                      'absolute flex size-6 items-center justify-center rounded-full',
                      'border border-secondary bg-surface-card text-primary'
                    )}
                  >
                    <AxoSymbol.Icon size={14} symbol="pencil" label={null} />
                  </span>
                )}
              </span>
              <span
                className={tw(
                  'type-body-small wrap-break-word text-primary',
                  isSelected && 'font-semibold'
                )}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </AxoItem.Root>
  );
});

AppearancePalettePicker.displayName = 'AppearancePalettePicker';
