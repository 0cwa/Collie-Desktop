// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { assert } from 'chai';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { AccountStorage } from '../../../app/accountStorage.std.ts';
import { AccountStorageIpc } from '../../../app/accountStorageIpc.std.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';

const DOCUMENT_URL = 'file:///synthetic/background.html';

function frame(frameToken: string) {
  return {
    frameToken,
    url: DOCUMENT_URL,
    detached: false,
    isDestroyed: () => false,
  };
}

function createWindow() {
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: frame('initial'),
    isDestroyed: () => false,
  });
  const window = {
    webContents: contents,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const event = () =>
    ({
      sender: contents,
      senderFrame: contents.mainFrame,
    }) as unknown as IpcMainInvokeEvent;
  function commit(token: string) {
    contents.mainFrame = frame(token);
    contents.emit('did-navigate', {}, DOCUMENT_URL);
  }
  return { window, event, commit, contents };
}

function createStorage(configDir: string) {
  return new AccountStorage({
    configDir,
    eraseConfig: () => undefined,
    sql: {
      sqlRead: async () => {
        throw new Error('Unexpected SQL read');
      },
      sqlWrite: async () => {
        throw new Error('Unexpected SQL write');
      },
      pauseWriteAccess: () => undefined,
      resumeWriteAccess: () => undefined,
      removeDB: async () => undefined,
    },
  });
}

describe('AccountStorageIpc', () => {
  it('only dispatches to a committed generation and discards a reply after reload', async () => {
    const app = createWindow();
    const storage = createStorage('alpha');
    const router = new AccountStorageIpc(
      () => app.window,
      () => DOCUMENT_URL
    );
    await router.bindWindow(app.window, storage);
    const read = router.handle(bound =>
      bound.run(({ configDir }) => configDir)
    );
    await assert.isRejected(read(app.event()), 'No account storage');

    app.commit('document-1');
    const first = app.event();
    assert.strictEqual(await read(first), 'alpha');
    const accepted = explodePromise<void>();
    const release = explodePromise<void>();
    const delayedRead = router.handle(bound =>
      bound.run(async () => {
        accepted.resolve();
        await release.promise;
        return 'stale data';
      })
    );
    const stale = assert.isRejected(delayedRead(first));
    await accepted.promise;
    app.commit('document-2');
    const newReply = read(app.event());
    await assert.isRejected(read(first), 'Main window IPC sender required');
    release.resolve();
    await stale;
    assert.strictEqual(await newReply, 'alpha');

    app.contents.emit('render-process-gone');
    await assert.isRejected(read(app.event()), 'No account storage');
  });

  it('dispatches the new window to its own root while retirement drains the old root', async () => {
    const first = createWindow();
    const second = createWindow();
    let active = first.window;
    const router = new AccountStorageIpc(
      () => active,
      () => DOCUMENT_URL
    );
    const alpha = createStorage('alpha');
    const beta = createStorage('beta');
    await router.bindWindow(first.window, alpha);
    first.commit('alpha-document');
    const detached = explodePromise<void>();
    const cleanup = router.handle(bound =>
      bound.run((_storage, track) => track(detached.promise))
    );
    await cleanup(first.event());

    active = second.window;
    const retired = router.bindWindow(second.window, beta);
    second.commit('beta-document');
    const read = router.handle(bound =>
      bound.run(({ configDir }) => configDir)
    );
    assert.strictEqual(await read(second.event()), 'beta');
    await assert.isRejected(
      read(first.event()),
      'Main window IPC sender required'
    );

    let closed = false;
    const closing = (async () => {
      await router.revokeAndDrain();
      closed = true;
    })();
    const concurrentClose = router.revokeAndDrain();
    await assert.isRejected(read(second.event()), 'No account storage');
    assert.isFalse(closed);
    detached.resolve();
    await Promise.all([retired, closing, concurrentClose]);
    assert.isTrue(closed);
  });

  it('refuses late binding and waits for every retirement before reporting an error', async () => {
    const first = createWindow();
    const second = createWindow();
    let active = first.window;
    const router = new AccountStorageIpc(
      () => active,
      () => DOCUMENT_URL
    );
    const alpha = createStorage('alpha');
    const beta = createStorage('beta');
    const finishAlpha = explodePromise<void>();
    alpha.revokeAndDrain = () => finishAlpha.promise;
    beta.revokeAndDrain = async () => {
      throw new Error('beta drain failed');
    };
    await router.bindWindow(first.window, alpha);
    active = second.window;
    const retired = router.bindWindow(second.window, beta);

    const shutdown = router.revokeAndDrain();
    const failure = assert.isRejected(shutdown, 'beta drain failed');
    assert.strictEqual(router.revokeAndDrain(), shutdown);
    assert.throws(
      () => router.bindWindow(createWindow().window, createStorage('late')),
      'Account storage IPC has been revoked'
    );
    const pending = Symbol('pending');
    await setImmediate();
    assert.strictEqual(
      await Promise.race([shutdown, Promise.resolve(pending)]),
      pending
    );

    finishAlpha.resolve();
    await Promise.all([retired, failure]);
  });
});
