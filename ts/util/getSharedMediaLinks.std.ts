// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReadonlyMessageAttributesType } from '../model-types.std.ts';
import {
  findLinks,
  isLinkSneaky,
  isValidLink,
} from '../types/LinkPreview.std.ts';
import type { LinkPreviewType } from '../types/message/LinkPreviews.std.ts';

type LinkSource = Pick<
  ReadonlyMessageAttributesType,
  | 'body'
  | 'preview'
  | 'type'
  | 'storyId'
  | 'isViewOnce'
  | 'isErased'
  | 'deletedForEveryone'
>;

export function getSharedMediaLinks(
  message: LinkSource
): Array<{ preview: LinkPreviewType; isTextOnly?: true }> {
  if (
    (message.type !== 'incoming' && message.type !== 'outgoing') ||
    message.storyId ||
    message.isViewOnce ||
    message.isErased ||
    message.deletedForEveryone
  ) {
    return [];
  }

  const links: Array<{ preview: LinkPreviewType; isTextOnly?: true }> = [];
  const seen = new Set<string>();

  function add(preview: LinkPreviewType, isTextOnly?: true): void {
    const { url } = preview;
    if (!isValidLink(url) || isLinkSneaky(url) !== false) {
      return;
    }

    const key = new URL(url).href;
    if (!seen.has(key)) {
      seen.add(key);
      links.push({ preview, isTextOnly });
    }
  }

  for (const preview of message.preview ?? []) {
    add(preview);
  }
  if (message.body && /https:\/\//i.test(message.body)) {
    for (const url of findLinks(message.body)) {
      add({ url }, true);
    }
  }
  return links;
}
