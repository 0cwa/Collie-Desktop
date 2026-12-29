// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { JSX, ReactNode } from 'react';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from 'react';

import { AxoDialog } from '@signalapp/axo/AxoDialog';
import { AxoPasswordField } from '@signalapp/axo/AxoPasswordField';
import { tw } from '@signalapp/axo/tw';
import { createLogger } from '../../logging/log.std.ts';
import {
  LOCKED_EVENT,
  MAX_PASSPHRASE_BYTES,
  MAX_PASSPHRASE_GRAPHEMES,
  type PassphraseLockErrorType,
} from '../../passphraseLock/types.std.ts';
import { toLogFormat } from '../../types/errors.std.ts';
import type { LoggerType } from '../../types/Logging.std.ts';
import { SettingsPage, type SettingsLocation } from '../../types/Nav.std.ts';
import type { LocalizerType } from '../../types/Util.std.ts';

const log = createLogger('BackupAuthGate');

export type OSAuthResultValue =
  | 'canceled'
  | 'error'
  | 'success'
  | 'unauthorized'
  | 'unsupported';

export type BackupOSAuthResult =
  | 'authorized'
  | 'passphrase-required'
  | 'canceled'
  | 'unauthorized'
  | 'error';

export type BackupPassphraseReason = 'enable-backups' | 'view-aep';

export type BackupPassphraseDialogProps = Readonly<{
  i18n: LocalizerType;
  open: boolean;
  reason: BackupPassphraseReason;
  onCancel: () => void;
  onVerified: () => void;
}>;

function isPassphraseLocked(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window.IPC?.passphraseLock?.isLocked?.() ?? false)
  );
}

/**
 * Resolves an OS authentication result with Collie's database passphrase lock
 * fallback when OS authentication is unsupported on this system.
 * Fails closed whenever preload IPC is missing, invalid, or rejects.
 */
export async function resolveBackupOSAuthResult(
  authResult: OSAuthResultValue
): Promise<BackupOSAuthResult> {
  if (isPassphraseLocked()) {
    return 'canceled';
  }
  if (authResult === 'success') {
    return 'authorized';
  }
  if (authResult !== 'unsupported') {
    return authResult;
  }

  const passphraseLock =
    typeof window !== 'undefined' ? window.IPC?.passphraseLock : undefined;
  if (
    passphraseLock?.getStatus == null ||
    passphraseLock?.checkPassphrase == null
  ) {
    log.error(
      'Passphrase lock IPC is unavailable when OS auth returned unsupported'
    );
    return 'error';
  }

  try {
    const status = await passphraseLock.getStatus();
    if (isPassphraseLocked()) {
      return 'canceled';
    }
    if (typeof status?.enabled !== 'boolean') {
      log.error('Passphrase lock status was invalid during backup auth');
      return 'error';
    }
    return status.enabled ? 'passphrase-required' : 'authorized';
  } catch (error) {
    log.error(
      'Error checking passphrase lock status for backup auth',
      toLogFormat(error)
    );
    return 'error';
  }
}

export function usePassphraseLockListener(onLocked: () => void): void {
  const handleLocked = useEffectEvent(onLocked);
  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const listener = () => {
      handleLocked();
    };
    window.addEventListener(LOCKED_EVENT, listener);
    return () => {
      window.removeEventListener(LOCKED_EVENT, listener);
    };
  }, []);
}

/**
 * Runs `onRevoke` when Collie locks while `active` is true (or immediately if
 * Collie is already locked while `active` is true).
 */
export function useRevokeOnPassphraseLock(
  active: boolean,
  onRevoke: () => void
): void {
  const revoke = useEffectEvent(onRevoke);

  useEffect(() => {
    if (!active || typeof window === 'undefined') {
      return undefined;
    }
    if (isPassphraseLocked()) {
      revoke();
      return undefined;
    }
    const listener = () => {
      revoke();
    };
    window.addEventListener(LOCKED_EVENT, listener);
    return () => {
      window.removeEventListener(LOCKED_EVENT, listener);
    };
  }, [active]);
}

