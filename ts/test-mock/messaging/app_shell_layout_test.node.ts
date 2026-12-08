// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { expect } from 'playwright/test';

import { Bootstrap, type App } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  waitForEnabledComposer,
} from '../helpers.node.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

type Theme = 'light' | 'dark' | 'pure-black';
type Size = Readonly<{ name: string; width: number; height: number }>;

const THEMES: ReadonlyArray<Theme> = ['light', 'dark', 'pure-black'];
const DESKTOP: Size = { name: 'desktop', width: 1200, height: 800 };
const MOBILE: Size = { name: 'mobile', width: 390, height: 844 };
const SIZES: ReadonlyArray<Size> = [DESKTOP, MOBILE];

// Set COLLIE_SCREENSHOT_DIR to keep named captures for a pull request.
const { COLLIE_SCREENSHOT_DIR } = process.env;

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

async function setTheme(app: App, page: Page, theme: Theme): Promise<void> {
  const themeSetting = theme === 'light' ? 'light' : 'dark';
  const pureBlack = theme === 'pure-black';
  await app.executeInPreload(`(async () => {
    await window.Events.setThemeSetting(${JSON.stringify(themeSetting)});
    await window.Events.setPureBlack(${JSON.stringify(pureBlack)});
    window.reduxActions.user.userChanged({ theme: ${JSON.stringify(themeSetting)} });
    document.body.classList.toggle('pure-black', ${JSON.stringify(pureBlack)});
  })()`);
  await expect(page.locator('body')).toHaveClass(
    theme === 'light' ? /light-theme/ : /dark-theme/
  );
}

async function forEachLook(
  app: App,
  page: Page,
  scene: string,
  sizes: ReadonlyArray<Size> = SIZES
): Promise<void> {
  for (const theme of THEMES) {
    // oxlint-disable-next-line no-await-in-loop
    await setTheme(app, page, theme);
    for (const size of sizes) {
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(size);
      // oxlint-disable-next-line no-await-in-loop
      await capture(page, `${scene}--${theme}--${size.name}`);
    }
  }
  await page.setViewportSize(DESKTOP);
}

