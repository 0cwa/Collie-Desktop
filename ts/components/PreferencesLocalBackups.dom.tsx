// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ChangeEvent, JSX } from 'react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import lodash from 'lodash';

import type { LocalizerType } from '../types/I18N.std.ts';
import { SIGNAL_BACKUPS_LEARN_MORE_URL } from './PreferencesBackups.dom.tsx';
import { I18n } from './I18n.dom.tsx';
import type { SettingsLocation } from '../types/Nav.std.ts';
import { SettingsPage } from '../types/Nav.std.ts';
import { ToastType } from '../types/Toast.std.ts';
import type { ShowToastAction } from '../state/ducks/toast.dom.ts';
import type {
  PromptOSAuthReasonType,
  PromptOSAuthResultType,
} from '../util/os/promptOSAuthMain.main.ts';
import { AxoButton } from '@signalapp/axo/AxoButton';
import { AxoDialog } from '@signalapp/axo/AxoDialog';
import { AxoCheckbox } from '@signalapp/axo/AxoCheckbox';
import { AxoItem } from '@signalapp/axo/AxoItem';
import { AxoList } from '@signalapp/axo/AxoList';
import { SECOND } from '../util/durations/constants.std.ts';
import { formatBackupKeyForDisplay } from '../util/formatBackupKeyForDisplay.std.ts';
import { formatTimestamp } from '../util/formatTimestamp.dom.ts';
import type { LocalBackupExportMetadata } from '../types/LocalExport.std.ts';
import { tw } from '@signalapp/axo/tw';
import { createLogger } from '../logging/log.std.ts';
import { toLogFormat } from '../types/errors.std.ts';
import { AxoAlertDialog } from '@signalapp/axo/AxoAlertDialog';
import { AxoSymbol } from '@signalapp/axo/AxoSymbol';
import { LocalBackupsConfirmKeyDialog } from './LocalBackupsConfirmKeyDialog.dom.tsx';
import { LocalBackupsSetupIcon } from './LocalBackupsSetupIcon.dom.tsx';
import { CollieSettingTitle } from './CollieSettingTitle.dom.tsx';
import { PreferencesList } from './preferences/PreferencesList.dom.tsx';
import {
  BackupPassphraseDialog,
  isPassphraseLocked,
  useBackupKeyReferenceAuth,
  usePassphraseLockListener,
  useRevokeBackupSetupOnLock,
} from './collie/BackupAuthGate.dom.tsx';
import {
  LOCAL_BACKUP_MEDIA_CATEGORIES,
  type LocalBackupMediaSelection,
} from '../services/backups/types.std.ts';

const { noop } = lodash;
const log = createLogger('PreferencesLocalBackups');

const SIGNAL_USER_SAFETY_LINK =
  'https://support.signal.org/hc/articles/9932566320410-Staying-Safe-from-Phishing-Scams-and-Impersonation';

