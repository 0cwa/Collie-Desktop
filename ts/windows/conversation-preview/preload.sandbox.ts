// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { ipcRenderer } from 'electron';
import { IMAGE_JPEG, type MIMEType } from '../../types/MIME.std.ts';
import {
  CREATE_CONVERSATION_PREVIEW,
  MAX_PREVIEW_DIMENSION,
  MAX_PREVIEW_INPUT_BYTES,
} from '../../util/conversationImagePreview.std.ts';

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

      // The advertised MIME type must match the decoder's input.
      const signature =
        type === IMAGE_JPEG
          ? [0xff, 0xd8, 0xff]
          : [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (!signature.every((byte, index) => bytes[index] === byte)) {
        port.postMessage(null);
        return;
      }

      const bitmap = await createImageBitmap(new Blob([bytes], { type }));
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
