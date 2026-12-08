// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderAxo } from '../../axo/_test-helpers/render.dom.tsx';
import { AxoList } from '../../axo/items/AxoList.dom.tsx';
import { PreferencesList } from './PreferencesList.dom.tsx';
import { PassphraseLockSettings } from './PassphraseLockSettings.dom.tsx';
import type {
  PassphraseLockResultType,
  PassphraseLockStatusType,
} from '../../passphraseLock/types.std.ts';
import { Environment, setEnvironment } from '../../environment.std.ts';
import { setupI18n } from '../../util/setupI18n.dom.tsx';
import messages from '../../../_locales/en/messages.json';

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', messages);

type PassphraseLockIPC = typeof window.IPC.passphraseLock;

function mockPassphraseLockIPC(ipc: PassphraseLockIPC): void {
  vi.stubGlobal('IPC', {
    ...window.IPC,
    passphraseLock: ipc,
  });
}

describe('PassphraseLockSettings', () => {
  test('enable dialog gates confirmation and submits on Enter', async () => {
    let resolveEnable: ((result: PassphraseLockResultType) => void) | undefined;
    const enable = vi.fn<
      (passphrase: string) => Promise<PassphraseLockResultType>
    >(
      () =>
        new Promise(resolve => {
          resolveEnable = resolve;
        })
    );
    const initialStatus: PassphraseLockStatusType = {
      available: true,
      enabled: false,
      pending: false,
    };
    mockPassphraseLockIPC({
      getStatus: vi
        .fn<() => Promise<PassphraseLockStatusType>>()
        .mockResolvedValue(initialStatus),
      enable,
      change: vi.fn(),
      disable: vi.fn(),
    });

    await renderAxo(
      <AxoList.Group>
        <PreferencesList>
          <PassphraseLockSettings i18n={i18n} />
        </PreferencesList>
      </AxoList.Group>
    );

    await page.getByRole('button', { name: 'Turn on' }).click();

    const dialog = page.getByRole('dialog');
    await expect.element(dialog).toBeVisible();
    // Uses AxoCheckbox (Radix button role="checkbox") instead of a raw native checkbox.
    expect(dialog.getByRole('checkbox').element().tagName).toBe('BUTTON');

    const newInput = dialog.getByRole('textbox', {
      name: 'New passphrase',
      exact: true,
    });
    const confirmInput = dialog.getByRole('textbox', {
      name: 'Confirm new passphrase',
      exact: true,
    });
    const submitButton = dialog.getByRole('button', { name: 'Turn on' });

    await expect.element(newInput).toHaveFocus();
    await expect.element(submitButton).toHaveAttribute('aria-disabled', 'true');

    await newInput.fill('correct horse battery');
    await dialog.getByRole('checkbox').click();
    // Confirmation is still required before submit enables.
    await expect.element(submitButton).toHaveAttribute('aria-disabled', 'true');

    await confirmInput.fill('correct horse battery');
    await expect
      .element(submitButton)
      .toHaveAttribute('aria-disabled', 'false');

    // Pressing Enter inside the form submits and hides the close X while pending.
    await confirmInput.click();
    await userEvent.keyboard('{Enter}');
    expect(enable).toHaveBeenCalledExactlyOnceWith('correct horse battery');
    await expect
      .element(dialog.getByRole('button', { name: 'Close' }))
      .not.toBeInTheDocument();

    resolveEnable?.({
      ok: true,
      status: { available: true, enabled: true, pending: true },
    });
    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: 'Restart Collie' }))
      .toBeVisible();
  });

  test('disable dialog auto-focuses and submits on Enter', async () => {
    const disable = vi
      .fn<(passphrase: string) => Promise<PassphraseLockResultType>>()
      .mockResolvedValue({
        ok: true,
        status: { available: true, enabled: false, pending: false },
      });
    mockPassphraseLockIPC({
      getStatus: vi
        .fn<() => Promise<PassphraseLockStatusType>>()
        .mockResolvedValue({
          available: true,
          enabled: true,
          pending: false,
        }),
      enable: vi.fn(),
      change: vi.fn(),
      disable,
    });

    await renderAxo(
      <AxoList.Group>
        <PreferencesList>
          <PassphraseLockSettings i18n={i18n} />
        </PreferencesList>
      </AxoList.Group>
    );

    const disableRowButton = page.getByRole('button', { name: 'Turn off' });
    await expect.element(disableRowButton).toBeVisible();
    await disableRowButton.click();

    const dialog = page.getByRole('dialog');
    const currentInput = dialog.getByRole('textbox', {
      name: 'Current passphrase',
      exact: true,
    });
    const confirmDisable = dialog.getByRole('button', { name: 'Turn off' });
    await expect.element(currentInput).toHaveFocus();
    await expect
      .element(confirmDisable)
      .toHaveAttribute('aria-disabled', 'true');

    await currentInput.fill('current secret phrase');
    await expect
      .element(confirmDisable)
      .toHaveAttribute('aria-disabled', 'false');
    await userEvent.keyboard('{Enter}');

    expect(disable).toHaveBeenCalledExactlyOnceWith('current secret phrase');
    await expect.element(dialog).not.toBeInTheDocument();
  });
});
