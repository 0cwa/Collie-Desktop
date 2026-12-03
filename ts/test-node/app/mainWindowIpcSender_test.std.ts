// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { createMainWindowIpcHandler } from '../../../app/mainWindowIpcSender.std.ts';

const MAIN_URL = 'file:///synthetic%20collie/background.html';
const TEST_URL = 'file:///synthetic%20collie/test/index.html';

function createWindow(url = MAIN_URL) {
  const mainFrame = {
    url,
    detached: false,
    isDestroyed: () => false,
  };
  return {
    webContents: {
      mainFrame,
      isDestroyed: () => false,
    },
    isDestroyed: () => false,
  };
}

type TestWindow = ReturnType<typeof createWindow>;
type TestContents = TestWindow['webContents'];

function createEvent(
  sender: TestContents,
  senderFrame: TestContents['mainFrame'] | null = sender.mainFrame
): IpcMainInvokeEvent {
  return { sender, senderFrame } as unknown as IpcMainInvokeEvent;
}

function createGuard(getWindow: () => TestWindow | undefined, url = MAIN_URL) {
  return createMainWindowIpcHandler(
    () => getWindow() as unknown as BrowserWindow | undefined,
    () => url
  );
}

describe('Main window IPC sender', () => {
  it('preserves arguments and the result for the current main document', async () => {
    const window = createWindow();
    const guard = createGuard(() => window);
    const handler = guard(async (value: string) => value.toUpperCase());
    assert.strictEqual(
      await handler(createEvent(window.webContents), 'test'),
      'TEST'
    );
  });

  it('uses the expected document in the Electron test environment', () => {
    const window = createWindow(TEST_URL);
    const handler = createGuard(() => window, TEST_URL)(() => 5);
    assert.strictEqual(handler(createEvent(window.webContents)), 5);
  });

  it('rejects other contents and a missing current window before dispatch', () => {
    const window = createWindow();
    let currentWindow: TestWindow | undefined = window;
    let calls = 0;
    const handler = createGuard(() => currentWindow)(() => {
      calls += 1;
    });

    assert.throws(() => handler(createEvent(createWindow().webContents)));
    currentWindow = undefined;
    assert.throws(() => handler(createEvent(window.webContents)));
    assert.strictEqual(calls, 0);
  });

  it('rejects a wrong document, a missing frame, and a frame other than the main frame', () => {
    const window = createWindow(TEST_URL);
    const { webContents } = window;
    let calls = 0;
    const handler = createGuard(() => window)(() => {
      calls += 1;
    });

    assert.throws(() => handler(createEvent(webContents)));
    webContents.mainFrame.url = MAIN_URL;
    assert.throws(() => handler(createEvent(webContents, null)));
    assert.throws(() =>
      handler(createEvent(webContents, { ...webContents.mainFrame }))
    );
    assert.strictEqual(calls, 0);
  });

  it('rejects a detached or destroyed sender before dispatch', () => {
    const window = createWindow();
    const { webContents } = window;
    let calls = 0;
    const handler = createGuard(() => window)(() => {
      calls += 1;
    });

    webContents.mainFrame.detached = true;
    assert.throws(() => handler(createEvent(webContents)));
    webContents.mainFrame.detached = false;
    webContents.mainFrame.isDestroyed = () => true;
    assert.throws(() => handler(createEvent(webContents)));
    webContents.mainFrame.isDestroyed = () => false;
    webContents.isDestroyed = () => true;
    assert.throws(() => handler(createEvent(webContents)));
    webContents.isDestroyed = () => false;
    window.isDestroyed = () => true;
    assert.throws(() => handler(createEvent(webContents)));
    assert.strictEqual(calls, 0);
  });

  it('uses the current frame and window when either is replaced', () => {
    const originalWindow = createWindow();
    let currentWindow = originalWindow;
    const handler = createGuard(() => currentWindow)(() => true);
    const { webContents } = originalWindow;
    const originalEvent = createEvent(webContents);

    webContents.mainFrame = { ...webContents.mainFrame };
    assert.throws(() => handler(originalEvent));
    assert.isTrue(handler(createEvent(webContents)));

    currentWindow = createWindow();
    assert.throws(() => handler(createEvent(webContents)));
    assert.isTrue(handler(createEvent(currentWindow.webContents)));
  });
});
