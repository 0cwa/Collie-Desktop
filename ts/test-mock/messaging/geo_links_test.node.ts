// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrimaryDevice } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import { clickOnConversation } from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

const GEO_URI = 'GEO:-33.86,151.21?z=12';
const THEMES = [
  { name: 'light', setting: 'light', pureBlack: false },
  { name: 'dark', setting: 'dark', pureBlack: false },
  { name: 'pure-black', setting: 'dark', pureBlack: true },
] as const;
const { COLLIE_SCREENSHOT_DIR } = process.env;

async function setTheme(
  app: App,
  page: Page,
  theme: (typeof THEMES)[number]
): Promise<void> {
  await app.executeInPreload(`(async () => {
    await window.Events.setThemeSetting(${JSON.stringify(theme.setting)});
    await window.Events.setPureBlack(${JSON.stringify(theme.pureBlack)});
    window.reduxActions.user.userChanged({ theme: ${JSON.stringify(theme.setting)} });
    document.body.classList.toggle('pure-black', ${JSON.stringify(theme.pureBlack)});
  })()`);
  await expect(page.locator('body')).toHaveClass(
    theme.setting === 'light' ? /light-theme/ : /dark-theme/
  );
}

async function capture(page: Page, name: string): Promise<void> {
  if (!COLLIE_SCREENSHOT_DIR) {
    return;
  }
  await mkdir(COLLIE_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    animations: 'disabled',
    caret: 'hide',
    path: join(COLLIE_SCREENSHOT_DIR, `${name}.png`),
  });
}

describe('geo links', function (this: Mocha.Suite) {
  this.timeout(5 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;
  let friend: PrimaryDevice;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
    const [contact] = bootstrap.contacts;
    strictAssert(contact, 'Expected one linked contact');
    friend = contact;
    app = await bootstrap.link();
    await app.executeInPreload(`(() => {
      window.__geoHandoffCalls = [];
      document.body.dataset.geoHandoffUris = '[]';
      window.IPC.openGeoLink = async uri => {
        window.__geoHandoffCalls.push(uri);
        document.body.dataset.geoHandoffUris = JSON.stringify(window.__geoHandoffCalls);
        return true;
      };
    })()`);
    await friend.sendText(bootstrap.desktop, 'Synthetic geo link setup', {
      timestamp: bootstrap.getTimestamp(),
    });
    await friend.sendText(bootstrap.desktop, GEO_URI, {
      timestamp: bootstrap.getTimestamp(),
    });
  });

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    try {
      await app?.close();
    } finally {
      await bootstrap.teardown();
    }
  });

  async function openGeoMessage(): Promise<{
    page: Page;
    link: ReturnType<Page['getByRole']>;
  }> {
    strictAssert(app, 'Expected a linked synthetic app');
    const page = await app.getWindow();
    await clickOnConversation(page, friend);
    const link = page.getByRole('link', { name: GEO_URI, exact: true });
    await expect(link).toBeVisible();
    return { page, link };
  }

  it('does not open on render and hands off exactly once on keyboard activation', async () => {
    const { link, page } = await openGeoMessage();
    strictAssert(app, 'Expected a linked synthetic app');
    expect(
      JSON.parse(
        (await page.locator('body').getAttribute('data-geo-handoff-uris')) ??
          '[]'
      )
    ).toEqual([]);

    await link.focus();
    await link.press('Enter');
    await expect
      .poll(() =>
        page
          .locator('body')
          .getAttribute('data-geo-handoff-uris')
          .then(value => JSON.parse(value ?? '[]').length)
      )
      .toBe(1);
    expect(
      JSON.parse(
        (await page.locator('body').getAttribute('data-geo-handoff-uris')) ??
          '[]'
      )
    ).toEqual([GEO_URI]);
  });

  it('offers a local copy action when the OS has no handler', async () => {
    const { link, page } = await openGeoMessage();
    strictAssert(app, 'Expected a linked synthetic app');
    await app.executeInPreload(`(() => {
      window.IPC.openGeoLink = async () => false;
    })()`);

    await link.click();
    const dialog = page.getByRole('alertdialog', {
      name: 'Couldn’t open this location',
    });
    await expect(dialog).toBeVisible();

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop
      await setTheme(app, page, theme);
      // oxlint-disable-next-line no-await-in-loop
      await capture(page, `geo-link-refusal-${theme.name}`);
    }

    await expect(
      dialog.getByRole('button', { name: 'Copy link' })
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Copy link' }).click();
    await expect(dialog).toBeHidden();
  });
});
