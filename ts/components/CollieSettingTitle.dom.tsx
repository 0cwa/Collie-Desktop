// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX, ReactNode } from 'react';
import { tw } from '../axo/tw.dom.tsx';

/**
 * Italicizes the visible title of a Collie-added setting displayed outside
 * the dedicated Collie settings screen, matching mobile's asCollieSettingTitle().
 */
export function CollieSettingTitle({
  children,
}: Readonly<{ children: ReactNode }>): JSX.Element {
  return <span className={tw('italic')}>{children}</span>;
}
