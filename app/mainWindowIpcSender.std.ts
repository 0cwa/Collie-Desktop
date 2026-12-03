// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';

export type MainWindowIpcHandler = <Args extends Array<unknown>, Result>(
  handler: (...args: Args) => Result
) => (event: IpcMainInvokeEvent, ...args: Args) => Result;

export function createMainWindowIpcHandler(
  getMainWindow: () => BrowserWindow | undefined,
  getMainDocumentUrl: () => string
): MainWindowIpcHandler {
  return handler =>
    (event, ...args) => {
      const window = getMainWindow();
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
        senderFrame.url !== getMainDocumentUrl()
      ) {
        throw new Error('Main window IPC sender required');
      }

      return handler(...args);
    };
}
