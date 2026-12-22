// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  hasEnrolledFinger,
  waitForFinger,
} from '../../passphraseLock/fingerprint.node.ts';
import { FakeBus, OWNER } from '../../test-helpers/fakeBus.node.ts';

describe('fingerprint', () => {
  let directory: string;
  let fprintd: FakeBus;
  const previousAddress = process.env.DBUS_SYSTEM_BUS_ADDRESS;

  before(function (this: Mocha.Context) {
    if (process.platform !== 'linux') {
      this.skip();
    }
  });

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'fprintd-'));
    const path = join(directory, 'bus');
    fprintd = await FakeBus.listen(path);
    process.env.DBUS_SYSTEM_BUS_ADDRESS = `unix:path=${path}`;
  });

  afterEach(async () => {
    if (previousAddress === undefined) {
      delete process.env.DBUS_SYSTEM_BUS_ADDRESS;
    } else {
      process.env.DBUS_SYSTEM_BUS_ADDRESS = previousAddress;
    }
    fprintd?.close();
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  function wait() {
    const abort = new AbortController();
    const failures: Array<string> = [];
    const ready = Promise.withResolvers<void>();
    const result = waitForFinger({
      signal: abort.signal,
      onReady: ready.resolve,
      onFailure: failure => failures.push(failure),
    });
    return { abort, failures, ready: ready.promise, result };
  }

  async function touch(status: string): Promise<void> {
    while (!fprintd.touch(status)) {
      // oxlint-disable-next-line no-await-in-loop
      await sleep(5);
    }
  }

  it('finds an enrolled finger, or no fprintd', async () => {
    assert.isTrue(await hasEnrolledFinger());
    process.env.DBUS_SYSTEM_BUS_ADDRESS = `unix:path=${directory}/missing`;
    assert.isFalse(await hasEnrolledFinger());
  });

  it('keeps waiting after a wrong finger', async () => {
    const { failures, ready, result } = wait();
    await ready;
    await touch('verify-retry-scan');
    await touch('verify-too-fast');
    await touch('verify-remove-and-retry');
    await touch('verify-no-match');
    while (fprintd.calls.filter(call => call === 'VerifyStart').length < 2) {
      // oxlint-disable-next-line no-await-in-loop
      await sleep(5);
    }
    await touch('verify-match');
    assert.isTrue(await result);
    assert.deepEqual(failures, ['retry', 'retry', 'retry', 'no-match']);
  });

  it('ignores a match that another program sends', async () => {
    const { abort, ready, result } = wait();
    await ready;
    fprintd.touch('verify-match', ':1.66');
    const first = await Promise.race([result, sleep(100, 'waiting')]);
    assert.equal(first, 'waiting');
    abort.abort();
    assert.isFalse(await result);
  });

  it('gives up when the reader fails', async () => {
    const { ready, result } = wait();
    await ready;
    await touch('verify-disconnected');
    assert.isFalse(await result);
  });

  it('gives up when fprintd stops', async () => {
    const { ready, result } = wait();
    await ready;
    fprintd.emit('sss', {
      sender: 'org.freedesktop.DBus',
      member: 'NameOwnerChanged',
      body: ['net.reactivated.Fprint', OWNER, ''],
    });
    assert.isFalse(await result);
  });
});
