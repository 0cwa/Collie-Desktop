// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { ReactNode } from 'react';
import { tw } from '../axo/tw.dom.tsx';

/**
 * Marks a Collie-added setting title displayed outside the Collie settings
 * screen, matching mobile's `asCollieSettingTitle()`. Only the visible title is
 * italic; descriptions, values, and footnotes keep their normal style. Settings
 * inside the Collie settings screen use plain titles.
 */
export function CollieSettingTitle({
  children,
}: Readonly<{ children: ReactNode }>): ReactNode {
  return (
    <span className={tw('italic')} data-collie-setting-title="">
      {children}
    </span>
  );
}
