// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AvatarLightbox } from './AvatarLightbox.dom.tsx';
import { renderAxo } from '../axo/_test-helpers/render.dom.tsx';
import { setupI18n } from '../util/setupI18n.dom.tsx';
import messages from '../../_locales/en/messages.json';
import photoExportMessages from '../../_locales/en/collie/avatar-photo-export.json';

const i18n = setupI18n('en', { ...messages, ...photoExportMessages });

describe('AvatarLightbox photo export', () => {
  test('shows an accessible save action for a local photo and prevents repeats', async () => {
    const savePhotoResult = Promise.withResolvers<void>();
    const onSavePhoto = vi.fn(() => savePhotoResult.promise);

    await renderAxo(
      <AvatarLightbox
        avatarUrl="attachment://v2/avatar"
        avatarExportIdentity="hash:avatar-hash"
        hasAvatar
        i18n={i18n}
        onClose={vi.fn()}
        onSavePhoto={onSavePhoto}
      />
    );

    const saveButton = page.getByRole('button', { name: 'Save photo' });
    const saveControl = page.locator('.Lightbox__save-photo-control button');
    await expect.element(saveButton).toBeVisible();
    await userEvent.tab();
    await expect.element(saveButton).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await saveControl.click({ force: true });
    expect(onSavePhoto).toHaveBeenCalledTimes(1);

    await act(async () => savePhotoResult.resolve());
  });

  test('does not offer saving for placeholders or the note icon', async () => {
    await renderAxo(
      <AvatarLightbox i18n={i18n} onClose={vi.fn()} hasAvatar={false} />
    );
    await expect
      .element(page.getByRole('button', { name: 'Save photo' }))
      .not.toBeInTheDocument();

    await renderAxo(
      <AvatarLightbox
        avatarUrl="attachment://v2/avatar"
        avatarExportIdentity="hash:avatar-hash"
        hasAvatar
        i18n={i18n}
        noteToSelf
        onClose={vi.fn()}
        onSavePhoto={vi.fn()}
      />
    );
    await expect
      .element(page.getByRole('button', { name: 'Save photo' }))
      .not.toBeInTheDocument();
  });
});
