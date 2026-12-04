// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { BrowserWindow, IpcMainInvokeEvent, WebFrameMain } from 'electron';

export type MainWindowIpcHandler = <Args extends Array<unknown>, Result>(
  handler: (...args: Args) => Result
) => (event: IpcMainInvokeEvent, ...args: Args) => Result;

export function createMainWindowIpcHandler(
  getMainWindow: () => BrowserWindow | undefined,
  getMainDocumentUrl: () => string
): MainWindowIpcHandler {
  return handler =>
    (event, ...args) => {
      requireMainWindowFrame(event, getMainWindow(), getMainDocumentUrl());
      return handler(...args);
    };
}

export function requireMainWindowFrame(
  event: IpcMainInvokeEvent,
  window: BrowserWindow | undefined,
  documentUrl: string
): WebFrameMain {
  const { sender } = event;
  if (
    !window ||
    window.isDestroyed() ||
    sender.isDestroyed() ||
    sender !== window.webContents
  ) {
    throw new Error('Main window IPC sender required');
  }

  const { senderFrame } = event;
  if (
    !senderFrame ||
    senderFrame !== sender.mainFrame ||
    senderFrame.isDestroyed() ||
    senderFrame.detached ||
    senderFrame.url !== documentUrl
  ) {
    throw new Error('Main window IPC sender required');
  }
  return senderFrame;
}
