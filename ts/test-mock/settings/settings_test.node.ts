// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { expect } from 'playwright/test';
import { format as formatPhoneNumber } from '../../types/PhoneNumber.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import * as durations from '../../util/durations/index.std.ts';
import type { PrimaryDevice } from '@signalapp/mock-server';
import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  getTimelineMessageWithText,
  selectAxoOption,
  sendComposerMessage,
  waitForEnabledComposer,
} from '../helpers.node.ts';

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

    await window.getByRole('button', { name: 'Collie', exact: true }).click();
    await window
      .getByRole('listitem', { name: 'Save debug logs to disk' })
      .waitFor();
  });

  it('orders Settings like mobile, puts Collie controls in Collie, and italicizes external Collie titles', async () => {
    const window = await app.getWindow();
    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('heading', { name: 'Settings' }).waitFor();

    const navLabels = await window
      .locator('.Preferences__scroll-area > button')
      .allInnerTexts();
    expect(navLabels.map(label => label.trim())).toEqual([
      'Account',
      'Appearance',
      'General',
      'Notifications',
      'Chats',
      'Calls',
      'Privacy',
      'Backups',
      'Data usage',
      'Collie',
      'Donate to Collie',
      'Internal',
    ]);
    await expect(
      window.getByRole('button', { name: 'Starred messages', exact: true })
    ).toHaveCount(0);

    // Collie nav item is bold and Collie screen titles stay upright.
    const collieNavLabel = window
      .locator('.Preferences__scroll-area > button', { hasText: 'Collie' })
      .getByText('Collie', { exact: true });
    await expect(collieNavLabel).toHaveCSS('font-weight', '600');

    await window.getByRole('button', { name: 'Collie', exact: true }).click();
    await expect(
      window.getByRole('heading', { name: 'Collie', exact: true })
    ).toBeVisible();
    for (const heading of ['Chats', 'Privacy', 'Calls', 'Hardening']) {
      // oxlint-disable-next-line no-await-in-loop
      await expect(
        window.getByRole('heading', { name: heading, exact: true })
      ).toBeVisible();
    }
    await expect(window.locator('[data-collie-setting-title]')).toHaveCount(0);

    // Donate to Collie opens Collie's donation links instead of Signal's flow.
    await window
      .getByRole('button', { name: 'Donate to Collie', exact: true })
      .click();
    await expect(window.getByTestId('collie-donations-page')).toBeVisible();
    await expect(
      window.getByRole('button', { name: 'Donate on Liberapay' })
    ).toBeVisible();
    await expect(
      window.getByRole('button', { name: 'Donate on GitHub Sponsors' })
    ).toBeVisible();

    // External Collie settings have italicized titles and upright descriptions.
    await window
      .getByRole('button', { name: 'Appearance', exact: true })
      .click();
    for (const title of ['Color palette', 'Pure black', 'Message text size']) {
      const titleEl = window
        .locator('[data-collie-setting-title]')
        .filter({ hasText: title });
      // oxlint-disable-next-line no-await-in-loop
      await expect(titleEl).toHaveCSS('font-style', 'italic');
    }
    await expect(
      window.getByText('Adjust the size of text in sent and received messages.')
    ).toHaveCSS('font-style', 'normal');

    await window
      .getByRole('button', { name: 'Notifications', exact: true })
      .click();
    await expect(
      window
        .locator('[data-collie-setting-title]')
        .filter({ hasText: 'Reaction notification sounds' })
    ).toHaveCSS('font-style', 'italic');

    await window.getByRole('button', { name: 'Chats', exact: true }).click();
    await expect(
      window
        .locator('[data-collie-setting-title]')
        .filter({ hasText: 'Message composer text size' })
    ).toHaveCSS('font-style', 'italic');

    await window
      .getByRole('button', { name: 'Data usage', exact: true })
      .click();
    const ageLimitTitle = window
      .locator('[data-collie-setting-title]')
      .filter({ hasText: 'Maximum message age' });
    await expect(ageLimitTitle).toHaveCSS('font-style', 'italic');

    // Modernized MessageAgeLimitSettings dialog validates inline and submits on Enter.
    await window
      .getByRole('button', { name: 'Maximum message age', exact: true })
      .click();
    const ageDialog = window.getByRole('dialog', {
      name: 'Maximum message age',
    });
    const daysInput = ageDialog.getByLabel('Age in days');
    await expect(daysInput).toBeFocused();
    await daysInput.fill('0');
    await expect(ageDialog.getByRole('alert')).toBeVisible();
    await expect(
      ageDialog.getByRole('button', { name: 'Save', exact: true })
    ).toHaveAttribute('aria-disabled', 'true');
    await daysInput.fill('30');
    await daysInput.press('Enter');
    await expect(ageDialog).toBeHidden();
    await expect(
      window.getByRole('listitem', { name: /Maximum message age/ })
    ).toContainText('30 days');
  });

  it('collapses Settings to single-pane drill-down at phone width without overflow', async () => {
    const window = await app.getWindow();
    await window.setViewportSize({ width: 390, height: 844 });
    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('heading', { name: 'Settings' }).waitFor();

    // Opens on the Settings list; the detail pane is hidden until a section is picked.
    await expect(window.locator('.Preferences')).toHaveClass(
      /Preferences--single-pane-list/
    );
    const listOverflow = await window.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth > globalThis.innerWidth
    );
    expect(listOverflow).toBe(false);

    await window.getByRole('button', { name: 'Collie', exact: true }).click();
    await expect(window.locator('.Preferences')).toHaveClass(
      /Preferences--single-pane-detail/
    );
    await expect(
      window.getByRole('heading', { name: 'Collie', exact: true })
    ).toBeVisible();
    const detailOverflow = await window.evaluate(() => {
      const doc = globalThis.document;
      if (doc.documentElement.scrollWidth > globalThis.innerWidth) {
        return true;
      }
      const main = doc.querySelector('.Preferences main');
      if (!main) {
        return true;
      }
      const mainRight = main.getBoundingClientRect().right;
      const cardsAndControls = main.querySelectorAll(
        '.axo-item-group, [role="switch"]'
      );
      return Array.from(cardsAndControls).some(
        el => el.getBoundingClientRect().right > mainRight + 1
      );
    });
    expect(detailOverflow).toBe(false);

    // Back returns to the Settings list.
    await window.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(window.locator('.Preferences')).toHaveClass(
      /Preferences--single-pane-list/
    );

    // Widening back to desktop restores split-pane mode.
    await window.setViewportSize({ width: 1200, height: 800 });
    await expect(window.locator('.Preferences')).not.toHaveClass(
      /Preferences--single-pane/
    );
  });

  it('keeps the automatic audio-only PiP choice after restarting', async () => {
    const openCalls = async () => {
      const page = await app.getWindow();
      await page.locator('.NavTabs__ItemIcon--Settings').click();
      await page.getByRole('button', { name: 'Collie', exact: true }).click();
      return page.getByRole('switch', {
        name: 'Picture-in-picture for audio-only calls',
      });
    };

    const setting = await openCalls();
    await expect(setting).toBeChecked();
    await setting.click();
    await expect(setting).not.toBeChecked();

    await app.close();
    app = await bootstrap.startApp();
    await expect(await openCalls()).not.toBeChecked();
  });

  it('keeps the device-local call permissions after restarting', async () => {
    const openCalls = async () => {
      const page = await app.getWindow();
      await page.locator('.NavTabs__ItemIcon--Settings').click();
      await page.getByRole('button', { name: 'Collie', exact: true }).click();
      return page;
    };

    const page = await openCalls();
    const direct = page.getByRole('switch', {
      name: 'Allow new incoming direct calls',
    });
    const group = page.getByRole('switch', {
      name: 'Allow new incoming group calls',
    });
    await expect(direct).toBeChecked();
    await expect(group).toBeChecked();
    await direct.focus();
    await direct.press('Space');
    await expect(direct).not.toBeChecked();
    await expect(group).toBeChecked();
    await group.click();
    await expect(group).not.toBeChecked();
    await page.getByRole('button', { name: 'Calls', exact: true }).click();
    await expect(
      page.getByRole('switch', { name: 'Enable incoming calls', exact: true })
    ).toBeChecked();

    await app.close();
    app = await bootstrap.startApp();
    const reopened = await openCalls();
    await expect(
      reopened.getByRole('switch', {
        name: 'Allow new incoming direct calls',
      })
    ).not.toBeChecked();
    await expect(
      reopened.getByRole('switch', {
        name: 'Allow new incoming group calls',
      })
    ).not.toBeChecked();
  });

  it('blocks call-link creation while device calling is off after restart', async () => {
    const page = await app.getWindow();
    await page.locator('.NavTabs__ItemIcon--Settings').click();
    await page.getByRole('button', { name: 'Collie', exact: true }).click();
    const disable = page.getByRole('switch', {
      name: 'Disable all calling on this device',
    });
    await expect(disable).not.toBeChecked();
    await disable.click();
    await expect(disable).toBeChecked();
    await expect(
      page.getByRole('switch', {
        name: 'Allow new incoming direct calls',
      })
    ).toBeDisabled();
    await expect(
      page.getByRole('switch', {
        name: 'Allow new incoming group calls',
      })
    ).toBeDisabled();

    await app.close();
    app = await bootstrap.startApp();
    const reopened = await app.getWindow();
    await reopened.getByRole('tab', { name: 'Calls', exact: true }).click();
    await reopened.getByText('Create a Call Link', { exact: true }).click();
    await expect(
      reopened.getByText('Calling is disabled on this device.')
    ).toBeVisible();
  });

  it('masks the own phone number until revealed and resets on navigation', async function (this: Mocha.Context) {
    const phoneNumber = bootstrap.phone.device.number;
    if (!phoneNumber) {
      this.skip();
    }
    const phoneNumberDigits = phoneNumber.replace(/\D/g, '');
    const expectedProfilePhoneNumber = formatPhoneNumber(phoneNumber, {
      ourRegionCode: 'US',
    });
    const expectedProfilePhoneNumberDigits = expectedProfilePhoneNumber.replace(
      /\D/g,
      ''
    );
    const expectedGeneralPhoneNumber = formatPhoneNumber(phoneNumber, {});
    const expectedGeneralPhoneNumberDigits = expectedGeneralPhoneNumber.replace(
      /\D/g,
      ''
    );

    const window = await app.getWindow();
    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('heading', { name: 'Settings' }).waitFor();

    const profileNumber = window.locator('.Preferences__profile-chip__number');
    await expect(profileNumber).toContainText('••••••••');
    expect((await profileNumber.innerText()).replace(/\D/g, '')).not.toContain(
      phoneNumberDigits
    );
    expect((await profileNumber.innerText()).replace(/\D/g, '')).not.toContain(
      expectedProfilePhoneNumberDigits
    );
    expect(
      (await profileNumber.evaluate(element => element.outerHTML)).replace(
        /\D/g,
        ''
      )
    ).not.toContain(phoneNumberDigits);
    expect(
      (await profileNumber.evaluate(element => element.outerHTML)).replace(
        /\D/g,
        ''
      )
    ).not.toContain(expectedProfilePhoneNumberDigits);

    const showPhoneNumber = profileNumber.getByRole('button', {
      name: 'Show phone number',
    });
    await showPhoneNumber.focus();
    await window.keyboard.press('Enter');
    const revealedProfilePhoneNumber = await profileNumber.innerText();
    expect(revealedProfilePhoneNumber).toContain(expectedProfilePhoneNumber);
    expect(revealedProfilePhoneNumber.replace(/\D/g, '')).toContain(
      expectedProfilePhoneNumberDigits
    );
    expect(revealedProfilePhoneNumber.replace(/\D/g, '')).not.toContain(
      phoneNumberDigits
    );

    const hidePhoneNumber = profileNumber.getByRole('button', {
      name: 'Hide phone number',
    });
    await hidePhoneNumber.focus();
    await window.keyboard.press('Enter');
    await expect(profileNumber).toContainText('••••••••');
    expect((await profileNumber.innerText()).replace(/\D/g, '')).not.toContain(
      phoneNumberDigits
    );
    expect((await profileNumber.innerText()).replace(/\D/g, '')).not.toContain(
      expectedProfilePhoneNumberDigits
    );

    await profileNumber
      .getByRole('button', { name: 'Show phone number' })
      .focus();
    await window.keyboard.press('Enter');

    await window.getByRole('button', { name: 'Appearance' }).click();
    await expect(profileNumber).toContainText('••••••••');

    await window.getByRole('button', { name: 'General' }).click();
    const generalPhoneNumber = window.getByRole('listitem', {
      name: 'Phone Number',
    });
    await expect(generalPhoneNumber).toContainText('••••••••');
    expect(
      (await generalPhoneNumber.innerText()).replace(/\D/g, '')
    ).not.toContain(expectedGeneralPhoneNumberDigits);
    expect(
      (await generalPhoneNumber.evaluate(element => element.outerHTML)).replace(
        /\D/g,
        ''
      )
    ).not.toContain(phoneNumberDigits);
    expect(
      (await generalPhoneNumber.evaluate(element => element.outerHTML)).replace(
        /\D/g,
        ''
      )
    ).not.toContain(expectedGeneralPhoneNumberDigits);

    const showGeneralPhoneNumber = generalPhoneNumber.getByRole('button', {
      name: 'Show phone number',
    });
    await showGeneralPhoneNumber.focus();
    await window.keyboard.press('Enter');
    const revealedGeneralPhoneNumber = await generalPhoneNumber.innerText();
    expect(revealedGeneralPhoneNumber).toContain(expectedGeneralPhoneNumber);
    expect(revealedGeneralPhoneNumber.replace(/\D/g, '')).toContain(
      phoneNumberDigits
    );

    await window.getByRole('button', { name: 'Appearance' }).click();
    await expect(profileNumber).toContainText('••••••••');

    await window.getByRole('button', { name: 'General' }).click();
    await expect(generalPhoneNumber).toContainText('••••••••');
    await expect(profileNumber).toContainText('••••••••');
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

  it('scales message text independently from the composer and zoom', async () => {
    const [contact] = bootstrap.contacts;
    strictAssert(contact, 'Expected a mock contact');
    const incoming = 'A received message';
    const outgoing = 'A sent message';
    const longStart = 'A long received message.';
    const longEnd = 'This is the end of the long message.';
    const longBody = `${longStart} ${'A line of text. '.repeat(80)}${longEnd}`;
    let window = await app.getWindow();

    const openConversation = async () => {
      await window.getByTestId('NavTabsItem--Chats').click();
      await window.locator('#LeftPane').getByTestId(contact.device.aci).click();
    };
    const openAppearance = async () => {
      await window.getByTestId('NavTabsItem--Settings').click();
      await window.getByRole('button', { name: 'Appearance' }).click();
    };
    const getMessage = (text: string) =>
      window.locator('.module-message__text').filter({ hasText: text });
    const messageSize = () =>
      window.getByRole('combobox', { name: 'Message text size', exact: true });
    const zoomLevel = () =>
      window.getByRole('combobox', { name: 'Zoom level' });

    await contact.sendText(bootstrap.desktop, incoming, {
      timestamp: bootstrap.getTimestamp(),
    });
    await openConversation();
    await sendComposerMessage(window, outgoing);
    await expect(getMessage(incoming)).toHaveCSS('font-size', '14px');
    await expect(getMessage(outgoing)).toHaveCSS('line-height', '20px');

    await openAppearance();
    await expect(messageSize()).toHaveText('14 px');
    const getDeviceScale = () =>
      window.evaluate(() => globalThis.devicePixelRatio);
    const initialScale = await getDeviceScale();
    await selectAxoOption(window, zoomLevel(), { name: '125%', exact: true });
    await expect(zoomLevel()).toHaveText('125%');
    await expect.poll(getDeviceScale).toBeCloseTo(initialScale * 1.25);
    await zoomLevel().focus();
    await window.keyboard.press('Shift+Tab');
    await expect(messageSize()).toBeFocused();
    await window.keyboard.press('Enter');
    const listbox = window.getByRole('listbox');
    await expect(listbox.getByRole('option', { name: '14 px' })).toBeFocused();
    await window.keyboard.press('End');
    await expect(listbox.getByRole('option', { name: '28 px' })).toBeFocused();
    await window.keyboard.press('Enter');
    await expect(messageSize()).toHaveText('28 px');
    await expect(zoomLevel()).toHaveText('125%');
    await expect.poll(getDeviceScale).toBeCloseTo(initialScale * 1.25);

    await window.getByRole('button', { name: 'Chats', exact: true }).click();
    const composerSize = window.getByRole('combobox', {
      name: 'Message composer text size',
    });
    await expect(composerSize).toHaveText('14 px');
    await selectAxoOption(window, composerSize, { name: '16 px', exact: true });

    await openConversation();
    await expect(getMessage(incoming)).toHaveCSS('font-size', '28px');
    await expect(getMessage(outgoing)).toHaveCSS('font-size', '28px');
    await expect(getMessage(outgoing)).toHaveCSS('line-height', '40px');
    await expect(await waitForEnabledComposer(window)).toHaveCSS(
      'font-size',
      '16px'
    );

    await contact.sendText(bootstrap.desktop, longBody, {
      timestamp: bootstrap.getTimestamp(),
    });
    const longMessage = getMessage(longStart);
    const readMore = longMessage.getByRole('button', { name: 'Read more' });
    await expect(longMessage).not.toContainText(longEnd);
    await readMore.press('Enter');
    await expect(longMessage).toContainText(longEnd);
    await expect(longMessage).toHaveCSS('font-size', '28px');

    await app.close();
    app = await bootstrap.startApp();
    window = await app.getWindow();
    await openAppearance();
    await expect(messageSize()).toHaveText('28 px');
    await openConversation();
    await expect(getMessage(longStart)).toHaveCSS('font-size', '28px');
    await expect(await waitForEnabledComposer(window)).toHaveCSS(
      'font-size',
      '16px'
    );

    await openAppearance();
    await selectAxoOption(window, messageSize(), {
      name: '14 px',
      exact: true,
    });
    await openConversation();
    await expect(getMessage(longStart)).toHaveCSS('font-size', '14px');
  });

  it('validates, saves, and resets a custom appearance color', async () => {
    const openAppearance = async (target: App) => {
      const window = await target.getWindow();
      await window.locator('.NavTabs__ItemIcon--Settings').click();
      await window.getByRole('button', { name: 'Appearance' }).click();
      return window;
    };

    let window = await openAppearance(app);
    let paletteGroup = window.getByRole('radiogroup', {
      name: 'Color palette',
    });
    await paletteGroup
      .getByRole('radio', { name: 'Custom', exact: true })
      .click();
    const dialog = window.getByRole('dialog', {
      name: 'Custom appearance color',
    });
    const hex = dialog.getByRole('textbox', { name: 'Hex color' });
    const swatch = dialog.getByLabel('Color picker', { exact: true });
    const save = dialog.getByRole('button', { name: 'Save' });

    await hex.fill('#00ff');
    await expect(hex).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
    await hex.fill('A1B2C3');
    await expect(swatch).toHaveValue('#a1b2c3');
    await hex.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(
      paletteGroup.getByRole('radio', { name: 'Collie', exact: true })
    ).toBeChecked();

    await paletteGroup
      .getByRole('radio', { name: 'Custom', exact: true })
      .click();
    await swatch.fill('#123456');
    await expect(hex).toHaveValue('#123456');
    await hex.fill('A1B2C3');
    await hex.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(
      paletteGroup.getByRole('radio', { name: 'Custom', exact: true })
    ).toBeChecked();
    await expect(window.locator('html')).toHaveAttribute(
      'style',
      /--appearance-seed: #a1b2c3/
    );

    await app.close();
    app = await bootstrap.startApp();
    window = await openAppearance(app);
    paletteGroup = window.getByRole('radiogroup', { name: 'Color palette' });
    await expect(
      paletteGroup.getByRole('radio', { name: 'Custom', exact: true })
    ).toBeChecked();
    await paletteGroup
      .getByRole('radio', { name: 'Custom', exact: true })
      .click();
    await expect(
      window.getByRole('textbox', { name: 'Hex color' })
    ).toHaveValue('#a1b2c3');
    await window.getByRole('button', { name: 'Cancel' }).click();
    await paletteGroup
      .getByRole('radio', { name: 'Collie', exact: true })
      .click();
    await expect(
      paletteGroup.getByRole('radio', { name: 'Collie', exact: true })
    ).toBeChecked();
    await expect(window.locator('html')).not.toHaveAttribute(
      'style',
      /--appearance-seed/
    );
  });

  it('persists and resets the System accent appearance choice', async () => {
    const openAppearance = async (target: App) => {
      const window = await target.getWindow();
      await window.locator('.NavTabs__ItemIcon--Settings').click();
      await window.getByRole('button', { name: 'Appearance' }).click();
      return window.getByRole('radiogroup', { name: 'Color palette' });
    };

    let paletteGroup = await openAppearance(app);
    await paletteGroup
      .getByRole('radio', { name: 'System accent', exact: true })
      .click();
    await expect(
      paletteGroup.getByRole('radio', { name: 'System accent', exact: true })
    ).toBeChecked();

    await app.close();
    app = await bootstrap.startApp();
    paletteGroup = await openAppearance(app);
    await expect(
      paletteGroup.getByRole('radio', { name: 'System accent', exact: true })
    ).toBeChecked();
    await paletteGroup
      .getByRole('radio', { name: 'Collie', exact: true })
      .click();
    await expect(
      paletteGroup.getByRole('radio', { name: 'Collie', exact: true })
    ).toBeChecked();
    await expect((await app.getWindow()).locator('html')).toHaveAttribute(
      'data-appearance-palette',
      'collie'
    );
  });

  it('keeps the appearance palette across theme changes and restart', async () => {
    const openAppearance = async (target: App) => {
      const window = await target.getWindow();
      await window.locator('.NavTabs__ItemIcon--Settings').click();
      await window.getByRole('button', { name: 'Appearance' }).click();
      return window;
    };

    let window = await openAppearance(app);
    let paletteGroup = window.getByRole('radiogroup', {
      name: 'Color palette',
    });
    const theme = window.getByRole('combobox', { name: 'Theme' });
    const pureBlack = window.getByRole('switch', { name: 'Pure black' });
    const body = window.locator('body');
    await expect(
      paletteGroup.getByRole('radio', { name: 'Collie', exact: true })
    ).toBeChecked();

    await selectAxoOption(window, theme, { name: 'Light', exact: true });
    await expect(body).toHaveCSS('background-color', 'rgb(255, 248, 240)');
    await paletteGroup
      .getByRole('radio', { name: 'Teal', exact: true })
      .click();
    await expect(body).toHaveCSS('background-color', 'rgb(238, 253, 248)');

    await selectAxoOption(window, theme, { name: 'Dark', exact: true });
    await expect(body).toHaveCSS('background-color', 'rgb(9, 22, 19)');
    await pureBlack.check();
    await expect(body).toHaveCSS('background-color', 'rgb(0, 0, 0)');

    await paletteGroup
      .getByRole('radio', { name: 'Plum', exact: true })
      .click();
    await expect(
      paletteGroup.getByRole('radio', { name: 'Plum', exact: true })
    ).toBeChecked();
    await expect(body).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(window.locator('.NavTabs')).toHaveCSS(
      'background-color',
      'rgb(0, 0, 0)'
    );

    await app.close();
    app = await bootstrap.startApp();
    window = await openAppearance(app);
    paletteGroup = window.getByRole('radiogroup', { name: 'Color palette' });
    await expect(
      paletteGroup.getByRole('radio', { name: 'Plum', exact: true })
    ).toBeChecked();
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(0, 0, 0)'
    );
    await window.getByRole('switch', { name: 'Pure black' }).uncheck();
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(22, 19, 9)'
    );

    await paletteGroup
      .getByRole('radio', { name: 'Collie', exact: true })
      .click();
    await expect(window.locator('body')).toHaveCSS(
      'background-color',
      'rgb(36, 19, 13)'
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

  it('can change the time format without restarting', async () => {
    const { contacts, desktop } = bootstrap;
    const [friend] = contacts as [PrimaryDevice];
    const window = await app.getWindow();

    // Older than an hour, so the timestamp shows a time instead of "Xm"
    await friend.sendText(desktop, 'hello', {
      timestamp: Date.now() - 2 * durations.HOUR,
    });

    const timeFormat = window.getByRole('combobox', { name: 'Time format' });
    const messageTime = getTimelineMessageWithText(window, 'hello').locator(
      '.module-message__metadata__date'
    );

    async function selectTimeFormat(name: string) {
      await window.locator('.NavTabs__ItemIcon--Settings').click();
      await window.getByRole('button', { name: 'Appearance' }).click();
      await selectAxoOption(window, timeFormat, { name, exact: true });
      await expect(timeFormat).toContainText(name);
      await window.locator('.NavTabs__ItemIcon--Chats').click();
    }

    await selectTimeFormat('12-hour');
    await clickOnConversation(window, friend);
    await expect(messageTime).toHaveText(/^\d{1,2}:\d{2}\s(AM|PM)$/);

    await selectTimeFormat('24-hour');
    await expect(messageTime).toHaveText(/^\d{2}:\d{2}$/);
  });
});
