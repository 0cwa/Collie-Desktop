// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState, type JSX } from 'react';

import type {
  BackupMediaDownloadStatusType,
  BackupsSubscriptionType,
  BackupStatusType,
} from '../types/backups.node.ts';
import type { LocalizerType } from '../types/I18N.std.ts';
import type { SettingsLocation } from '../types/Nav.std.ts';
import { SettingsPage } from '../types/Nav.std.ts';
import { I18n } from './I18n.dom.tsx';
import { PreferencesLocalBackups } from './PreferencesLocalBackups.dom.tsx';
import type { ShowToastAction } from '../state/ducks/toast.dom.ts';
import type {
  PromptOSAuthReasonType,
  PromptOSAuthResultType,
} from '../util/os/promptOSAuthMain.main.ts';
import { BackupLevel } from '../services/backups/types.std.ts';
import type { LocalBackupMediaSelection } from '../services/backups/types.std.ts';
import {
  BackupsDetailsPage,
  renderSubscriptionDetails,
} from './PreferencesBackupDetails.dom.tsx';
import type { LocalBackupExportMetadata } from '../types/LocalExport.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { toLogFormat } from '../types/errors.std.ts';
import { AxoAlertDialog } from '@signalapp/axo/AxoAlertDialog';
import { AxoItem } from '@signalapp/axo/AxoItem';
import { AxoList } from '@signalapp/axo/AxoList';
import { tw } from '@signalapp/axo/tw';
import { PreferencesList } from './preferences/PreferencesList.dom.tsx';
import {
  BackupPassphraseDialog,
  resolveBackupOSAuthResult,
} from './collie/BackupAuthGate.dom.tsx';

export const SIGNAL_BACKUPS_LEARN_MORE_URL =
  'https://support.signal.org/hc/articles/360007059752-Backup-and-Restore-Messages';

const LOCAL_BACKUPS_PAGES = new Set([
  SettingsPage.LocalBackups,
  SettingsPage.LocalBackupsSetupKey,
  SettingsPage.LocalBackupsSetupFolder,
  SettingsPage.LocalBackupsKeyReference,
]);

function isLocalBackupsPage(page: SettingsPage) {
  return LOCAL_BACKUPS_PAGES.has(page);
}

const logger = createLogger('PreferencesBackups');

