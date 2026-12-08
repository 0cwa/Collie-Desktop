// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from 'playwright/test';

import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { clickOnConversation } from '../helpers.node.ts';

type ConfigType = Record<string, unknown> & {
  passphraseLock?: { previous?: unknown };
};

const ORIGINAL_PHRASE = 'synthetic sample passphrase';
const NEXT_PHRASE = 'synthetic replacement passphrase';

function readConfig(userDataPath: string): ConfigType {
  return JSON.parse(
    readFileSync(join(userDataPath, 'config.json'), 'utf8')
  ) as ConfigType;
}

async function openSettings(window: Page) {
  await window.getByTestId('NavTabsItem--Settings').click();
  await window.getByRole('heading', { name: 'Settings' }).waitFor();
  await window.getByRole('button', { name: 'Collie', exact: true }).click();
  return window
    .getByRole('listitem')
    .filter({ hasText: 'Database passphrase' });
}

async function enterNewPhrase(window: Page, phrase: string): Promise<void> {
  const dialog = window.getByRole('dialog');
  await dialog
    .getByRole('textbox', { name: 'New passphrase', exact: true })
    .fill(phrase);
  await dialog
    .getByRole('textbox', { name: 'Confirm new passphrase', exact: true })
    .fill(phrase);
}

async function submitUnlock(window: Page, phrase: string): Promise<void> {
  await window.getByLabel('Passphrase').fill(phrase);
  await window.getByRole('button', { name: 'Unlock' }).click();
}

async function expectRejected(
  lockedWindow: Page,
  phrase: string,
  userDataPath: string,
  databasePath: string
): Promise<void> {
  const configBefore = readConfig(userDataPath);
  const bytesBefore = readFileSync(databasePath);
  const { ino, mtimeMs } = statSync(databasePath);
  await submitUnlock(lockedWindow, phrase);
  await expect(lockedWindow.getByRole('status')).toContainText(
    'did not unlock'
  );
  assert.deepEqual(readConfig(userDataPath), configBefore);
  assert.deepEqual(readFileSync(databasePath), bytesBefore);
  assert.equal(statSync(databasePath).ino, ino);
  assert.equal(statSync(databasePath).mtimeMs, mtimeMs);
}

async function unlock(
  app: App,
  lockedWindow: Page,
  phrase: string
): Promise<Page> {
  const mainWindowPromise = app.waitForWindow();
  await submitUnlock(lockedWindow, phrase);
  const window = await mainWindowPromise;
  await window.waitForLoadState('load');
  return window;
}

