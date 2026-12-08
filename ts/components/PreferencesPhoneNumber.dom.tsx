// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import type { LocalizerType } from '../types/Util.std.ts';
import type { AnyToast } from '../types/Toast.std.ts';
import { ToastType } from '../types/Toast.std.ts';
import {
  PhoneNumberSharingMode,
  parsePhoneNumberSharingMode,
} from '../types/PhoneNumberSharingMode.std.ts';
import {
  PhoneNumberDiscoverability,
  parsePhoneNumberDiscoverability,
} from '../util/phoneNumberDiscoverability.std.ts';
import { AxoConfirmDialog } from '../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { AxoList } from '../axo/items/AxoList.dom.tsx';
import { AxoRadioGroupList } from '../axo/items/AxoRadioGroupList.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';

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

  const discoverabilityReadOnly =
    whoCanSeeMe === PhoneNumberSharingMode.Everybody;

  return (
    <>
      <AxoList.Group>
        <AxoRadioGroupList.Root
          title={i18n('icu:Preferences__pnp__sharing--title')}
          help={sharingDescription}
          value={whoCanSeeMe}
          onValueChange={value => {
            const next = parsePhoneNumberSharingMode(value);
            if (next === PhoneNumberSharingMode.Everybody) {
              setConfirmPnpEveryone('sharing');
            } else {
              onWhoCanSeeMeChange(next);
            }
          }}
        >
          <AxoRadioGroupList.Item value={PhoneNumberSharingMode.Everybody}>
            <AxoRadioGroupList.Label>
              {i18n('icu:Preferences__pnp__sharing__everyone')}
            </AxoRadioGroupList.Label>
          </AxoRadioGroupList.Item>
          <AxoRadioGroupList.Item value={PhoneNumberSharingMode.Nobody}>
            <AxoRadioGroupList.Label>
              {i18n('icu:Preferences__pnp__sharing__nobody')}
            </AxoRadioGroupList.Label>
          </AxoRadioGroupList.Item>
        </AxoRadioGroupList.Root>

        <AxoRadioGroupList.Root
          title={i18n('icu:Preferences__pnp__discoverability--title')}
          help={
            whoCanFindMe === PhoneNumberDiscoverability.Discoverable
              ? i18n(
                  'icu:Preferences__pnp__discoverability--description--everyone'
                )
              : i18n(
                  'icu:Preferences__pnp__discoverability--description--nobody'
                )
          }
          value={whoCanFindMe}
          onValueChange={value => {
            const next = parsePhoneNumberDiscoverability(value);
            if (next === PhoneNumberDiscoverability.NotDiscoverable) {
              if (discoverabilityReadOnly) {
                showToast({ toastType: ToastType.WhoCanFindMeReadOnly });
              } else {
                setConfirmPnpNoDiscoverable(true);
              }
            } else {
              setConfirmPnpEveryone('discoverability');
            }
          }}
        >
          <AxoRadioGroupList.Item
            value={PhoneNumberDiscoverability.Discoverable}
          >
            <AxoRadioGroupList.Label>
              {i18n('icu:Preferences__pnp__discoverability__everyone')}
            </AxoRadioGroupList.Label>
          </AxoRadioGroupList.Item>
          <AxoRadioGroupList.Item
            value={PhoneNumberDiscoverability.NotDiscoverable}
          >
            <AxoRadioGroupList.Label>
              <span className={tw(discoverabilityReadOnly && 'opacity-40')}>
                {i18n('icu:Preferences__pnp__discoverability__nobody')}
              </span>
            </AxoRadioGroupList.Label>
          </AxoRadioGroupList.Item>
        </AxoRadioGroupList.Root>
      </AxoList.Group>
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
