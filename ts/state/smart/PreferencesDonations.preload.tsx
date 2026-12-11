// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-file-suffix -- Keep upstream filename for clean merges.

import { memo } from 'react';
import { useSelector } from 'react-redux';

import type { MutableRefObject } from 'react';

import { getIntl } from '../selectors/user.std.ts';
import { CollieDonations } from '../../components/collie/CollieDonations.dom.tsx';
import type { SettingsLocation } from '../../types/Nav.std.ts';

export const SmartPreferencesDonations = memo(
  function SmartPreferencesDonations({
    contentsRef,
  }: {
    contentsRef: MutableRefObject<HTMLDivElement | null>;
    settingsLocation: SettingsLocation;
    setSettingsLocation: (settingsLocation: SettingsLocation) => void;
  }) {
    const i18n = useSelector(getIntl);

    return <CollieDonations contentsRef={contentsRef} i18n={i18n} />;
  }
);
