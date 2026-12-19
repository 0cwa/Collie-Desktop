// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import {
  IMAGE_BMP,
  IMAGE_JPEG,
  IMAGE_PNG,
  IMAGE_WEBP,
  type MIMEType,
} from '../types/MIME.std.ts';

export const MAX_PREVIEW_INPUT_BYTES = 12 * 1024 * 1024;
export const MAX_PREVIEW_DIMENSION = 768;

// Match the still-image types and aliases advertised by Android.
export function getConversationPreviewType(
  contentType: unknown
): MIMEType | undefined {
  if (typeof contentType !== 'string') {
    return undefined;
  }
  switch (contentType.toLowerCase()) {
    case 'image/jpg':
    case IMAGE_JPEG:
      return IMAGE_JPEG;
    case IMAGE_PNG:
      return IMAGE_PNG;
    case IMAGE_WEBP:
      return IMAGE_WEBP;
    case 'image/x-ms-bmp':
    case IMAGE_BMP:
      return IMAGE_BMP;
    default:
      return undefined;
  }
}

export function isConversationPreviewImage(contentType: MIMEType): boolean {
  return getConversationPreviewType(contentType) != null;
}

export const CREATE_CONVERSATION_PREVIEW = 'create-conversation-image-preview';

export type ConversationImagePreview = Readonly<{
  width: number;
  height: number;
  previewWidth: number;
  previewHeight: number;
  png: Uint8Array<ArrayBuffer>;
}>;
