// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import {
  EMPTY_DATA_MESSAGE,
  Proto,
  type PrimaryDevice,
} from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';
import { spy } from 'sinon';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  getMessageInTimelineByTimestamp,
} from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { SettingsPage } from '../../types/Nav.std.ts';
import { MINUTE, SECOND } from '../../util/durations/index.std.ts';
import { sleep } from '../../util/sleep.std.ts';

const BODY = 'Synthetic starred message';

async function getSyntheticWindow(app: App): Promise<Page> {
  const userData = await app.getUserDataPath();
  const fromTemp = relative(await realpath(tmpdir()), await realpath(userData));
  assert.ok(
    fromTemp &&
      !isAbsolute(fromTemp) &&
      fromTemp !== '..' &&
      !fromTemp.startsWith(`..${sep}`),
    'The linked app must use a disposable profile'
  );
  return app.getWindow();
}

async function openChat(page: Page, contact: PrimaryDevice): Promise<void> {
  await page.getByTestId('NavTabsItem--Chats').click();
  await clickOnConversation(page, contact);
}

function getStarredPanel(page: Page) {
  return page.getByRole('region', { name: 'Starred messages', exact: true });
}

async function openGlobalStars(page: Page): Promise<void> {
  // Wait for the main UI and Redux store to finish mounting (especially after restart).
  await page.getByTestId('NavTabsItem--Settings').waitFor();
  // Starred messages left the Settings list; open its kept route directly
  // until the chat-list entry point lands.
  await page.evaluate(settingsPage => {
    const { SignalCI } = globalThis.window;
    if (!SignalCI) {
      throw new Error('Expected the synthetic app to expose SignalCI');
    }
    SignalCI.openSettingsLocation({ page: settingsPage });
  }, SettingsPage.StarredMessages as const);
}

async function chooseMessageAction(
  page: Page,
  timestamp: number,
  action: string
): Promise<void> {
  await getMessageInTimelineByTimestamp(page, timestamp)
    .getByRole('button', { name: 'More actions', exact: true })
    .click();
  const items = page.getByRole('menuitem');
  await expect(items.first()).toBeVisible();
  const actionItem = page.getByRole('menuitem', { name: action, exact: true });
  await expect(
    actionItem,
    (await items.allTextContents()).join(', ')
  ).toBeVisible();
  await actionItem.click();
}

async function assertNoMessageDeliveries(
  server: Bootstrap['server'],
  action: () => Promise<void>
): Promise<void> {
  const deliveries = spy(server, 'handlePreparedMultiDeviceMessage');
  try {
    await action();
    // Let an accidentally enqueued outbound message or receipt reach the mock.
    await sleep(SECOND);
    assert.equal(
      deliveries.callCount,
      0,
      'Stars actions must produce no deliveries'
    );
  } finally {
    deliveries.restore();
  }
}

describe('private starred messages', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    try {
      await app?.close();
    } finally {
      await bootstrap.teardown();
    }
  });

  it('stars privately, keeps the original after restart, and forgets deleted originals', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    let page = await getSyntheticWindow(app);
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected a mock contact');

    const timestamp = bootstrap.getTimestamp();
    await friend.sendText(bootstrap.desktop, BODY, { timestamp });
    await openChat(page, friend);
    await expect(
      getMessageInTimelineByTimestamp(page, timestamp)
    ).toBeVisible();
    const { receiptMessage } = await friend.waitForReceipt();
    assert.equal(receiptMessage.type, Proto.ReceiptMessage.Type.READ);
    assert.deepEqual(receiptMessage.timestamp, [BigInt(timestamp)]);

    // Let the normal read sync finish before counting actual mock deliveries.
    await sleep(SECOND);
    await assertNoMessageDeliveries(bootstrap.server, async () => {
      await chooseMessageAction(page, timestamp, 'Star message');
      await chooseMessageAction(
        page,
        timestamp,
        'View starred messages in this chat'
      );
      await expect(
        getStarredPanel(page).getByText(BODY, { exact: true })
      ).toBeVisible();
      await openGlobalStars(page);
      await expect(
        getStarredPanel(page).getByText(BODY, { exact: true })
      ).toBeVisible();
    });

    await app.close();
    app = undefined;
    app = await bootstrap.startApp();
    page = await getSyntheticWindow(app);
    await openGlobalStars(page);
    await expect(
      getStarredPanel(page).getByText(BODY, { exact: true })
    ).toBeVisible();
    await getStarredPanel(page)
      .getByRole('button', { name: 'Jump to message' })
      .click();
    await expect(
      getMessageInTimelineByTimestamp(page, timestamp)
    ).toBeVisible();

    await assertNoMessageDeliveries(bootstrap.server, async () => {
      await chooseMessageAction(page, timestamp, 'Unstar message');
      await openGlobalStars(page);
      await expect(
        getStarredPanel(page).getByText('No starred messages', { exact: true })
      ).toBeVisible();
    });

    await openChat(page, friend);
    await chooseMessageAction(page, timestamp, 'Star message');
    await chooseMessageAction(page, timestamp, 'Delete');
    await page
      .getByRole('button', { name: 'Delete for me', exact: true })
      .click();
    await expect(getMessageInTimelineByTimestamp(page, timestamp)).toBeHidden();
    await openGlobalStars(page);
    await expect(
      getStarredPanel(page).getByText('No starred messages', { exact: true })
    ).toBeVisible();
  });

  it('hides a remotely deleted original while app-wide Stars stays open', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    let page = await getSyntheticWindow(app);
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected a mock contact');

    const timestamp = bootstrap.getTimestamp();
    await friend.sendText(bootstrap.desktop, BODY, { timestamp });
    await openChat(page, friend);
    await chooseMessageAction(page, timestamp, 'Star message');
    await openGlobalStars(page);
    await expect(
      getStarredPanel(page).getByText(BODY, { exact: true })
    ).toBeVisible();

    await app.close();
    app = undefined;
    app = await bootstrap.startApp();
    page = await getSyntheticWindow(app);
    await openGlobalStars(page);
    const panel = getStarredPanel(page);
    await expect(panel.getByText(BODY, { exact: true })).toBeVisible();
    await expect(getMessageInTimelineByTimestamp(page, timestamp)).toHaveCount(
      0
    );

    const deletedAt = bootstrap.getTimestamp();
    await friend.sendRaw(
      bootstrap.desktop,
      {
        content: {
          dataMessage: {
            ...EMPTY_DATA_MESSAGE,
            timestamp: BigInt(deletedAt),
            delete: { targetSentTimestamp: BigInt(timestamp) },
          },
        },
        pniSignatureMessage: null,
        senderKeyDistributionMessage: null,
      },
      { timestamp: deletedAt }
    );
    await expect(panel.getByText(BODY, { exact: true })).toHaveCount(0);
    await expect(
      panel.getByText('No starred messages', { exact: true })
    ).toBeVisible();
  });
});
