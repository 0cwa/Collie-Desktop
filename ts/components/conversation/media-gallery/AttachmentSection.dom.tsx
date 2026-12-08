// Copyright 2018 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Fragment, type JSX } from 'react';

import type { ItemClickEvent } from './types/ItemClickEvent.std.ts';
import type {
  GenericMediaItemType,
  MediaItemType,
  LinkPreviewMediaItemType,
  ContactMediaItemType,
} from '../../../types/MediaItem.std.ts';
import { missingCaseError } from '../../../util/missingCaseError.std.ts';
import { strictAssert } from '../../../util/assert.std.ts';
import { tw } from '../../../axo/tw.dom.tsx';

export type Props = {
  header?: string;
  onItemClick: (event: ItemClickEvent) => unknown;
  mediaItems: ReadonlyArray<GenericMediaItemType>;

  renderMediaItem: (props: {
    onItemClick: (event: ItemClickEvent) => unknown;
    mediaItem: GenericMediaItemType;
  }) => JSX.Element;
};

function getMediaItemKey(
  mediaItem: GenericMediaItemType,
  itemIndex: number
): string {
  const { message } = mediaItem;
  if (mediaItem.type === 'link') {
    return `link-${message.id}-${mediaItem.preview.url}-${itemIndex}`;
  }
  if (mediaItem.type === 'media' || mediaItem.type === 'document') {
    return `attachment-${message.id}-${mediaItem.index}`;
  }
  return `attachment-${message.id}-${itemIndex}-preview`;
}

type VerifiedMediaItems =
  | {
      type: 'media' | 'audio';
      entries: ReadonlyArray<MediaItemType>;
    }
  | {
      type: 'link';
      entries: ReadonlyArray<LinkPreviewMediaItemType>;
    }
  | {
      type: 'document';
      entries: ReadonlyArray<MediaItemType | ContactMediaItemType>;
    };

function verifyMediaItems(
  mediaItems: ReadonlyArray<GenericMediaItemType>
): VerifiedMediaItems {
  const first = mediaItems.at(0);
  strictAssert(first != null, 'AttachmentSection cannot be empty');

  let { type } = first;
  if (type === 'contact') {
    type = 'document';
  }

  const result = {
    type,
    entries: mediaItems.filter(item => {
      if (type === 'document') {
        return item.type === 'document' || item.type === 'contact';
      }
      return item.type === type;
    }),
  };

  strictAssert(
    result.entries.length === mediaItems.length,
    'Some AttachmentSection items have conflicting types'
  );

  return result as VerifiedMediaItems;
}

export function AttachmentSection({
  header,
  mediaItems,
  onItemClick,

  renderMediaItem,
}: Props): JSX.Element {
  const verified = verifyMediaItems(mediaItems);
  switch (verified.type) {
    case 'media':
      return (
        <section className={tw('@container min-w-0 px-3 @min-[420px]:px-5')}>
          {header != null && (
            <h2 className={tw('ps-1 pt-4 pb-2 type-body-medium font-semibold')}>
              {header}
            </h2>
          )}
          <div
            className={tw(
              'grid min-w-0 gap-1',
              'grid-cols-[repeat(auto-fill,minmax(96px,1fr))]',
              'pb-1'
            )}
          >
            {verified.entries.map((mediaItem, itemIndex) => {
              return (
                <Fragment key={getMediaItemKey(mediaItem, itemIndex)}>
                  {renderMediaItem({
                    mediaItem,
                    onItemClick,
                  })}
                </Fragment>
              );
            })}
          </div>
        </section>
      );
    case 'document':
    case 'audio':
    case 'link':
      return (
        <section className={tw('min-w-0')}>
          {header != null && (
            <h2
              className={tw('px-6 pt-1.5 pb-2 type-body-medium font-semibold')}
            >
              {header}
            </h2>
          )}
          <div>
            {verified.entries.map((mediaItem, itemIndex) => {
              return (
                <Fragment key={getMediaItemKey(mediaItem, itemIndex)}>
                  {renderMediaItem({
                    mediaItem,
                    onItemClick,
                  })}
                </Fragment>
              );
            })}
          </div>
        </section>
      );
    default:
      throw missingCaseError(verified);
  }
}
