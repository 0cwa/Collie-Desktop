// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { AvatarEditor } from './AvatarEditor.dom.tsx';
import { renderAxo } from '../axo/_test-helpers/render.dom.tsx';
import { Environment, setEnvironment } from '../environment.std.ts';
import { setupI18n } from '../util/setupI18n.dom.tsx';
import { canvasToBlob } from '../util/canvasToBlob.dom.ts';
import messages from '../../_locales/en/messages.json';

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', messages);

test('reports an unreadable avatar and accepts a valid replacement', async () => {
  const saveAvatarToDisk = vi.fn();
  const onSave = vi.fn<(avatar: Uint8Array<ArrayBuffer> | undefined) => void>();
  await renderAxo(
    <AvatarEditor
      conversationTitle="Synthetic Profile"
      deleteAvatarFromDisk={vi.fn()}
      i18n={i18n}
      isInsideDialog={false}
      onCancel={vi.fn()}
      onSave={onSave}
      replaceAvatar={vi.fn()}
      saveAvatarToDisk={saveAvatarToDisk}
      userAvatarData={[]}
    />
  );
  const input = document.querySelector('input[type="file"]');
  if (!input) {
    throw new Error('Expected the avatar file input');
  }
  const picker = page.elementLocator(input);
  const save = page.getByRole('button', { name: 'Save' });
  const error = page.getByRole('alert');
  await expect.element(save).toBeDisabled();
  await expect.element(error).not.toBeInTheDocument();

  await picker.upload(
    new File(['unreadable PNG'], 'avatar.png', { type: 'image/png' })
  );
  await expect
    .element(error)
    .toHaveTextContent('Could not open this photo. Try another image.');
  await expect.element(save).toBeDisabled();
  expect(saveAvatarToDisk).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();

  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  await picker.upload(
    new File([await canvasToBlob(canvas)], 'avatar.png', { type: 'image/png' })
  );
  await expect.element(error).not.toBeInTheDocument();
  await expect.element(save).toBeEnabled();
  expect(saveAvatarToDisk).toHaveBeenCalledTimes(1);
  await save.click();
  await vi.waitFor(() => {
    expect(onSave).toHaveBeenCalledTimes(1);
  });
  const bytes = onSave.mock.calls[0]?.[0];
  if (!bytes) {
    throw new Error('Expected the cropped avatar to be saved');
  }
  const saved = await createImageBitmap(new Blob([bytes]));
  expect(saved.width).toBe(512);
  expect(saved.height).toBe(512);
  saved.close();
});

test('clears a stale photo error when switching to text mode', async () => {
  await renderAxo(
    <AvatarEditor
      conversationTitle="Synthetic Profile"
      deleteAvatarFromDisk={vi.fn()}
      i18n={i18n}
      isInsideDialog={false}
      onCancel={vi.fn()}
      onSave={vi.fn()}
      replaceAvatar={vi.fn()}
      saveAvatarToDisk={vi.fn()}
      userAvatarData={[]}
    />
  );
  const input = document.querySelector('input[type="file"]');
  if (!input) {
    throw new Error('Expected the avatar file input');
  }
  await page
    .elementLocator(input)
    .upload(new File(['unreadable PNG'], 'avatar.png', { type: 'image/png' }));
  await expect.element(page.getByRole('alert')).toBeVisible();

  await page.getByRole('button', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
});