/**
 * Revokes local backup setup screens (`LocalBackupsSetupKey` and
 * `LocalBackupsSetupFolder`) on `LOCKED_EVENT` so a revealed setup recovery key
 * or authorized setup session cannot survive a lock/unlock cycle.
 */
export function useRevokeBackupSetupOnLock(
  settingsLocation: SettingsLocation,
  setSettingsLocation: (settingsLocation: SettingsLocation) => void
): boolean {
  const isSetupPage =
    settingsLocation.page === SettingsPage.LocalBackupsSetupKey ||
    settingsLocation.page === SettingsPage.LocalBackupsSetupFolder;
  const [revokedLocation, setRevokedLocation] = useState<SettingsLocation>();

  useRevokeOnPassphraseLock(isSetupPage, () => {
    setRevokedLocation(settingsLocation);
    setSettingsLocation({ page: SettingsPage.Backups });
  });

  return (
    isSetupPage &&
    (revokedLocation === settingsLocation || isPassphraseLocked())
  );
}

/**
 * Shared authentication gate for backup setup and Account Keys entry points.
 * Combines OS authentication with the database passphrase fallback and revokes
 * in-flight requests and open prompts whenever Collie locks.
 */
export function useBackupAuthGate({
  i18n,
  reason,
  promptOSAuth,
  onAuthorized,
  logger = log,
  errorReturnedMessage,
  errorThrownMessage,
  reportUnauthorizedAsError = false,
}: Readonly<{
  i18n: LocalizerType;
  reason: BackupPassphraseReason;
  promptOSAuth: (reason: BackupPassphraseReason) => Promise<OSAuthResultValue>;
  onAuthorized: () => void;
  logger?: LoggerType;
  errorReturnedMessage?: string;
  errorThrownMessage: string;
  reportUnauthorizedAsError?: boolean;
}>): Readonly<{
  isAuthPending: boolean;
  authError: 'error' | 'unauthorized' | undefined;
  clearAuthError: () => void;
  requestAuth: () => Promise<void>;
  passphraseDialog: ReactNode;
}> {
  const [isAuthPending, setIsAuthPending] = useState(false);
  const [authError, setAuthError] = useState<'error' | 'unauthorized'>();
  const [isPassphrasePromptOpen, setIsPassphrasePromptOpen] = useState(false);
  const generationRef = useRef(0);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
    };
  }, []);

  usePassphraseLockListener(() => {
    generationRef.current += 1;
    setIsAuthPending(false);
    setIsPassphrasePromptOpen(false);
    setAuthError(undefined);
  });

  const requestAuth = async () => {
    if (isPassphraseLocked()) {
      return;
    }

    const requestGen = generationRef.current + 1;
    generationRef.current = requestGen;
    setAuthError(undefined);
    setIsAuthPending(true);

    try {
      const osResult = await promptOSAuth(reason);
      if (generationRef.current !== requestGen || isPassphraseLocked()) {
        return;
      }

      const gateResult = await resolveBackupOSAuthResult(osResult);
      if (generationRef.current !== requestGen || isPassphraseLocked()) {
        return;
      }

      if (gateResult === 'authorized') {
        onAuthorized();
      } else if (gateResult === 'passphrase-required') {
        setIsPassphrasePromptOpen(true);
      } else if (gateResult === 'error') {
        if (osResult === 'error' && errorReturnedMessage) {
          logger.error(errorReturnedMessage);
        }
        setAuthError('error');
      } else if (gateResult === 'unauthorized' && reportUnauthorizedAsError) {
        setAuthError('unauthorized');
      }
    } catch (error) {
      if (generationRef.current !== requestGen || isPassphraseLocked()) {
        return;
      }
      logger.error(errorThrownMessage, toLogFormat(error));
      setAuthError('error');
    }

    if (generationRef.current === requestGen) {
      setIsAuthPending(false);
    }
  };

  const clearAuthError = useCallback(() => {
    setAuthError(undefined);
  }, []);

  const passphraseDialog = (
    <BackupPassphraseDialog
      i18n={i18n}
      open={isPassphrasePromptOpen}
      reason={reason}
      onCancel={() => setIsPassphrasePromptOpen(false)}
      onVerified={() => {
        if (isPassphraseLocked()) {
          setIsPassphrasePromptOpen(false);
          return;
        }
        setIsPassphrasePromptOpen(false);
        onAuthorized();
      }}
    />
  );

  return {
    isAuthPending,
    authError,
    clearAuthError,
    requestAuth,
    passphraseDialog,
  };
}

