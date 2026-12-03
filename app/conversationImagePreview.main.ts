// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import {
  BrowserWindow,
  ipcMain,
  MessageChannelMain,
  session,
  type Session,
  type WebContents,
} from 'electron';
import { join } from 'node:path';
import PQueue from 'p-queue';
import pTimeout from 'p-timeout';
import { PNG } from 'pngjs';
import { z } from 'zod';
import {
  CREATE_CONVERSATION_PREVIEW,
  isConversationPreviewImage,
  MAX_PREVIEW_DIMENSION,
  MAX_PREVIEW_INPUT_BYTES,
  type ConversationImagePreview,
} from '../ts/util/conversationImagePreview.std.ts';
import type { MIMEType } from '../ts/types/MIME.std.ts';

const workers = new WeakSet<WebContents>();
const queue = new PQueue({ concurrency: 1 });
const documentUrl = `data:text/html,${encodeURIComponent(
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'">`
)}`;
const previewSize = z.number().int().min(1).max(MAX_PREVIEW_DIMENSION);
const pixelsSchema = z.object({
  width: z.number().int().min(1).max(0x7fffffff),
  height: z.number().int().min(1).max(0x7fffffff),
  previewWidth: previewSize,
  previewHeight: previewSize,
  pixels: z.instanceof(Uint8ClampedArray),
});

export function isConversationImagePreviewWorker(
  contents: WebContents
): boolean {
  return workers.has(contents);
}

export function initializeConversationImagePreview(
  rootDir: string,
  getMainContents: () => WebContents | undefined
): void {
  const workerSession = session.fromPartition('conversation-image-preview');
  workerSession.setPermissionCheckHandler(() => false);
  workerSession.setPermissionRequestHandler((_contents, _permission, reply) => {
    reply(false);
  });
  workerSession.webRequest.onBeforeRequest(({ url }, reply) => {
    reply({ cancel: url !== documentUrl });
  });
  ipcMain.handle(
    CREATE_CONVERSATION_PREVIEW,
    async (event, bytes: unknown, type: MIMEType) => {
      if (
        event.sender !== getMainContents() ||
        event.senderFrame !== event.sender.mainFrame ||
        !(bytes instanceof Uint8Array) ||
        !(bytes.buffer instanceof ArrayBuffer) ||
        bytes.byteLength === 0 ||
        bytes.byteLength > MAX_PREVIEW_INPUT_BYTES ||
        !isConversationPreviewImage(type) ||
        queue.size >= 8
      ) {
        return null;
      }

      const input = new Uint8Array(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength
      );
      return queue.add(() =>
        decode(rootDir, workerSession, event.sender, input, type)
      );
    }
  );
}

async function decode(
  rootDir: string,
  workerSession: Session,
  sender: WebContents,
  bytes: Uint8Array<ArrayBuffer>,
  type: MIMEType
): Promise<ConversationImagePreview | null> {
  const worker = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      session: workerSession,
      preload: join(rootDir, 'bundles', 'preload', 'conversation-preview.js'),
    },
  });
  const { webContents } = worker;
  workers.add(webContents);
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', event => event.preventDefault());
  const { port1, port2 } = new MessageChannelMain();

  try {
    const transfer = async () => {
      await worker.loadURL(documentUrl);
      if (
        sender.isDestroyed() ||
        webContents.getOSProcessId() === sender.getOSProcessId()
      ) {
        return null;
      }
      return new Promise<unknown>(resolve => {
        port1.once('message', event => resolve(event.data));
        port1.once('close', () => resolve(null));
        webContents.once('render-process-gone', () => resolve(null));
        port1.start();
        webContents.postMessage(CREATE_CONVERSATION_PREVIEW, { bytes, type }, [
          port2,
        ]);
      });
    };
    const result = await pTimeout(transfer(), { milliseconds: 5000 });
    const parsed = pixelsSchema.safeParse(result);
    if (!parsed.success) {
      return null;
    }
    const { width, height, previewWidth, previewHeight, pixels } = parsed.data;
    if (pixels.byteLength !== previewWidth * previewHeight * 4) {
      return null;
    }
    // Only validated raw pixels cross back into privileged code.
    const image = new PNG({ width: previewWidth, height: previewHeight });
    image.data.set(pixels);
    const png = PNG.sync.write(image);
    return {
      width,
      height,
      previewWidth,
      previewHeight,
      png: new Uint8Array(png),
    };
  } catch {
    return null;
  } finally {
    port1.close();
    port2.close();
    if (!worker.isDestroyed()) {
      worker.destroy();
    }
  }
}
