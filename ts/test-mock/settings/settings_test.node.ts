// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { expect } from 'playwright/test';
import * as durations from '../../util/durations/index.std.ts';
import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { selectAxoOption } from '../helpers.node.ts';

describe('settings', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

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
    await app.close();
    await bootstrap.teardown();
  });

  it('settings tab and all panes load when opened', async () => {
    const window = await app.getWindow();

    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('heading', { name: 'Settings' }).waitFor();

    await window.getByRole('button', { name: 'General' }).click();
    await window.getByRole('listitem', { name: 'Device Name' }).waitFor();

    await window.getByRole('button', { name: 'Appearance' }).click();
    await window.getByRole('listitem', { name: 'Language' }).waitFor();

    await window.getByRole('button', { name: 'Chats' }).click();
    await window.getByRole('listitem', { name: 'Spell check text' }).waitFor();

    await window.getByRole('button', { name: 'Calls' }).click();
    await window
      .getByRole('listitem', { name: 'Enable incoming calls' })
      .waitFor();

    await window.getByRole('button', { name: 'Notifications' }).click();
    await window
      .getByRole('listitem', { name: 'Enable notifications' })
      .waitFor();

    await window.getByRole('button', { name: 'Privacy' }).click();
    await window
      .getByRole('listitem', { name: 'Read receipts', exact: true })
      .waitFor();

    await window.getByRole('button', { name: 'Data usage' }).click();
    await window
      .getByRole('listitem', { name: 'Sent media quality' })
      .waitFor();
  });

  it('can change the theme', async () => {
    const window = await app.getWindow();

    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('heading', { name: 'Settings' }).waitFor();
    await window.getByRole('button', { name: 'Appearance' }).click();

    const theme = window.getByRole('combobox', { name: 'Theme' });

    await selectAxoOption(window, theme, { name: 'Dark', exact: true });
    await expect(theme).toContainText('Dark');
    await expect(window.locator('body')).toContainClass('dark-theme');

    await selectAxoOption(window, theme, { name: 'Light', exact: true });
    await expect(theme).toContainText('Light');
    await expect(window.locator('body')).not.toContainClass('dark-theme');
  });
  it('keeps the appearance palette across theme changes and restart', async () => {
    const openAppearance = async (target: App) => {
      const window = await target.getWindow();
      await window.locator('.NavTabs__ItemIcon--Settings').click();
      await window.getByRole('button', { name: 'Appearance' }).click();
      return window;
    };

    let window = await openAppearance(app);
    let palette = window.getByRole('combobox', { name: 'Color palette' });
    const theme = window.getByRole('combobox', { name: 'Theme' });
    const pureBlack = window.getByRole('switch', { name: 'Pure black' });
    const body = window.locator('body');
    await expect(palette).toContainText('Collie');

    await selectAxoOption(window, theme, { name: 'Light', exact: true });
    await selectAxoOption(window, palette, { name: 'Teal', exact: true });
    await expect(body).toHaveCSS('background-color', 'rgb(238, 253, 248)');

    await selectAxoOption(window, theme, { name: 'Dark', exact: true });
    await expect(body).toHaveCSS('background-color', 'rgb(9, 22, 19)');
    await pureBlack.check();
    await expect(body).toHaveCSS('background-color', 'rgb(0, 0, 0)');

    await selectAxoOption(window, palette, { name: 'Plum', exact: true });
    await expect(palette).toContainText('Plum');
    await expect(body).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(window.locator('.NavTabs')).toHaveCSS(
      'background-color',
      'rgb(31, 27, 16)'
    );

    await app.close();
    app = await bootstrap.startApp();
    window = await openAppearance(app);
    palette = window.getByRole('combobox', { name: 'Color palette' });
    await expect(palette).toContainText('Plum');
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(0, 0, 0)'
    );
    await window.getByRole('switch', { name: 'Pure black' }).uncheck();
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(22, 19, 9)'
    );

    await selectAxoOption(window, palette, { name: 'Collie', exact: true });
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(25, 25, 25)'
    );
  });

  it('keeps pure black across theme changes and restart', async () => {
    let window = await app.getWindow();
    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('button', { name: 'Appearance' }).click();
    const theme = window.getByRole('combobox', { name: 'Theme' });
    const pureBlack = window.getByRole('switch', { name: 'Pure black' });
    await selectAxoOption(window, theme, { name: 'Dark', exact: true });
    await pureBlack.check();
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(0, 0, 0)'
    );
    await selectAxoOption(window, theme, { name: 'Light', exact: true });
    await expect(window.locator('body')).not.toHaveCSS(
      'background-color',
      'rgb(0, 0, 0)'
    );
    await expect(pureBlack).toBeChecked();
    await selectAxoOption(window, theme, { name: 'Dark', exact: true });
    await app.close();
    app = await bootstrap.startApp();
    window = await app.getWindow();
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(0, 0, 0)'
    );
    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('button', { name: 'Appearance' }).click();
    await expect(
      window.getByRole('switch', { name: 'Pure black' })
    ).toBeChecked();
  });
});
