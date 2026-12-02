// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import lodash from 'lodash';
import type { LocalizerType } from '../types/Util.std.ts';
import type { AnyToast } from '../types/Toast.std.ts';
import { ToastType } from '../types/Toast.std.ts';
import { PhoneNumberSharingMode } from '../types/PhoneNumberSharingMode.std.ts';
import { PhoneNumberDiscoverability } from '../util/phoneNumberDiscoverability.std.ts';
import { AxoConfirmDialog } from '../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { SettingsRadio, SettingsRow } from './PreferencesUtil.dom.tsx';

const { noop } = lodash;

export function PreferencesPhoneNumber({
  i18n,
  whoCanSeeMe,
  whoCanFindMe,
  onWhoCanSeeMeChange,
  onWhoCanFindMeChange,
  showToast,
}: {
  i18n: LocalizerType;
  whoCanSeeMe: PhoneNumberSharingMode;
  whoCanFindMe: PhoneNumberDiscoverability;
  onWhoCanSeeMeChange: (value: PhoneNumberSharingMode) => void;
  onWhoCanFindMeChange: (value: PhoneNumberDiscoverability) => void;
  showToast: (toast: AnyToast) => unknown;
}): JSX.Element {
  const [confirmPnpEveryone, setConfirmPnpEveryone] = useState<
    'sharing' | 'discoverability' | null
  >(null);
  const [confirmPnpNotDiscoverable, setConfirmPnpNoDiscoverable] =
    useState(false);
  let sharingDescription: string;

  if (whoCanSeeMe === PhoneNumberSharingMode.Everybody) {
    sharingDescription = i18n(
      'icu:Preferences__pnp__sharing--description--everyone'
    );
  } else if (whoCanFindMe === PhoneNumberDiscoverability.Discoverable) {
    sharingDescription = i18n(
      'icu:Preferences__pnp__sharing--description--nobody'
    );
  } else {
    sharingDescription = i18n(
      'icu:Preferences__pnp__sharing--description--nobody--not-discoverable'
    );
  }

  return (
    <>
      <SettingsRow
        title={i18n('icu:Preferences__pnp__sharing--title')}
        className="Preferences__settings-row--pnp-sharing"
      >
        <SettingsRadio
          onChange={value => {
            if (value === PhoneNumberSharingMode.Everybody) {
              setConfirmPnpEveryone('sharing');
            } else {
              onWhoCanSeeMeChange(value);
            }
          }}
          options={[
            {
              text: i18n('icu:Preferences__pnp__sharing__everyone'),
              value: PhoneNumberSharingMode.Everybody,
            },
            {
              text: i18n('icu:Preferences__pnp__sharing__nobody'),
              value: PhoneNumberSharingMode.Nobody,
            },
          ]}
          value={whoCanSeeMe}
        />
        <div className="Preferences__padding">
          <div className="Preferences__description">{sharingDescription}</div>
        </div>
      </SettingsRow>

      <SettingsRow title={i18n('icu:Preferences__pnp__discoverability--title')}>
        <SettingsRadio
          onChange={value => {
            if (value === PhoneNumberDiscoverability.NotDiscoverable) {
              setConfirmPnpNoDiscoverable(true);
            } else {
              setConfirmPnpEveryone('discoverability');
            }
          }}
          options={[
            {
              text: i18n('icu:Preferences__pnp__discoverability__everyone'),
              value: PhoneNumberDiscoverability.Discoverable,
            },
            {
              text: i18n('icu:Preferences__pnp__discoverability__nobody'),
              value: PhoneNumberDiscoverability.NotDiscoverable,
              readOnly: whoCanSeeMe === PhoneNumberSharingMode.Everybody,
              onClick:
                whoCanSeeMe === PhoneNumberSharingMode.Everybody
                  ? () =>
                      showToast({ toastType: ToastType.WhoCanFindMeReadOnly })
                  : noop,
            },
          ]}
          value={whoCanFindMe}
        />
        <div className="Preferences__padding">
          <div className="Preferences__description">
            {whoCanFindMe === PhoneNumberDiscoverability.Discoverable
              ? i18n(
                  'icu:Preferences__pnp__discoverability--description--everyone'
                )
              : i18n(
                  'icu:Preferences__pnp__discoverability--description--nobody'
                )}
          </div>
        </div>
      </SettingsRow>
      <AxoConfirmDialog.Root
        open={confirmPnpEveryone != null}
        onOpenChange={open => {
          if (!open) {
            setConfirmPnpEveryone(null);
          }
        }}
        escape="cancel-is-noop"
        title={i18n(
          confirmPnpEveryone === 'sharing'
            ? 'icu:Preferences__pnp__sharing--title'
            : 'icu:Preferences__pnp__discoverability--title'
        )}
        description={
          confirmPnpEveryone === 'sharing' ? (
            <>
              {i18n('icu:Preferences__pnp__sharing--description--everyone')}
              {whoCanFindMe === PhoneNumberDiscoverability.NotDiscoverable && (
                <>
                  {' '}
                  {i18n(
                    'icu:Preferences__pnp__discoverability--description--everyone'
                  )}
                </>
              )}
            </>
          ) : (
            i18n('icu:Preferences__pnp__discoverability--description--everyone')
          )
        }
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-primary"
          onClick={() => {
            if (confirmPnpEveryone === 'sharing') {
              onWhoCanSeeMeChange(PhoneNumberSharingMode.Everybody);
            } else if (confirmPnpEveryone === 'discoverability') {
              onWhoCanFindMeChange(PhoneNumberDiscoverability.Discoverable);
            }
          }}
        >
          {i18n('icu:ok')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
      <AxoConfirmDialog.Root
        open={confirmPnpNotDiscoverable}
        onOpenChange={() => setConfirmPnpNoDiscoverable(false)}
        title={i18n(
          'icu:Preferences__pnp__discoverability__nobody__confirmModal__title'
        )}
        description={i18n(
          'icu:Preferences__pnp__discoverability__nobody__confirmModal__description',
          {
            // This is a rare instance where we want to interpolate the exact
            // text of the string into quotes in the translation as an
            // explanation.
            settingTitle: i18n('icu:Preferences__pnp__discoverability--title'),
            nobodyLabel: i18n('icu:Preferences__pnp__discoverability__nobody'),
          }
        )}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-primary"
          onClick={() => {
            if (whoCanSeeMe === PhoneNumberSharingMode.Everybody) {
              showToast({ toastType: ToastType.WhoCanFindMeReadOnly });
              return;
            }
            onWhoCanFindMeChange(PhoneNumberDiscoverability.NotDiscoverable);
          }}
        >
          {i18n('icu:ok')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    </>
  );
}
