// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { ReactNode } from 'react';

import type { LocalizerType } from '../../types/Util.std.ts';
import { AxoList } from '../../axo/items/AxoList.dom.tsx';
import { AxoPanel } from '../../axo/AxoPanel.dom.tsx';
import { AxoSwitchItem } from '../../axo/items/AxoSwitchItem.dom.tsx';
import { PreferencesList } from './PreferencesList.dom.tsx';
import { PassphraseLockSettings } from './PassphraseLockSettings.dom.tsx';

export type CollieSettingsProps = Readonly<{
  i18n: LocalizerType;
  /** Shown in the header back slot when Settings is a single pane. */
  backButton?: ReactNode;

  // Chats
  messageTextFiltersRow?: ReactNode;
  hasLinkPreviews: boolean;
  hasWebLinkPreviewImages: boolean;
  onWebLinkPreviewImagesChange: (value: boolean) => void;

  // Privacy
  discardUnknownDirectMessages: boolean;
  onDiscardUnknownDirectMessagesChange: (value: boolean) => void;
  groupAdmissionEnabled: boolean;
  groupAdmissionSaving: boolean;
  onGroupAdmissionChange: (value: boolean) => void;

  // Calls
  deviceCallingDisabled: boolean;
  allowIncomingDirectCalls: boolean;
  allowIncomingGroupCalls: boolean;
  callPermissionSaving: boolean;
  audioOnlyCallPip: boolean;
  onDeviceCallingDisabledChange: (value: boolean) => void;
  onAllowIncomingDirectCallsChange: (value: boolean) => void;
  onAllowIncomingGroupCallsChange: (value: boolean) => void;
  onAudioOnlyCallPipChange: (value: boolean) => void;

  // Hardening
  hasSaveDebugLogsToDisk: boolean | undefined;
  onSaveDebugLogsToDiskChange: (value: boolean) => void;
}>;

/**
 * Settings > Collie, mirroring `CollieSettingsScreen.kt` in collieim-android.
 * Titles here stay upright: italics mark Collie settings only when they appear
 * inside upstream Signal screens (see `CollieSettingTitle`).
 */
export function CollieSettings(props: CollieSettingsProps): ReactNode {
  const { i18n } = props;
  return (
    <AxoPanel.Root>
      <AxoPanel.Header>
        {props.backButton}
        <AxoPanel.Label>{i18n('icu:CollieSettings__title')}</AxoPanel.Label>
      </AxoPanel.Header>
      <AxoPanel.Content>
        <AxoList.Group>
          <PreferencesList label={i18n('icu:CollieSettings__chats')}>
            {props.messageTextFiltersRow}
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences__web-link-preview-images--title')}
              description={
                props.hasLinkPreviews
                  ? i18n(
                      'icu:Preferences__web-link-preview-images--description'
                    )
                  : i18n(
                      'icu:CollieSettings__web-link-preview-images-needs-link-previews'
                    )
              }
              disabled={!props.hasLinkPreviews}
              checked={props.hasWebLinkPreviewImages}
              onCheckedChange={props.onWebLinkPreviewImagesChange}
            />
          </PreferencesList>

          <PreferencesList label={i18n('icu:CollieSettings__privacy')}>
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences--discard-unknown-direct-messages')}
              description={i18n(
                'icu:Preferences--discard-unknown-direct-messages-description'
              )}
              checked={props.discardUnknownDirectMessages}
              onCheckedChange={props.onDiscardUnknownDirectMessagesChange}
            />
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences--group-admission')}
              description={i18n('icu:Preferences--group-admission-description')}
              checked={props.groupAdmissionEnabled}
              disabled={props.groupAdmissionSaving}
              onCheckedChange={props.onGroupAdmissionChange}
            />
          </PreferencesList>

          <PreferencesList label={i18n('icu:CollieSettings__calls')}>
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences__calls--disable-calling')}
              description={i18n(
                'icu:Preferences__calls--disable-calling-description'
              )}
              checked={props.deviceCallingDisabled}
              disabled={props.callPermissionSaving}
              onCheckedChange={props.onDeviceCallingDisabledChange}
            />
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences__calls--allow-incoming-direct')}
              description={i18n(
                'icu:Preferences__calls--allow-incoming-direct-description'
              )}
              checked={props.allowIncomingDirectCalls}
              disabled={
                props.callPermissionSaving || props.deviceCallingDisabled
              }
              onCheckedChange={props.onAllowIncomingDirectCallsChange}
            />
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences__calls--allow-incoming-group')}
              description={i18n(
                'icu:Preferences__calls--allow-incoming-group-description'
              )}
              checked={props.allowIncomingGroupCalls}
              disabled={
                props.callPermissionSaving || props.deviceCallingDisabled
              }
              onCheckedChange={props.onAllowIncomingGroupCallsChange}
            />
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences__calls--audio-pip')}
              description={i18n(
                'icu:Preferences__calls--audio-pip-description'
              )}
              checked={props.audioOnlyCallPip}
              onCheckedChange={props.onAudioOnlyCallPipChange}
            />
          </PreferencesList>

          <PreferencesList label={i18n('icu:CollieSettings__hardening')}>
            <PassphraseLockSettings i18n={i18n} />
            <AxoSwitchItem.Root
              label={i18n('icu:Preferences--save-debug-logs-to-disk')}
              description={i18n(
                'icu:Preferences--save-debug-logs-to-disk-description'
              )}
              disabled={props.hasSaveDebugLogsToDisk === undefined}
              checked={props.hasSaveDebugLogsToDisk ?? true}
              onCheckedChange={props.onSaveDebugLogsToDiskChange}
            />
          </PreferencesList>
        </AxoList.Group>
      </AxoPanel.Content>
    </AxoPanel.Root>
  );
}
