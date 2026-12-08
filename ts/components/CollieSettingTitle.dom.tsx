// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { JSX, ReactNode } from 'react';

import { tw } from '../axo/tw.dom.tsx';

/**
 * Italicizes the visible title of a Collie-added setting shown outside the
 * Collie settings screen, matching mobile's `asCollieSettingTitle()`. Keep
 * descriptions, values and controls in normal style.
 */
export function CollieSettingTitle({
  children,
}: Readonly<{ children: ReactNode }>): JSX.Element {
  return <span className={tw('italic')}>{children}</span>;
}
