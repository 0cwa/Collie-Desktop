// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { act, StrictMode, useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { renderAxo } from '../axo/_test-helpers/render.dom.tsx';
import { PreferencesLocalBackups } from './PreferencesLocalBackups.dom.tsx';
import { SettingsPage } from '../types/Nav.std.ts';
import type { SettingsLocation } from '../types/Nav.std.ts';
import type { PromptOSAuthResultType } from '../util/os/promptOSAuthMain.main.ts';
import { setEnvironment, Environment } from '../environment.std.ts';
import { setupI18n } from '../util/setupI18n.dom.tsx';
import folders from '../../_locales/en/collie/backup-folder-change.json';
import messages from '../../_locales/en/messages.json';

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', { ...messages, ...folders });

describe('local backup recovery key authentication', () => {
  test('challenges once per visit, allows retry, and drops late results', async () => {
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
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      try {
        await act(async () => {
          prompt?.resolve(result);
        });
      } finally {
        vi.unstubAllGlobals();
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
