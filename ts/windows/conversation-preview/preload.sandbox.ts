// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { ipcRenderer } from 'electron';
import {
  IMAGE_BMP,
  IMAGE_JPEG,
  IMAGE_PNG,
  IMAGE_WEBP,
  type MIMEType,
} from '../../types/MIME.std.ts';
import {
  CREATE_CONVERSATION_PREVIEW,
  getConversationPreviewType,
  MAX_PREVIEW_DIMENSION,
  MAX_PREVIEW_INPUT_BYTES,
} from '../../util/conversationImagePreview.std.ts';

// Some decoders can display partial images. Check the end marker or declared
// file length before asking Chromium to decode the first frame.
function matchesEncoding(
  bytes: Uint8Array<ArrayBuffer>,
  type: MIMEType
): boolean {
  const matches = (offset: number, signature: ReadonlyArray<number>) =>
    signature.every((byte, index) => bytes[offset + index] === byte);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (type) {
    case IMAGE_JPEG:
      return (
        matches(0, [0xff, 0xd8, 0xff]) &&
        matches(bytes.length - 2, [0xff, 0xd9])
      );
    case IMAGE_PNG:
      return (
        matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) &&
        matches(
          bytes.length - 12,
          [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]
        )
      );
    case IMAGE_WEBP:
      return (
        bytes.length >= 12 &&
        matches(0, [0x52, 0x49, 0x46, 0x46]) && // RIFF
        matches(8, [0x57, 0x45, 0x42, 0x50]) && // WEBP
        view.getUint32(4, true) === bytes.length - 8
      );
    case IMAGE_BMP:
      return (
        bytes.length >= 14 &&
        matches(0, [0x42, 0x4d]) && // BM
        view.getUint32(2, true) === bytes.length
      );
    default:
      return false;
  }
}

ipcRenderer.once(
  CREATE_CONVERSATION_PREVIEW,
  async (
    event,
    { bytes, type }: { bytes: Uint8Array<ArrayBuffer>; type: MIMEType }
  ) => {
    const [port] = event.ports;
    if (!port) {
      return;
    }

    try {
      if (!process.sandboxed || bytes.byteLength > MAX_PREVIEW_INPUT_BYTES) {
        port.postMessage(null);
        return;
      }

      const contentType = getConversationPreviewType(type);
      if (!contentType || !matchesEncoding(bytes, contentType)) {
        port.postMessage(null);
        return;
      }

      const bitmap = await createImageBitmap(
        new Blob([bytes], { type: contentType })
      );
      try {
        const { width, height } = bitmap;
        const scale = Math.min(
          1,
          MAX_PREVIEW_DIMENSION / Math.max(width, height)
        );
        const previewWidth = Math.max(1, Math.round(width * scale));
        const previewHeight = Math.max(1, Math.round(height * scale));
        const canvas = new OffscreenCanvas(previewWidth, previewHeight);
        const context = canvas.getContext('2d');
        if (!context) {
          port.postMessage(null);
          return;
        }
        context.drawImage(bitmap, 0, 0, previewWidth, previewHeight);
        const pixels = context.getImageData(
          0,
          0,
          previewWidth,
          previewHeight
        ).data;
        port.postMessage({
          width,
          height,
          previewWidth,
          previewHeight,
          pixels,
        });
      } finally {
        bitmap.close();
      }
    } catch {
      port.postMessage(null);
    } finally {
      port.close();
    }
  }
);
