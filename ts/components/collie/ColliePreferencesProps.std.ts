// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { JSX, ReactNode } from 'react';

import type { CollieSettingsProps } from '../preferences/CollieSettings.dom.tsx';
import type {
  ComposerTextSizeType,
  MessageTextSize,
} from '../../types/StorageKeys.std.ts';
import type { AppearancePalette } from '../../util/appearancePalette.std.ts';

export type CollieSettingsSectionProps = Omit<
  CollieSettingsProps,
  'i18n' | 'backButton' | 'hasLinkPreviews'
>;

export type ColliePreferencesProps = Readonly<{
  settings: CollieSettingsSectionProps;
  appearancePalette: AppearancePalette | undefined;
  onAppearancePaletteChange: (value: AppearancePalette) => void;
  pureBlack: boolean | undefined;
  onPureBlackChange: (value: boolean) => void;
  composerTextSize: ComposerTextSizeType;
  onComposerTextSizeChange: (value: ComposerTextSizeType) => unknown;
  messageTextSize: MessageTextSize;
  onMessageTextSizeChange: (value: MessageTextSize) => unknown;
  hasReactionNotificationSound: boolean;
  onReactionNotificationSoundChange: (value: boolean) => unknown;
  messageAgeLimitSettings?: ReactNode;
  renderStarredMessages: () => JSX.Element;
}>;