/**
 * Authentication state for the local backup recovery key reference screen.
 * Reuses the in-flight prompt across StrictMode replays, supports retry, and
 * revokes both in-flight checks and revealed keys on `LOCKED_EVENT`.
 */
export function useBackupKeyReferenceAuth(
  promptOSAuth: (reason: 'view-aep') => Promise<OSAuthResultValue>
): Readonly<{
  result: BackupOSAuthResult | undefined;
  retry: () => void;
  onPassphraseCancel: () => void;
  onPassphraseVerified: () => void;
}> {
  const [result, setResult] = useState<BackupOSAuthResult | undefined>(() =>
    isPassphraseLocked() ? 'canceled' : undefined
  );
  const [attempt, setAttempt] = useState(0);
  const generationRef = useRef(0);
  const promptRef = useRef<{
    attempt: number;
    generation: number;
    request: Promise<OSAuthResultValue>;
  }>(undefined);
  const authenticate = useEffectEvent(() => promptOSAuth('view-aep'));

  usePassphraseLockListener(() => {
    generationRef.current += 1;
    promptRef.current = undefined;
    setResult('canceled');
  });

  useEffect(() => {
    if (isPassphraseLocked()) {
      return undefined;
    }

    let active = true;
    const generation = generationRef.current;

    // Reuse the request when StrictMode replays the effect for this visit.
    if (
      promptRef.current?.attempt !== attempt ||
      promptRef.current.generation !== generation
    ) {
      promptRef.current = { attempt, generation, request: authenticate() };
    }
    const { request } = promptRef.current;

    async function applyAuthResult() {
      try {
        const authResult = await request;
        if (
          !active ||
          generationRef.current !== generation ||
          isPassphraseLocked()
        ) {
          return;
        }
        const resolved = await resolveBackupOSAuthResult(authResult);
        if (
          active &&
          generationRef.current === generation &&
          !isPassphraseLocked()
        ) {
          setResult(resolved);
        }
      } catch (error) {
        if (
          active &&
          generationRef.current === generation &&
          !isPassphraseLocked()
        ) {
          log.error(
            'Error thrown when requesting OS auth for viewing AEP',
            toLogFormat(error)
          );
          setResult('error');
        }
      }
    }

    void applyAuthResult();
    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    if (isPassphraseLocked()) {
      setResult('canceled');
      return;
    }
    setResult(undefined);
    setAttempt(value => value + 1);
  }, []);

  const onPassphraseCancel = useCallback(() => {
    setResult('canceled');
  }, []);

  const onPassphraseVerified = useCallback(() => {
    if (isPassphraseLocked()) {
      setResult('canceled');
      return;
    }
    setResult('authorized');
  }, []);

  return {
    result,
    retry,
    onPassphraseCancel,
    onPassphraseVerified,
  };
}

function getVerificationErrorMessage(
  error: PassphraseLockErrorType,
  i18n: LocalizerType
): string {
  if (error === 'wrong-passphrase') {
    return i18n('icu:BackupSecurity__wrong-passphrase');
  }
  if (error === 'busy') {
    return i18n('icu:Preferences__passphrase-lock__busy');
  }
  return i18n('icu:BackupSecurity__verify-failed');
}

export function BackupPassphraseDialog({
  open,
  ...props
}: BackupPassphraseDialogProps): JSX.Element | null {
  if (!open) {
    return null;
  }

  return <BackupPassphraseDialogContent {...props} />;
}