async function expectFitsViewportWidth(
  page: Page,
  selector: string,
  maxWidth: number
): Promise<void> {
  const box = await page.locator(selector).first().boundingBox();
  strictAssert(box, `Expected ${selector}`);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(maxWidth + 1);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      globalThis.document.documentElement.scrollWidth - globalThis.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

describe('app shell layout', function (this: Mocha.Suite) {
  this.timeout(10 * MINUTE);

  let bootstrap: Bootstrap;
  let app: App | undefined;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 1 });
    await bootstrap.init();
    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }
    try {
      await app?.executeInPreload(`(() => {
        const s = window.reduxStore?.getState?.();
        const id = s?.calling?.activeCallState?.conversationId;
        if (id) {
          window.reduxStore.dispatch({
            type: 'calling/CALL_STATE_CHANGE_FULFILLED',
            payload: { conversationId: id, callState: 'ended' },
          });
        }
      })()`);
    } catch {
      // Window may already be closed.
    }
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app?.close();
    await bootstrap.teardown();
  });

  it('keeps calls, composer, recorder and toasts usable at phone width', async () => {
    strictAssert(app, 'app');
    const page = await app.getWindow();
    const [friend] = bootstrap.contacts;
    strictAssert(friend, 'Expected one synthetic contact');
    await friend.sendText(bootstrap.desktop, 'Are you free for a call?', {
      timestamp: bootstrap.getTimestamp(),
    });
    await clickOnConversation(page, friend);
    const conversationId = await page.evaluate(
      aci => globalThis.window.SignalCI?.getConversationId(aci),
      friend.device.aci
    );
    strictAssert(conversationId, 'Expected a selected conversation');

    // Composer at the largest text size (28px), three lines deep.
    await app.executeInPreload(
      `window.reduxActions.items.putItem('composerTextSize', 28);`
    );
    const input = await waitForEnabledComposer(page);
    await input.click();
    await input.pressSequentially('First line of a long reply');
    await input.press('Shift+Enter');
    await input.pressSequentially('second line keeps its height');
    await input.press('Shift+Enter');
    await input.pressSequentially('third line still visible');
    const scroller = page.locator('.module-composition-input__input__scroller');
    const lineHeight = await input.evaluate(
      element =>
        parseFloat(globalThis.getComputedStyle(element).lineHeight) || 0
    );
    const scrollerBox = await scroller.boundingBox();
    strictAssert(scrollerBox, 'Expected the composer scroller');
    expect(scrollerBox.height).toBeGreaterThanOrEqual(3 * lineHeight);
    await expect(
      page.getByRole('button', { name: 'Send Message' })
    ).toBeVisible();

    // Background audio call shows top banner above the app; call screen has top-start back and no redundant PiP.
    await app.executeInPreload(`(() => {
      window.reduxActions.items.putItem('audioOnlyCallPip', false);
      const id = ${JSON.stringify(conversationId)};
      const { dispatch } = window.reduxStore;
      dispatch({
        type: 'calling/INCOMING_DIRECT_CALL',
        payload: { conversationId: id, isVideoCall: false },
      });
      dispatch({
        type: 'calling/ACCEPT_CALL_PENDING',
        payload: { conversationId: id, asVideoCall: false },
      });
      dispatch({
        type: 'calling/CALL_STATE_CHANGE_FULFILLED',
        payload: {
          conversationId: id,
          callState: 'connected',
          acceptedTime: Date.now() - 83_000,
        },
      });
    })()`);
    await expect(
      page.getByRole('button', { name: 'Minimize call' })
    ).toHaveCount(0);
    for (const size of SIZES) {
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize(size);
      // oxlint-disable-next-line no-await-in-loop
      await capture(page, `call-screen--dark--${size.name}`);
    }
    await page.setViewportSize(MOBILE);
    await expectFitsViewportWidth(page, '.CallControls', MOBILE.width);
    await page.setViewportSize(DESKTOP);

    await page
      .getByRole('button', { name: 'Back to app', exact: true })
      .click();
    const banner = page.getByRole('region', { name: 'Call in progress' });
    await expect(banner).toBeVisible();
    await forEachLook(app, page, 'call-banner-composer-28px');

    await page.setViewportSize(MOBILE);
    await expectFitsViewportWidth(
      page,
      '#calling-background-bar-outlet section',
      MOBILE.width
    );
    const bannerBox = await banner.boundingBox();
    strictAssert(bannerBox, 'Expected active call banner');
    // Top banner stays near the top of the app, away from the composer and toasts.
    expect(bannerBox.y).toBeLessThan(MOBILE.height / 4);
    await page.setViewportSize(DESKTOP);

    // Paused voice note: fits 390px, stops mic pulse, ≥40px touch targets.
    await input.press('Control+a');
    await input.press('Delete');
    await app.executeInPreload(`(() => {
      const { dispatch } = window.reduxStore;
      dispatch({ type: 'audioRecorder/NOW_RECORDING' });
      for (let i = 0; i < 60; i += 1) {
        dispatch({
          type: 'audioRecorder/PEAK',
          payload: Math.round(40 + 200 * Math.abs(Math.sin(i / 3))),
        });
      }
      dispatch({ type: 'audioRecorder/PAUSE_RECORDING' });
    })()`);
    await expect(
      page.getByRole('button', { name: 'Resume recording' })
    ).toBeVisible();
    await expect(page.locator('.CompositionRecording__microphone')).toHaveCount(
      0
    );
    await forEachLook(app, page, 'voice-note-paused', SIZES);
    await page.setViewportSize(MOBILE);
    for (const name of [
      'Discard recording',
      'Resume recording',
      'Send voice message',
    ]) {
      // oxlint-disable-next-line no-await-in-loop
      const box = await page.getByRole('button', { name }).boundingBox();
      strictAssert(box, `Expected ${name}`);
      expect(box.width).toBeGreaterThanOrEqual(40);
      expect(box.height).toBeGreaterThanOrEqual(40);
    }
    await page.setViewportSize(DESKTOP);
    await app.executeInPreload(
      `window.reduxStore.dispatch({ type: 'audioRecorder/CANCEL_RECORDING' });`
    );

    // Persistent toast with action stays inside phone width with no nested role=button.
    await app.executeInPreload(`window.reduxActions.toast.showToast({
      toastType: 'DecryptionError',
      parameters: { deviceId: 2, name: 'Alice Adams-Whitfield' },
    });`);
    const toast = page.locator('.Toast');
    await expect(toast).toBeVisible();
    await forEachLook(app, page, 'toast-decryption-error', [MOBILE]);
    await page.setViewportSize(MOBILE);
    const toastBox = await toast.boundingBox();
    strictAssert(toastBox, 'Expected toast');
    expect(toastBox.width).toBeLessThanOrEqual(MOBILE.width - 32);
    await expect(
      toast.getByRole('button', { name: 'Open debug log' })
    ).toBeVisible();
    await expect(toast.locator('[role=button] [role=button]')).toHaveCount(0);
    await expect(toast.locator('button button')).toHaveCount(0);
    await page.setViewportSize(DESKTOP);
  });

  it('opens the debug log window and the username generator', async () => {
    strictAssert(app, 'app');
    const page = await app.getWindow();

    // Username generator inline with field and wrapping cleanly at 390px.
    await page.getByTestId('NavTabsItem--Settings').click();
    await page.getByRole('heading', { name: 'Settings' }).waitFor();
    const settings = page.getByRole('tabpanel', { name: 'Settings' });
    await settings
      .getByRole('button', { name: 'Username', exact: true })
      .click();
    await settings.getByRole('button', { name: 'Generate nickname' }).click();
    const nickname = settings.getByRole('textbox', { name: 'Username' });
    await expect(nickname).not.toHaveValue('');
    await forEachLook(app, page, 'username-generator', SIZES);
    await settings.getByRole('button', { name: 'Cancel' }).click();

    // Local debug log window: resizable, Axo-styled, wraps cleanly at 360px.
    const nextWindow = app.waitForWindow();
    await app.executeInPreload(`window.IPC.showDebugLog();`);
    const debugLog = await nextWindow;
    await expect(debugLog.locator('.DebugLogWindow pre')).toBeVisible();
    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop
      await setTheme(app, page, theme);
      // oxlint-disable-next-line no-await-in-loop
      await expect(debugLog.locator('body')).toHaveClass(
        theme === 'light' ? /light-theme/ : /dark-theme/
      );
      for (const size of [
        { name: 'desktop', width: 700, height: 500 },
        { name: 'mobile', width: 360, height: 640 },
      ]) {
        // oxlint-disable-next-line no-await-in-loop
        await debugLog.setViewportSize(size);
        // oxlint-disable-next-line no-await-in-loop
        await capture(debugLog, `debug-log--${theme}--${size.name}`);
      }
    }
    await debugLog.setViewportSize({ width: 360, height: 640 });
    await expectNoHorizontalOverflow(debugLog);
    await debugLog.close();
  });
});
