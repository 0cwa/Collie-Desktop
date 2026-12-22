// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import assert from 'node:assert/strict';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from 'playwright/test';

import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { clickOnConversation } from '../helpers.node.ts';
import { FakeBus } from '../../test-helpers/fakeBus.node.ts';
import { wrapKey } from '../../passphraseLock/keyWrap.node.ts';

const PHRASE = 'synthetic sample passphrase';

// Turning the lock on needs a system keychain, which test machines don't have.
// Electron then saves the key with this fixed password.
function readTestKey(config: Record<string, unknown>): string {
  if (typeof config.key === 'string') {
    return config.key;
  }
  assert(typeof config.encryptedKey === 'string');
  const encrypted = Buffer.from(config.encryptedKey, 'hex');
  assert.equal(encrypted.subarray(0, 3).toString(), 'v10');
  const decipher = createDecipheriv(
    'aes-128-cbc',
    pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1'),
    Buffer.alloc(16, ' ')
  );
  return Buffer.concat([
    decipher.update(encrypted.subarray(3)),
    decipher.final(),
  ]).toString();
}

async function turnOnLock(userDataPath: string): Promise<void> {
  const configPath = join(userDataPath, 'config.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as Record<
    string,
    unknown
  >;
  const key = readTestKey(config);
  writeFileSync(
    configPath,
    JSON.stringify({
      ...config,
      key: undefined,
      encryptedKey: undefined,
      safeStorageBackend: undefined,
      passphraseLock: { version: 1, ...(await wrapKey(key, PHRASE)) },
      passphraseLockWhileRunning: {
        mode: 'cover',
        idleMinutes: 0,
        withComputer: true,
      },
    })
  );
}

async function submit(window: Page, phrase: string): Promise<void> {
  await window.getByRole('textbox', { name: 'Passphrase' }).fill(phrase);
  await window.getByRole('button', { name: 'Unlock' }).click();
}

describe('settings > privacy > lock while running', function (this: Mocha.Suite) {
  this.timeout(180_000);

  let bootstrap: Bootstrap;
  let app: App | undefined;
  let fprintd: FakeBus;
  const previousAddress = process.env.DBUS_SYSTEM_BUS_ADDRESS;

  beforeEach(async () => {
    const busPath = join(
      await mkdtemp(join(tmpdir(), 'collie-fprintd-')),
      'bus'
    );
    fprintd = await FakeBus.listen(busPath);
    process.env.DBUS_SYSTEM_BUS_ADDRESS = `unix:path=${busPath}`;
    bootstrap = new Bootstrap();
    await bootstrap.init();
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    if (previousAddress === undefined) {
      delete process.env.DBUS_SYSTEM_BUS_ADDRESS;
    } else {
      process.env.DBUS_SYSTEM_BUS_ADDRESS = previousAddress;
    }
    if (!bootstrap) {
      return;
    }
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    app = undefined;
    await bootstrap.teardown();
    // Electron quits when the system bus goes away.
    fprintd.close();
  });

  it('hides a running app until the passphrase, or closes it', async () => {
    assert(app);
    await app.waitUntilLoaded();
    const userDataPath = await app.getUserDataPath();
    await app.close();
    await turnOnLock(userDataPath);

    const lockedApp = await bootstrap.startApp();
    app = lockedApp;
    const mainWindowPromise = lockedApp.waitForWindow();
    await submit(await lockedApp.getWindow(), PHRASE);
    const window = await mainWindowPromise;
    await lockedApp.waitUntilLoaded();

    const areMainWindowsVisible = () =>
      lockedApp.executeInMain(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .filter(item => item.webContents.getURL().includes('background.html'))
          .map(item => item.isVisible())
      );
    await expect.poll(areMainWindowsVisible).toEqual([true]);

    await window.getByTestId('NavTabsItem--Settings').click();
    await window.getByRole('button', { name: 'Collie', exact: true }).click();
    const lockWindowPromise = lockedApp.waitForWindow();
    await window.getByRole('button', { name: 'Lock now' }).click();
    const lockWindow = await lockWindowPromise;
    await lockWindow.getByRole('heading', { name: 'Unlock Collie' }).waitFor();
    await expect.poll(areMainWindowsVisible).toEqual([false]);

    // Nothing else may show the chats.
    await lockedApp.executeInMain(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().forEach(item => item.show());
    });
    await expect.poll(areMainWindowsVisible).toEqual([false]);
    await expect(window.locator('html')).toHaveCSS('opacity', '0');
    await submit(lockWindow, 'wrong synthetic phrase');
    await expect(lockWindow.locator('#status')).toContainText('did not unlock');
    assert.deepEqual(await areMainWindowsVisible(), [false]);

    // Messages still arrive.
    const [friend] = bootstrap.contacts;
    assert(friend, 'expected a linked mock contact');
    const timestamp = bootstrap.getTimestamp();
    const text = 'arrived behind the lock';
    await friend.sendText(bootstrap.desktop, text, { timestamp });
    await expect
      .poll(async () => {
        const messages = await lockedApp.getMessagesInDBBySentAt(timestamp);
        return messages.map(message => message.body);
      })
      .toEqual([text]);

    const lockWindowClosed = lockWindow.waitForEvent('close');
    await submit(lockWindow, PHRASE);
    await lockWindowClosed;
    await expect.poll(areMainWindowsVisible).toEqual([true]);
    await window.getByTestId('NavTabsItem--Chats').click();
    await clickOnConversation(window, friend);
    await expect(
      window
        .locator('.Inbox__conversation-stack')
        .getByText(text, { exact: true })
    ).toBeVisible();

    await window.getByTestId('NavTabsItem--Settings').click();
    await window.getByRole('button', { name: 'Collie', exact: true }).click();
    if (process.platform === 'linux') {
      const fingerprintSwitch = window.getByRole('switch', {
        name: 'Unlock with a fingerprint',
      });
      await fingerprintSwitch.click();
      const dialog = window.getByRole('dialog');
      await dialog.getByRole('textbox').fill(PHRASE);
      await dialog.getByRole('button', { name: 'Turn on' }).click();
      await expect(fingerprintSwitch).toBeChecked();

      const nextLockWindow = lockedApp.waitForWindow();
      await window.getByRole('button', { name: 'Lock now' }).click();
      const fingerWindow = await nextLockWindow;
      await expect(fingerWindow.getByText('Or touch the')).toBeVisible();
      assert(fprintd.touch('verify-no-match'));
      await expect(fingerWindow.getByText('didn’t match')).toBeVisible();
      assert.deepEqual(await areMainWindowsVisible(), [false]);
      await expect.poll(() => fprintd.isVerifying()).toBe(true);
      assert(fprintd.touch('verify-match'));
      await expect.poll(areMainWindowsVisible).toEqual([true]);
      assert(!fprintd.isVerifying());
    }

    await window.getByRole('combobox', { name: 'When Collie locks' }).click();
    await window.getByRole('option', { name: 'Close chats' }).click();
    await expect(window.getByText('forgets the key')).toBeVisible();
    // The test starts the next instance itself, so this does nothing.
    await lockedApp.executeInMain(({ app: electronApp }) => {
      Object.assign(electronApp, { relaunch: Boolean });
    });
    const closed = once(lockedApp, 'close');
    await window.getByRole('button', { name: 'Lock now' }).click();
    await closed;

    app = await bootstrap.startApp();
    const startWindow = await app.getWindow();
    await startWindow.getByRole('heading', { name: 'Unlock Collie' }).waitFor();
    const nextMainWindow = app.waitForWindow();
    await submit(startWindow, PHRASE);
    await (await nextMainWindow).waitForLoadState('load');
    await app.waitUntilLoaded();
  });
});
