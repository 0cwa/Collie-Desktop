// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { watchScreenLock } from '../../passphraseLock/screenLock.node.ts';
import { FakeBus, OWNER } from '../../test-helpers/fakeBus.node.ts';

describe('screenLock', () => {
  let directory: string | undefined;
  let bus: FakeBus | undefined;
  const previousAddress = process.env.DBUS_SESSION_BUS_ADDRESS;

  before(function (this: Mocha.Context) {
    if (process.platform !== 'linux') {
      this.skip();
    }
  });

  afterEach(async () => {
    if (previousAddress === undefined) {
      delete process.env.DBUS_SESSION_BUS_ADDRESS;
    } else {
      process.env.DBUS_SESSION_BUS_ADDRESS = previousAddress;
    }
    bus?.close();
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('believes only the portal, also after it restarts', async () => {
    directory = await mkdtemp(join(tmpdir(), 'portal-'));
    const path = join(directory, 'bus');
    const fakeBus = await FakeBus.listen(path);
    bus = fakeBus;
    process.env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${path}`;

    const events: Array<string> = [];
    await watchScreenLock({
      onReady: isReady => events.push(`ready ${isReady}`),
      onChange: isLocked => events.push(`locked ${isLocked}`),
    });
    const setLocked = (isLocked: boolean, sender: string) =>
      fakeBus.emit('oa{sv}', {
        interface: 'org.freedesktop.portal.Inhibit',
        member: 'StateChanged',
        sender,
        body: ['/session', [['screensaver-active', ['b', isLocked]]]],
      });
    const setOwner = (owner: string, sender: string) =>
      fakeBus.emit('sss', {
        member: 'NameOwnerChanged',
        sender,
        body: ['org.freedesktop.portal.Desktop', '', owner],
      });

    setLocked(true, ':1.66');
    setOwner(':1.66', ':1.66');
    // The right sender, but not what the portal promises.
    fakeBus.emit('su', {
      interface: 'org.freedesktop.portal.Inhibit',
      member: 'StateChanged',
      sender: OWNER,
      body: ['/session', 5],
    });
    setLocked(true, OWNER);
    setOwner('', 'org.freedesktop.DBus');
    setOwner(OWNER, 'org.freedesktop.DBus');
    while (fakeBus.calls.filter(call => call === 'CreateMonitor').length < 2) {
      // oxlint-disable-next-line no-await-in-loop
      await sleep(5);
    }
    setLocked(true, OWNER);
    while (events.filter(event => event === 'locked true').length < 2) {
      // oxlint-disable-next-line no-await-in-loop
      await sleep(5);
    }
    assert.deepEqual(events, [
      'ready true',
      'locked true',
      'ready false',
      'locked false',
      'ready false',
      'ready true',
      'locked true',
    ]);
  });
});
