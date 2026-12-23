// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as sinon from 'sinon';

import { stubNewSandbox } from '../../test-helpers/stubNewSandbox.node.ts';
import { getReadableFile } from '../../util/getReadableFile.preload.ts';

describe('getReadableFile', () => {
  // Reading this one stands for a read that fails.
  const picked = new File([], 'photo.png', { type: 'image/png' });
  let sandbox: sinon.SinonSandbox;
  let directory: string;
  let getPathForFile: sinon.SinonStub;
  let restorePath: (() => void) | undefined;

  beforeEach(async function (this: Mocha.Context) {
    if (process.platform !== 'linux') {
      this.skip();
    }
    sandbox = sinon.createSandbox();
    directory = await mkdtemp(
      path.join(window.SignalContext.config.tempPath, 'collie-lost-access-')
    );
    getPathForFile = sandbox
      .stub(window.IPC, 'getPathForFile')
      .returns(path.join(directory, 'photo.png'));
    restorePath = await stubNewSandbox(sandbox, directory);
  });

  afterEach(async () => {
    restorePath?.();
    restorePath = undefined;
    sandbox?.restore();
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reads the file in a new sandbox', async () => {
    const bytes = new Uint8Array(9 * 1024 * 1024 + 7).map(
      (_, index) => index % 251
    );
    await writeFile(path.join(directory, 'photo.png'), bytes);
    const file = await getReadableFile(picked);
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
    assert.strictEqual(file.name, 'photo.png');
    assert.strictEqual(file.type, 'image/png');
  });

  it('stops just above the size limit', async () => {
    await writeFile(path.join(directory, 'photo.png'), new Uint8Array(5000));
    assert.strictEqual((await getReadableFile(picked, 5000)).size, 5000);
    assert.strictEqual((await getReadableFile(picked, 1000)).size, 1001);
  });

  it('does not return part of a file', async () => {
    await writeFile(
      path.join(directory, 'bin', 'flatpak-spawn'),
      '#!/bin/sh\necho partial\nexit 64\n'
    );
    assert.strictEqual(await getReadableFile(picked), picked);
  });

  it('returns the same file when the new sandbox does not start', async () => {
    await rm(path.join(directory, 'bin', 'flatpak-spawn'));
    assert.strictEqual(await getReadableFile(picked), picked);
  });

  it('does not start a sandbox for a file that is not on the disk', async () => {
    getPathForFile.returns('');
    assert.strictEqual(await getReadableFile(picked), picked);
    sinon.assert.notCalled(fs.promises.lstat as sinon.SinonStub);
  });
});
