// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { describe, expect, test, vi } from 'vitest';
import { commands, page } from 'vitest/browser';
import { Provider } from 'react-redux';
import type { Store } from 'redux';
import { renderAxo } from '@signalapp/axo/test-helpers/render';
import { FunProvider } from '../fun/FunProvider.dom.tsx';
import { Environment, setEnvironment } from '../../environment.std.ts';
import { setupI18n } from '../../util/setupI18n.dom.tsx';
import messages from '../../../_locales/en/messages.json';
import timelineSurfacesMessages from '../../../_locales/en/collie/timeline-surfaces.json';
import {
  ConversationHistoryScrubber,
  getHistoryScrubberFraction,
} from './ConversationHistoryScrubber.dom.tsx';
import { JumpToDateDialog } from './JumpToDateDialog.dom.tsx';
import { MessageTranslation } from './MessageTranslation.dom.tsx';
import { FilteredTimelineMessage } from './FilteredTimelineMessage.dom.tsx';
import { ImageGrid } from './ImageGrid.dom.tsx';
import { MessageRequestActions } from './MessageRequestActions.dom.tsx';
import { ReactionPicker } from './ReactionPicker.dom.tsx';
import { LinkPreviewItem } from './media-gallery/LinkPreviewItem.dom.tsx';
import { MediaContextMenu } from './media-gallery/MediaContextMenu.dom.tsx';
import { MediaGallery } from './media-gallery/MediaGallery.dom.tsx';
import { Emoji } from '@signalapp/emoji';
import type { AttachmentForUIType } from '../../types/Attachment.std.ts';
import type { LinkPreviewMediaItemType } from '../../types/MediaItem.std.ts';
import type { MIMEType } from '../../types/MIME.std.ts';

setEnvironment(Environment.Test, false);
const i18n = setupI18n('en', { ...messages, ...timelineSurfacesMessages });

