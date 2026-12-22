// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import type { SaveDialogReturnValue } from 'electron';
import fs from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSandbox } from 'sinon';

import { registerDebugLogExport } from '../../../app/collie/debugLogExport.main.ts';
import { getLog } from '../../logging/debuglogs.node.ts';
import { fetchLogExportData } from '../../logging/main_process_logging.main.ts';
import { COLLIE_SUPPORT_URL } from '../../types/support.std.ts';

const channels = [
  'debug-log:preview',
  'debug-log:save',
  'debug-log:saved-path',
  'debug-log:reveal',
  'debug-log:open-support',
] as const;

type Channel = (typeof channels)[number];

async function invoke(
  sender: BrowserWindow,
  channel: Channel,
  ...params: Array<string>
): Promise<unknown> {
  const args = JSON.stringify([channel, ...params]);
  return sender.webContents.executeJavaScript(
    `window.invokeLogAction(...${args})`
  );
}

describe('Debug log export IPC', () => {
  const sandbox = createSandbox();
  let directory: string;
  let owner: BrowserWindow;
  let other: BrowserWindow;
  let currentWindow: BrowserWindow;
  let preparedText: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'collie-debug-log-'));
    const document = join(directory, 'debug_log.html');
    const preload = join(directory, 'preload.cjs');
    await writeFile(
      document,
      '<!doctype html><title>Synthetic debug log</title>'
    );
    await writeFile(
      preload,
      `const { contextBridge, ipcRenderer } = require('electron');
      contextBridge.exposeInMainWorld('invokeLogAction', (...args) => ipcRenderer.invoke(...args));`
    );

    const options = {
      show: false,
      webPreferences: { preload, contextIsolation: true, sandbox: true },
    };
    owner = new BrowserWindow(options);
    other = new BrowserWindow(options);
    currentWindow = owner;
    preparedText = getLog(
      {
        backupTierLogCode: 'unknown',
        capabilities: {},
        remoteConfig: {},
        statistics: {},
        user: { sample: '+12025550123' },
        logEntries: [
          {
            level: 30,
            time: '2026-01-01T00:00:00.000Z',
            msg: 'synthetic diagnostic entry',
          },
        ],
      },
      '24.0.0',
      '8.40.0',
      'synthetic OS',
      'synthetic user agent',
      'x64',
      false
    );
    registerDebugLogExport(
      () => currentWindow,
      pathToFileURL(document).href,
      () => Promise.resolve(preparedText)
    );
    await Promise.all([owner.loadFile(document), other.loadFile(document)]);
  });

  afterEach(async () => {
    for (const channel of channels) {
      ipcMain.removeHandler(channel);
    }
    owner.destroy();
    other.destroy();
    sandbox.restore();
    await rm(directory, { recursive: true, force: true });
  });

  it('saves the redacted snapshot and reveals only the latest successfully saved path', async () => {
    const first = join(directory, 'first.txt');
    const second = join(directory, 'second.txt');
    const arbitrary = join(directory, 'arbitrary.txt');
    const chooser = sandbox.stub(dialog, 'showSaveDialog');
    chooser.onCall(0).resolves({ canceled: true, filePath: arbitrary });
    chooser.onCall(1).resolves({ canceled: false, filePath: first });
    chooser.onCall(2).resolves({
      canceled: false,
      filePath: join(directory, 'missing', 'failed.txt'),
    });
    chooser
      .onCall(3)
      .resolves({ canceled: false, filePath: join(directory, 'wrong.txt.gz') });
    chooser.onCall(4).resolves({ canceled: true, filePath: arbitrary });
    chooser.onCall(5).resolves({ canceled: false, filePath: second });
    const reveal = sandbox.stub(shell, 'showItemInFolder');
    const open = sandbox.stub(shell, 'openExternal').resolves();

    await assert.isRejected(
      invoke(other, 'debug-log:preview'),
      'IPC sender required'
    );
    await assert.isRejected(
      invoke(other, 'debug-log:save'),
      'IPC sender required'
    );
    await assert.isRejected(
      invoke(other, 'debug-log:reveal', arbitrary),
      'IPC sender required'
    );
    await assert.isRejected(
      invoke(other, 'debug-log:saved-path'),
      'IPC sender required'
    );

    assert.strictEqual(await invoke(owner, 'debug-log:saved-path'), undefined);
    assert.strictEqual(await invoke(owner, 'debug-log:preview'), preparedText);
    assert.include(preparedText, 'synthetic diagnostic entry');
    assert.notInclude(preparedText, '+12025550123');
    assert.isTrue(open.notCalled);
    await invoke(owner, 'debug-log:reveal', arbitrary);
    assert.isTrue(reveal.notCalled);

    assert.isFalse(await invoke(owner, 'debug-log:save', arbitrary));
    assert.notInclude(await readdir(directory), 'arbitrary.txt');
    await invoke(owner, 'debug-log:reveal');
    assert.isTrue(reveal.notCalled);

    assert.isTrue(await invoke(owner, 'debug-log:save', arbitrary));
    assert.strictEqual(await invoke(owner, 'debug-log:saved-path'), first);
    assert.strictEqual(await readFile(first, 'utf8'), preparedText);
    assert.strictEqual(chooser.secondCall.args[0], owner);

    await assert.isRejected(invoke(owner, 'debug-log:save'), 'ENOENT');
    await assert.isRejected(invoke(owner, 'debug-log:save'), 'requires a .txt');
    assert.notInclude(await readdir(directory), 'wrong.txt.gz');
    assert.isFalse(await invoke(owner, 'debug-log:save'));
    await invoke(owner, 'debug-log:reveal', arbitrary);
    assert.isTrue(reveal.calledOnceWithExactly(first));

    assert.isTrue(await invoke(owner, 'debug-log:save'));
    assert.strictEqual(await readFile(second, 'utf8'), preparedText);
    await invoke(owner, 'debug-log:reveal', arbitrary);
    assert.isTrue(reveal.secondCall.calledWithExactly(second));
    assert.notInclude(await readdir(directory), 'arbitrary.txt');

    await invoke(owner, 'debug-log:open-support', 'https://example.invalid');
    assert.isTrue(open.calledOnceWithExactly(COLLIE_SUPPORT_URL));
  });

  it('rejects a stale chooser result and permits only one chooser per window', async () => {
    const filePath = join(directory, 'stale.txt');
    const entered = Promise.withResolvers<void>();
    const choice = Promise.withResolvers<SaveDialogReturnValue>();
    const chooser = sandbox.stub(dialog, 'showSaveDialog').callsFake(() => {
      entered.resolve();
      return choice.promise;
    });

    const first = invoke(owner, 'debug-log:save');
    await entered.promise;
    assert.isFalse(await invoke(owner, 'debug-log:save'));
    assert.isTrue(chooser.calledOnce);
    const rejected = assert.isRejected(first, 'IPC sender required');
    currentWindow = other;
    choice.resolve({ canceled: false, filePath });
    await rejected;
    assert.notInclude(await readdir(directory), 'stale.txt');
  });

  it('reports lost file access and saves once access is back', async () => {
    const filePath = join(directory, 'portal.txt');
    sandbox
      .stub(dialog, 'showSaveDialog')
      .resolves({ canceled: false, filePath });
    const open = sandbox.stub(fs, 'open').yields(
      Object.assign(new Error('ENOTCONN: transport endpoint'), {
        code: 'ENOTCONN',
      })
    );
    assert.strictEqual(
      await invoke(owner, 'debug-log:save'),
      'file-access-lost'
    );
    assert.strictEqual(await invoke(owner, 'debug-log:saved-path'), undefined);
    open.restore();

    assert.isTrue(await invoke(owner, 'debug-log:save'));
    assert.strictEqual(await readFile(filePath, 'utf8'), preparedText);
  });

  it('prepares available logs before a main window exists', async () => {
    const userData = app.getPath('userData');
    app.setPath('userData', directory);
    try {
      const logDirectory = join(directory, 'logs');
      await mkdir(logDirectory);
      await writeFile(
        join(logDirectory, 'main.log'),
        JSON.stringify({
          level: 30,
          time: '2026-01-01T00:00:00.000Z',
          msg: 'synthetic startup entry',
        }) + '\n'
      );
      const data = await fetchLogExportData(undefined);
      assert.deepEqual(data.user, {});
      assert.deepInclude(data.logEntries, {
        level: 30,
        time: '2026-01-01T00:00:00.000Z',
        msg: 'synthetic startup entry',
      });
    } finally {
      app.setPath('userData', userData);
    }
  });
});
