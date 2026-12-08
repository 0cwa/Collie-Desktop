// Copyright 2018 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  useCallback,
  type JSX,
  type MouseEvent,
  type KeyboardEvent,
} from 'react';
import classNames from 'classnames';

import type {
  AttachmentForUIType,
  AttachmentType,
} from '../../types/Attachment.std.ts';
import {
  areAllAttachmentsVisual,
  areDimensionsDisplayable,
  getAlt,
  getImageDimensionsForTimeline,
  getThumbnailUrl,
  getUrl,
  isIncremental,
  isReadyToView,
  isVideoAttachment,
} from '../../util/Attachment.std.ts';

import { Image, CurveType } from './Image.dom.tsx';

import type { LocalizerType, ThemeType } from '../../types/Util.std.ts';
import { AttachmentDetailPill } from './AttachmentDetailPill.dom.tsx';
import { strictAssert } from '../../util/assert.std.ts';
import { isConversationPreviewImage } from '../../util/conversationImagePreview.std.ts';

export type DirectionType = 'incoming' | 'outgoing';

export type Props = {
  attachments: ReadonlyArray<AttachmentForUIType>;
  bottomOverlay?: boolean;
  direction: DirectionType;
  isSticker?: boolean;
  useConversationImagePreviews?: boolean;
  shouldCollapseAbove?: boolean;
  shouldCollapseBelow?: boolean;
  stickerSize?: number;
  withContentAbove?: boolean;
  withContentBelow?: boolean;

  i18n: LocalizerType;
  theme?: ThemeType;

  showVisualAttachment: (attachment: AttachmentType) => void;
  showMediaNoLongerAvailableToast: () => void;
  cancelDownload: () => void;
  startDownload: () => void;
};

const GAP = 1;

function getCurves({
  direction,
  shouldCollapseAbove,
  shouldCollapseBelow,
  withContentAbove,
  withContentBelow,
}: {
  direction: DirectionType;
  shouldCollapseAbove?: boolean;
  shouldCollapseBelow?: boolean;
  withContentAbove?: boolean;
  withContentBelow?: boolean;
}): {
  curveTopLeft: CurveType;
  curveTopRight: CurveType;
  curveBottomLeft: CurveType;
  curveBottomRight: CurveType;
} {
  let curveTopLeft = CurveType.None;
  let curveTopRight = CurveType.None;
  let curveBottomLeft = CurveType.None;
  let curveBottomRight = CurveType.None;

  if (shouldCollapseAbove && direction === 'incoming') {
    curveTopLeft = CurveType.Tiny;
    curveTopRight = CurveType.Normal;
  } else if (shouldCollapseAbove && direction === 'outgoing') {
    curveTopLeft = CurveType.Normal;
    curveTopRight = CurveType.Tiny;
  } else if (!withContentAbove) {
    curveTopLeft = CurveType.Normal;
    curveTopRight = CurveType.Normal;
  }

  if (withContentBelow) {
    curveBottomLeft = CurveType.None;
    curveBottomRight = CurveType.None;
  } else if (shouldCollapseBelow && direction === 'incoming') {
    curveBottomLeft = CurveType.Tiny;
    curveBottomRight = CurveType.None;
  } else if (shouldCollapseBelow && direction === 'outgoing') {
    curveBottomLeft = CurveType.None;
    curveBottomRight = CurveType.Tiny;
  } else {
    curveBottomLeft = CurveType.Normal;
    curveBottomRight = CurveType.Normal;
  }

  return {
    curveTopLeft,
    curveTopRight,
    curveBottomLeft,
    curveBottomRight,
  };
}

