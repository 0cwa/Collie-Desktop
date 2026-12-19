// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';
import { Bootstrap, type App } from '../bootstrap.node.ts';

const THEMES = [
  { name: 'light', setting: 'light', pureBlack: false },
  { name: 'dark', setting: 'dark', pureBlack: false },
  { name: 'pure-black', setting: 'dark', pureBlack: true },
] as const;
const SIZES = [
  { name: 'desktop', width: 1200, height: 800 },
  { name: '390x844', width: 390, height: 844 },
] as const;

async function capture(page: Page, name: string): Promise<void> {
  const directory = process.env.COLLIE_SCREENSHOT_DIR;
  if (!directory) {
    return;
  }
  await fs.mkdir(directory, { recursive: true });
  await page.screenshot({
    animations: 'disabled',
    caret: 'hide',
    path: path.join(directory, `${name}.png`),
  });
}

describe('Desktop release history', function (this: Mocha.Suite) {
  this.timeout(5 * 60 * 1000);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('opens bundled notes offline and fits Light, Dark and Pure Black layouts', async () => {
    bootstrap = new Bootstrap({ contactCount: 0 });
    await bootstrap.init();
    app = await bootstrap.link();
    const page = await app.getWindow();

    const whatsNewButton = page.getByRole('button', {
      name: "what's new",
    });
    await expect(whatsNewButton).toBeVisible();
    await whatsNewButton.click();
    const dialog = page.getByRole('dialog', {
      name: 'Desktop release history',
    });
    await expect(dialog).toContainText(
      'This is a development build. Its release notes are not published yet.'
    );
    await expect(dialog).toContainText('2026');
    await dialog.getByRole('button', { name: /8\.40\.0-alpha\.3/ }).click();
    await expect(dialog).toContainText('chat history scrollbar click area');
    await expect(
      dialog.getByRole('link', { name: 'Desktop pull request 127' })
    ).toHaveAttribute(
      'href',
      'https://github.com/0cwa/Collie-Desktop/pull/127'
    );
    await expect(dialog).toContainText('8.40.0-alpha.2');

    const alphaTwoButton = dialog.getByRole('button', {
      name: /8\.40\.0-alpha\.2/,
    });
    await alphaTwoButton.click();
    await expect(dialog).toContainText('signed Flatpak releases automatically');
    await expect(
      dialog.getByRole('link', { name: 'Desktop pull request 125' })
    ).toHaveAttribute(
      'href',
      'https://github.com/0cwa/Collie-Desktop/pull/125'
    );

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- Set each theme before its screenshots.
      await app.executeInPreload(`(async () => {
        await window.Events.setThemeSetting(${JSON.stringify(theme.setting)});
        await window.Events.setPureBlack(${JSON.stringify(theme.pureBlack)});
        window.reduxActions.user.userChanged({ theme: ${JSON.stringify(theme.setting)} });
        document.body.classList.toggle('pure-black', ${JSON.stringify(theme.pureBlack)});
      })()`);
      for (const size of SIZES) {
        // oxlint-disable-next-line no-await-in-loop -- Capture viewport states in sequence.
        await page.setViewportSize(size);
        // oxlint-disable-next-line no-await-in-loop -- Wait for the viewport before capture.
        await expect(dialog).toBeVisible();
        // oxlint-disable-next-line no-await-in-loop -- Read the rendered viewport dimensions.
        const bounds = await dialog.boundingBox();
        expect(bounds).not.toBeNull();
        if (bounds) {
          expect(bounds.x).toBeGreaterThanOrEqual(0);
          expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width);
        }
        // oxlint-disable-next-line no-await-in-loop -- Check each viewport before capture.
        const dialogOverflow = await dialog.evaluate(
          element => element.scrollWidth - element.clientWidth
        );
        expect(dialogOverflow).toBeLessThanOrEqual(0);
        // oxlint-disable-next-line no-await-in-loop -- Capture each state before changing it.
        await capture(page, `release-history-${theme.name}-${size.name}`);
      }
    }

    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await expect(whatsNewButton).toBeFocused();
    await app.executeInPreload('window.Events.showReleaseNotes()');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
  });
});