describe('timeline surfaces', () => {
  test('scrubber clamps endpoints and seeks by keyboard', async () => {
    expect(getHistoryScrubberFraction(0, 0, 500)).toBe(0);
    expect(getHistoryScrubberFraction(28, 0, 500)).toBe(0);
    expect(getHistoryScrubberFraction(500, 0, 500)).toBe(1);
    expect(getHistoryScrubberFraction(472, 0, 500)).toBe(1);

    const onSeek = vi.fn<(sentAt: number) => void>();
    const scrollEl = document.createElement('div');
    await renderAxo(
      <div style={{ position: 'relative', height: '400px', width: '320px' }}>
        <ConversationHistoryScrubber
          i18n={i18n}
          getSentAtForMessage={() => undefined}
          metrics={{
            count: 80,
            oldestSentAt: Date.UTC(2025, 0, 1),
            newestSentAt: Date.UTC(2026, 0, 1),
          }}
          onSeek={onSeek}
          scrollElementRef={{ current: scrollEl }}
          bottomInset={64}
          formatSeekDate={ts => new Date(ts).toISOString().slice(0, 10)}
        />
      </div>
    );

    const slider = page.getByRole('slider', {
      name: 'Conversation history',
    });
    await expect.element(slider).toBeInTheDocument();
    const element = slider.element();
    element.focus();
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', bubbles: true })
    );
    element.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'Home', bubbles: true })
    );
    expect(onSeek).toHaveBeenCalledWith(Date.UTC(2025, 0, 1));
  });

  test('scrubber only catches mouse input over the visible thumb', async () => {
    await commands.resetPointer();
    const scrollEl = document.createElement('div');
    await renderAxo(
      <div
        className="module-timeline"
        style={{ height: '400px', width: '320px' }}
      >
        <div data-testid="conversation" style={{ width: '100%' }} />
        <ConversationHistoryScrubber
          i18n={i18n}
          getSentAtForMessage={() => undefined}
          metrics={{
            count: 80,
            oldestSentAt: Date.UTC(2025, 0, 1),
            newestSentAt: Date.UTC(2026, 0, 1),
          }}
          onSeek={vi.fn()}
          scrollElementRef={{ current: scrollEl }}
          formatSeekDate={ts => new Date(ts).toISOString().slice(0, 10)}
        />
      </div>
    );

    const conversation = page.getByTestId('conversation').element();
    const slider = page.getByRole('slider').element();
    const thumb = slider.firstElementChild;
    if (!thumb) {
      throw new Error('Expected the slider thumb');
    }
    const { left, width, top, height } = thumb.getBoundingClientRect();
    const y = top + height / 2;

    expect(document.elementFromPoint(left + width / 2, y)).toBe(conversation);

    await page.getByTestId('conversation').hover();
    await expect
      .poll(() => document.elementFromPoint(left + width / 2, y))
      .toBe(thumb);
    expect(document.elementFromPoint(left - 20, y)).toBe(conversation);
  });

  test('jump to date calendar submits and shows alert', async () => {
    const onJumpToDate = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValue(false);
    const onClose = vi.fn<() => void>();

    await renderAxo(
      <JumpToDateDialog
        open
        i18n={i18n}
        onJumpToDate={onJumpToDate}
        onClose={onClose}
        timeZone="UTC"
      />
    );

    await expect
      .element(page.getByRole('heading', { name: 'Jump to date' }))
      .toBeVisible();
    await expect.element(page.getByRole('grid')).toBeVisible();

    await page.getByRole('button', { name: 'Jump to date' }).click();
    await expect.element(page.getByRole('alert')).toBeVisible();
    expect(onJumpToDate).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  test('translation uses dynamic lang and hide/retry/dismiss', async () => {
    const onHide = vi.fn<() => void>();
    const onRetry = vi.fn<() => void>();

    const { rerender } = await renderAxo(
      <MessageTranslation
        i18n={i18n}
        result={{ type: 'translated', text: 'Hello world', language: 'fr' }}
        onHide={onHide}
        onRetry={onRetry}
      />
    );

    const translatedText = page.getByText('Hello world', { exact: true });
    await expect.element(translatedText).toBeVisible();
    expect(translatedText.element().getAttribute('lang')).toBe('fr');

    await page.getByRole('button', { name: 'Hide translation' }).click();
    expect(onHide).toHaveBeenCalledTimes(1);

    await rerender(
      <MessageTranslation
        i18n={i18n}
        result={{ type: 'unavailable' }}
        onHide={onHide}
        onRetry={onRetry}
      />
    );

    await page.getByRole('button', { name: 'Retry' }).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    expect(onHide).toHaveBeenCalledTimes(2);
  });

  test('filtered message avoids nested focusables', async () => {
    const targetMessage = vi.fn<() => void>();
    const toggleSelectMessage = vi.fn<() => void>();

    await renderAxo(
      <FilteredTimelineMessage
        id="m1"
        conversationId="c1"
        i18n={i18n}
        isTargeted={false}
        isSelectMode={false}
        isSelected={false}
        targetMessage={targetMessage}
        toggleSelectMessage={toggleSelectMessage}
      >
        <div>Secret filtered body</div>
      </FilteredTimelineMessage>
    );

    const toggleButton = page.getByRole('button', {
      name: i18n('icu:MessageTextFilters__reveal'),
    });
    await expect.element(toggleButton).toBeVisible();
    expect(toggleButton.element().closest('[tabindex="0"]')).toBeNull();

    await toggleButton.click();
    await expect.element(page.getByText('Secret filtered body')).toBeVisible();
  });

  test.each(['image/jpeg', 'image/png', 'image/webp', 'image/bmp'])(
    'image grid shows tap-to-view fallback for %s',
    async contentType => {
      const attachment: AttachmentForUIType = {
        contentType: contentType as MIMEType,
        fileName: 'photo.jpg',
        path: 'ab/photo.jpg',
        url: 'asset://ab/photo.jpg',
        width: 300,
        height: 220,
        size: 12000,
        isPermanentlyUndownloadable: false,
      };
      const showVisualAttachment = vi.fn<() => void>();

      await renderAxo(
        <ImageGrid
          attachments={[attachment]}
          direction="incoming"
          i18n={i18n}
          useConversationImagePreviews
          showVisualAttachment={showVisualAttachment}
          showMediaNoLongerAvailableToast={vi.fn<() => void>()}
          cancelDownload={vi.fn<() => void>()}
          startDownload={vi.fn<() => void>()}
        />
      );

      await expect.element(page.getByText('View photo')).toBeVisible();
      await page
        .getByRole('button', { name: i18n('icu:imageOpenAlt') })
        .click();
      expect(showVisualAttachment).toHaveBeenCalledWith(attachment);
    }
  );

  test('media gallery and link preview fit 360px cleanly', async () => {
    await page.viewport(360, 720);
    const linkItem: LinkPreviewMediaItemType = {
      type: 'link',
      preview: {
        title: '',
        domain: 'example.org',
        url: 'https://example.org/a-very-long-path-that-must-not-overflow-narrow-phones',
        isStickerPack: false,
        isCallLink: false,
      },
      message: {
        id: 'm1',
        type: 'incoming',
        conversationId: 'c1',
        receivedAt: Date.now(),
        receivedAtMs: Date.now(),
        sentAt: Date.now(),
        source: undefined,
        sourceServiceId: undefined,
        isErased: false,
        sendStateByConversationId: undefined,
        readStatus: undefined,
        errors: undefined,
      },
    };

    await renderAxo(
      <MediaGallery
        conversationId="c1"
        haveOldestMedia
        haveOldestAudio
        haveOldestLink
        haveOldestDocument
        i18n={i18n}
        initialLoad={vi.fn<() => void>()}
        loading={false}
        loadMore={vi.fn<() => void>()}
        media={[]}
        audio={[]}
        links={[linkItem, linkItem]}
        documents={[]}
        tab="links"
        sortOrder="date"
        saveAttachment={vi.fn<() => void>()}
        pushPanelForConversation={vi.fn<() => void>()}
        kickOffAttachmentDownload={vi.fn<() => void>()}
        cancelAttachmentDownload={vi.fn<() => void>()}
        playAudio={vi.fn<() => void>()}
        showLightbox={vi.fn<() => void>()}
        renderMediaItem={({ mediaItem, onItemClick }) => (
          <LinkPreviewItem
            i18n={i18n}
            mediaItem={mediaItem as LinkPreviewMediaItemType}
            authorTitle="Alice"
            onClick={state => onItemClick({ mediaItem, state })}
            showMessage={vi.fn<() => void>()}
            renderContextMenu={(_, children) => (
              <MediaContextMenu
                i18n={i18n}
                showMessage={vi.fn<() => void>()}
                removeAttachmentFromDevice={vi.fn<() => void>()}
                removeAttachment={vi.fn<() => void>()}
              >
                {children}
              </MediaContextMenu>
            )}
          />
        )}
      />
    );

    const headings = page.getByRole('heading', { level: 3 });
    await expect.element(headings.first()).toHaveTextContent('example.org');
    expect(document.querySelectorAll('a').length).toBe(0);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
  });

  test('group admission actions fit 390px cleanly', async () => {
    await page.viewport(390, 844);
    const store = {
      getState: () => ({}),
      subscribe: () => () => undefined,
      dispatch: vi.fn<() => unknown>(),
      replaceReducer: vi.fn<() => void>(),
    } as unknown as Store;
    await renderAxo(
      <Provider store={store}>
        <MessageRequestActions
          i18n={i18n}
          addedByName={null}
          conversationId="g1"
          conversationType="group"
          conversationName={{ title: 'Held Group' }}
          isBlocked={false}
          isHidden={false}
          isReported={false}
          isSignalConversation={false}
          groupAdmissionReviewId="rev-1"
          getSharedGroupNames={() => []}
          leaveGroup={vi.fn<() => void>()}
          refreshGroupAdmission={vi.fn<() => void>()}
          acceptConversation={vi.fn<() => void>()}
          blockAndReportSpam={vi.fn<() => void>()}
          blockConversation={vi.fn<() => void>()}
          reportSpam={vi.fn<() => void>()}
          deleteConversation={vi.fn<() => void>()}
        />
      </Provider>
    );

    await expect
      .element(page.getByText(/group invitation settings held this group/i))
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: 'Accept', exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: 'Leave group', exact: true }))
      .toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  });

  test('reaction picker sets selected state and aria-pressed', async () => {
    const heart = Emoji.assertVariant('❤️');
    const thumbsUp = Emoji.assertVariant('👍');
    const joy = Emoji.assertVariant('😂');

    await renderAxo(
      <FunProvider
        i18n={i18n}
        recentEmojis={[]}
        recentStickers={[]}
        recentGifs={[]}
        emojiSkinToneDefault={Emoji.SkinTone.None}
        onEmojiSkinToneDefaultChange={vi.fn<() => void>()}
        onOpenCustomizePreferredReactionsModal={vi.fn<() => void>()}
        onSelectEmoji={vi.fn<() => void>()}
        favoriteStickers={[]}
        isFavoriteStickersEnabled={false}
        isStickerReplySendEnabled={false}
        installedStickerPacks={[]}
        showStickerPickerHint={false}
        onClearStickerPickerHint={vi.fn<() => void>()}
        onSelectSticker={vi.fn<() => void>()}
        onMarkStickerAsFavorite={vi.fn<() => void>()}
        showToast={vi.fn<() => void>()}
        fetchGiphySearch={() => Promise.reject(new Error('unused'))}
        fetchGiphyTrending={() => Promise.reject(new Error('unused'))}
        fetchGiphyFile={() => Promise.reject(new Error('unused'))}
        onRemoveRecentGif={vi.fn<() => void>()}
        onSelectGif={vi.fn<() => void>()}
      >
        <ReactionPicker
          i18n={i18n}
          selected={heart}
          preferredReactionEmoji={[heart, thumbsUp, joy]}
          onPick={vi.fn<() => void>()}
        />
      </FunProvider>
    );

    const picker = document.querySelector('.module-ReactionPickerPicker');
    expect(
      picker?.classList.contains(
        'module-ReactionPickerPicker--something-selected'
      )
    ).toBe(true);

    const selectedButton = document.querySelector(
      '.module-ReactionPickerPicker__button--selected'
    );
    expect(selectedButton?.getAttribute('aria-pressed')).toBe('true');

    const unselectedButtons = document.querySelectorAll(
      '.module-ReactionPickerPicker__button--emoji:not(.module-ReactionPickerPicker__button--selected)'
    );
    expect(unselectedButtons.length).toBe(2);
    for (const btn of unselectedButtons) {
      expect(btn.getAttribute('aria-pressed')).toBe('false');
    }
  });
});