function BackupPassphraseDialogContent({
  i18n,
  reason,
  onCancel,
  onVerified,
}: Omit<BackupPassphraseDialogProps, 'open'>): JSX.Element {
  const [passphrase, setPassphrase] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const activeRef = useRef(true);
  const generationRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const formId = useId();

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      generationRef.current += 1;
    };
  }, []);

  usePassphraseLockListener(() => {
    generationRef.current += 1;
    setPassphrase('');
    setError(undefined);
    setPending(false);
    onCancel();
  });

  const handleCancel = () => {
    if (pending) {
      return;
    }
    setPassphrase('');
    setError(undefined);
    onCancel();
  };

  const handleSubmit = async () => {
    if (pending || passphrase.length === 0 || isPassphraseLocked()) {
      return;
    }

    const submitGen = generationRef.current + 1;
    generationRef.current = submitGen;
    const candidate = passphrase;
    setPending(true);
    setError(undefined);

    try {
      const checkPassphrase =
        typeof window !== 'undefined'
          ? window.IPC?.passphraseLock?.checkPassphrase
          : undefined;
      if (!checkPassphrase) {
        log.error('Passphrase check IPC is unavailable during backup auth');
        if (activeRef.current && generationRef.current === submitGen) {
          setError(i18n('icu:BackupSecurity__verify-failed'));
          setPending(false);
        }
        return;
      }

      const result = await checkPassphrase(candidate);
      if (
        !activeRef.current ||
        generationRef.current !== submitGen ||
        isPassphraseLocked()
      ) {
        return;
      }

      if (result.ok) {
        setPassphrase('');
        setPending(false);
        onVerified();
        return;
      }

      setError(getVerificationErrorMessage(result.error, i18n));
    } catch {
      if (activeRef.current && generationRef.current === submitGen) {
        log.error('Error verifying database passphrase for backup auth');
        setError(i18n('icu:BackupSecurity__verify-failed'));
      }
    }

    if (activeRef.current && generationRef.current === submitGen) {
      setPending(false);
      inputRef.current?.focus();
    }
  };

  const description =
    reason === 'view-aep'
      ? i18n('icu:BackupSecurity__view-key-description')
      : i18n('icu:BackupSecurity__enable-backups-description');

  return (
    <AxoDialog.Root
      open
      onOpenChange={nextOpen => {
        if (!nextOpen) {
          handleCancel();
        }
      }}
    >
      <AxoDialog.Content
        size="sm"
        escape={pending ? 'cancel-is-destructive' : 'cancel-is-noop'}
      >
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:BackupSecurity__verify-passphrase-title')}
          </AxoDialog.Title>
          {!pending && <AxoDialog.Close />}
        </AxoDialog.Header>
        <AxoDialog.Body padding="md">
          <form
            id={formId}
            className={tw('flex flex-col gap-4')}
            onSubmit={event => {
              event.preventDefault();
              void handleSubmit();
            }}
          >
            <AxoDialog.Description>{description}</AxoDialog.Description>
            <div className={tw('flex flex-col gap-1')}>
              <label htmlFor={inputId} className={tw('type-body-small')}>
                {i18n('icu:BackupSecurity__passphrase-label')}
              </label>
              <AxoPasswordField.Root
                id={inputId}
                value={passphrase}
                onValueChange={value => {
                  setPassphrase(value);
                  if (error != null) {
                    setError(undefined);
                  }
                }}
                maxBytes={MAX_PASSPHRASE_BYTES}
                maxGraphemes={MAX_PASSPHRASE_GRAPHEMES}
                disabled={pending}
              >
                <AxoPasswordField.Input
                  ref={inputRef}
                  autoComplete="current-password"
                  autoFocus
                  placeholder={i18n(
                    'icu:Preferences__passphrase-lock__passphrase-placeholder'
                  )}
                />
                <AxoPasswordField.Reveal />
              </AxoPasswordField.Root>
            </div>
            {error != null && (
              <div
                role="alert"
                className={tw('type-body-small text-destructive')}
              >
                {error}
              </div>
            )}
          </form>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action
              variant="subtle-secondary"
              disabled={pending}
              onClick={handleCancel}
            >
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              type="submit"
              form={formId}
              pending={pending}
              disabled={passphrase.length === 0}
            >
              {i18n('icu:BackupSecurity__verify-button')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
