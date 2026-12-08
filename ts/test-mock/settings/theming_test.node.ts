// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import fs from 'node:fs/promises';
import path from 'node:path';
import { StorageState } from '@signalapp/mock-server';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';
import { strictAssert } from '../../util/assert.std.ts';
import * as durations from '../../util/durations/index.std.ts';
import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { selectAxoOption, sendComposerMessage } from '../helpers.node.ts';

const DESKTOP = { name: 'desktop', width: 1200, height: 800 } as const;
const MOBILE = { name: 'mobile', width: 390, height: 844 } as const;
const VIEWPORTS = [DESKTOP, MOBILE] as const;

type ThemeCase = Readonly<{
  name: string;
  theme: 'Light' | 'Dark';
  pureBlack: boolean;
  expectedCanvasBg: string;
  expectedChromeBg: string;
}>;

const THEMES: ReadonlyArray<ThemeCase> = [
  {
    name: 'light',
    theme: 'Light',
    pureBlack: false,
    expectedCanvasBg: 'rgb(255, 248, 240)',
    expectedChromeBg: 'rgb(255, 244, 229)',
  },
  {
    name: 'dark',
    theme: 'Dark',
    pureBlack: false,
    expectedCanvasBg: 'rgb(36, 19, 13)',
    expectedChromeBg: 'rgb(44, 25, 17)',
  },
  {
    name: 'pure-black',
    theme: 'Dark',
    pureBlack: true,
    expectedCanvasBg: 'rgb(0, 0, 0)',
    expectedChromeBg: 'rgb(0, 0, 0)',
  },
];

