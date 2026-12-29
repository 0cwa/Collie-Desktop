// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { act, StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderAxo } from '@signalapp/axo/test-helpers/render';
import { PreferencesLocalBackups } from './PreferencesLocalBackups.dom.tsx';
import { DEFAULT_RUNNING_LOCK_SETTINGS } from '../passphraseLock/runningLockPolicy.std.ts';
import {
  LOCKED_EVENT,
  type PassphraseCheckResultType,
  type PassphraseLockStatusType,
} from '../passphraseLock/types.std.ts';
import { SettingsPage } from '../types/Nav.std.ts';
import type { SettingsLocation } from '../types/Nav.std.ts';
import type { PromptOSAuthResultType } from '../util/os/promptOSAuthMain.main.ts';
import { setEnvironment, Environment } from '../environment.std.ts';
import { setupI18n } from '../util/setupI18n.dom.tsx';
import folders from '../../_locales/en/collie/backup-folder-change.json';
import backupSecurity from '../../_locales/en/collie/backup-security.json';
import messages from '../../_locales/en/messages.json';

const { recordedErrors, getSuppressLogError, setSuppressLogError } = vi.hoisted(
  () => {
    let suppress = false;
    return {
      recordedErrors: [] as Array<Array<unknown>>,
      getSuppressLogError: () => suppress,
      setSuppressLogError: (value: boolean) => {
        suppress = value;
      },
    };
  }
);

vi.mock('../logging/log.std.ts', () => {
  const noop = vi.fn();
  const makeLogger = (): Record<string, unknown> => ({
    fatal: (...args: Array<unknown>) => {
      recordedErrors.push(args);
    },
    error: (...args: Array<unknown>) => {
      recordedErrors.push(args);
    },
    warn: noop,
    info: noop,
    debug: noop,
    trace: noop,
    child: () => makeLogger(),
  });
  return {
    createLogger: () => makeLogger(),
    log: makeLogger(),
  };
});

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', { ...messages, ...folders, ...backupSecurity });

beforeEach(() => {
  recordedErrors.length = 0;
  setSuppressLogError(false);
});

afterEach(() => {
  if (!getSuppressLogError() && recordedErrors.length > 0) {
    throw new Error(
      `Unexpected logger.error calls: ${JSON.stringify(recordedErrors)}`
    );
  }
});

type PassphraseLockIPC = typeof window.IPC.passphraseLock;

function makePassphraseStatus(enabled: boolean): PassphraseLockStatusType {
  return {
    available: true,
    enabled,
    pending: false,
    running: DEFAULT_RUNNING_LOCK_SETTINGS,
    noticesScreenLock: true,
    hasFingerprint: false,
  };
}

function mockPassphraseLockIPC(
  ipc: Pick<PassphraseLockIPC, 'getStatus' | 'checkPassphrase'>
): void {
  vi.stubGlobal('IPC', {
    ...window.IPC,
    passphraseLock: {
      enable: vi.fn(),
      change: vi.fn(),
      disable: vi.fn(),
      setRunning: vi.fn(),
      turnOnFingerprint: vi.fn(),
      lockNow: vi.fn(),
      isLocked: () => false,
      ...ipc,
    },
  });
}

