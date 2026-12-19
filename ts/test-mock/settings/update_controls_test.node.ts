// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { expect } from 'playwright/test';
import type { Page } from 'playwright';

import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { selectAxoOption } from '../helpers.node.ts';
import * as durations from '../../util/durations/index.std.ts';
import { strictAssert } from '../../util/assert.std.ts';

const DESKTOP = { width: 1200, height: 800 } as const;
const MOBILE = { width: 390, height: 844 } as const;
const UPDATE_SETTING_LABEL = 'Automatically download updates';

async function openSettings(page: Page): Promise<void> {
  await page.locator('.NavTabs__ItemIcon--Settings').click();
  await page.getByRole('heading', { name: 'Settings' }).waitFor();
}

async function openGeneral(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'General', exact: true }).click();
  await page.getByRole('listitem', { name: 'Device Name' }).waitFor();
}

async function chooseTheme(
  page: Page,
  theme: 'Light' | 'Dark',
  pureBlack: boolean
): Promise<void> {
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await selectAxoOption(page, page.getByRole('combobox', { name: 'Theme' }), {
    name: theme,
  });
  const switchControl = page.getByRole('switch', { name: 'Pure black' });
  if ((await switchControl.isChecked()) !== pureBlack) {
    await switchControl.click();
  }
  await openGeneral(page);
}

describe('update controls follow the configured package', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE * 5);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('hides disabled controls and preserves the stored choice across themes and phone width', async function (this: Mocha.Context) {
    bootstrap = new Bootstrap();
    await bootstrap.init();
    app = await bootstrap.link();
    const linkedApp = app;
    strictAssert(linkedApp, 'app');
    const page = await linkedApp.getWindow();
    await page.locator('.NavTabs__ItemIcon--Settings').waitFor();

    // Model an existing opt-out in the loaded preference state. A hidden
    // setting must not reset that device-local value while Settings renders.
    await linkedApp.executeInPreload(`(() => {
      window.reduxStore.dispatch({
        type: 'items/PUT_EXTERNAL',
        payload: { key: 'auto-download-update', value: false },
      });
      document.documentElement.dataset.savedUpdateChoice = String(
        window.reduxStore.getState().items['auto-download-update']
      );
    })()`);

    await openSettings(page);
    await openGeneral(page);

    const assertHiddenAndPreserved = async () => {
      await expect(
        page.getByRole('switch', { name: UPDATE_SETTING_LABEL })
      ).toHaveCount(0);
      await linkedApp.executeInPreload(`(() => {
        document.documentElement.dataset.savedUpdateChoice = String(
          window.reduxStore.getState().items['auto-download-update']
        );
      })()`);
      await expect(page.locator('html')).toHaveAttribute(
        'data-saved-update-choice',
        'false'
      );
    };

    const themeCases = [
      { name: 'light', theme: 'Light' as const, pureBlack: false },
      { name: 'dark', theme: 'Dark' as const, pureBlack: false },
      { name: 'pure-black', theme: 'Dark' as const, pureBlack: true },
    ];

    for (const themeCase of themeCases) {
      // oxlint-disable-next-line no-await-in-loop
      await chooseTheme(page, themeCase.theme, themeCase.pureBlack);
      // oxlint-disable-next-line no-await-in-loop
      await assertHiddenAndPreserved();

      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(DESKTOP);
      // oxlint-disable-next-line no-await-in-loop
      await bootstrap.screenshotWindow(
        page,
        `${this.test?.fullTitle()}-${themeCase.name}-desktop`
      );
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(MOBILE);
      // oxlint-disable-next-line no-await-in-loop
      await assertHiddenAndPreserved();
      // oxlint-disable-next-line no-await-in-loop
      const overflow = await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth >
          globalThis.innerWidth
      );
      strictAssert(!overflow, 'Settings overflows at 390px');
      // oxlint-disable-next-line no-await-in-loop
      await bootstrap.screenshotWindow(
        page,
        `${this.test?.fullTitle()}-${themeCase.name}-mobile`
      );
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(DESKTOP);
    }
  });
});
