// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { StorageState } from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect, type Page } from 'playwright/test';
import * as durations from '../../util/durations/index.std.ts';
import { Bootstrap, type App } from '../bootstrap.node.ts';
import { selectAxoOption } from '../helpers.node.ts';

const shotDir = process.env.COLLIE_SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (!shotDir) {
    return;
  }
  mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: join(shotDir, `${name}.png`) });
}

async function setTheme(page: Page, theme: 'Light' | 'Dark', pure: boolean) {
  await page.locator('.NavTabs__ItemIcon--Settings').click();
  await page.getByRole('button', { name: 'Appearance' }).click();
  await selectAxoOption(page, page.getByRole('combobox', { name: 'Theme' }), {
    name: theme,
    exact: true,
  });
  if (theme === 'Dark') {
    const pureBlack = page.getByRole('switch', { name: 'Pure black' });
    if (pure) {
      await pureBlack.check();
    } else {
      await pureBlack.uncheck();
    }
  }
  await page.locator('.NavTabs__ItemIcon--Chats').click();
}

describe('groups/hub chrome and bulk selection', function (this: Mocha.Suite) {
  this.timeout(6 * durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 6 });
    await bootstrap.init();
    const { phone, contacts } = bootstrap;
    let state = StorageState.getEmpty();
    const groups = [];
    for (let i = 1; i <= 22; i += 1) {
      // oxlint-disable-next-line no-await-in-loop
      const group = await phone.createGroup({
        title: `Room ${String(i).padStart(2, '0')}`,
        members: [phone, ...contacts.slice(0, 2)],
      });
      groups.push(group);
      state = state.addGroup(group, { whitelisted: true });
    }
    for (const contact of contacts) {
      state = state.addContact(contact, {
        whitelisted: true,
        identityKey: contact.publicKey.serialize(),
        profileKey: contact.profileKey.serialize(),
        givenName: contact.profileName,
      });
    }
    const pinnedContact = contacts[0];
    const pinnedGroup = groups[0];
    const senderContact = contacts[1];
    assert.isDefined(pinnedContact);
    assert.isDefined(pinnedGroup);
    assert.isDefined(senderContact);
    state = state.pin(pinnedContact).pinGroup(pinnedGroup);
    await phone.setStorageState(state);
    app = await bootstrap.link();
    for (const contact of contacts.slice(0, 4)) {
      // oxlint-disable-next-line no-await-in-loop
      await contact.sendText(
        bootstrap.desktop,
        `Hi from ${contact.profileName}`,
        {
          timestamp: bootstrap.getTimestamp(),
        }
      );
    }
    for (const group of groups.slice(0, 4)) {
      // oxlint-disable-next-line no-await-in-loop
      await senderContact.sendText(bootstrap.desktop, 'Group update', {
        group,
        timestamp: bootstrap.getTimestamp(),
      });
    }
  });

  afterEach(async function (this: Mocha.Context) {
    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('keeps chat-list chrome clean, scrolls 22+ groups in Add Hub, and aligns contextual bulk checkboxes', async () => {
    const page = await app.getWindow();
    const leftPane = page.locator('#LeftPane');
    await expect(leftPane.getByText('Room 04', { exact: true })).toBeVisible();

    // 1. Zero permanent Group Hubs box and zero permanent bulk select bar above chats.
    await expect(
      page.getByRole('region', { name: 'Group Hubs', exact: true })
    ).toHaveCount(0);
    await expect(page.getByTestId('bulk-selection-toggle')).toHaveCount(0);
    await expect(page.getByTestId('ChatListSelectionBar')).toHaveCount(0);

    const themes = [
      ['light', 'Light', false],
      ['dark', 'Dark', false],
      ['pure-black', 'Dark', true],
    ] as const;

    for (const [slug, theme, pure] of themes) {
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize({ width: 1200, height: 800 });
      // oxlint-disable-next-line no-await-in-loop
      await setTheme(page, theme, pure);
      // oxlint-disable-next-line no-await-in-loop
      await shot(page, `after-chatlist-desktop-${slug}`);
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize({ width: 390, height: 844 });
      // oxlint-disable-next-line no-await-in-loop
      await shot(page, `after-chatlist-mobile-${slug}`);
    }

    // 2. Open full-height Group Hubs view via overflow menu, then open 2-step Add Hub with 22 groups.
    await page.setViewportSize({ width: 1200, height: 800 });
    await page
      .getByRole('button', { name: 'More actions', exact: true })
      .click();
    await page
      .getByRole('menuitem', { name: 'Group Hubs', exact: true })
      .click();
    const hubsView = page.getByRole('region', {
      name: 'Group Hubs',
      exact: true,
    });
    await expect(hubsView).toBeVisible();
    await shot(page, 'after-hubs-empty-desktop-pure-black');

    await hubsView
      .getByRole('button', { name: 'Add hub', exact: true })
      .click();
    const editor = page.getByRole('dialog', { name: 'Add hub', exact: true });
    await expect(editor).toBeVisible();
    await shot(page, 'after-addhub-step1-desktop-pure-black');

    // Step 1 scrolls cleanly to Room 22 and stays inside viewport.
    const step1Last = editor.getByRole('radio', {
      name: 'Room 22',
      exact: true,
    });
    await step1Last.scrollIntoViewIfNeeded();
    await expect(step1Last).toBeVisible();
    const step1First = editor.getByRole('radio', {
      name: 'Room 01',
      exact: true,
    });
    await step1First.scrollIntoViewIfNeeded();
    await step1First.click();
    await editor.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 2: choose rooms for Room 01.
    const roomsDialog = page.getByRole('dialog', {
      name: 'Room 01',
      exact: true,
    });
    await expect(roomsDialog).toBeVisible();
    await shot(page, 'after-addhub-step2-desktop-pure-black');

    // Verify scrolling through 21 candidate rooms at desktop and short mobile (390x480) viewports
    // while keeping the sticky Save button completely inside the viewport.
    for (const [width, height, label] of [
      [1200, 800, 'desktop'],
      [390, 844, 'mobile'],
      [390, 480, 'mobile-short'],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize({ width, height });
      // oxlint-disable-next-line no-await-in-loop
      const saveRect = await roomsDialog
        .getByRole('button', { name: 'Save', exact: true })
        .evaluate(element => {
          const rect = element.getBoundingClientRect();
          return {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
          };
        });
      assert.isAtMost(
        saveRect.bottom,
        height,
        `Save button clipped off bottom at ${label}`
      );
      assert.isAtMost(
        saveRect.right,
        width,
        `Save button overflowed right at ${label}`
      );

      const room22 = roomsDialog.getByRole('checkbox', {
        name: 'Room 22',
        exact: true,
      });
      // oxlint-disable-next-line no-await-in-loop
      await room22.scrollIntoViewIfNeeded();
      // oxlint-disable-next-line no-await-in-loop
      await expect(room22).toBeVisible();
      if (label === 'mobile' || label === 'mobile-short') {
        // oxlint-disable-next-line no-await-in-loop
        await shot(page, `after-addhub-step2-${label}-pure-black`);
      }
    }

    await page.setViewportSize({ width: 1200, height: 800 });
    await roomsDialog
      .getByRole('checkbox', { name: 'Room 22', exact: true })
      .check();
    await roomsDialog
      .getByRole('checkbox', { name: 'Room 02', exact: true })
      .scrollIntoViewIfNeeded();
    await roomsDialog
      .getByRole('checkbox', { name: 'Room 02', exact: true })
      .check();
    await roomsDialog
      .getByRole('checkbox', { name: 'Room 03', exact: true })
      .check();
    await expect(roomsDialog.getByRole('status')).toHaveText(
      '3 rooms selected'
    );
    await roomsDialog
      .getByRole('button', { name: 'Save', exact: true })
      .click();
    await expect(roomsDialog).toBeHidden();

    // 3. Verify Group Hubs sidebar view + polished Group Hub panel (no redundant "Open main chat").
    const hubPanel = page.getByRole('region', { name: 'Room 01', exact: true });
    await expect(hubPanel).toBeVisible();
    await expect(
      hubPanel.getByRole('button', { name: 'Open main chat', exact: true })
    ).toHaveCount(0);
    await expect(
      hubPanel.getByRole('button', { name: 'Open Room 22', exact: true })
    ).toBeVisible();
    await shot(page, 'after-hub-panel-desktop-pure-black');

    // Capture Light and Dark hub panel + sidebar view as well.
    await setTheme(page, 'Light', false);
    await page.getByRole('button', { name: 'Group Hubs', exact: true }).click();
    await page
      .getByRole('region', { name: 'Group Hubs', exact: true })
      .getByRole('button', { name: 'Room 01', exact: true })
      .click();
    await shot(page, 'after-hub-panel-desktop-light');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'after-hubs-mobile-light');

    await page.setViewportSize({ width: 1200, height: 800 });
    await setTheme(page, 'Dark', false);
    await page.getByRole('button', { name: 'Group Hubs', exact: true }).click();
    await page
      .getByRole('region', { name: 'Group Hubs', exact: true })
      .getByRole('button', { name: 'Room 01', exact: true })
      .click();
    await shot(page, 'after-hub-panel-desktop-dark');

    // Exit Group Hubs view back to Chats list and switch to Pure Black for bulk select verification.
    await page
      .locator('#LeftPane')
      .getByRole('button', { name: 'Back', exact: true })
      .click();
    await setTheme(page, 'Dark', true);

    // 4. Contextual bulk selection mode from ... menu + perfectly aligned AxoCheckbox leading column.
    await leftPane
      .getByRole('button', { name: 'More actions', exact: true })
      .click();
    await page
      .getByRole('menuitem', { name: 'Select chats', exact: true })
      .click();

    const selectionBar = page.getByTestId('ChatListSelectionBar');
    await expect(selectionBar).toBeVisible();
    await expect(selectionBar).toContainText('0 chats selected');

    const checkboxes = leftPane.getByRole('checkbox');
    const checkboxCount = await checkboxes.count();
    assert.isAtLeast(checkboxCount, 4, 'Expected at least 4 visible chat rows');
    const leftPositions = await checkboxes.evaluateAll(elements =>
      elements.map(element => Math.round(element.getBoundingClientRect().left))
    );
    const firstLeft = leftPositions[0];
    assert.isDefined(firstLeft);
    for (const left of leftPositions) {
      assert.isAtMost(
        Math.abs(left - firstLeft),
        1,
        `Bulk checkboxes misaligned horizontally: ${JSON.stringify(leftPositions)}`
      );
    }

    // Check two chats and verify count & screenshots across themes and desktop/mobile.
    await checkboxes.nth(0).click();
    await checkboxes.nth(2).click();
    await expect(selectionBar).toContainText('2 chats selected');
    await shot(page, 'after-bulk-desktop-pure-black');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'after-bulk-mobile-pure-black');

    // Verify Select all -> Deselect all -> Escape exits cleanly.
    await page.setViewportSize({ width: 1200, height: 800 });
    await selectionBar
      .getByRole('button', { name: 'Select all', exact: true })
      .click();
    await expect(
      selectionBar.getByRole('button', { name: 'Deselect all', exact: true })
    ).toBeVisible();
    await selectionBar
      .getByRole('button', { name: 'Deselect all', exact: true })
      .click();
    await expect(selectionBar).toContainText('0 chats selected');
    await page.keyboard.press('Escape');
    await expect(selectionBar).toHaveCount(0);

    // 5. Enter bulk selection via conversation right-click context menu ("Select chats").
    await leftPane.getByText('Room 04', { exact: true }).click({
      button: 'right',
    });
    await page
      .getByRole('menuitem', { name: 'Select chats', exact: true })
      .click();
    await expect(selectionBar).toBeVisible();
    await expect(selectionBar).toContainText('1 chat selected');

    // Mark read works and exits selection mode cleanly.
    await selectionBar
      .getByRole('button', { name: 'Mark read', exact: true })
      .click();
    await expect(selectionBar).toHaveCount(0);

    // Capture Light and Dark bulk selection screenshots too.
    for (const [slug, theme] of [
      ['light', 'Light'],
      ['dark', 'Dark'],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop
      await setTheme(page, theme, false);
      // oxlint-disable-next-line no-await-in-loop
      await leftPane
        .getByRole('button', { name: 'More actions', exact: true })
        .click();
      // oxlint-disable-next-line no-await-in-loop
      await page
        .getByRole('menuitem', { name: 'Select chats', exact: true })
        .click();
      // oxlint-disable-next-line no-await-in-loop
      await leftPane.getByRole('checkbox').nth(0).click();
      // oxlint-disable-next-line no-await-in-loop
      await leftPane.getByRole('checkbox').nth(1).click();
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize({ width: 1200, height: 800 });
      // oxlint-disable-next-line no-await-in-loop
      await shot(page, `after-bulk-desktop-${slug}`);
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize({ width: 390, height: 844 });
      // oxlint-disable-next-line no-await-in-loop
      await shot(page, `after-bulk-mobile-${slug}`);
      // oxlint-disable-next-line no-await-in-loop
      await page.keyboard.press('Escape');
      // oxlint-disable-next-line no-await-in-loop
      await page.setViewportSize({ width: 1200, height: 800 });
    }
  });
});
