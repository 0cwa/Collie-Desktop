// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, type JSX } from 'react';

import {
  MegaphoneCtaId,
  type RemoteActionableMegaphoneType,
} from '../types/Megaphone.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';
import { Megaphone } from './Megaphone.dom.tsx';

export type PropsType = Omit<RemoteActionableMegaphoneType, 'type'> & {
  isFullSize: boolean;
  i18n: LocalizerType;
  onClickNarrowMegaphone: () => void;
};

export function RemoteMegaphone({
  i18n,
  title,
  body,
  imagePath,
  primaryCtaId,
  secondaryCtaId,
  primaryCtaText,
  secondaryCtaText,
  remoteMegaphoneId,
  isFullSize,
  onClickNarrowMegaphone,
  onInteractWithMegaphone,
}: PropsType): JSX.Element {
  const onClickPrimaryCta = useCallback(() => {
    if (primaryCtaId) {
      onInteractWithMegaphone(remoteMegaphoneId, primaryCtaId);
    }
  }, [primaryCtaId, remoteMegaphoneId, onInteractWithMegaphone]);

  const onClickSecondaryCta = useCallback(() => {
    if (secondaryCtaId) {
      onInteractWithMegaphone(remoteMegaphoneId, secondaryCtaId);
    }
    return null;
  }, [remoteMegaphoneId, secondaryCtaId, onInteractWithMegaphone]);

  const isDonation =
    primaryCtaId === MegaphoneCtaId.Donate ||
    secondaryCtaId === MegaphoneCtaId.Donate;

  return (
    <Megaphone
      i18n={i18n}
      title={isDonation ? i18n('icu:CollieDonations__calloutTitle') : title}
      body={isDonation ? i18n('icu:CollieDonations__calloutBody') : body}
      imagePath={isDonation ? 'images/collie-donate-heart.svg' : imagePath}
      isFullSize={isFullSize}
      primaryCtaText={
        primaryCtaId === MegaphoneCtaId.Donate
          ? i18n('icu:PreferencesDonations__donate-button')
          : primaryCtaText
      }
      secondaryCtaText={
        secondaryCtaId === MegaphoneCtaId.Donate
          ? i18n('icu:PreferencesDonations__donate-button')
          : secondaryCtaText
      }
      testId="RemoteMegaphone"
      onClickNarrowMegaphone={onClickNarrowMegaphone}
      onClickPrimaryCta={primaryCtaId ? onClickPrimaryCta : null}
      onClickSecondaryCta={secondaryCtaId ? onClickSecondaryCta : null}
    />
  );
}
