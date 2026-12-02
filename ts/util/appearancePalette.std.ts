// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export const APPEARANCE_PALETTES = [
  'collie',
  'blue',
  'teal',
  'plum',
  'slate',
] as const;

export type AppearancePalette = (typeof APPEARANCE_PALETTES)[number];

export function getAppearancePalette(value: unknown): AppearancePalette {
  return APPEARANCE_PALETTES.find(palette => palette === value) ?? 'collie';
}
