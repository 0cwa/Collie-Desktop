// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export const APPEARANCE_PALETTES = [
  'collie',
  'blue',
  'teal',
  'plum',
  'slate',
] as const;

export type PresetAppearancePalette = (typeof APPEARANCE_PALETTES)[number];
export type CustomAppearanceColor = `#${string}`;
export type AppearancePalette = PresetAppearancePalette | CustomAppearanceColor;

export function parseCustomAppearanceColor(
  value: unknown
): CustomAppearanceColor | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const hex = value.startsWith('#') ? value.slice(1) : value;
  if (hex.length !== 6 || !/^[0-9a-f]{6}$/i.test(hex)) {
    return undefined;
  }
  return `#${hex.toLowerCase()}`;
}

export function getAppearancePalette(value: unknown): AppearancePalette {
  if (typeof value === 'string' && value.startsWith('#')) {
    return parseCustomAppearanceColor(value) ?? 'collie';
  }
  return APPEARANCE_PALETTES.find(palette => palette === value) ?? 'collie';
}
