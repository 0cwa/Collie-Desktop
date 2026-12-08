// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { createContext, useContext, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import { AxoIconButton } from '../../axo/AxoIconButton.dom.tsx';
import { AxoPanel } from '../../axo/AxoPanel.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { SettingsPage } from '../../types/Nav.std.ts';
import type { LocalizerType } from '../../types/Util.std.ts';

/**
 * Widest viewport that shows Settings as a single pane (list, then detail),
 * like mobile's `rememberIsSplitPaneSettings()` returning false on phones.
 */
export const SETTINGS_SINGLE_PANE_MAX_WIDTH = 680;

const SPLIT_PANE_QUERY = `(min-width: ${SETTINGS_SINGLE_PANE_MAX_WIDTH + 1}px)`;

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia(SPLIT_PANE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getSnapshot(): boolean {
  if (typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia(SPLIT_PANE_QUERY).matches;
}

/** True when the Settings list and the selected page fit side by side. */
export function useIsSplitPaneSettings(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => true);
}

/** Pages listed directly in the Settings navigation list. */
const TOP_LEVEL_PAGES: ReadonlySet<SettingsPage> = new Set([
  SettingsPage.Profile,
  SettingsPage.Account,
  SettingsPage.LinkedDevices,
  SettingsPage.Appearance,
  SettingsPage.General,
  SettingsPage.Notifications,
  SettingsPage.Chats,
  SettingsPage.Calls,
  SettingsPage.Privacy,
  SettingsPage.Backups,
  SettingsPage.DataUsage,
  SettingsPage.Collie,
  SettingsPage.Donations,
  SettingsPage.Internal,
  SettingsPage.StarredMessages,
]);

export function isTopLevelSettingsPage(page: SettingsPage): boolean {
  return TOP_LEVEL_PAGES.has(page);
}

type SettingsPaneBackValue = Readonly<{
  i18n: LocalizerType;
  onBack: () => void;
}> | null;

/**
 * Set by Preferences while a top-level page is shown in single-pane mode, so
 * the page header can lead back to the Settings list. Sub-pages keep their own
 * back button to their parent page.
 */
export const SettingsPaneBackContext =
  createContext<SettingsPaneBackValue>(null);

/** Back button for an `AxoPanel.Header` on a top-level Settings page. */
export function SettingsPaneBack(): ReactNode {
  const value = useContext(SettingsPaneBackContext);
  if (value == null) {
    return null;
  }
  return <AxoPanel.Back onClick={value.onBack} />;
}

/** Back button for the legacy `PreferencesContent` title row. */
export function SettingsPaneBackIcon(): ReactNode {
  const value = useContext(SettingsPaneBackContext);
  if (value == null) {
    return null;
  }
  return (
    <div className={tw('absolute inset-s-2 top-1/2 -translate-y-1/2')}>
      <AxoIconButton.Root
        size="md"
        variant="implied-secondary"
        symbol="chevron-[start]"
        label={value.i18n('icu:goBack')}
        tooltip={false}
        onClick={value.onBack}
      />
    </div>
  );
}
