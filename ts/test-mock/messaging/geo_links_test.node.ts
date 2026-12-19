// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EMPTY_DATA_MESSAGE,
  Proto,
  type PrimaryDevice,
} from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  waitForEnabledComposer,
} from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

const GEO_URI = 'GEO:0,0?q=Treasure%20Island+Pier&z=12';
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
  let externalRequests: Array<string>;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
    const [contact] = bootstrap.contacts;
    strictAssert(contact, 'Expected one linked contact');
    friend = contact;
    app = await bootstrap.link();
    externalRequests = [];
    const page = await app.getWindow();
    page.on('request', request => {
      const { protocol, hostname } = new URL(request.url());
      if (
        ['http:', 'https:'].includes(protocol) &&
        !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
      ) {
        externalRequests.push(hostname);
      }
    });
    await app.executeInPreload(`(() => {
      const calls = [];
      document.body.dataset.geoHandoffUris = '[]';
      window.IPC.openGeoLink = async uri => {
        calls.push(uri);
        document.body.dataset.geoHandoffUris = JSON.stringify(calls);
        return document.body.dataset.geoRefusal !== 'true';
      };
    })()`);
    await friend.sendText(bootstrap.desktop, 'Synthetic geo link setup', {
      timestamp: bootstrap.getTimestamp(),
    });
  });

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    try {
      await app?.close();
      expect(externalRequests).toEqual([]);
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
    await friend.sendText(bootstrap.desktop, GEO_URI, {
      timestamp: bootstrap.getTimestamp(),
    });
    await clickOnConversation(page, friend);
    const link = page.getByRole('link', { name: GEO_URI, exact: true });
    await expect(link).toBeVisible();
    return { page, link };
  }

  async function expectCalls(
    page: Page,
    uris: ReadonlyArray<string>
  ): Promise<void> {
    await expect(page.locator('body')).toHaveAttribute(
      'data-geo-handoff-uris',
      JSON.stringify(uris)
    );
  }

  it('does not open on render and hands off exactly once on keyboard activation', async () => {
    const { link, page } = await openGeoMessage();
    await expectCalls(page, []);
    await link.press('Enter');
    await expectCalls(page, [GEO_URI]);
  });

  it('keeps the entire URI inactive until both spoilers are revealed', async () => {
    strictAssert(app, 'Expected a linked synthetic app');
    const page = await app.getWindow();
    const timestamp = bootstrap.getTimestamp();
    const web = 'https://example.org';
    const signal = 'https://signal.me/#p/+12025550123';
    await friend.sendRaw(
      bootstrap.desktop,
      {
        content: {
          dataMessage: {
            ...EMPTY_DATA_MESSAGE,
            timestamp: BigInt(timestamp),
            body: `${GEO_URI} ${web} ${signal}`,
            bodyRanges: [4, 6].map(start => ({
              start,
              length: 1,
              associatedValue: { style: Proto.BodyRange.Style.SPOILER },
            })),
          },
        },
        pniSignatureMessage: null,
        senderKeyDistributionMessage: null,
      },
      { timestamp }
    );
    await clickOnConversation(page, friend);
    const spoilers = page.locator(
      '[data-spoiler][role=button][aria-expanded=false]'
    );
    const links = page.locator('a[href^="geo:" i]');
    await expect(spoilers).toHaveCount(2);
    await capture(page, 'geo-link-hidden');
    await expect(page.getByRole('link', { name: web })).toHaveAttribute(
      'href',
      web
    );
    await expect(page.getByRole('link', { name: signal })).toHaveAttribute(
      'href',
      signal
    );
    await expect(links).toHaveCount(0);
    await expectCalls(page, []);
    await spoilers.first().click();
    await expect(spoilers).toHaveCount(1);
    await capture(page, 'geo-link-partial');
    await expect(links).toHaveCount(0);
    await expectCalls(page, []);
    await spoilers.first().press('Enter');
    await expect(spoilers).toHaveCount(0);
    await expect(links.first()).toHaveAttribute('href', GEO_URI);
    await capture(page, 'geo-link-revealed');
    await expectCalls(page, []);
    await links.first().click();
    await expectCalls(page, [GEO_URI]);
  });

  it('offers a local copy action when the OS has no handler', async () => {
    const { link, page } = await openGeoMessage();
    strictAssert(app, 'Expected a linked synthetic app');
    await app.executeInPreload(`document.body.dataset.geoRefusal = 'true'`);
    await expectCalls(page, []);
    await link.click();
    const dialog = page.getByRole('alertdialog', {
      name: 'Couldn’t open this location',
    });
    await expect(dialog).toBeVisible();
    await expectCalls(page, [GEO_URI]);

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop
      await setTheme(app, page, theme);
      // oxlint-disable-next-line no-await-in-loop
      await capture(page, `geo-link-refusal-${theme.name}`);
    }

    if (COLLIE_SCREENSHOT_DIR) {
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, 'geo-link-refusal-mobile');
    }

    await expect(
      dialog.getByRole('button', { name: 'Copy link' })
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Copy link' }).click();
    await expect(dialog).toBeHidden();
    const composer = await waitForEnabledComposer(page);
    await composer.press('ControlOrMeta+v');
    await expect.poll(() => composer.textContent()).toBe(GEO_URI);
    await expectCalls(page, [GEO_URI]);
  });
});
