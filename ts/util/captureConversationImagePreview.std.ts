// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type {
  AttachmentType,
  LocalAttachmentV2Type,
} from '../types/Attachment.std.ts';
import { IMAGE_PNG, type MIMEType } from '../types/MIME.std.ts';
import {
  MAX_PREVIEW_INPUT_BYTES,
  type ConversationImagePreview,
} from './conversationImagePreview.std.ts';

export async function captureConversationImagePreview(
  attachment: AttachmentType,
  {
    read,
    decode,
    write,
  }: {
    read: (attachment: AttachmentType) => Promise<Uint8Array<ArrayBuffer>>;
    decode: (
      bytes: Uint8Array<ArrayBuffer>,
      contentType: MIMEType
    ) => Promise<ConversationImagePreview | null>;
    write: (bytes: Uint8Array<ArrayBuffer>) => Promise<LocalAttachmentV2Type>;
  }
): Promise<AttachmentType> {
  if (
    !attachment.path ||
    attachment.thumbnail?.path ||
    !Number.isSafeInteger(attachment.size) ||
    attachment.size <= 0 ||
    attachment.size > MAX_PREVIEW_INPUT_BYTES
  ) {
    return attachment;
  }

  try {
    const bytes = await read(attachment);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PREVIEW_INPUT_BYTES) {
      return attachment;
    }

    const result = await decode(bytes, attachment.contentType);
    if (!result) {
      return attachment;
    }

    return {
      ...attachment,
      width: result.width,
      height: result.height,
      thumbnail: {
        ...(await write(result.png)),
        contentType: IMAGE_PNG,
        width: result.previewWidth,
        height: result.previewHeight,
      },
    };
  } catch {
    // The attachment is still available for an explicit open or save.
    return attachment;
  }
}
