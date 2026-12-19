// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { BrowserWindow, dialog, ipcMain } from 'electron';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSandbox } from 'sinon';

import { registerShowSaveDialog } from '../../../app/saveDialog.main.ts';

describe('show-save-dialog IPC', () => {
  const sandbox = createSandbox();
  let directory: string;
  let owner: BrowserWindow;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'collie-save-dialog-'));
    const document = join(directory, 'chooser.html');
    const preload = join(directory, 'preload.cjs');
    await writeFile(document, '<!doctype html><title>Save dialog test</title>');
    await writeFile(
      preload,
      `const { contextBridge, ipcRenderer } = require('electron');
      contextBridge.exposeInMainWorld('invokeSaveDialog', (...args) => ipcRenderer.invoke(...args));`
    );
    owner = new BrowserWindow({
      show: false,
      webPreferences: { preload, contextIsolation: true, sandbox: true },
    });
    registerShowSaveDialog(() => owner);
    await owner.loadFile(document);
  });

  afterEach(async () => {
    ipcMain.removeHandler('show-save-dialog');
    owner.destroy();
    sandbox.restore();
    await rm(directory, { recursive: true, force: true });
  });

  async function invoke(defaultPath: string, keepSelectedName?: boolean) {
    const args = JSON.stringify([
      'show-save-dialog',
      { defaultPath, keepSelectedName },
    ]);
    return owner.webContents.executeJavaScript(
      `window.invokeSaveDialog(...${args})`
    ) as Promise<{ canceled: boolean; filePath?: string }>;
  }

  it('keeps the selected extensionless photo path and leaves its .jpg sibling untouched', async () => {
    const selectedPath = join(directory, 'photo');
    const siblingPath = `${selectedPath}.jpg`;
    const selectedBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01]);
    const siblingBytes = Buffer.from('existing sibling');
    await writeFile(siblingPath, siblingBytes);
    sandbox.stub(dialog, 'showSaveDialog').resolves({
      canceled: false,
      filePath: selectedPath,
    });

    const result = await invoke('photo-2026-01-01.png', true);
    assert.deepEqual(result, { canceled: false, filePath: selectedPath });
    await writeFile(selectedPath, selectedBytes);

    assert.deepEqual(await readFile(selectedPath), selectedBytes);
    assert.deepEqual(await readFile(siblingPath), siblingBytes);
  });

  it('keeps the extension fallback for callers that omit the option', async () => {
    const selectedPath = join(directory, 'photo-copy');
    sandbox.stub(dialog, 'showSaveDialog').resolves({
      canceled: false,
      filePath: selectedPath,
    });

    assert.deepEqual(await invoke('photo.jpg'), {
      canceled: false,
      filePath: `${selectedPath}.jpg`,
    });
  });

  it('preserves cancellation without returning a path', async () => {
    sandbox.stub(dialog, 'showSaveDialog').resolves({
      canceled: true,
      filePath: join(directory, 'photo'),
    });

    assert.deepEqual(await invoke('photo.jpg', true), { canceled: true });
  });
});
