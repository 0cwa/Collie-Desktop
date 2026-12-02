// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { EMPTY_DATA_MESSAGE } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import { clickOnConversation } from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

const FIRST = 'https://signal.org/first-shared-link';
const SECOND = 'https://signal.org/second-shared-link';
const EDITED = 'https://signal.org/edited-shared-link';

async function openLinks(page: Page): Promise<void> {
  const conversation = page.locator('.Inbox__conversation-stack');
  await conversation.getByRole('button', { name: 'More Info' }).click();
  await page.getByRole('menuitem', { name: 'Chat settings' }).click();
  await page
    .getByRole('button', { name: 'Media, links, and files', exact: true })
    .click();
  await page
    .locator('button')
    .filter({ hasText: /^Links$/ })
    .click();
}

describe('shared media links', function (this: Mocha.Suite) {
  this.timeout(2 * MINUTE);
  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    try {
      await bootstrap.maybeSaveLogs(this.currentTest, app);
    } finally {
      try {
        await app?.close();
      } finally {
        await bootstrap.teardown();
      }
    }
  });

  it('lists plain links, opens their source, and updates after an edit and a deletion', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected a mock contact');

    const userData = await realpath(await app.getUserDataPath());
    const fromTemp = relative(await realpath(tmpdir()), userData);
    assert.ok(
      fromTemp &&
        !isAbsolute(fromTemp) &&
        fromTemp !== '..' &&
        !fromTemp.startsWith(`..${sep}`),
      'The linked app must use a disposable profile'
    );

    const timestamp = bootstrap.getTimestamp();
    await friend.sendText(bootstrap.desktop, `Two links: ${FIRST} ${SECOND}`, {
      timestamp,
    });
    const source = await app.waitForMessage({
      timestamp,
      predicate: message => message.body?.includes(SECOND) === true,
    });
    assert.ok(!source.preview?.length);

    const page = await app.getWindow();
    await clickOnConversation(page, friend);
    await openLinks(page);
    await expect(
      page.getByRole('link', { name: FIRST, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: SECOND, exact: true })
    ).toBeVisible();
    const showSource = page.getByRole('button', {
      name: 'Show message in conversation',
    });
    await expect(showSource).toHaveCount(2);
    await showSource.first().click();
    await expect(
      page
        .locator('.module-message__container--targeted')
        .filter({ hasText: FIRST })
    ).toBeVisible();

    await openLinks(page);
    const editTimestamp = bootstrap.getTimestamp();
    await friend.sendRaw(
      bootstrap.desktop,
      {
        content: {
          editMessage: {
            targetSentTimestamp: BigInt(timestamp),
            dataMessage: {
              ...EMPTY_DATA_MESSAGE,
              timestamp: BigInt(editTimestamp),
              body: EDITED,
            },
          },
        },
        pniSignatureMessage: null,
        senderKeyDistributionMessage: null,
      },
      { timestamp: editTimestamp }
    );
    await expect(
      page.getByRole('link', { name: EDITED, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: FIRST, exact: true })
    ).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: SECOND, exact: true })
    ).toHaveCount(0);

    const deleteTimestamp = bootstrap.getTimestamp();
    await friend.sendRaw(
      bootstrap.desktop,
      {
        content: {
          dataMessage: {
            ...EMPTY_DATA_MESSAGE,
            timestamp: BigInt(deleteTimestamp),
            delete: { targetSentTimestamp: BigInt(timestamp) },
          },
        },
        pniSignatureMessage: null,
        senderKeyDistributionMessage: null,
      },
      { timestamp: deleteTimestamp }
    );
    await expect(
      page.getByRole('link', { name: EDITED, exact: true })
    ).toHaveCount(0);
  });
});
