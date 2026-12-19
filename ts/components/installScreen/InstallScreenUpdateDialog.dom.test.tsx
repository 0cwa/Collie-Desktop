// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';

import { renderAxo } from '../../axo/_test-helpers/render.dom.tsx';
import { DialogType } from '../../types/Dialogs.std.ts';
import { setupI18n } from '../../util/setupI18n.dom.tsx';
import messages from '../../../_locales/en/messages.json';
import { InstallScreenUpdateDialog } from './InstallScreenUpdateDialog.dom.tsx';

const i18n = setupI18n('en', messages);

describe('install update retry capability', () => {
  test('hides the check action without a configured updater', async () => {
    const forceCheck = vi.fn();
    await renderAxo(
      <InstallScreenUpdateDialog
        dialogType={DialogType.None}
        didSnooze={false}
        showEventsCount={0}
        isCheckingForUpdates={false}
        i18n={i18n}
        forceCheck={forceCheck}
        startUpdate={vi.fn()}
        currentVersion="v1.0.0"
        hasConfiguredUpdater={false}
        OS="linux"
      />
    );

    await expect
      .element(
        page.getByRole('button', {
          name: i18n(
            'icu:InstallScreenUpdateDialog--update-required__action-update'
          ),
        })
      )
      .not.toBeInTheDocument();
    expect(forceCheck).not.toHaveBeenCalled();
  });

  test('keeps the check action when a configured updater exists', async () => {
    const forceCheck = vi.fn();
    await renderAxo(
      <InstallScreenUpdateDialog
        dialogType={DialogType.None}
        didSnooze={false}
        showEventsCount={0}
        isCheckingForUpdates={false}
        i18n={i18n}
        forceCheck={forceCheck}
        startUpdate={vi.fn()}
        currentVersion="v1.0.0"
        hasConfiguredUpdater
        OS="macos"
      />
    );

    await page
      .getByRole('button', {
        name: i18n(
          'icu:InstallScreenUpdateDialog--update-required__action-update'
        ),
      })
      .click();
    expect(forceCheck).toHaveBeenCalledExactlyOnceWith();
  });
});