export function ImageGrid({
  attachments,
  bottomOverlay,
  direction,
  i18n,
  isSticker,
  useConversationImagePreviews,
  stickerSize,
  showMediaNoLongerAvailableToast,
  showVisualAttachment,
  cancelDownload,
  startDownload,
  shouldCollapseAbove,
  shouldCollapseBelow,
  theme,
  withContentAbove,
  withContentBelow,
}: Props): JSX.Element | null {
  const getDisplayUrl = (
    attachment: AttachmentForUIType,
    { preferThumbnail = false, allowBackupThumbnail = false } = {}
  ): string | undefined => {
    if (
      useConversationImagePreviews &&
      isConversationPreviewImage(attachment.contentType)
    ) {
      // Backup thumbnails are separate preview files, never the original media.
      return attachment.thumbnail?.url ?? attachment.thumbnailFromBackup?.url;
    }
    if (preferThumbnail && attachment.thumbnail) {
      return getThumbnailUrl(attachment);
    }
    const url = areDimensionsDisplayable(attachment)
      ? getUrl(attachment)
      : undefined;
    return (
      url ??
      (allowBackupThumbnail ? attachment.thumbnailFromBackup?.url : undefined)
    );
  };

  const getPreviewFallbackLabel = (
    attachment: AttachmentForUIType,
    displayUrl: string | undefined
  ): string | undefined => {
    if (
      useConversationImagePreviews &&
      isConversationPreviewImage(attachment.contentType) &&
      displayUrl == null &&
      !attachment.pending &&
      !attachment.isPermanentlyUndownloadable &&
      isReadyToView(attachment)
    ) {
      return i18n('icu:ImageGrid__viewPhoto');
    }
    return undefined;
  };

  const { curveTopLeft, curveTopRight, curveBottomLeft, curveBottomRight } =
    getCurves({
      direction,
      shouldCollapseAbove,
      shouldCollapseBelow,
      withContentAbove,
      withContentBelow,
    });

  const withBottomOverlay = Boolean(bottomOverlay && !withContentBelow);

  const startDownloadClick = useCallback(
    (event: MouseEvent) => {
      if (startDownload) {
        event.preventDefault();
        event.stopPropagation();
        startDownload();
      }
    },
    [startDownload]
  );
  const startDownloadKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (startDownload && (event.key === 'Enter' || event.key === 'Space')) {
        event.preventDefault();
        event.stopPropagation();
        startDownload();
      }
    },
    [startDownload]
  );

  const showAttachmentOrNoLongerAvailableToast = useCallback(
    (attachmentIndex: number) => {
      const attachment = attachments[attachmentIndex];
      strictAssert(attachment, 'Missing attachment');
      return attachment.isPermanentlyUndownloadable
        ? showMediaNoLongerAvailableToast
        : showVisualAttachment;
    },
    [attachments, showVisualAttachment, showMediaNoLongerAvailableToast]
  );

  if (!attachments || !attachments.length) {
    return null;
  }

  const downloadableAttachments = attachments.filter(
    attachment => !attachment.isPermanentlyUndownloadable
  );

  const detailPill = (
    <AttachmentDetailPill
      attachments={downloadableAttachments}
      i18n={i18n}
      startDownload={startDownload}
      cancelDownload={cancelDownload}
    />
  );
  const downloadPill = renderDownloadPill({
    attachments,
    i18n,
    startDownloadClick,
    startDownloadKeyDown,
  });

  if (attachments.length === 1 || !areAllAttachmentsVisual(attachments)) {
    const [attachment] = attachments;
    strictAssert(attachment, 'Missing attachment');
    const { height, width } = getImageDimensionsForTimeline(
      attachment,
      isSticker ? stickerSize : undefined
    );
    const displayUrl = getDisplayUrl(attachment, {
      allowBackupThumbnail: true,
    });

    return (
      <div
        className={classNames(
          'module-image-grid',
          isSticker ? 'module-image-grid--with-sticker' : null
        )}
      >
        <Image
          alt={getAlt(attachment, i18n)}
          i18n={i18n}
          theme={theme}
          blurHash={attachment.blurHash}
          bottomOverlay={withBottomOverlay}
          noBorder={isSticker}
          noBackground={isSticker}
          curveTopLeft={curveTopLeft}
          curveTopRight={curveTopRight}
          curveBottomLeft={curveBottomLeft}
          curveBottomRight={curveBottomRight}
          attachment={attachment}
          playIconOverlay={isVideoAttachment(attachment)}
          previewFallbackLabel={getPreviewFallbackLabel(attachment, displayUrl)}
          height={height}
          width={width}
          url={displayUrl}
          showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
          showVisualAttachment={showAttachmentOrNoLongerAvailableToast(0)}
          cancelDownload={cancelDownload}
          startDownload={startDownload}
        />
        {detailPill}
      </div>
    );
  }

  if (attachments.length === 2) {
    const [attachment1, attachment2] = attachments;
    strictAssert(attachment1, 'Missing attachment 1');
    strictAssert(attachment2, 'Missing attachment 2');
    const displayUrl1 = getDisplayUrl(attachment1, { preferThumbnail: true });
    const displayUrl2 = getDisplayUrl(attachment2, { preferThumbnail: true });
    return (
      <div className="module-image-grid">
        <Image
          alt={getAlt(attachment1, i18n)}
          i18n={i18n}
          theme={theme}
          attachment={attachment1}
          blurHash={attachment1.blurHash}
          bottomOverlay={withBottomOverlay}
          noBorder={false}
          curveTopLeft={curveTopLeft}
          curveBottomLeft={curveBottomLeft}
          playIconOverlay={isVideoAttachment(attachment1)}
          previewFallbackLabel={getPreviewFallbackLabel(
            attachment1,
            displayUrl1
          )}
          height={150}
          width={150}
          cropWidth={GAP}
          url={displayUrl1}
          showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
          showVisualAttachment={showAttachmentOrNoLongerAvailableToast(0)}
          cancelDownload={cancelDownload}
          startDownload={downloadPill ? undefined : startDownload}
        />
        <Image
          alt={getAlt(attachment2, i18n)}
          i18n={i18n}
          theme={theme}
          blurHash={attachment2.blurHash}
          bottomOverlay={withBottomOverlay}
          noBorder={false}
          curveTopRight={curveTopRight}
          curveBottomRight={curveBottomRight}
          playIconOverlay={isVideoAttachment(attachment2)}
          previewFallbackLabel={getPreviewFallbackLabel(
            attachment2,
            displayUrl2
          )}
          height={150}
          width={150}
          attachment={attachment2}
          url={displayUrl2}
          showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
          showVisualAttachment={showAttachmentOrNoLongerAvailableToast(1)}
          cancelDownload={cancelDownload}
          startDownload={downloadPill ? undefined : startDownload}
        />
        {detailPill}
        {downloadPill}
      </div>
    );
  }

  if (attachments.length === 3) {
    const [attachment1, attachment2, attachment3] = attachments;
    strictAssert(attachment1, 'Missing attachment 1');
    strictAssert(attachment2, 'Missing attachment 2');
    strictAssert(attachment3, 'Missing attachment 3');
    const displayUrl1 = getDisplayUrl(attachment1);
    const displayUrl2 = getDisplayUrl(attachment2, { preferThumbnail: true });
    const displayUrl3 = getDisplayUrl(attachment3, { preferThumbnail: true });
    return (
      <div className="module-image-grid">
        <Image
          alt={getAlt(attachment1, i18n)}
          i18n={i18n}
          theme={theme}
          blurHash={attachment1.blurHash}
          bottomOverlay={withBottomOverlay}
          noBorder={false}
          curveTopLeft={curveTopLeft}
          curveBottomLeft={curveBottomLeft}
          attachment={attachment1}
          playIconOverlay={isVideoAttachment(attachment1)}
          previewFallbackLabel={getPreviewFallbackLabel(
            attachment1,
            displayUrl1
          )}
          height={200}
          width={200}
          cropWidth={GAP}
          url={displayUrl1}
          showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
          showVisualAttachment={showAttachmentOrNoLongerAvailableToast(0)}
          cancelDownload={cancelDownload}
          startDownload={downloadPill ? undefined : startDownload}
        />
        <div className="module-image-grid__column">
          <Image
            alt={getAlt(attachment2, i18n)}
            i18n={i18n}
            theme={theme}
            blurHash={attachment2.blurHash}
            curveTopRight={curveTopRight}
            height={100}
            width={100}
            cropHeight={GAP}
            attachment={attachment2}
            playIconOverlay={isVideoAttachment(attachment2)}
            previewFallbackLabel={getPreviewFallbackLabel(
              attachment2,
              displayUrl2
            )}
            url={displayUrl2}
            showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
            showVisualAttachment={showAttachmentOrNoLongerAvailableToast(1)}
            cancelDownload={cancelDownload}
            startDownload={downloadPill ? undefined : startDownload}
          />
          <Image
            alt={getAlt(attachment3, i18n)}
            i18n={i18n}
            theme={theme}
            blurHash={attachment3.blurHash}
            bottomOverlay={withBottomOverlay}
            noBorder={false}
            curveBottomRight={curveBottomRight}
            height={100}
            width={100}
            attachment={attachment3}
            playIconOverlay={isVideoAttachment(attachment3)}
            previewFallbackLabel={getPreviewFallbackLabel(
              attachment3,
              displayUrl3
            )}
            url={displayUrl3}
            showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
            showVisualAttachment={showAttachmentOrNoLongerAvailableToast(2)}
            cancelDownload={cancelDownload}
            startDownload={downloadPill ? undefined : startDownload}
          />
        </div>
        {detailPill}
        {downloadPill}
      </div>
    );
  }

  if (attachments.length === 4) {
    const [attachment1, attachment2, attachment3, attachment4] = attachments;
    strictAssert(attachment1, 'Missing attachment 1');
    strictAssert(attachment2, 'Missing attachment 2');
    strictAssert(attachment3, 'Missing attachment 3');
    strictAssert(attachment4, 'Missing attachment 4');
    const displayUrl1 = getDisplayUrl(attachment1, { preferThumbnail: true });
    const displayUrl2 = getDisplayUrl(attachment2, { preferThumbnail: true });
    const displayUrl3 = getDisplayUrl(attachment3, { preferThumbnail: true });
    const displayUrl4 = getDisplayUrl(attachment4, { preferThumbnail: true });
    return (
      <div className="module-image-grid">
        <div className="module-image-grid__column">
          <div className="module-image-grid__row">
            <Image
              alt={getAlt(attachment1, i18n)}
              i18n={i18n}
              theme={theme}
              blurHash={attachment1.blurHash}
              curveTopLeft={curveTopLeft}
              noBorder={false}
              attachment={attachment1}
              playIconOverlay={isVideoAttachment(attachment1)}
              previewFallbackLabel={getPreviewFallbackLabel(
                attachment1,
                displayUrl1
              )}
              height={150}
              width={150}
              cropHeight={GAP}
              cropWidth={GAP}
              url={displayUrl1}
              showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
              showVisualAttachment={showAttachmentOrNoLongerAvailableToast(0)}
              cancelDownload={cancelDownload}
              startDownload={downloadPill ? undefined : startDownload}
            />
            <Image
              alt={getAlt(attachment2, i18n)}
              i18n={i18n}
              theme={theme}
              blurHash={attachment2.blurHash}
              curveTopRight={curveTopRight}
              playIconOverlay={isVideoAttachment(attachment2)}
              previewFallbackLabel={getPreviewFallbackLabel(
                attachment2,
                displayUrl2
              )}
              noBorder={false}
              height={150}
              width={150}
              cropHeight={GAP}
              attachment={attachment2}
              url={displayUrl2}
              showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
              showVisualAttachment={showAttachmentOrNoLongerAvailableToast(1)}
              cancelDownload={cancelDownload}
              startDownload={downloadPill ? undefined : startDownload}
            />
          </div>
          <div className="module-image-grid__row">
            <Image
              alt={getAlt(attachment3, i18n)}
              i18n={i18n}
              theme={theme}
              blurHash={attachment3.blurHash}
              bottomOverlay={withBottomOverlay}
              noBorder={false}
              curveBottomLeft={curveBottomLeft}
              playIconOverlay={isVideoAttachment(attachment3)}
              previewFallbackLabel={getPreviewFallbackLabel(
                attachment3,
                displayUrl3
              )}
              height={150}
              width={150}
              cropWidth={GAP}
              attachment={attachment3}
              url={displayUrl3}
              showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
              showVisualAttachment={showAttachmentOrNoLongerAvailableToast(2)}
              cancelDownload={cancelDownload}
              startDownload={downloadPill ? undefined : startDownload}
            />
            <Image
              alt={getAlt(attachment4, i18n)}
              i18n={i18n}
              theme={theme}
              blurHash={attachment4.blurHash}
              bottomOverlay={withBottomOverlay}
              noBorder={false}
              curveBottomRight={curveBottomRight}
              playIconOverlay={isVideoAttachment(attachment4)}
              previewFallbackLabel={getPreviewFallbackLabel(
                attachment4,
                displayUrl4
              )}
              height={150}
              width={150}
              attachment={attachment4}
              url={displayUrl4}
              showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
              showVisualAttachment={showAttachmentOrNoLongerAvailableToast(3)}
              cancelDownload={cancelDownload}
              startDownload={downloadPill ? undefined : startDownload}
            />
          </div>
        </div>
        {detailPill}
        {downloadPill}
      </div>
    );
  }

  const moreMessagesOverlay = attachments.length > 5;
  const moreMessagesOverlayText = moreMessagesOverlay
    ? `+${attachments.length - 5}`
    : undefined;

  const [attachment1, attachment2, attachment3, attachment4, attachment5] =
    attachments;
  strictAssert(attachment1, 'Missing attachment 1');
  strictAssert(attachment2, 'Missing attachment 2');
  strictAssert(attachment3, 'Missing attachment 3');
  strictAssert(attachment4, 'Missing attachment 4');
  strictAssert(attachment5, 'Missing attachment 4');
  const displayUrl1 = getDisplayUrl(attachment1, { preferThumbnail: true });
  const displayUrl2 = getDisplayUrl(attachment2, { preferThumbnail: true });
  const displayUrl3 = getDisplayUrl(attachment3, { preferThumbnail: true });
  const displayUrl4 = getDisplayUrl(attachment4, { preferThumbnail: true });
  const displayUrl5 = getDisplayUrl(attachment5, { preferThumbnail: true });

  return (
    <div className="module-image-grid">
      <div className="module-image-grid__column">
        <div className="module-image-grid__row">
          <Image
            alt={getAlt(attachment1, i18n)}
            i18n={i18n}
            theme={theme}
            blurHash={attachment1.blurHash}
            curveTopLeft={curveTopLeft}
            attachment={attachment1}
            playIconOverlay={isVideoAttachment(attachment1)}
            previewFallbackLabel={getPreviewFallbackLabel(
              attachment1,
              displayUrl1
            )}
            height={150}
            width={150}
            cropWidth={GAP}
            url={displayUrl1}
            showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
            showVisualAttachment={showVisualAttachment}
            cancelDownload={cancelDownload}
            startDownload={downloadPill ? undefined : startDownload}
          />
          <Image
            alt={getAlt(attachment2, i18n)}
            i18n={i18n}
            theme={theme}
            blurHash={attachment2.blurHash}
            curveTopRight={curveTopRight}
            playIconOverlay={isVideoAttachment(attachment2)}
            previewFallbackLabel={getPreviewFallbackLabel(
              attachment2,
              displayUrl2
            )}
            height={150}
            width={150}
            attachment={attachment2}
            url={displayUrl2}
            showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
            showVisualAttachment={showVisualAttachment}
            cancelDownload={cancelDownload}
            startDownload={downloadPill ? undefined : startDownload}
          />
        </div>
        <div className="module-image-grid__row">
          <Image
            alt={getAlt(attachment3, i18n)}
            i18n={i18n}
            theme={theme}
            blurHash={attachment3.blurHash}
            bottomOverlay={withBottomOverlay}
            noBorder={isSticker}
            curveBottomLeft={curveBottomLeft}
            playIconOverlay={isVideoAttachment(attachment3)}
            previewFallbackLabel={getPreviewFallbackLabel(
              attachment3,
              displayUrl3
            )}
            height={100}
            width={100}
            cropWidth={GAP}
            attachment={attachment3}
            url={displayUrl3}
            showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
            showVisualAttachment={showVisualAttachment}
            cancelDownload={cancelDownload}
            startDownload={downloadPill ? undefined : startDownload}
          />
          <Image
            alt={getAlt(attachment4, i18n)}
            i18n={i18n}
            theme={theme}
            blurHash={attachment4.blurHash}
            bottomOverlay={withBottomOverlay}
            noBorder={isSticker}
            playIconOverlay={isVideoAttachment(attachment4)}
            previewFallbackLabel={getPreviewFallbackLabel(
              attachment4,
              displayUrl4
            )}
            height={100}
            width={100}
            cropWidth={GAP}
            attachment={attachment4}
            url={displayUrl4}
            showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
            showVisualAttachment={showVisualAttachment}
            cancelDownload={cancelDownload}
            startDownload={downloadPill ? undefined : startDownload}
          />
          <Image
            alt={getAlt(attachment5, i18n)}
            i18n={i18n}
            theme={theme}
            blurHash={attachment5.blurHash}
            bottomOverlay={withBottomOverlay}
            noBorder={isSticker}
            curveBottomRight={curveBottomRight}
            playIconOverlay={isVideoAttachment(attachment5)}
            previewFallbackLabel={
              moreMessagesOverlay
                ? undefined
                : getPreviewFallbackLabel(attachment5, displayUrl5)
            }
            height={100}
            width={100}
            darkOverlay={moreMessagesOverlay}
            overlayText={moreMessagesOverlayText}
            attachment={attachment5}
            url={displayUrl5}
            showMediaNoLongerAvailableToast={showMediaNoLongerAvailableToast}
            showVisualAttachment={showVisualAttachment}
            cancelDownload={undefined}
            startDownload={undefined}
          />
        </div>
      </div>
      {detailPill}
      {downloadPill}
    </div>
  );
}

