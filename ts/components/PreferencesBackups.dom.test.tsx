// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderAxo } from '@signalapp/axo/test-helpers/render';
import { AxoList } from '@signalapp/axo/AxoList';
import { PreferencesBackups } from './PreferencesBackups.dom.tsx';
import { DEFAULT_RUNNING_LOCK_SETTINGS } from '../passphraseLock/runningLockPolicy.std.ts';
import {
  LOCKED_EVENT,
  type PassphraseCheckResultType,
  type PassphraseLockStatusType,
} from '../passphraseLock/types.std.ts';
import { SettingsPage, type SettingsLocation } from '../types/Nav.std.ts';
import { Environment, setEnvironment } from '../environment.std.ts';
import { setupI18n } from '../util/setupI18n.dom.tsx';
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
const i18n = setupI18n('en', { ...messages, ...backupSecurity });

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

function renderBackups({
  promptOSAuth,
  setSettingsLocation = vi.fn(),
}: {
  promptOSAuth: () => Promise<'success' | 'unsupported' | 'canceled' | 'error'>;
  setSettingsLocation?: (settingsLocation: SettingsLocation) => void;
}) {
  return renderAxo(
    <AxoList.Group>
      <PreferencesBackups
        backupFreeMediaDays={45}
        backupKey="01234567890123456789012345678901"
        backupKeyHash="original"
        backupSubscriptionStatus={{ status: 'not-found' }}
        backupTier={null}
        cloudBackupStatus={undefined}
        i18n={i18n}
        lastLocalBackup={undefined}
        locale="en"
        localBackupFolder={undefined}
        onBackupKeyViewed={vi.fn()}
        openFileInFolder={vi.fn()}
        osName="linux"
        pickLocalBackupFolder={vi.fn(async () => undefined)}
        disableLocalBackups={vi.fn(async () => undefined)}
        backupMediaDownloadStatus={undefined}
        cancelBackupMediaDownload={vi.fn()}
        pauseBackupMediaDownload={vi.fn()}
        resumeBackupMediaDownload={vi.fn()}
        settingsLocation={{ page: SettingsPage.Backups }}
        previouslyViewedBackupKeyHash={undefined}
        promptOSAuth={promptOSAuth}
        refreshCloudBackupStatus={vi.fn()}
        refreshBackupSubscriptionStatus={vi.fn()}
        setSettingsLocation={setSettingsLocation}
        showToast={vi.fn()}
        startLocalBackupExport={vi.fn()}
      />
    </AxoList.Group>
  );
}

describe('local backup setup passphrase gate when OS auth is unsupported', () => {
  test('allows setup when passphrase lock is disabled', async () => {
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(false));
    mockPassphraseLockIPC({ getStatus, checkPassphrase: vi.fn() });
    const setSettingsLocation = vi.fn();

    await renderBackups({
      promptOSAuth: vi.fn(async () => 'unsupported' as const),
      setSettingsLocation,
    });

    await page.getByRole('button', { name: 'Set up' }).click();
    await expect.poll(() => setSettingsLocation.mock.calls.length).toBe(1);
    expect(setSettingsLocation).toHaveBeenCalledWith({
      page: SettingsPage.LocalBackupsSetupFolder,
    });
  });

  test('requires passphrase verification before setup when passphrase lock is enabled', async () => {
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
    const setSettingsLocation = vi.fn();

    await renderBackups({
      promptOSAuth: vi.fn(async () => 'unsupported' as const),
      setSettingsLocation,
    });

    await page.getByRole('button', { name: 'Set up' }).click();

    const dialog = page.getByRole('dialog');
    await expect.element(dialog).toBeVisible();
    expect(setSettingsLocation).not.toHaveBeenCalled();

    const passphraseInput = dialog.getByRole('textbox', {
      name: 'Database passphrase',
      exact: true,
    });
    await passphraseInput.fill('incorrect-passphrase');
    await dialog.getByRole('button', { name: 'Verify' }).click();

    await expect
      .element(dialog.getByRole('alert'))
      .toHaveTextContent(i18n('icu:BackupSecurity__wrong-passphrase'));
    expect(setSettingsLocation).not.toHaveBeenCalled();

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(setSettingsLocation).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Set up' }).click();
    await expect.element(dialog).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await userEvent.keyboard('{Enter}');

    await expect.element(dialog).not.toBeInTheDocument();
    expect(setSettingsLocation).toHaveBeenCalledExactlyOnceWith({
      page: SettingsPage.LocalBackupsSetupFolder,
    });
  });

  test('fails closed when passphrase status check rejects', async () => {
    setSuppressLogError(true);
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockRejectedValue(new Error('ipc-unavailable'));
    mockPassphraseLockIPC({ getStatus, checkPassphrase: vi.fn() });
    const setSettingsLocation = vi.fn();

    await renderBackups({
      promptOSAuth: vi.fn(async () => 'unsupported' as const),
      setSettingsLocation,
    });

    await page.getByRole('button', { name: 'Set up' }).click();

    const errorDialog = page.getByRole('alertdialog');
    await expect.element(errorDialog).toBeVisible();
    expect(setSettingsLocation).not.toHaveBeenCalled();
  });

  test('fails closed when preload IPC is missing', async () => {
    setSuppressLogError(true);
    vi.stubGlobal('IPC', undefined);
    const setSettingsLocation = vi.fn();

    await renderBackups({
      promptOSAuth: vi.fn(async () => 'unsupported' as const),
      setSettingsLocation,
    });

    await page.getByRole('button', { name: 'Set up' }).click();

    await expect.element(page.getByRole('alertdialog')).toBeVisible();
    expect(setSettingsLocation).not.toHaveBeenCalled();
  });

  test('discards in-flight setup verification when LOCKED_EVENT fires', async () => {
    const pendingCheck = Promise.withResolvers<PassphraseCheckResultType>();
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(true));
    const checkPassphrase = vi
      .fn<PassphraseLockIPC['checkPassphrase']>()
      .mockReturnValue(pendingCheck.promise);
    mockPassphraseLockIPC({ getStatus, checkPassphrase });
    const setSettingsLocation = vi.fn();

    await renderBackups({
      promptOSAuth: vi.fn(async () => 'unsupported' as const),
      setSettingsLocation,
    });

    await page.getByRole('button', { name: 'Set up' }).click();

    const dialog = page.getByRole('dialog');
    await expect.element(dialog).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await dialog.getByRole('button', { name: 'Verify' }).click();
    await expect.poll(() => checkPassphrase.mock.calls.length).toBe(1);

    window.dispatchEvent(new Event(LOCKED_EVENT));
    await expect.element(dialog).not.toBeInTheDocument();

    pendingCheck.resolve({ ok: true });
    await Promise.resolve();
    expect(setSettingsLocation).not.toHaveBeenCalled();
  });
});