describe('local backup recovery key authentication', () => {
  test('challenges once per visit, allows retry, and drops late results', async () => {
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(false));
    mockPassphraseLockIPC({ getStatus, checkPassphrase: vi.fn() });

    const prompts: Array<PromiseWithResolvers<PromptOSAuthResultType>> = [];
    const promptOSAuth = vi.fn(() => {
      const request = Promise.withResolvers<PromptOSAuthResultType>();
      prompts.push(request);
      return request.promise;
    });

    function Harness() {
      const [location, setLocation] = useState<SettingsLocation>({
        page: SettingsPage.LocalBackups,
      });
      const [keyHash, setKeyHash] = useState('original-hash');

      return (
        <StrictMode>
          <button
            type="button"
            onClick={() => setLocation({ page: SettingsPage.LocalBackups })}
          >
            Leave reference
          </button>
          <button
            type="button"
            onClick={() =>
              setLocation({ page: SettingsPage.LocalBackupsKeyReference })
            }
          >
            Enter reference directly
          </button>
          <button type="button" onClick={() => setKeyHash('rotated-hash')}>
            Rotate key
          </button>
          <PreferencesLocalBackups
            backupKey={
              keyHash === 'original-hash'
                ? '01234567890123456789012345678901'
                : '98765432109876543210987654321098'
            }
            backupKeyHash={keyHash}
            disableLocalBackups={vi.fn(async () => undefined)}
            i18n={i18n}
            lastLocalBackup={undefined}
            localBackupFolder="/backup"
            openFileInFolder={vi.fn()}
            osName="linux"
            onBackupKeyViewed={vi.fn()}
            settingsLocation={location}
            pickLocalBackupFolder={vi.fn(async () => undefined)}
            previouslyViewedBackupKeyHash="original-hash"
            promptOSAuth={promptOSAuth}
            setSettingsLocation={setLocation}
            showToast={vi.fn()}
            startLocalBackupExport={vi.fn()}
          />
        </StrictMode>
      );
    }

    async function resolvePrompt(
      index: number,
      result: PromptOSAuthResultType
    ) {
      const prompt = prompts[index];
      expect(prompt).toBeDefined();
      const previousActEnv = Reflect.get(
        globalThis,
        'IS_REACT_ACT_ENVIRONMENT'
      );
      Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
      try {
        await act(async () => {
          prompt?.resolve(result);
        });
      } finally {
        Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnv);
      }
    }

    await renderAxo(<Harness />);
    const viewKey = page.getByRole('button', { name: 'View key' });
    const recoveryKey = page.getByRole('textbox', { name: 'Recovery key' });
    const copyKey = page.getByRole('button', { name: 'Copy to clipboard' });

    await viewKey.click();
    await expect.poll(() => promptOSAuth.mock.calls.length).toBe(1);
    await expect.element(recoveryKey).not.toBeInTheDocument();
    await expect.element(copyKey).not.toBeInTheDocument();

    await resolvePrompt(0, 'canceled');
    await viewKey.click();
    await expect.poll(() => promptOSAuth.mock.calls.length).toBe(2);

    await page.getByRole('button', { name: 'Leave reference' }).click();
    await page
      .getByRole('button', { name: 'Enter reference directly' })
      .click();
    await expect.poll(() => promptOSAuth.mock.calls.length).toBe(3);

    await resolvePrompt(1, 'success');
    await expect.element(recoveryKey).not.toBeInTheDocument();
    await expect.element(copyKey).not.toBeInTheDocument();

    await resolvePrompt(2, 'success');
    await expect.element(recoveryKey).toBeVisible();
    await expect.element(copyKey).toBeVisible();

    await page.getByRole('button', { name: 'Rotate key' }).click();
    await expect.poll(() => promptOSAuth.mock.calls.length).toBe(4);
    await expect.element(recoveryKey).not.toBeInTheDocument();
    await resolvePrompt(3, 'unsupported');
    await expect.element(recoveryKey).toBeVisible();
  });
});