export function PreferencesLocalBackups({
  backupKey,
  backupKeyHash,
  disableLocalBackups,
  i18n,
  lastLocalBackup,
  localBackupFolder,
  openFileInFolder,
  osName,
  onBackupKeyViewed,
  settingsLocation,
  pickLocalBackupFolder,
  previouslyViewedBackupKeyHash,
  promptOSAuth,
  setSettingsLocation,
  showToast,
  startLocalBackupExport,
}: {
  backupKey: string;
  backupKeyHash: string;
  disableLocalBackups: ({
    deleteExistingBackups,
  }: {
    deleteExistingBackups: boolean;
  }) => Promise<void>;
  i18n: LocalizerType;
  lastLocalBackup: LocalBackupExportMetadata | undefined;
  localBackupFolder: string | undefined;
  onBackupKeyViewed: ({ backupKeyHash }: { backupKeyHash: string }) => void;
  openFileInFolder: (path: string) => void;
  osName: 'linux' | 'macos' | 'windows' | undefined;
  settingsLocation: SettingsLocation;
  pickLocalBackupFolder: (signal?: AbortSignal) => Promise<string | undefined>;
  previouslyViewedBackupKeyHash: string | undefined;
  promptOSAuth: (
    reason: PromptOSAuthReasonType
  ) => Promise<PromptOSAuthResultType>;
  setSettingsLocation: (settingsLocation: SettingsLocation) => void;
  showToast: ShowToastAction;
  startLocalBackupExport: (mediaSelection: LocalBackupMediaSelection) => void;
}): JSX.Element | null {
  const [isDisablePending, setIsDisablePending] = useState<boolean>(false);
  const [isShowingBackupKeyChangedModal, setIsShowingBackupKeyChangedModal] =
    useState<boolean>(false);
  const [isSelectingMedia, setIsSelectingMedia] = useState(false);

  const folderLabelId = useId();
  const [choosing, setChoosing] = useState(false);
  const [folderError, setFolderError] = useState(false);
  const lockGenerationRef = useRef(0);
  const isMountedRef = useRef(true);
  const pickerControllersRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    const controllers = pickerControllersRef.current;
    return () => {
      isMountedRef.current = false;
      lockGenerationRef.current += 1;
      for (const controller of controllers) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  usePassphraseLockListener(() => {
    lockGenerationRef.current += 1;
    for (const controller of pickerControllersRef.current) {
      controller.abort();
    }
    pickerControllersRef.current.clear();
    setChoosing(false);
    setFolderError(false);
  });

  if (useRevokeBackupSetupOnLock(settingsLocation, setSettingsLocation)) {
    return null;
  }

  async function chooseFolder() {
    if (isPassphraseLocked()) {
      return undefined;
    }
    const startGen = lockGenerationRef.current;
    const abortController = new AbortController();
    pickerControllersRef.current.add(abortController);
    setChoosing(true);
    setFolderError(false);
    let folder: string | undefined;
    try {
      folder = await pickLocalBackupFolder(abortController.signal);
    } catch {
      pickerControllersRef.current.delete(abortController);
      if (
        !isMountedRef.current ||
        lockGenerationRef.current !== startGen ||
        abortController.signal.aborted ||
        isPassphraseLocked()
      ) {
        return undefined;
      }
      // File system errors can contain private paths.
      setFolderError(true);
    }
    pickerControllersRef.current.delete(abortController);
    if (
      !isMountedRef.current ||
      lockGenerationRef.current !== startGen ||
      abortController.signal.aborted ||
      isPassphraseLocked()
    ) {
      return undefined;
    }
    setChoosing(false);
    return folder;
  }

  const errorMessage = folderError ? (
    <span role="alert" className={tw('block type-body-small text-destructive')}>
      {i18n('icu:LocalBackups__folder-error')}
    </span>
  ) : null;

  if (settingsLocation.page === SettingsPage.LocalBackupsSetupFolder) {
    if (localBackupFolder) {
      setSettingsLocation({ page: SettingsPage.LocalBackups });
    }
    return (
      <>
        <LocalBackupsSetupFolderPicker
          i18n={i18n}
          pickLocalBackupFolder={async () => {
            const startGen = lockGenerationRef.current;
            const folder = await chooseFolder();
            if (
              folder &&
              isMountedRef.current &&
              lockGenerationRef.current === startGen &&
              !isPassphraseLocked()
            ) {
              setSettingsLocation({ page: SettingsPage.LocalBackupsSetupKey });
            }
          }}
        />
        {errorMessage}
      </>
    );
  }

  function acknowledgeBackupKey() {
    onBackupKeyViewed({ backupKeyHash });
    setSettingsLocation({ page: SettingsPage.LocalBackups });
  }

  if (settingsLocation.page === SettingsPage.LocalBackupsKeyReference) {
    return (
      <LocalBackupKeyReferenceGate
        key={backupKeyHash}
        backupKey={backupKey}
        i18n={i18n}
        isReferencing={previouslyViewedBackupKeyHash === backupKeyHash}
        onBackupKeyViewed={acknowledgeBackupKey}
        promptOSAuth={promptOSAuth}
        showToast={showToast}
      />
    );
  }

  if (settingsLocation.page === SettingsPage.LocalBackupsSetupKey) {
    return (
      <LocalBackupsBackupKeyViewer
        backupKey={backupKey}
        i18n={i18n}
        isReferencing={false}
        onBackupKeyViewed={acknowledgeBackupKey}
        showToast={showToast}
      />
    );
  }

  if (!localBackupFolder && !isDisablePending) {
    setSettingsLocation({ page: SettingsPage.LocalBackupsSetupFolder });
    return null;
  }

  if (!previouslyViewedBackupKeyHash && !isDisablePending) {
    setSettingsLocation({ page: SettingsPage.LocalBackupsSetupKey });
    return null;
  }

  function openKeyReference() {
    setSettingsLocation({ page: SettingsPage.LocalBackupsKeyReference });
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

  const lastBackupText =
    lastLocalBackup && lastLocalBackup.backupsFolder === localBackupFolder
      ? formatTimestamp(lastLocalBackup.timestamp, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : i18n('icu:LocalBackups__empty-folder');

  let showInFolderText = i18n(
    'icu:PlaintextExport--CompleteDialog--ShowFiles--Windows'
  );
  if (osName === 'macos') {
    showInFolderText = i18n(
      'icu:PlaintextExport--CompleteDialog--ShowFiles--Mac'
    );
  } else if (osName === 'linux') {
    showInFolderText = i18n(
      'icu:PlaintextExport--CompleteDialog--ShowFiles--Linux'
    );
  }
  return (
    <>
      <AxoList.Group>
        <p className={tw('px-4 type-body-small text-secondary')}>
          {i18n('icu:Preferences__local-backups-section__description')}
        </p>
        <PreferencesList
          footerDescription={
            <I18n
              id="icu:Preferences--local-backups-restore-info"
              i18n={i18n}
              components={{
                learnMoreLink,
              }}
            />
          }
        >
          <AxoItem.Root>
            <AxoItem.Content>
              <AxoItem.Label>
                {i18n('icu:Preferences__local-backups-last-backup')}
              </AxoItem.Label>
              <AxoItem.Description>{lastBackupText}</AxoItem.Description>
              <AxoItem.Accessory>
                <AxoItem.Action
                  variant="subtle-secondary"
                  onClick={() => {
                    if (
                      !previouslyViewedBackupKeyHash ||
                      previouslyViewedBackupKeyHash !== backupKeyHash
                    ) {
                      setIsShowingBackupKeyChangedModal(true);
                    } else {
                      setIsSelectingMedia(true);
                    }
                  }}
                >
                  {i18n('icu:Preferences__local-backups-backup-now')}
                </AxoItem.Action>
              </AxoItem.Accessory>
            </AxoItem.Content>
          </AxoItem.Root>

          <AxoItem.Root>
            <AxoItem.Content>
              <AxoItem.Label>
                {i18n('icu:Preferences__local-backups-folder')}
              </AxoItem.Label>
              <AxoItem.Description>
                <span className={tw('break-all')}>{localBackupFolder}</span>
              </AxoItem.Description>
              <AxoItem.Accessory>
                <AxoItem.Action
                  variant="subtle-secondary"
                  onClick={() =>
                    localBackupFolder
                      ? openFileInFolder(localBackupFolder)
                      : undefined
                  }
                >
                  {showInFolderText}
                </AxoItem.Action>
              </AxoItem.Accessory>
            </AxoItem.Content>
          </AxoItem.Root>

          <AxoItem.Root disabled={choosing}>
            <AxoItem.Content>
              <AxoItem.Label id={folderLabelId}>
                <CollieSettingTitle>
                  {i18n('icu:LocalBackups__change-folder')}
                </CollieSettingTitle>
              </AxoItem.Label>
              <AxoItem.Description>
                {i18n('icu:LocalBackups__change-folder-description')}
                {errorMessage}
              </AxoItem.Description>
              <AxoItem.HiddenTrigger
                labelledby={folderLabelId}
                onClick={chooseFolder}
              />
              <AxoItem.Trailing>
                <AxoItem.Arrow />
              </AxoItem.Trailing>
            </AxoItem.Content>
          </AxoItem.Root>

          <AxoItem.Root>
            <AxoItem.Content>
              <AxoItem.Label>
                {i18n('icu:Preferences__recovery-key')}
              </AxoItem.Label>
              <AxoItem.Description>
                {i18n('icu:Preferences__recovery-key-description')}
              </AxoItem.Description>
              <AxoItem.Accessory>
                <AxoItem.Action
                  variant="subtle-secondary"
                  onClick={() => {
                    if (
                      !previouslyViewedBackupKeyHash ||
                      previouslyViewedBackupKeyHash !== backupKeyHash
                    ) {
                      setIsShowingBackupKeyChangedModal(true);
                    } else {
                      openKeyReference();
                    }
                  }}
                >
                  {i18n('icu:Preferences__view-key')}
                </AxoItem.Action>
              </AxoItem.Accessory>
            </AxoItem.Content>
          </AxoItem.Root>

          <AxoItem.Root>
            <AxoItem.Content>
              <AxoItem.Label>
                {i18n('icu:Preferences__local-backups-turn-off')}
              </AxoItem.Label>
              <AxoItem.Accessory>
                <AxoItem.Action
                  variant="subtle-destructive"
                  onClick={() => {
                    setIsDisablePending(true);
                  }}
                >
                  {i18n('icu:Preferences__local-backups-turn-off-action')}
                </AxoItem.Action>
              </AxoItem.Accessory>
            </AxoItem.Content>
          </AxoItem.Root>
        </PreferencesList>
      </AxoList.Group>

      {isSelectingMedia && (
        <LocalBackupMediaDialog
          i18n={i18n}
          onCancel={() => setIsSelectingMedia(false)}
          onConfirm={mediaSelection => {
            setIsSelectingMedia(false);
            startLocalBackupExport(mediaSelection);
          }}
        />
      )}
      {isDisablePending ? (
        <DisableLocalBackupsDialog
          i18n={i18n}
          disableLocalBackups={disableLocalBackups}
          onCancel={() => setIsDisablePending(false)}
          onComplete={() => {
            setIsDisablePending(false);
            setSettingsLocation({ page: SettingsPage.Backups });
          }}
          onError={() => {
            showToast({
              toastType: ToastType.Error,
            });
            setIsDisablePending(false);
            setSettingsLocation({ page: SettingsPage.Backups });
          }}
        />
      ) : null}

      {isShowingBackupKeyChangedModal ? (
        <AxoAlertDialog.Root
          open
          onOpenChange={open => {
            if (!open) {
              setIsShowingBackupKeyChangedModal(false);
            }
          }}
        >
          <AxoAlertDialog.Content escape="cancel-is-noop">
            <AxoAlertDialog.Body>
              <div className={tw('mb-2.5 flex justify-center')}>
                <LocalBackupsSetupIcon symbol="key" />
              </div>
              <AxoAlertDialog.Title>
                {i18n('icu:Preferences__recovery-key-updated__title')}
              </AxoAlertDialog.Title>
              <AxoAlertDialog.Description>
                {i18n('icu:Preferences__recovery-key-updated__description')}
              </AxoAlertDialog.Description>
            </AxoAlertDialog.Body>
            <AxoAlertDialog.Footer>
              <AxoAlertDialog.Cancel />
              <AxoAlertDialog.Action
                variant="strong-primary"
                onClick={openKeyReference}
              >
                {i18n('icu:Preferences__recovery-key-updated__view-key')}
              </AxoAlertDialog.Action>
            </AxoAlertDialog.Footer>
          </AxoAlertDialog.Content>
        </AxoAlertDialog.Root>
      ) : null}
    </>
  );
}

function LocalBackupKeyReferenceGate({
  backupKey,
  i18n,
  isReferencing,
  onBackupKeyViewed,
  promptOSAuth,
  showToast,
}: {
  backupKey: string;
  i18n: LocalizerType;
  isReferencing: boolean;
  onBackupKeyViewed: () => void;
  promptOSAuth: (
    reason: PromptOSAuthReasonType
  ) => Promise<PromptOSAuthResultType>;
  showToast: ShowToastAction;
}): JSX.Element {
  const { result, retry, onPassphraseCancel, onPassphraseVerified } =
    useBackupKeyReferenceAuth(promptOSAuth);

  if (result === 'authorized') {
    return (
      <LocalBackupsBackupKeyViewer
        backupKey={backupKey}
        i18n={i18n}
        isReferencing={isReferencing}
        onBackupKeyViewed={onBackupKeyViewed}
        showToast={showToast}
      />
    );
  }

  return (
    <div className="Preferences__padding">
      {result === 'error' || result === 'unauthorized' ? (
        <p role="alert" className={tw('mb-3 type-body-small text-destructive')}>
          {i18n('icu:Preferences__local-backups-auth-error--unauthorized')}
        </p>
      ) : null}
      <AxoButton.Root
        variant="strong-primary"
        size="lg"
        pending={result == null}
        onClick={retry}
      >
        {i18n('icu:Preferences__view-key')}
      </AxoButton.Root>
      <BackupPassphraseDialog
        i18n={i18n}
        open={result === 'passphrase-required'}
        reason="view-aep"
        onCancel={onPassphraseCancel}
        onVerified={onPassphraseVerified}
      />
    </div>
  );
}

function LocalBackupMediaDialog({
  i18n,
  onCancel,
  onConfirm,
}: {
  i18n: LocalizerType;
  onCancel: () => void;
  onConfirm: (mediaSelection: LocalBackupMediaSelection) => void;
}): JSX.Element {
  const formId = useId();
  const [selection, setSelection] = useState<LocalBackupMediaSelection>(
    LOCAL_BACKUP_MEDIA_CATEGORIES
  );
  const labels = {
    photos: i18n('icu:Preferences__local-backups-include-photos'),
    videos: i18n('icu:Preferences__local-backups-include-videos'),
    audio: i18n('icu:Preferences__local-backups-include-audio'),
    files: i18n('icu:Preferences__local-backups-include-files'),
  };

  return (
    <AxoDialog.Root
      open
      onOpenChange={open => {
        if (!open) {
          onCancel();
        }
      }}
    >
      <AxoDialog.Content size="md" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:Preferences__local-backups-select-media')}
          </AxoDialog.Title>
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            {i18n('icu:Preferences__local-backups-select-media-description')}
          </AxoDialog.Description>
          <form
            id={formId}
            className={tw('mt-3 flex flex-col gap-3')}
            onSubmit={event => {
              event.preventDefault();
              onConfirm(selection);
            }}
          >
            {LOCAL_BACKUP_MEDIA_CATEGORIES.map(category => {
              const id = `local-backup-include-${category}`;
              return (
                <label
                  key={category}
                  htmlFor={id}
                  className={tw('flex items-center gap-3 text-primary')}
                >
                  <AxoCheckbox.Root
                    id={id}
                    variant="square"
                    checked={selection.includes(category)}
                    onCheckedChange={checked => {
                      setSelection(current =>
                        checked
                          ? [...current, category]
                          : current.filter(value => value !== category)
                      );
                    }}
                  />
                  {labels[category]}
                </label>
              );
            })}
          </form>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action variant="subtle-secondary" onClick={onCancel}>
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              type="submit"
              form={formId}
            >
              {i18n('icu:Preferences__local-backups-backup-now')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function DisableLocalBackupsDialog({
  i18n,
  disableLocalBackups,
  onComplete,
  onCancel,
  onError,
}: {
  i18n: LocalizerType;
  disableLocalBackups: ({
    deleteExistingBackups,
  }: {
    deleteExistingBackups: boolean;
  }) => Promise<void>;
  onComplete: () => void;
  onCancel: () => void;
  onError: (e: unknown) => void;
}) {
  const [isPending, setIsPending] = useState<boolean>(false);

  const [deleteExistingBackups, setDeleteExistingBackups] =
    useState<boolean>(true);

  const handleDisableLocalBackups = useCallback(async () => {
    if (isPending) {
      return;
    }

    try {
      setIsPending(true);
      await disableLocalBackups({ deleteExistingBackups });
      onComplete();
    } catch (e) {
      log.error(
        'Error when disabling local backups',
        { deleteExistingBackups },
        toLogFormat(e)
      );
      onError(e);
      // oxlint-disable-next-line react/todo
    } finally {
      setIsPending(false);
    }
  }, [
    isPending,
    deleteExistingBackups,
    onComplete,
    onError,
    disableLocalBackups,
  ]);

  return (
    <AxoDialog.Root
      open
      onOpenChange={(open: boolean) => {
        if (isPending) {
          return;
        }

        if (!open) {
          onCancel();
        }
      }}
    >
      <AxoDialog.Content
        size="md"
        escape={isPending ? 'cancel-is-destructive' : 'cancel-is-noop'}
      >
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:Preferences__local-backups-turn-off')}
          </AxoDialog.Title>
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            <p className={tw('mb-2.5')}>
              {i18n('icu:LocalBackups__turn-off-description')}
            </p>
          </AxoDialog.Description>

          <label
            className={tw('flex items-center gap-3 text-primary')}
            htmlFor="deleteLocalBackupsCheckbox"
          >
            <AxoCheckbox.Root
              id="deleteLocalBackupsCheckbox"
              variant="square"
              checked={deleteExistingBackups}
              disabled={isPending}
              onCheckedChange={setDeleteExistingBackups}
            />
            {i18n('icu:LocalBackups__delete-current')}
          </label>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action
              variant="subtle-secondary"
              onClick={onCancel}
              disabled={isPending}
            >
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-destructive"
              pending={isPending}
              onClick={handleDisableLocalBackups}
            >
              {i18n('icu:Preferences__local-backups-turn-off-action')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function LocalBackupsSetupFolderPicker({
  i18n,
  pickLocalBackupFolder,
}: {
  i18n: LocalizerType;
  pickLocalBackupFolder: () => Promise<string | undefined>;
}): JSX.Element {
  return (
    <div className="Preferences--LocalBackupsSetupScreen Preferences__padding">
      <div className="Preferences--LocalBackupsSetupScreenPaneContent">
        <div className="Preferences--LocalBackupsSetupIcon Preferences--LocalBackupsSetupIcon-folder" />
        <legend className="Preferences--LocalBackupsSetupScreenHeader">
          {i18n('icu:Preferences--local-backups-setup-folder')}
        </legend>
        <div className="Preferences--LocalBackupsSetupScreenBody Preferences--LocalBackupsSetupScreenBody--folder">
          {i18n('icu:Preferences--local-backups-setup-folder-description')}
        </div>
        <AxoButton.Root
          variant="strong-primary"
          size="lg"
          onClick={pickLocalBackupFolder}
        >
          {i18n('icu:Preferences__button--choose-folder')}
        </AxoButton.Root>
      </div>
    </div>
  );
}

type BackupKeyStep = 'view' | 'confirm' | 'caution' | 'reference';

function Strong(parts: Array<string | JSX.Element>) {
  return <strong>{parts}</strong>;
}

function LocalBackupsBackupKeyViewer({
  backupKey,
  i18n,
  isReferencing,
  onBackupKeyViewed,
  showToast,
}: {
  backupKey: string;
  i18n: LocalizerType;
  isReferencing: boolean;
  onBackupKeyViewed: () => void;
  showToast: ShowToastAction;
}): JSX.Element {
  const [isBackupKeyConfirmed, setIsBackupKeyConfirmed] =
    useState<boolean>(false);
  const [isShowingDoNotShareModal, setIsShowingDoNotShareModal] =
    useState<boolean>(false);
  const [step, setStep] = useState<BackupKeyStep>(
    isReferencing ? 'reference' : 'view'
  );
  const isStepViewOrReference = step === 'view' || step === 'reference';

  const backupKeyForDisplay = useMemo(
    () => formatBackupKeyForDisplay(backupKey, { convertAmbiguousChars: true }),
    [backupKey]
  );
  const onCopyBackupKey = useCallback(() => {
    window.SignalClipboard.copyTextTemporarily(
      backupKeyForDisplay,
      45 * SECOND
    );
    showToast({ toastType: ToastType.CopiedBackupKey });
  }, [backupKeyForDisplay, showToast]);

  const learnMorePhishingLink = (parts: Array<string | JSX.Element>) => (
    <a
      className={tw('whitespace-nowrap text-accent')}
      href={SIGNAL_USER_SAFETY_LINK}
      rel="noreferrer"
      target="_blank"
    >
      {parts}
    </a>
  );

  let title: string;
  let description: JSX.Element | string;
  let footerLeft: JSX.Element | undefined;
  let footerRight: JSX.Element;
  if (isStepViewOrReference) {
    title = i18n('icu:Preferences--local-backups-recovery-key--title');
    description = (
      <I18n
        id="icu:Preferences--local-backups-recovery-key--description"
        i18n={i18n}
        components={{
          learnMoreLink: learnMorePhishingLink,
        }}
      />
    );
    if (step === 'view') {
      footerRight = (
        <AxoButton.Root
          variant="strong-primary"
          size="lg"
          onClick={() => setStep('confirm')}
        >
          {i18n('icu:Preferences--local-backups-setup-next')}
        </AxoButton.Root>
      );
    } else {
      footerRight = (
        <AxoButton.Root
          variant="strong-primary"
          size="lg"
          onClick={onBackupKeyViewed}
        >
          {i18n('icu:Preferences--local-backups-view-backup-key-done')}
        </AxoButton.Root>
      );
    }
  } else {
    title = i18n('icu:Preferences--local-backups-confirm-recovery-key');
    description = i18n(
      'icu:Preferences--local-backups-confirm-recovery-key-description'
    );
    footerLeft = (
      <AxoButton.Root
        variant="implied-primary"
        size="lg"
        onClick={() => setStep('view')}
      >
        {i18n('icu:Preferences--local-backups-see-backup-key-again')}
      </AxoButton.Root>
    );
    footerRight = (
      <AxoButton.Root
        variant="strong-primary"
        size="lg"
        disabled={!isBackupKeyConfirmed}
        onClick={() => setStep('caution')}
      >
        {i18n('icu:Preferences--local-backups-setup-next')}
      </AxoButton.Root>
    );
  }

  return (
    <div className="Preferences--LocalBackupsSetupScreen Preferences__settings-pane-content--with-footer Preferences__padding">
      {isShowingDoNotShareModal ? (
        <AxoAlertDialog.Root
          open
          onOpenChange={() => setIsShowingDoNotShareModal(false)}
        >
          <AxoAlertDialog.Content escape="cancel-is-noop">
            <AxoAlertDialog.Body>
              <div className={tw('mb-2.5 flex justify-center')}>
                <div
                  className={tw(
                    'size-fit rounded-full p-3',
                    'bg-safety-tint text-safety'
                  )}
                >
                  <AxoSymbol.Icon
                    label={null}
                    symbol="error-triangle"
                    size={32}
                  />
                </div>
              </div>
              <AxoAlertDialog.Title>
                {i18n('icu:Preferences__recovery-key__do-not-share-title')}
              </AxoAlertDialog.Title>
              <AxoAlertDialog.Description>
                <I18n
                  i18n={i18n}
                  id="icu:CompositionInput__recovery-key-warning--description"
                  components={{
                    strong: Strong,
                    learnMoreLink: learnMorePhishingLink,
                  }}
                />
              </AxoAlertDialog.Description>
            </AxoAlertDialog.Body>
            <AxoAlertDialog.Footer>
              <AxoAlertDialog.Action
                variant="strong-primary"
                onClick={() => {
                  onCopyBackupKey();
                  setIsShowingDoNotShareModal(false);
                }}
              >
                {i18n('icu:Preferences__recovery-key__do-not-share-confirm')}
              </AxoAlertDialog.Action>
            </AxoAlertDialog.Footer>
          </AxoAlertDialog.Content>
        </AxoAlertDialog.Root>
      ) : null}
      {step === 'caution' && (
        <LocalBackupsConfirmKeyDialog
          i18n={i18n}
          onContinue={onBackupKeyViewed}
        />
      )}
      <div className="Preferences--LocalBackupsSetupScreenPane Preferences--LocalBackupsSetupScreenPane-top">
        <div className="Preferences--LocalBackupsSetupScreenPaneContent">
          <div className="Preferences--LocalBackupsSetupIcon Preferences--LocalBackupsSetupIcon-lock" />
          <legend className="Preferences--LocalBackupsSetupScreenHeader">
            {title}
          </legend>
          <div className="Preferences--LocalBackupsSetupScreenBody">
            {description}
          </div>
        </div>
      </div>
      <div className="Preferences--LocalBackupsSetupScreenPane">
        <div className="Preferences--LocalBackupsSetupScreenPaneContent">
          <LocalBackupsBackupKeyTextarea
            key={step === 'view' ? 'view' : 'reference'}
            backupKeyForDisplay={backupKeyForDisplay}
            i18n={i18n}
            onValidate={(isValid: boolean) => setIsBackupKeyConfirmed(isValid)}
            isStepViewOrReference={isStepViewOrReference}
          />
        </div>
        {isStepViewOrReference && (
          <div className="Preferences--LocalBackupsSetupScreenPaneContent">
            <AxoButton.Root
              variant="strong-secondary"
              size="sm"
              symbol="copy"
              onClick={() => setIsShowingDoNotShareModal(true)}
            >
              {i18n('icu:Preferences__local-backups-copy-key')}
            </AxoButton.Root>
          </div>
        )}
      </div>
      <div className="Preferences--LocalBackupsSetupScreenPane Preferences--LocalBackupsSetupScreenPane-footer">
        <div className="Preferences--LocalBackupsSetupScreenFooterSection">
          {footerLeft}
        </div>
        <div className="Preferences--LocalBackupsSetupScreenFooterSection Preferences--LocalBackupsSetupScreenFooterSection-right">
          {footerRight}
        </div>
      </div>
    </div>
  );
}

function LocalBackupsBackupKeyTextarea({
  backupKeyForDisplay,
  i18n,
  onValidate,
  isStepViewOrReference,
}: {
  backupKeyForDisplay: string;
  i18n: LocalizerType;
  onValidate: (isValid: boolean) => void;
  isStepViewOrReference: boolean;
}): JSX.Element {
  const backupKeyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [backupKeyInput, setBackupKeyInput] = useState<string>('');

  const handleTextareaChange = useCallback(
    (ev: ChangeEvent<HTMLTextAreaElement>) => {
      const { selectionStart, value } = ev.target;

      setBackupKeyInput(
        formatBackupKeyForDisplay(value, { convertAmbiguousChars: false })
      );

      const currentCharIndex = value
        .slice(0, selectionStart)
        .replace(/\s/g, '').length;
      const newCaretIndex =
        currentCharIndex + Math.max(0, Math.floor((currentCharIndex - 1) / 4));

      requestAnimationFrame(() => {
        backupKeyTextareaRef.current?.setSelectionRange(
          newCaretIndex,
          newCaretIndex
        );
      });

      onValidate(
        formatBackupKeyForDisplay(value, { convertAmbiguousChars: true }) ===
          backupKeyForDisplay
      );
    },
    [backupKeyForDisplay, onValidate]
  );

  return (
    <textarea
      aria-label={i18n('icu:Preferences--local-backups-recovery-key-text-box')}
      autoFocus
      className="Preferences--LocalBackupsBackupKey"
      dir="ltr"
      maxLength={79}
      onChange={isStepViewOrReference ? noop : handleTextareaChange}
      placeholder={i18n('icu:Preferences--local-backups-enter-backup-key')}
      readOnly={isStepViewOrReference}
      ref={backupKeyTextareaRef}
      spellCheck="false"
      value={isStepViewOrReference ? backupKeyForDisplay : backupKeyInput}
    />
  );
}
