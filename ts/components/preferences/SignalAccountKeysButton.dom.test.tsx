// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderAxo } from '@signalapp/axo/test-helpers/render';
import { AxoList } from '@signalapp/axo/AxoList';
import { PreferencesList } from './PreferencesList.dom.tsx';
import { SignalAccountKeys } from './SignalAccountKeys.dom.tsx';
import { SignalAccountKeysButton } from './SignalAccountKeysButton.dom.tsx';
import { useRevokeOnPassphraseLock } from '../collie/BackupAuthGate.dom.tsx';
import { DEFAULT_RUNNING_LOCK_SETTINGS } from '../../passphraseLock/runningLockPolicy.std.ts';
import {
  LOCKED_EVENT,
  type PassphraseCheckResultType,
  type PassphraseLockStatusType,
} from '../../passphraseLock/types.std.ts';
import { Environment, setEnvironment } from '../../environment.std.ts';
import { setupI18n } from '../../util/setupI18n.dom.tsx';
import backupSecurity from '../../../_locales/en/collie/backup-security.json';
import messages from '../../../_locales/en/messages.json';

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

vi.mock('../../logging/log.std.ts', () => {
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
  ipc: Pick<PassphraseLockIPC, 'getStatus' | 'checkPassphrase'> &
    Partial<Pick<PassphraseLockIPC, 'isLocked'>>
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

describe('SignalAccountKeysButton', () => {
  test('allows access when passphrase lock is disabled', async () => {
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(false));
    const checkPassphrase = vi.fn<PassphraseLockIPC['checkPassphrase']>();
    mockPassphraseLockIPC({ getStatus, checkPassphrase });
    const onOpenKeys = vi.fn();

    await renderAxo(
      <AxoList.Group>
        <PreferencesList>
          <SignalAccountKeysButton
            i18n={i18n}
            promptOSAuth={vi.fn(async () => 'unsupported' as const)}
            onClick={onOpenKeys}
          />
        </PreferencesList>
      </AxoList.Group>
    );

    await page
      .getByRole('button', {
        name: i18n('icu:Preferences__SignalAccount__label'),
      })
      .click();

    await expect.poll(() => onOpenKeys.mock.calls.length).toBe(1);
    expect(getStatus).toHaveBeenCalledOnce();
    expect(checkPassphrase).not.toHaveBeenCalled();
  });

  test('gates access behind passphrase when enabled', async () => {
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
    const onOpenKeys = vi.fn();

    await renderAxo(
      <AxoList.Group>
        <PreferencesList>
          <SignalAccountKeysButton
            i18n={i18n}
            promptOSAuth={vi.fn(async () => 'unsupported' as const)}
            onClick={onOpenKeys}
          />
        </PreferencesList>
      </AxoList.Group>
    );

    const trigger = page.getByRole('button', {
      name: i18n('icu:Preferences__SignalAccount__label'),
    });
    await trigger.click();

    const dialog = page.getByRole('dialog');
    await expect.element(dialog).toBeVisible();
    expect(onOpenKeys).not.toHaveBeenCalled();

    const input = dialog.getByRole('textbox', {
      name: 'Database passphrase',
      exact: true,
    });
    await input.fill('wrong-passphrase');
    await dialog.getByRole('button', { name: 'Verify' }).click();

    await expect
      .element(dialog.getByRole('alert'))
      .toHaveTextContent(i18n('icu:BackupSecurity__wrong-passphrase'));
    expect(onOpenKeys).not.toHaveBeenCalled();

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(dialog).not.toBeInTheDocument();

    await trigger.click();
    await expect.element(dialog).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await userEvent.keyboard('{Enter}');

    await expect.element(dialog).not.toBeInTheDocument();
    expect(onOpenKeys).toHaveBeenCalledOnce();
  });

  test('fails closed when preload IPC is missing', async () => {
    setSuppressLogError(true);
    vi.stubGlobal('IPC', undefined);
    const onOpenKeys = vi.fn();

    await renderAxo(
      <AxoList.Group>
        <PreferencesList>
          <SignalAccountKeysButton
            i18n={i18n}
            promptOSAuth={vi.fn(async () => 'unsupported' as const)}
            onClick={onOpenKeys}
          />
        </PreferencesList>
      </AxoList.Group>
    );

    await page
      .getByRole('button', {
        name: i18n('icu:Preferences__SignalAccount__label'),
      })
      .click();

    await expect.element(page.getByRole('alertdialog')).toBeVisible();
    expect(onOpenKeys).not.toHaveBeenCalled();
  });

  test('revokes pending check and open keys on LOCKED_EVENT', async () => {
    const pendingCheck = Promise.withResolvers<PassphraseCheckResultType>();
    const getStatus = vi
      .fn<PassphraseLockIPC['getStatus']>()
      .mockResolvedValue(makePassphraseStatus(true));
    const checkPassphrase = vi
      .fn<PassphraseLockIPC['checkPassphrase']>()
      .mockReturnValueOnce(pendingCheck.promise)
      .mockResolvedValueOnce({ ok: true });
    mockPassphraseLockIPC({ getStatus, checkPassphrase });

    function AccountKeysHarness() {
      const [showingKeys, setShowingKeys] = useState(false);
      useRevokeOnPassphraseLock(showingKeys, () => setShowingKeys(false));

      if (showingKeys) {
        return (
          <SignalAccountKeys
            i18n={i18n}
            serviceId="11111111-1111-4111-8111-111111111111"
            backupKey="01234567890123456789012345678901"
            saveAccountKeysPDF={vi.fn(async () => undefined)}
          />
        );
      }

      return (
        <AxoList.Group>
          <PreferencesList>
            <SignalAccountKeysButton
              i18n={i18n}
              promptOSAuth={vi.fn(async () => 'unsupported' as const)}
              onClick={() => setShowingKeys(true)}
            />
          </PreferencesList>
        </AxoList.Group>
      );
    }

    await renderAxo(<AccountKeysHarness />);

    const trigger = page.getByRole('button', {
      name: i18n('icu:Preferences__SignalAccount__label'),
    });
    await trigger.click();

    const dialog = page.getByRole('dialog');
    await expect.element(dialog).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await dialog.getByRole('button', { name: 'Verify' }).click();
    await expect.poll(() => checkPassphrase.mock.calls.length).toBe(1);

    // Lock while checkPassphrase is still in flight.
    window.dispatchEvent(new Event(LOCKED_EVENT));
    await expect.element(dialog).not.toBeInTheDocument();

    // Resolving the stale check must not open Account Keys.
    pendingCheck.resolve({ ok: true });
    await Promise.resolve();
    await expect
      .element(
        page.getByText(i18n('icu:Preferences__SignalAccountKeys__RecoveryKey'))
      )
      .not.toBeInTheDocument();

    // Fresh authentication after unlock opens Account Keys.
    await trigger.click();
    await expect.element(dialog).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'Database passphrase', exact: true })
      .fill('correct horse battery staple');
    await userEvent.keyboard('{Enter}');
    await expect
      .element(
        page.getByText(i18n('icu:Preferences__SignalAccountKeys__RecoveryKey'))
      )
      .toBeVisible();

    // Locking while Account Keys is open revokes the view immediately.
    window.dispatchEvent(new Event(LOCKED_EVENT));
    await expect
      .element(
        page.getByText(i18n('icu:Preferences__SignalAccountKeys__RecoveryKey'))
      )
      .not.toBeInTheDocument();
    await expect.element(trigger).toBeVisible();
  });
});
