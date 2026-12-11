// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { JSX, MutableRefObject } from 'react';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoSymbol } from '../../axo/AxoSymbol.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import { openLinkInWebBrowser } from '../../util/openLinkInWebBrowser.dom.ts';
import { PreferencesContent } from '../Preferences.dom.tsx';

export const COLLIE_LIBERAPAY_URL = 'https://liberapay.com/Collie';
export const COLLIE_GITHUB_SPONSORS_URL = 'https://github.com/sponsors/0cwa';
export const COLLIE_WEBSITE_URL = 'https://collie.im/';

export type CollieDonationsProps = Readonly<{
  contentsRef: MutableRefObject<HTMLDivElement | null>;
  i18n: LocalizerType;
}>;

export function CollieDonations({
  contentsRef,
  i18n,
}: CollieDonationsProps): JSX.Element {
  return (
    <PreferencesContent
      contentsRef={contentsRef}
      title={i18n('icu:Preferences__DonateTitle')}
      contents={
        <div
          className={tw(
            'mx-auto flex w-full max-w-[440px] min-w-0 flex-col items-center gap-6 px-4 py-6 text-center'
          )}
          data-testid="collie-donations-page"
        >
          <img
            src="images/collie-foreground.svg"
            alt=""
            className={tw('size-24 shrink-0 object-contain')}
          />

          <div className={tw('flex min-w-0 flex-col gap-2')}>
            <h2 className={tw('type-title-medium text-primary')}>
              {i18n('icu:CollieDonations__title')}
            </h2>
            <p className={tw('type-body-medium text-secondary')}>
              {i18n('icu:CollieDonations__description')}
            </p>
          </div>

          <div className={tw('flex w-full min-w-0 flex-col gap-3')}>
            <AxoButton.Root
              variant="strong-primary"
              size="lg"
              width="full"
              arrow="external-link"
              data-testid="collie-donate-liberapay"
              onClick={() => openLinkInWebBrowser(COLLIE_LIBERAPAY_URL)}
            >
              <span className={tw('inline-flex items-center gap-2')}>
                <AxoSymbol.Icon symbol="heart" size={20} label={null} />
                <span>{i18n('icu:CollieDonations__liberapay')}</span>
              </span>
            </AxoButton.Root>

            <AxoButton.Root
              variant="subtle-secondary"
              size="lg"
              width="full"
              arrow="external-link"
              data-testid="collie-donate-github-sponsors"
              onClick={() => openLinkInWebBrowser(COLLIE_GITHUB_SPONSORS_URL)}
            >
              <span className={tw('inline-flex items-center gap-2')}>
                <AxoSymbol.Icon symbol="heart" size={20} label={null} />
                <span>{i18n('icu:CollieDonations__githubSponsors')}</span>
              </span>
            </AxoButton.Root>

            <AxoButton.Root
              variant="implied-secondary"
              size="md"
              width="full"
              arrow="external-link"
              data-testid="collie-donate-website"
              onClick={() => openLinkInWebBrowser(COLLIE_WEBSITE_URL)}
            >
              <span>{i18n('icu:CollieDonations__website')}</span>
            </AxoButton.Root>
          </div>
        </div>
      }
    />
  );
}
