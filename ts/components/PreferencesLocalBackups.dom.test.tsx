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
import messages from '../../_locales/en/messages.json';

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', messages);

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