test('changing folders preserves key access, handles rejection and scopes the last backup', async () => {
  const request = Promise.withResolvers<string | undefined>();
  const pick = vi.fn(async () => request.promise);
  const disable = vi.fn(async () => undefined);
  const prompt = vi.fn(async () => 'success' as const);
  const viewed = vi.fn();
  const reveal = vi.fn();
  await renderAxo(
    <PreferencesLocalBackups
      backupKey="01234567890123456789012345678901"
      backupKeyHash="original"
      disableLocalBackups={disable}
      i18n={i18n}
      lastLocalBackup={{
        timestamp: Date.now(),
        backupsFolder: '/old',
        snapshotDir: '/old/snapshot',
      }}
      localBackupFolder="/new"
      openFileInFolder={reveal}
      osName="linux"
      onBackupKeyViewed={viewed}
      settingsLocation={{ page: SettingsPage.LocalBackups }}
      pickLocalBackupFolder={pick}
      previouslyViewedBackupKeyHash="original"
      promptOSAuth={prompt}
      setSettingsLocation={vi.fn()}
      showToast={vi.fn()}
      startLocalBackupExport={vi.fn()}
    />
  );
  const change = page.getByRole('button', { name: 'Change folder' });
  await expect.element(page.getByText('No backup here yet')).toBeVisible();
  await change.click();
  await expect.element(change).toHaveAttribute('aria-disabled', 'true');
  request.reject(new Error('private-path'));
  await expect.element(change).toHaveAttribute('aria-disabled', 'false');
  await expect.element(change).toHaveFocus();
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(i18n('icu:LocalBackups__folder-error'));
  await expect.element(page.getByText('private-path')).not.toBeInTheDocument();
  pick.mockResolvedValueOnce(undefined);
  await change.click();
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  expect(pick).toHaveBeenCalledTimes(2);
  expect(disable).not.toHaveBeenCalled();
  expect(viewed).not.toHaveBeenCalled();
  expect(prompt).not.toHaveBeenCalled();

  await page.getByRole('button', { name: 'Turn off', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect
    .element(dialog.getByText(i18n('icu:LocalBackups__turn-off-description')))
    .toBeVisible();
  await dialog
    .getByRole('checkbox', { name: 'Delete all backups in the current folder' })
    .click();
  await dialog.getByRole('button', { name: 'Turn off', exact: true }).click();
  await expect.poll(() => disable.mock.calls.length).toBe(1);
  expect(disable).toHaveBeenCalledWith({ deleteExistingBackups: false });
});

describe('local backup key passphrase gate when OS auth is unsupported', () => {
  test('allows viewing when passphrase lock is disabled', async () => {
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(false));
    const checkPassphrase = vi.fn<PassphraseLockIPC['checkPassphrase']>();
    mockPassphraseLockIPC({ getStatus, checkPassphrase });

    await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder="/backup"
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsKeyReference }}
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        previouslyViewedBackupKeyHash="original"
        promptOSAuth={vi.fn(async () => 'unsupported' as const)}
        setSettingsLocation={vi.fn()}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    await expect
      .element(page.getByRole('textbox', { name: 'Recovery key' }))
      .toBeVisible();
    expect(getStatus).toHaveBeenCalledOnce();
    expect(checkPassphrase).not.toHaveBeenCalled();
  });

  test('gates recovery key behind passphrase verification when passphrase lock is enabled', async () => {
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(true));
    const checkPassphrase = vi
      .fn<PassphraseLockIPC['checkPassphrase']>()
      .mockImplementation(async (candidate: string) => {
        if (candidate === 'correct horse battery staple') {
          return { ok: true } satisfies PassphraseCheckResultType;
        }
        return {
          ok: false,
          error: 'wrong-passphrase',
        } satisfies PassphraseCheckResultType;
      });
    mockPassphraseLockIPC({ getStatus, checkPassphrase });
    const promptOSAuth = vi.fn(async () => 'unsupported' as const);

    await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder="/backup"
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsKeyReference }}
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        previouslyViewedBackupKeyHash="original"
        promptOSAuth={promptOSAuth}
        setSettingsLocation={vi.fn()}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    const recoveryKey = page.getByRole('textbox', { name: 'Recovery key' });
    const copyKey = page.getByRole('button', { name: 'Copy to clipboard' });
    const dialog = page.getByRole('dialog');

    await expect.element(dialog).toBeVisible();
    await expect.element(recoveryKey).not.toBeInTheDocument();
    await expect.element(copyKey).not.toBeInTheDocument();

    const passphraseInput = dialog.getByRole('textbox', {
      name: 'Database passphrase',
      exact: true,
    });
    const verifyButton = dialog.getByRole('button', { name: 'Verify' });

    await expect.element(passphraseInput).toHaveFocus();
    await expect.element(verifyButton).toHaveAttribute('aria-disabled', 'true');

    // Wrong passphrase shows an inline alert and keeps the key hidden.
    await passphraseInput.fill('wrong-secret-value');
    await verifyButton.click();
    expect(checkPassphrase).toHaveBeenLastCalledWith('wrong-secret-value');
    await expect
      .element(dialog.getByRole('alert'))
      .toHaveTextContent(i18n('icu:BackupSecurity__wrong-passphrase'));
    await expect.element(recoveryKey).not.toBeInTheDocument();

    // Canceling closes the prompt without revealing the key and allows retry.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(recoveryKey).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'View key' }).click();
    await expect.element(dialog).toBeVisible();

    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await userEvent.keyboard('{Enter}');

    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(recoveryKey).toBeVisible();
    await expect.element(copyKey).toBeVisible();
    expect(promptOSAuth).toHaveBeenCalledTimes(2);
  });

  test('fails closed when preload IPC is missing', async () => {
    setSuppressLogError(true);
    vi.stubGlobal('IPC', undefined);

    await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder="/backup"
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsKeyReference }}
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        previouslyViewedBackupKeyHash="original"
        promptOSAuth={vi.fn(async () => 'unsupported' as const)}
        setSettingsLocation={vi.fn()}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(
        i18n('icu:Preferences__local-backups-auth-error--unauthorized')
      );
    await expect
      .element(page.getByRole('textbox', { name: 'Recovery key' }))
      .not.toBeInTheDocument();
  });

  test('fails closed when passphrase status check rejects', async () => {
    setSuppressLogError(true);
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockRejectedValue(new Error('ipc-unavailable'));
    mockPassphraseLockIPC({
      getStatus,
      checkPassphrase: vi.fn(),
    });

    await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder="/backup"
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsKeyReference }}
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        previouslyViewedBackupKeyHash="original"
        promptOSAuth={vi.fn(async () => 'unsupported' as const)}
        setSettingsLocation={vi.fn()}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(
        i18n('icu:Preferences__local-backups-auth-error--unauthorized')
      );
    await expect
      .element(page.getByRole('textbox', { name: 'Recovery key' }))
      .not.toBeInTheDocument();
  });

  test('handles passphrase check rejection without logging the passphrase', async () => {
    setSuppressLogError(true);
    const secret = 'never-log-this-passphrase-value';
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(true));
    const checkPassphrase = vi
      .fn<PassphraseLockIPC['checkPassphrase']>()
      .mockRejectedValue(new Error(`verification-boom: ${secret}`));
    mockPassphraseLockIPC({ getStatus, checkPassphrase });

    await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder="/backup"
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsKeyReference }}
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        previouslyViewedBackupKeyHash="original"
        promptOSAuth={vi.fn(async () => 'unsupported' as const)}
        setSettingsLocation={vi.fn()}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill(secret);
    await dialog.getByRole('button', { name: 'Verify' }).click();

    await expect
      .element(dialog.getByRole('alert'))
      .toHaveTextContent(i18n('icu:BackupSecurity__verify-failed'));
    await expect
      .element(page.getByRole('textbox', { name: 'Recovery key' }))
      .not.toBeInTheDocument();
    expect(recordedErrors.length).toBeGreaterThan(0);
    expect(JSON.stringify(recordedErrors)).not.toContain(secret);
  });

  test('revokes revealed key and discards in-flight verification on LOCKED_EVENT', async () => {
    const pendingCheck = Promise.withResolvers<PassphraseCheckResultType>();
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(true));
    const checkPassphrase = vi
      .fn<PassphraseLockIPC['checkPassphrase']>()
      .mockReturnValueOnce(pendingCheck.promise)
      .mockResolvedValueOnce({ ok: true });
    mockPassphraseLockIPC({ getStatus, checkPassphrase });
    const promptOSAuth = vi.fn(async () => 'unsupported' as const);

    await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder="/backup"
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsKeyReference }}
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        previouslyViewedBackupKeyHash="original"
        promptOSAuth={promptOSAuth}
        setSettingsLocation={vi.fn()}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    const dialog = page.getByRole('dialog');
    const recoveryKey = page.getByRole('textbox', { name: 'Recovery key' });
    await expect.element(dialog).toBeVisible();

    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await dialog.getByRole('button', { name: 'Verify' }).click();
    await expect.poll(() => checkPassphrase.mock.calls.length).toBe(1);

    // Lock while verification is still in flight.
    window.dispatchEvent(new Event(LOCKED_EVENT));
    await expect.element(dialog).not.toBeInTheDocument();

    // Resolving the stale verification must not reveal the recovery key.
    pendingCheck.resolve({ ok: true });
    await Promise.resolve();
    await expect.element(recoveryKey).not.toBeInTheDocument();

    // Re-authenticating reveals the key, and locking revokes it again.
    await page.getByRole('button', { name: 'View key' }).click();
    await expect.element(dialog).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await userEvent.keyboard('{Enter}');
    await expect.element(recoveryKey).toBeVisible();

    window.dispatchEvent(new Event(LOCKED_EVENT));
    await expect.element(recoveryKey).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: 'View key' }))
      .toBeVisible();
    expect(promptOSAuth).toHaveBeenCalledTimes(2);
  });

  test('revokes local backup setup key screen on LOCKED_EVENT', async () => {
    const setSettingsLocation = vi.fn();

    await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder="/backup"
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsSetupKey }}
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        previouslyViewedBackupKeyHash={undefined}
        promptOSAuth={vi.fn(async () => 'unsupported' as const)}
        setSettingsLocation={setSettingsLocation}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    const recoveryKey = page.getByRole('textbox', { name: 'Recovery key' });
    await expect.element(recoveryKey).toBeVisible();

    window.dispatchEvent(new Event(LOCKED_EVENT));

    await expect.element(recoveryKey).not.toBeInTheDocument();
    expect(setSettingsLocation).toHaveBeenCalledWith({
      page: SettingsPage.Backups,
    });
  });

  test('discards folder picker resolved after LOCKED_EVENT and unlock without reopening setup key', async () => {
    let locked = false;
    mockPassphraseLockIPC({
      getStatus: vi
        .fn<PassphraseLockIPC['getStatus']>()
        .mockResolvedValue(makePassphraseStatus(true)),
      checkPassphrase: vi.fn(),
    });
    vi.stubGlobal('IPC', {
      ...window.IPC,
      passphraseLock: {
        ...window.IPC.passphraseLock,
        isLocked: () => locked,
      },
    });

    const pendingFolder = Promise.withResolvers<string | undefined>();
    const signals: Array<AbortSignal | undefined> = [];
    const pickLocalBackupFolder = vi.fn((signal?: AbortSignal) => {
      signals.push(signal);
      return pendingFolder.promise;
    });
    const locations: Array<SettingsLocation> = [];

    function SetupHarness() {
      const [location, setLocation] = useState<SettingsLocation>({
        page: SettingsPage.LocalBackupsSetupFolder,
      });
      const handleSetLocation = (next: SettingsLocation) => {
        locations.push(next);
        setLocation(next);
      };

      if (location.page === SettingsPage.Backups) {
        return <div>Backups screen</div>;
      }

      return (
        <PreferencesLocalBackups
          backupKey="01234567890123456789012345678901"
          backupKeyHash="original"
          disableLocalBackups={vi.fn(async () => undefined)}
          i18n={i18n}
          lastLocalBackup={undefined}
          localBackupFolder={undefined}
          openFileInFolder={vi.fn()}
          osName="linux"
          onBackupKeyViewed={vi.fn()}
          settingsLocation={location}
          pickLocalBackupFolder={pickLocalBackupFolder}
          previouslyViewedBackupKeyHash={undefined}
          promptOSAuth={vi.fn(async () => 'unsupported' as const)}
          setSettingsLocation={handleSetLocation}
          showToast={vi.fn()}
          startLocalBackupExport={vi.fn()}
        />
      );
    }

    await renderAxo(<SetupHarness />);

    await page
      .getByRole('button', {
        name: i18n('icu:Preferences__button--choose-folder'),
      })
      .click();
    await expect.poll(() => pickLocalBackupFolder.mock.calls.length).toBe(1);

    // Lock while folder picker is open, then unlock before it resolves.
    expect(signals[0]?.aborted).toBe(false);
    locked = true;
    window.dispatchEvent(new Event(LOCKED_EVENT));
    expect(signals[0]?.aborted).toBe(true);
    await expect.element(page.getByText('Backups screen')).toBeVisible();

    locked = false;
    pendingFolder.resolve('/chosen/backup-folder');
    await Promise.resolve();
    await Promise.resolve();

    expect(signals[0]?.aborted).toBe(true);
    expect(locations).toEqual([{ page: SettingsPage.Backups }]);
    await expect
      .element(page.getByRole('textbox', { name: 'Recovery key' }))
      .not.toBeInTheDocument();
  });

  test('does not transition or render setup key after LOCKED_EVENT even if parent stays mounted', async () => {
    let locked = false;
    vi.stubGlobal('IPC', {
      ...window.IPC,
      passphraseLock: {
        enable: vi.fn(),
        change: vi.fn(),
        disable: vi.fn(),
        setRunning: vi.fn(),
        turnOnFingerprint: vi.fn(),
        lockNow: vi.fn(),
        getStatus: vi
          .fn<PassphraseLockIPC['getStatus']>()
          .mockResolvedValue(makePassphraseStatus(true)),
        checkPassphrase: vi.fn(),
        isLocked: () => locked,
      },
    });

    const pendingFolder = Promise.withResolvers<string | undefined>();
    const signals: Array<AbortSignal | undefined> = [];
    const pickLocalBackupFolder = vi.fn((signal?: AbortSignal) => {
      signals.push(signal);
      return pendingFolder.promise;
    });
    const setSettingsLocation = vi.fn();

    const { rerender } = await renderAxo(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder={undefined}
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsSetupFolder }}
        pickLocalBackupFolder={pickLocalBackupFolder}
        previouslyViewedBackupKeyHash={undefined}
        promptOSAuth={vi.fn(async () => 'unsupported' as const)}
        setSettingsLocation={setSettingsLocation}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );

    await page
      .getByRole('button', {
        name: i18n('icu:Preferences__button--choose-folder'),
      })
      .click();
    await expect.poll(() => pickLocalBackupFolder.mock.calls.length).toBe(1);

    expect(signals[0]?.aborted).toBe(false);
    locked = true;
    window.dispatchEvent(new Event(LOCKED_EVENT));
    expect(signals[0]?.aborted).toBe(true);
    await expect
      .element(
        page.getByRole('button', {
          name: i18n('icu:Preferences__button--choose-folder'),
        })
      )
      .not.toBeInTheDocument();

    // Unlock and resolve stale folder picker while parent never unmounted.
    locked = false;
    pendingFolder.resolve('/chosen/backup-folder');
    await Promise.resolve();
    await Promise.resolve();

    expect(setSettingsLocation).toHaveBeenCalledExactlyOnceWith({
      page: SettingsPage.Backups,
    });

    // Even if a new LocalBackupsSetupKey location object is passed without remounting, stay revoked.
    await rerender(
      <PreferencesLocalBackups
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        disableLocalBackups={vi.fn(async () => undefined)}
        i18n={i18n}
        lastLocalBackup={undefined}
        localBackupFolder={undefined}
        openFileInFolder={vi.fn()}
        osName="linux"
        onBackupKeyViewed={vi.fn()}
        settingsLocation={{ page: SettingsPage.LocalBackupsSetupKey }}
        pickLocalBackupFolder={pickLocalBackupFolder}
        previouslyViewedBackupKeyHash={undefined}
        promptOSAuth={vi.fn(async () => 'unsupported' as const)}
        setSettingsLocation={setSettingsLocation}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    );
    await expect
      .element(page.getByRole('textbox', { name: 'Recovery key' }))
      .not.toBeInTheDocument();
  });
});
