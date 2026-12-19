// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { BrowserWindow, ipcMain, shell } from 'electron';
import childProcess from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSandbox } from 'sinon';

import { registerGeoLinkIpc } from '../../../app/collie/geoLinks.main.ts';
import { createMainWindowIpcHandler } from '../../../app/mainWindowIpcSender.std.ts';

const CHANNEL = 'collie:open-geo-link';

describe('geo link IPC', () => {
  const sandbox = createSandbox();
  let shutdown: AbortController;
  let directory: string;
  let owner: BrowserWindow;
  let documentUrl: string;
  let preloadPath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'collie-geo-link-'));
    const document = join(directory, 'index.html');
    preloadPath = join(directory, 'preload.cjs');
    await writeFile(document, '<!doctype html><title>Geo link test</title>');
    await writeFile(
      preloadPath,
      `const { contextBridge, ipcRenderer } = require('electron');
      contextBridge.exposeInMainWorld('openGeoLink', uri => ipcRenderer.invoke('${CHANNEL}', uri));`
    );
    documentUrl = pathToFileURL(document).href;
    owner = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        sandbox: true,
      },
    });
    shutdown = new AbortController();
    registerGeoLinkIpc(
      createMainWindowIpcHandler(
        () => owner,
        () => documentUrl
      ),
      shutdown.signal
    );
    await owner.loadFile(document);
  });

  afterEach(async () => {
    ipcMain.removeHandler(CHANNEL);
    owner.destroy();
    sandbox.restore();
    await rm(directory, { recursive: true, force: true });
  });

  it('opens only a validated URI on deliberate IPC invocation', async () => {
    sandbox.stub(process, 'platform').value('darwin');
    const open = sandbox.stub(shell, 'openExternal').resolves();
    const result = await owner.webContents.executeJavaScript(
      `window.openGeoLink('geo:-33.86,151.21?z=12')`
    );
    assert.isTrue(result);
    assert.isTrue(open.calledOnceWithExactly('geo:-33.86,151.21?z=12'));
  });

  it('returns a recoverable refusal when no OS handler accepts the URI', async () => {
    sandbox.stub(process, 'platform').value('win32');
    sandbox.stub(shell, 'openExternal').rejects(new Error('no handler'));
    const result = await owner.webContents.executeJavaScript(
      `window.openGeoLink('geo:0,0?q=Eiffel+Tower')`
    );
    assert.isFalse(result);
  });

  [0, 2, null].forEach(code => {
    it(`reports the Linux opener's exit status (${code}) without retrying`, async () => {
      sandbox.stub(process, 'platform').value('linux');
      const open = sandbox.stub(shell, 'openExternal').resolves();
      const child = new childProcess.ChildProcess();
      const spawn = sandbox.stub(childProcess, 'spawn').callsFake(() => {
        queueMicrotask(() => child.emit('exit', code));
        return child;
      });
      const uri = 'GEO:0,0?q=Treasure%20Island+Pier&z=12';
      const result = await owner.webContents.executeJavaScript(
        `window.openGeoLink('${uri}')`
      );
      assert.strictEqual(result, code === 0);
      assert.isTrue(spawn.calledOnceWith('gio', ['open', uri]));
      assert.isFalse(open.called);
    });
  });

  it('terminates a pending Linux opener when shutdown begins', async function () {
    if (process.platform !== 'linux') {
      this.skip();
    }
    const open = sandbox.stub(shell, 'openExternal').resolves();
    const realSpawn = childProcess.spawn;
    let child: childProcess.ChildProcess | undefined;
    let signalSpawned!: () => void;
    const spawned = new Promise<void>(resolve => {
      signalSpawned = resolve;
    });
    const spawn = sandbox
      .stub(childProcess, 'spawn')
      .callsFake((_command, _args, options) => {
        // Use a harmless pending process instead of asking the desktop to open
        // a real map. The production call still supplies the shutdown signal.
        child = realSpawn('/bin/sleep', ['120'], options);
        signalSpawned();
        return child;
      });

    const pending = owner.webContents.executeJavaScript(
      `window.openGeoLink('geo:0,0?q=Shutdown+test')`
    );
    await spawned;
    assert.isDefined(child);
    const runningChild = child;
    if (!runningChild) {
      throw new Error('Expected the harmless opener process to start');
    }
    const exited = new Promise<NodeJS.Signals | null>(resolve => {
      runningChild.once('exit', (_code, signal) => resolve(signal));
    });

    shutdown.abort();

    assert.isFalse(await pending);
    assert.strictEqual(await exited, 'SIGTERM');
    assert.isTrue(
      spawn.calledOnceWith('gio', ['open', 'geo:0,0?q=Shutdown+test'])
    );
    assert.strictEqual(spawn.firstCall.args[2]?.signal, shutdown.signal);
    assert.isFalse(open.called);
  });

  it('rejects invalid URIs without invoking the OS', async () => {
    const open = sandbox.stub(shell, 'openExternal').resolves();
    const spawn = sandbox.stub(childProcess, 'spawn');
    const rejected = await owner.webContents.executeJavaScript(
      `Promise.all(['geo:90.1,0', 'geo:0,0?q=%0A'].map(uri =>
        window.openGeoLink(uri).then(() => false, () => true)))`
    );
    assert.deepEqual(rejected, [true, true]);
    assert.isFalse(open.called);
    assert.isFalse(spawn.called);
  });

  it('rejects IPC from a different window', async () => {
    const other = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: preloadPath,
      },
    });
    await other.loadURL(documentUrl);
    try {
      const rejected = await other.webContents.executeJavaScript(
        `window.openGeoLink('geo:0,0').then(() => false, () => true)`
      );
      assert.isTrue(rejected);
    } finally {
      other.destroy();
    }
  });
});
