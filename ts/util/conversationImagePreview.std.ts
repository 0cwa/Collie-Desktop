// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { IMAGE_JPEG, IMAGE_PNG, type MIMEType } from '../types/MIME.std.ts';

export const MAX_PREVIEW_INPUT_BYTES = 12 * 1024 * 1024;
export const MAX_PREVIEW_DIMENSION = 768;

export function isConversationPreviewImage(contentType: MIMEType): boolean {
  return contentType === IMAGE_JPEG || contentType === IMAGE_PNG;
}

export const CREATE_CONVERSATION_PREVIEW = 'create-conversation-image-preview';

export type ConversationImagePreview = Readonly<{
  width: number;
  height: number;
  previewWidth: number;
  previewHeight: number;
  png: Uint8Array<ArrayBuffer>;
}>;
