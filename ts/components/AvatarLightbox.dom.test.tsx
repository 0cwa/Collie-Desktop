// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { fakeAttachment } from '../test-helpers/fakeAttachment.std.ts';
import { Lightbox } from './Lightbox.dom.tsx';
import { AvatarLightbox } from './AvatarLightbox.dom.tsx';
import { renderAxo } from '../axo/_test-helpers/render.dom.tsx';
import { setupI18n } from '../util/setupI18n.dom.tsx';
import messages from '../../_locales/en/messages.json';
import photoExportMessages from '../../_locales/en/collie/avatar-photo-export.json';

const i18n = setupI18n('en', { ...messages, ...photoExportMessages });

describe('AvatarLightbox photo export', () => {
  window.SignalContext = {
    getResolvedMessagesLocaleDirection: () => 'ltr',
  } as typeof window.SignalContext;

  test('shows an accessible save action for a local photo and prevents repeats', async () => {
    const savePhotoResult = Promise.withResolvers<void>();
    const retryResult = Promise.withResolvers<void>();
    const onSavePhoto = vi
      .fn()
      .mockImplementationOnce(() => savePhotoResult.promise)
      .mockImplementationOnce(() => retryResult.promise);

    await renderAxo(
      <AvatarLightbox
        avatarUrl="/fixtures/kitten-1-64-64.jpg"
        avatarExportIdentity="hash:avatar-hash"
        hasAvatar
        i18n={i18n}
        onClose={vi.fn()}
        onSavePhoto={onSavePhoto}
      />
    );

    const saveButton = page.getByRole('button', { name: 'Save photo' });
    await expect.element(saveButton).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: 'Forward message' }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: 'Save', exact: true }))
      .not.toBeInTheDocument();
    saveButton.element().focus();
    await userEvent.keyboard('{Enter}{Enter}');
    await expect
      .element(page.getByRole('button', { name: 'Pending' }))
      .toBeDisabled();
    expect(onSavePhoto).toHaveBeenCalledTimes(1);

    savePhotoResult.reject(new Error('save failed'));
    await expect.element(saveButton).toBeEnabled();
    saveButton.element().focus();
    await userEvent.keyboard('{Enter}');
    expect(onSavePhoto).toHaveBeenCalledTimes(2);
    retryResult.resolve();
    await expect.element(saveButton).toBeVisible();
  });

  test('waits for reveal and discards a loaded photo when its replacement fails', async () => {
    const onSavePhoto = vi.fn();
    const props = { i18n, hasAvatar: true, onClose: vi.fn(), onSavePhoto };
    const view = await renderAxo(<AvatarLightbox {...props} />);
    const save = page.getByRole('button', { name: 'Save photo' });
    await expect
      .element(page.getByRole('button', { name: 'Close' }))
      .toBeVisible();
    await expect.element(save).not.toBeInTheDocument();

    await view.rerender(
      <AvatarLightbox
        {...props}
        avatarUrl="/fixtures/kitten-1-64-64.jpg"
        avatarExportIdentity="first"
      />
    );
    await expect.element(save).toBeEnabled();

    await view.rerender(
      <AvatarLightbox
        {...props}
        avatarUrl="data:image/png;base64,AAAA"
        avatarExportIdentity="second"
      />
    );
    await expect
      .poll(() => {
        const image = document.querySelector<HTMLImageElement>('#lightbox img');
        return image?.complete && image.naturalWidth === 0;
      })
      .toBe(true);
    await expect.element(save).not.toBeInTheDocument();
    expect(onSavePhoto).not.toHaveBeenCalled();
  });

  test('keeps view-once message media out of both save paths', async () => {
    const saveAttachment = vi.fn();
    const noop = vi.fn();
    await renderAxo(
      <Lightbox
        i18n={i18n}
        isViewOnce
        media={[
          {
            type: 'media',
            index: 0,
            attachment: fakeAttachment({ url: '/fixtures/kitten-1-64-64.jpg' }),
            message: {
              id: 'view-once',
              type: 'incoming',
              conversationId: 'contact',
              receivedAt: 1,
              receivedAtMs: 1,
              sentAt: 1,
              isErased: false,
              source: undefined,
              sourceServiceId: undefined,
              readStatus: undefined,
              sendStateByConversationId: undefined,
              errors: undefined,
            },
          },
        ]}
        savePhotoAction={<span>Save photo</span>}
        selectedIndex={0}
        playbackDisabled={false}
        saveAttachment={saveAttachment}
        closeLightbox={noop}
        toggleForwardMessagesModal={noop}
        onMediaPlaybackStart={noop}
        onNextAttachment={noop}
        onPrevAttachment={noop}
        onSelectAttachment={noop}
      />
    );
    await expect.element(page.getByRole('img')).toBeVisible();
    await expect.element(page.getByText('Save photo')).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: /Save|Forward/ }))
      .not.toBeInTheDocument();
    await userEvent.keyboard('{Control>}s{/Control}');
    expect(saveAttachment).not.toHaveBeenCalled();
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
        hasAvatar
        i18n={i18n}
        onClose={vi.fn()}
        onSavePhoto={vi.fn()}
      />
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
