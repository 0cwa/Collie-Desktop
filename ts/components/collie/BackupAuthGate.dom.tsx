// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { JSX } from 'react';
import { useEffect, useId, useRef, useState } from 'react';

import { AxoDialog } from '@signalapp/axo/AxoDialog';
import { AxoPasswordField } from '@signalapp/axo/AxoPasswordField';
import { tw } from '@signalapp/axo/tw';
import { createLogger } from '../../logging/log.std.ts';
import {
  MAX_PASSPHRASE_BYTES,
  MAX_PASSPHRASE_GRAPHEMES,
  type PassphraseLockErrorType,
} from '../../passphraseLock/types.std.ts';
import { toLogFormat } from '../../types/errors.std.ts';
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

/**
 * Resolves an OS authentication result with Collie's database passphrase lock
 * fallback when OS authentication is unsupported on this system.
 */
export async function resolveBackupOSAuthResult(
  authResult: OSAuthResultValue
): Promise<BackupOSAuthResult> {
  if (authResult === 'success') {
    return 'authorized';
  }
  if (authResult !== 'unsupported') {
    return authResult;
  }

  const ipc = typeof window !== 'undefined' ? window.IPC : undefined;
  if (ipc == null) {
    // Isolated component tests and stories render without preload IPC.
    return 'authorized';
  }

  const passphraseLock = ipc.passphraseLock;
  if (passphraseLock?.getStatus == null) {
    log.error(
      'Passphrase lock IPC is unavailable when OS auth returned unsupported'
    );
    return 'error';
  }

  try {
    const status = await passphraseLock.getStatus();
    return status.enabled ? 'passphrase-required' : 'authorized';
  } catch (error) {
    log.error(
      'Error checking passphrase lock status for backup auth',
      toLogFormat(error)
    );
    return 'error';
  }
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
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const formId = useId();

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const handleCancel = () => {
    if (pending) {
      return;
    }
    setPassphrase('');
    setError(undefined);
    onCancel();
  };

  const handleSubmit = async () => {
    if (pending || passphrase.length === 0) {
      return;
    }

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
        if (activeRef.current) {
          setError(i18n('icu:BackupSecurity__verify-failed'));
          setPending(false);
        }
        return;
      }

      const result = await checkPassphrase(candidate);
      if (!activeRef.current) {
        return;
      }

      if (result.ok) {
        setPassphrase('');
        setPending(false);
        onVerified();
        return;
      }

      setError(getVerificationErrorMessage(result.error, i18n));
    } catch (err) {
      log.error(
        'Error verifying database passphrase for backup auth',
        toLogFormat(err)
      );
      if (activeRef.current) {
        setError(i18n('icu:BackupSecurity__verify-failed'));
      }
    }

    if (activeRef.current) {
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