export function PreferencesBackups({
  backupKey,
  backupKeyHash,
  backupFreeMediaDays,
  backupSubscriptionStatus,
  backupTier,
  cloudBackupStatus,
  i18n,
  lastLocalBackup,
  locale,
  localBackupFolder,
  onBackupKeyViewed,
  openFileInFolder,
  osName,
  pickLocalBackupFolder,
  disableLocalBackups,
  backupMediaDownloadStatus,
  cancelBackupMediaDownload,
  pauseBackupMediaDownload,
  resumeBackupMediaDownload,
  settingsLocation,
  previouslyViewedBackupKeyHash,
  promptOSAuth,
  refreshCloudBackupStatus,
  refreshBackupSubscriptionStatus,
  setSettingsLocation,
  showToast,
  startLocalBackupExport,
}: {
  backupFreeMediaDays: number;
  backupKey: string | undefined;
  backupKeyHash: string | undefined;
  backupSubscriptionStatus: BackupsSubscriptionType;
  backupTier: BackupLevel | null;
  cloudBackupStatus?: BackupStatusType;
  localBackupFolder: string | undefined;
  i18n: LocalizerType;
  lastLocalBackup: LocalBackupExportMetadata | undefined;
  locale: string;
  onBackupKeyViewed: ({ backupKeyHash }: { backupKeyHash: string }) => void;
  openFileInFolder: (path: string) => void;
  osName: 'linux' | 'macos' | 'windows' | undefined;
  settingsLocation: SettingsLocation;
  backupMediaDownloadStatus: BackupMediaDownloadStatusType | undefined;
  cancelBackupMediaDownload: () => void;
  disableLocalBackups: ({
    deleteExistingBackups,
  }: {
    deleteExistingBackups: boolean;
  }) => Promise<void>;
  pauseBackupMediaDownload: () => void;
  resumeBackupMediaDownload: () => void;
  pickLocalBackupFolder: () => Promise<string | undefined>;
  previouslyViewedBackupKeyHash: string | undefined;
  promptOSAuth: (
    reason: PromptOSAuthReasonType
  ) => Promise<PromptOSAuthResultType>;
  refreshCloudBackupStatus: () => void;
  refreshBackupSubscriptionStatus: () => void;
  setSettingsLocation: (settingsLocation: SettingsLocation) => void;
  showToast: ShowToastAction;
  startLocalBackupExport: (mediaSelection: LocalBackupMediaSelection) => void;
}): JSX.Element | null {
  const [isAuthPending, setIsAuthPending] = useState<boolean>(false);
  const [authError, setAuthError] = useState<boolean>(false);
  const [isPassphrasePromptOpen, setIsPassphrasePromptOpen] =
    useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (settingsLocation.page === SettingsPage.Backups) {
      refreshBackupSubscriptionStatus();
    } else if (settingsLocation.page === SettingsPage.BackupsDetails) {
      refreshBackupSubscriptionStatus();
      refreshCloudBackupStatus();
    }
  }, [
    settingsLocation.page,
    refreshBackupSubscriptionStatus,
    refreshCloudBackupStatus,
  ]);

  if (settingsLocation.page === SettingsPage.BackupsDetails) {
    if (backupTier == null) {
      setSettingsLocation({ page: SettingsPage.Backups });
      return null;
    }
    return (
      <BackupsDetailsPage
        i18n={i18n}
        cloudBackupStatus={cloudBackupStatus}
        backupTier={backupTier}
        backupFreeMediaDays={backupFreeMediaDays}
        backupSubscriptionStatus={backupSubscriptionStatus}
        backupMediaDownloadStatus={backupMediaDownloadStatus}
        cancelBackupMediaDownload={cancelBackupMediaDownload}
        pauseBackupMediaDownload={pauseBackupMediaDownload}
        resumeBackupMediaDownload={resumeBackupMediaDownload}
        locale={locale}
      />
    );
  }

  if (isLocalBackupsPage(settingsLocation.page)) {
    if (!backupKey || !backupKeyHash) {
      setSettingsLocation({ page: SettingsPage.Backups });
      return null;
    }

    return (
      <PreferencesLocalBackups
        backupKey={backupKey}
        backupKeyHash={backupKeyHash}
        i18n={i18n}
        lastLocalBackup={lastLocalBackup}
        localBackupFolder={localBackupFolder}
        onBackupKeyViewed={onBackupKeyViewed}
        openFileInFolder={openFileInFolder}
        osName={osName}
        settingsLocation={settingsLocation}
        pickLocalBackupFolder={pickLocalBackupFolder}
        disableLocalBackups={disableLocalBackups}
        previouslyViewedBackupKeyHash={previouslyViewedBackupKeyHash}
        promptOSAuth={promptOSAuth}
        setSettingsLocation={setSettingsLocation}
        showToast={showToast}
        startLocalBackupExport={startLocalBackupExport}
      />
    );
  }

  const learnMoreLink = (parts: Array<string | JSX.Element>) => (
    <a
      className={tw('text-accent')}
      href={SIGNAL_BACKUPS_LEARN_MORE_URL}
      rel="noreferrer"
      target="_blank"
    >
      {parts}
    </a>
  );

  const isLocalBackupsSetup =
    localBackupFolder != null && previouslyViewedBackupKeyHash != null;

  function renderRemoteBackups() {
    return (
      <PreferencesList>
        <AxoItem.Root>
          <AxoItem.Leading>
            <AxoItem.Icon symbol="backup" />
          </AxoItem.Leading>
          <AxoItem.Content>
            <AxoItem.Label>
              {i18n('icu:Preferences--signal-backups')}
            </AxoItem.Label>
            <AxoItem.Description>
              {backupTier == null ? (
                <I18n
                  id="icu:Preferences--signal-backups-off-description"
                  i18n={i18n}
                  components={{
                    learnMoreLink,
                  }}
                />
              ) : (
                <>
                  {backupTier === BackupLevel.Paid
                    ? renderPaidBackupsSummary({
                        subscriptionStatus: backupSubscriptionStatus,
                        i18n,
                        locale,
                      })
                    : null}
                  {backupTier === BackupLevel.Free
                    ? renderFreeBackupsSummary({
                        i18n,
                        backupFreeMediaDays,
                      })
                    : null}
                </>
              )}
            </AxoItem.Description>
            {backupTier != null && (
              <AxoItem.Accessory>
                <AxoItem.Action
                  variant="subtle-secondary"
                  onClick={() =>
                    setSettingsLocation({ page: SettingsPage.BackupsDetails })
                  }
                >
                  {i18n('icu:Preferences__button--manage')}
                </AxoItem.Action>
              </AxoItem.Accessory>
            )}
          </AxoItem.Content>
        </AxoItem.Root>
      </PreferencesList>
    );
  }

  function renderLocalBackups() {
    return (
      <PreferencesList label={i18n('icu:Preferences__backup-other-ways')}>
        <AxoItem.Root>
          <AxoItem.Leading>
            <AxoItem.Icon symbol="device-laptop" />
          </AxoItem.Leading>
          <AxoItem.Content>
            <AxoItem.Label>
              {i18n('icu:Preferences__local-backups')}
            </AxoItem.Label>
            <AxoItem.Description>
              {i18n('icu:Preferences--local-backups-off-description')}
            </AxoItem.Description>
            <AxoItem.Accessory>
              <AxoItem.Action
                variant="subtle-secondary"
                pending={isAuthPending}
                onClick={async () => {
                  if (isLocalBackupsSetup) {
                    setSettingsLocation({
                      page: SettingsPage.LocalBackups,
                    });
                  } else {
                    try {
                      setIsAuthPending(true);
                      const result = await promptOSAuth('enable-backups');
                      const gateResult =
                        await resolveBackupOSAuthResult(result);
                      if (!isMountedRef.current) {
                        return;
                      }
                      if (gateResult === 'authorized') {
                        setSettingsLocation({
                          page: SettingsPage.LocalBackupsSetupFolder,
                        });
                      } else if (gateResult === 'passphrase-required') {
                        setIsPassphrasePromptOpen(true);
                      } else if (gateResult === 'error') {
                        logger.error(
                          'Error returned when requesting OS auth for enabling backups'
                        );
                        setAuthError(true);
                      }
                      // We don't show an error when result is unauthorized or canceled
                    } catch (e) {
                      if (!isMountedRef.current) {
                        return;
                      }
                      logger.error(
                        'Error thrown when requesting OS auth for enabling backups',
                        toLogFormat(e)
                      );
                      setAuthError(true);
                      // oxlint-disable-next-line react/todo
                    } finally {
                      if (isMountedRef.current) {
                        setIsAuthPending(false);
                      }
                    }
                  }
                }}
              >
                {isLocalBackupsSetup
                  ? i18n('icu:Preferences__button--manage')
                  : i18n('icu:Preferences__button--set-up')}
              </AxoItem.Action>
            </AxoItem.Accessory>
          </AxoItem.Content>
        </AxoItem.Root>
      </PreferencesList>
    );
  }

  return (
    <>
      <AxoList.Group>
        <p className={tw('px-4 type-body-small text-secondary')}>
          {i18n('icu:Preferences--backup-section-description')}
        </p>
        {renderRemoteBackups()}
        {renderLocalBackups()}
      </AxoList.Group>
      <BackupPassphraseDialog
        i18n={i18n}
        open={isPassphrasePromptOpen}
        reason="enable-backups"
        onCancel={() => setIsPassphrasePromptOpen(false)}
        onVerified={() => {
          setIsPassphrasePromptOpen(false);
          setSettingsLocation({
            page: SettingsPage.LocalBackupsSetupFolder,
          });
        }}
      />
      {authError ? (
        <AxoAlertDialog.Root
          open
          onOpenChange={open => {
            if (!open) {
              setAuthError(false);
            }
          }}
        >
          <AxoAlertDialog.Content escape="cancel-is-noop">
            <AxoAlertDialog.Title screenReaderOnly>
              {i18n('icu:Toast--error')}
            </AxoAlertDialog.Title>
            <AxoAlertDialog.Body>
              <AxoAlertDialog.Description>
                {i18n(
                  'icu:Preferences__local-backups-auth-error--unknown-error'
                )}
              </AxoAlertDialog.Description>
            </AxoAlertDialog.Body>
            <AxoAlertDialog.Footer>
              <AxoAlertDialog.Ok />
            </AxoAlertDialog.Footer>
          </AxoAlertDialog.Content>
        </AxoAlertDialog.Root>
      ) : null}
    </>
  );
}

function renderPaidBackupsSummary({
  subscriptionStatus,
  i18n,
  locale,
}: {
  locale: string;
  subscriptionStatus: BackupsSubscriptionType;
  i18n: LocalizerType;
}): JSX.Element | null {
  return (
    <div className="Preferences--backups-summary__status-container">
      <div>
        <div className="Preferences--backups-summary__type">
          {i18n('icu:Preferences--backup-media-plan__description')}
        </div>
        <div>
          {renderSubscriptionDetails({ i18n, locale, subscriptionStatus })}
        </div>
      </div>
    </div>
  );
}

function renderFreeBackupsSummary({
  backupFreeMediaDays,
  i18n,
}: {
  backupFreeMediaDays: number;
  i18n: LocalizerType;
}): JSX.Element | null {
  return (
    <div className="Preferences--backups-summary__status-container">
      <div>
        <div className="Preferences--backups-summary__type">
          {i18n('icu:Preferences--backup-messages-plan__description', {
            mediaDayCount: backupFreeMediaDays,
          })}
        </div>
        <div>
          {i18n('icu:Preferences--backup-messages-plan__cost-description')}
        </div>
      </div>
    </div>
  );
}