async function capture(page: Page, name: string): Promise<void> {
  const { ARTIFACTS_DIR } = process.env;
  if (!ARTIFACTS_DIR) {
    return;
  }
  const dir = path.join(ARTIFACTS_DIR, 'theming');
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

describe('theming', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE * 5);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('applies Collie brand palette, Pure Black chrome + dividers, palette-linked bubbles, and responsive dialogs', async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();

    const { phone } = bootstrap;
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'missing mock contact');
    await phone.setStorageState(
      StorageState.getEmpty()
        .updateAccount({
          profileKey: phone.profileKey.serialize(),
          givenName: phone.profileName,
          hasCompletedUsernameOnboarding: true,
        })
        .addContact(friend, {
          identityKey: friend.publicKey.serialize(),
          profileKey: friend.profileKey.serialize(),
          whitelisted: true,
        })
        .pin(friend)
    );

    app = await bootstrap.link();
    const page = await app.getWindow();
    await friend.sendText(bootstrap.desktop, 'Are we still on for Saturday?', {
      timestamp: bootstrap.getTimestamp(),
    });

    const openChat = async () => {
      await page.getByTestId('NavTabsItem--Chats').click();
      await page.locator('#LeftPane').getByTestId(friend.device.aci).click();
    };
    const openAppearance = async () => {
      await page.locator('.NavTabs__ItemIcon--Settings').click();
      await page.getByRole('button', { name: 'Appearance' }).click();
      await page.getByRole('radiogroup', { name: 'Color palette' }).waitFor();
    };

    await openChat();
    await sendComposerMessage(page, 'Yes! I’ll bring the trail map.');

    // Verify Collie default palette is active and outgoing bubble uses Collie Redwood (#6f270f).
    await expect(page.locator('html')).toHaveAttribute(
      'data-appearance-palette',
      'collie'
    );
    const outgoingBubble = page
      .locator('.module-message--outgoing .module-message__container--outgoing')
      .last();
    await expect(outgoingBubble).toHaveCSS(
      'background-color',
      'rgb(111, 39, 15)'
    );

    for (const themeCase of THEMES) {
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(DESKTOP);
      // oxlint-disable-next-line no-await-in-loop
      await openAppearance();
      // oxlint-disable-next-line no-await-in-loop
      await selectAxoOption(
        page,
        page.getByRole('combobox', { name: 'Theme' }),
        {
          name: themeCase.theme,
        }
      );
      const pureBlack = page.getByRole('switch', { name: 'Pure black' });
      // oxlint-disable-next-line no-await-in-loop
      if ((await pureBlack.isChecked()) !== themeCase.pureBlack) {
        // oxlint-disable-next-line no-await-in-loop
        await pureBlack.click();
      }

      // Verify canvas and chrome surfaces match expected Light / Dark / Pure Black tokens.
      // oxlint-disable-next-line no-await-in-loop
      await expect(page.locator('body')).toHaveCSS(
        'background-color',
        themeCase.expectedCanvasBg
      );
      // oxlint-disable-next-line no-await-in-loop
      await expect(page.locator('.NavTabs')).toHaveCSS(
        'background-color',
        themeCase.expectedChromeBg
      );
      // oxlint-disable-next-line no-await-in-loop
      await expect(page.locator('.NavSidebar').first()).toHaveCSS(
        'background-color',
        themeCase.expectedChromeBg
      );

      if (themeCase.pureBlack) {
        // Verify sibling AxoList settings rows render a visible hairline divider in Pure Black.
        // oxlint-disable-next-line no-await-in-loop
        const dividerStyle = await page.evaluate(() => {
          // oxlint-disable-next-line no-undef
          const item = document.querySelector(
            '.axo-list-body .axo-item-group > .axo-item-root + .axo-item-root'
          );
          if (!item) {
            return null;
          }
          // oxlint-disable-next-line no-undef
          const style = window.getComputedStyle(item, '::before');
          return {
            borderTopWidth: style.borderTopWidth,
            borderTopColor: style.borderTopColor,
          };
        });
        strictAssert(dividerStyle != null, 'missing settings row divider');
        expect(dividerStyle.borderTopWidth).toBe('1px');
        expect(dividerStyle.borderTopColor).not.toBe('rgba(0, 0, 0, 0)');
      }

      for (const viewport of VIEWPORTS) {
        // oxlint-disable-next-line no-await-in-loop
        await page.setViewportSize(viewport);
        // oxlint-disable-next-line no-await-in-loop
        await openAppearance();
        // oxlint-disable-next-line no-await-in-loop
        await capture(page, `${viewport.name}-${themeCase.name}-appearance`);
        // oxlint-disable-next-line no-await-in-loop
        await openChat();
        // oxlint-disable-next-line no-await-in-loop
        await page.locator('.module-message--outgoing').last().waitFor();
        // oxlint-disable-next-line no-await-in-loop
        await capture(page, `${viewport.name}-${themeCase.name}-chat`);
      }
    }

    // Verify Custom appearance color dialog clamps cleanly inside 390x844 mobile viewport.
    await page.setViewportSize(DESKTOP);
    await openAppearance();
    await page
      .getByRole('radiogroup', { name: 'Color palette' })
      .getByRole('radio', { name: 'Custom', exact: true })
      .click();
    const customDialog = page.getByRole('dialog', {
      name: 'Custom appearance color',
    });
    await expect(customDialog).toBeVisible();
    await page.setViewportSize(MOBILE);
    const dialogBox = await customDialog.boundingBox();
    strictAssert(dialogBox != null, 'missing custom color dialog bounding box');
    expect(dialogBox.x).toBeGreaterThanOrEqual(0);
    expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(MOBILE.width);
    await capture(page, 'mobile-pure-black-custom-color-dialog');
    await customDialog.getByRole('button', { name: 'Cancel' }).click();

    // Verify Global Default Chat Color exposes both Auto and System options.
    await page.setViewportSize(DESKTOP);
    await page.getByRole('button', { name: 'Chat color' }).click();
    const autoOption = page.getByRole('option', { name: 'Auto', exact: true });
    const systemOption = page.getByRole('option', {
      name: 'System',
      exact: true,
    });
    await expect(autoOption).toHaveAttribute('aria-selected', 'true');
    await expect(systemOption).toBeVisible();
    await capture(page, 'desktop-global-chat-color');

    await systemOption.click();
    await expect(systemOption).toHaveAttribute('aria-selected', 'true');
    await autoOption.click();
    await expect(autoOption).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Go back' }).click();

    // Verify named palette (Teal) propagates to automatic outgoing chat bubbles in Dark mode.
    await page.getByRole('switch', { name: 'Pure black' }).uncheck();
    await page
      .getByRole('radiogroup', { name: 'Color palette' })
      .getByRole('radio', { name: 'Teal', exact: true })
      .click();
    await openChat();
    await expect(outgoingBubble).toHaveCSS(
      'background-color',
      'rgb(0, 80, 72)'
    );
    await capture(page, 'desktop-teal-chat');
  });
});