function renderDownloadPill({
  attachments,
  i18n,
  startDownloadClick,
  startDownloadKeyDown,
}: {
  attachments: ReadonlyArray<AttachmentForUIType>;
  i18n: LocalizerType;
  startDownloadClick: (event: MouseEvent) => void;
  startDownloadKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}): JSX.Element | null {
  const downloadedOrPendingOrIncremental = attachments.some(
    attachment =>
      attachment.path || attachment.pending || isIncremental(attachment)
  );
  if (downloadedOrPendingOrIncremental) {
    return null;
  }

  const noneDownloadable = attachments.every(
    attachment => attachment.isPermanentlyUndownloadable
  );
  if (noneDownloadable) {
    return null;
  }

  return (
    <button
      type="button"
      className="module-image-grid__download-overlay"
      aria-label={i18n('icu:startDownload')}
      onClick={startDownloadClick}
      onKeyDown={startDownloadKeyDown}
    >
      <span className="module-image-grid__download-pill">
        <span className="module-image-grid__download_pill__icon-wrapper">
          <span className="module-image-grid__download_pill__download-icon" />
        </span>
        <span className="module-image-grid__download_pill__text-wrapper">
          {i18n('icu:downloadNItems', { count: attachments.length })}
        </span>
      </span>
    </button>
  );
}
