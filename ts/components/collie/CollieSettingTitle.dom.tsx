// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { JSX, ReactNode } from 'react';
import { tw } from '../../axo/tw.dom.tsx';

export type CollieSettingTitleProps = Readonly<{
  children: ReactNode;
}>;

/**
 * Italicizes the visible title of a Collie-added setting displayed outside
 * the dedicated Collie settings screen, mirroring mobile's
 * `asCollieSettingTitle()`. Descriptions, values, and subtitles stay normal.
 */
export function CollieSettingTitle({
  children,
}: CollieSettingTitleProps): JSX.Element {
  return <span className={tw('italic')}>{children}</span>;
}