describe('settings > privacy > database passphrase lock', function (this: Mocha.Suite) {
  this.timeout(180_000);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap();
    await bootstrap.init();
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    app = undefined;
    await bootstrap.teardown();
  });

  it('enables, recovers, changes and disables the lock on the same linked database', async () => {
    assert(app);
    const firstApp = app;
    await firstApp.waitUntilLoaded();
    const window = await firstApp.getWindow();
    const [friend] = bootstrap.contacts;
    assert(friend, 'expected a linked mock contact');

    const sentinel = 'synthetic passphrase lock linked message';
    const timestamp = bootstrap.getTimestamp();
    await friend.sendText(bootstrap.desktop, sentinel, { timestamp });
    const checkMessage = async (target: App, targetWindow: Page) => {
      await targetWindow.getByTestId('NavTabsItem--Chats').click();
      await clickOnConversation(targetWindow, friend);
      await expect(
        targetWindow
          .locator('.Inbox__conversation-stack')
          .getByText(sentinel, { exact: true })
      ).toBeVisible();
      const [message] = await target.getMessagesInDBBySentAt(timestamp);
      assert.equal(message?.body, sentinel);
    };
    await checkMessage(firstApp, window);

    const userDataPath = await firstApp.getUserDataPath();
    const databasePath = join(userDataPath, 'sql', 'db.sqlite');
    const configPath = join(userDataPath, 'config.json');
    const { ino } = statSync(databasePath);
    const row = await openSettings(window);
    await row.getByRole('button', { name: 'Turn on' }).click();

    const dialog = window.getByRole('dialog');
    await enterNewPhrase(window, ORIGINAL_PHRASE);
    await dialog
      .getByLabel(
        'I understand this passphrase cannot be reset and may be the only way to access this local message history.'
      )
      .check();
    await dialog.getByRole('button', { name: 'Turn on' }).click();
    await dialog.waitFor({ state: 'detached' });
    await expect(
      row.getByRole('button', { name: 'Restart Collie' })
    ).toBeVisible();

    const pending = readConfig(userDataPath);
    assert(pending.passphraseLock?.previous);
    assert.equal(pending.key, undefined);
    assert.equal(pending.encryptedKey, undefined);
    assert.equal(pending.safeStorageBackend, undefined);

    await firstApp.close();
    const displacedPath = `${databasePath}.displaced`;
    renameSync(databasePath, displacedPath);
    try {
      app = await bootstrap.startApp();
      const missingDatabaseWindow = await app.getWindow();
      await submitUnlock(missingDatabaseWindow, ORIGINAL_PHRASE);
      await expect(missingDatabaseWindow.getByRole('status')).toContainText(
        'could not safely open the database'
      );
      assert.equal(existsSync(databasePath), false);
      assert.deepEqual(
        readConfig(userDataPath).passphraseLock,
        pending.passphraseLock
      );
      await Promise.all([once(app, 'close'), missingDatabaseWindow.close()]);
      app = undefined;
    } finally {
      renameSync(displacedPath, databasePath);
    }

    app = await bootstrap.startApp();
    let lockedWindow = await app.getWindow();
    await lockedWindow
      .getByRole('heading', { name: 'Unlock Collie' })
      .waitFor();
    await expectRejected(
      lockedWindow,
      'wrong synthetic phrase',
      userDataPath,
      databasePath
    );
    let unlockedWindow = await unlock(app, lockedWindow, ORIGINAL_PHRASE);
    await checkMessage(app, unlockedWindow);
    assert.equal(readConfig(userDataPath).passphraseLock?.previous, undefined);
    assert.equal(statSync(databasePath).ino, ino);

    await app.close();
    // Model an interruption after SQLCipher committed but before the recovery
    // wrap was retired. Use the actual pending bytes saved before that rekey.
    writeFileSync(
      configPath,
      JSON.stringify({
        ...readConfig(userDataPath),
        passphraseLock: pending.passphraseLock,
      })
    );
    app = await bootstrap.startApp();
    lockedWindow = await app.getWindow();
    unlockedWindow = await unlock(app, lockedWindow, ORIGINAL_PHRASE);
    await checkMessage(app, unlockedWindow);
    assert.equal(readConfig(userDataPath).passphraseLock?.previous, undefined);

    const changeRow = await openSettings(unlockedWindow);
    await changeRow.getByRole('button', { name: 'Change passphrase' }).click();
    const changeDialog = unlockedWindow.getByRole('dialog');
    await changeDialog.getByLabel('Current passphrase').fill(ORIGINAL_PHRASE);
    await enterNewPhrase(unlockedWindow, NEXT_PHRASE);
    await changeDialog.getByRole('button', { name: 'Save' }).click();
    await expect(
      changeRow.getByRole('button', { name: 'Restart Collie' })
    ).toBeVisible();
    assert(readConfig(userDataPath).passphraseLock?.previous);

    await app.close();
    app = await bootstrap.startApp();
    lockedWindow = await app.getWindow();
    await expectRejected(
      lockedWindow,
      ORIGINAL_PHRASE,
      userDataPath,
      databasePath
    );
    unlockedWindow = await unlock(app, lockedWindow, NEXT_PHRASE);
    await checkMessage(app, unlockedWindow);
    assert.equal(readConfig(userDataPath).passphraseLock?.previous, undefined);

    const disableRow = await openSettings(unlockedWindow);
    await disableRow.getByRole('button', { name: 'Turn off' }).click();
    const disableDialog = unlockedWindow.getByRole('dialog');
    const current = disableDialog.getByLabel('Current passphrase');
    await expect(current).toBeFocused();
    await expect(
      disableDialog.getByRole('button', { name: 'Turn off' })
    ).toHaveAttribute('aria-disabled', 'true');
    await current.fill(NEXT_PHRASE);
    // Enter submits the dialog form.
    await current.press('Enter');
    await disableDialog.waitFor({ state: 'detached' });

    const afterDisable = readConfig(userDataPath);
    assert.equal(afterDisable.passphraseLock, undefined);
    assert.equal(afterDisable.key, undefined);
    assert.equal(typeof afterDisable.encryptedKey, 'string');
    assert.equal(afterDisable.safeStorageBackend, 'kwallet6');
    assert.equal(statSync(databasePath).ino, ino);

    await app.close();
    app = await bootstrap.startApp();
    await app.waitUntilLoaded();
    await checkMessage(app, await app.getWindow());
  });
});
