// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Proto, StorageState } from '@signalapp/mock-server';
import { expect, type Locator, type Page } from 'playwright/test';
import { v4 as uuid } from 'uuid';
import { strictAssert } from '../../util/assert.std.ts';
import { uuidToBytes } from '../../util/uuidToBytes.std.ts';
import { Bootstrap, type App } from './fixtures.node.ts';
import { selectAxoOption } from '../helpers.node.ts';

// Set COLLIE_DESIGN_SCREENSHOTS to a directory to keep the captured images.
const screenshotDir = process.env.COLLIE_DESIGN_SCREENSHOTS;
const phase = process.env.COLLIE_DESIGN_PHASE ?? 'after';

const themes = [
  { name: 'light', theme: 'Light', pureBlack: false },
  { name: 'dark', theme: 'Dark', pureBlack: false },
  { name: 'pure-black', theme: 'Dark', pureBlack: true },
] as const;

const viewports = [
  { name: 'desktop', width: 1200, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

async function capture(
  page: Page,
  name: string,
  options: Readonly<{ checkWindowOverflow?: boolean }> = {}
): Promise<void> {
  if (phase === 'after' && options.checkWindowOverflow !== false) {
    const overflow = await page.evaluate(() => {
      const win = globalThis as unknown as {
        document: { documentElement: { scrollWidth: number } };
        innerWidth: number;
      };
      return win.document.documentElement.scrollWidth - win.innerWidth;
    });
    expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  }
  if (screenshotDir == null) {
    return;
  }
  await mkdir(join(screenshotDir, phase), { recursive: true });
  await page.screenshot({
    path: join(screenshotDir, phase, `${name}.png`),
    animations: 'disabled',
  });
}

async function expectNoPaneOverflow(
  page: Page,
  selector: string,
  name: string
): Promise<void> {
  const overflow = await page.locator(selector).evaluate(element => {
    return element.scrollWidth - element.clientWidth;
  });
  expect(overflow, `${name} (${selector}) overflows`).toBeLessThanOrEqual(0);
}

async function expectFitsViewport(
  locator: Locator,
  name: string
): Promise<void> {
  const result = await locator.evaluate(element => {
    const win = globalThis as unknown as { innerWidth: number };
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: win.innerWidth };
  });
  expect(result.left, `${name} clips left`).toBeGreaterThanOrEqual(0);
  expect(result.right, `${name} clips right`).toBeLessThanOrEqual(
    result.width + 1
  );
}

async function expectItalic(locator: Locator): Promise<void> {
  const fontStyle = await locator.evaluate(element => {
    const win = globalThis as unknown as {
      getComputedStyle: (el: Element) => { fontStyle: string };
    };
    return win.getComputedStyle(element).fontStyle;
  });
  expect(fontStyle).toBe('italic');
}

async function openSettingsPage(page: Page, name: string): Promise<void> {
  await page.getByRole('tab', { name: 'Settings' }).click();
  await page
    .getByRole('tabpanel', { name: 'Settings' })
    .getByRole('navigation')
    .getByRole('button', { name, exact: true })
    .click();
}

async function setTheme(
  page: Page,
  theme: string,
  pureBlack: boolean
): Promise<void> {
  await openSettingsPage(page, 'Appearance');
  await selectAxoOption(page, page.getByRole('combobox', { name: 'Theme' }), {
    name: theme,
    exact: true,
  });
  const pureBlackSwitch = page.getByRole('switch', { name: 'Pure black' });
  if (theme === 'Dark') {
    if (pureBlack) {
      await pureBlackSwitch.check();
    } else {
      await pureBlackSwitch.uncheck();
    }
  }
}

// Settings cannot collapse to one pane on a phone yet, so phone-width captures
// of settings pages size the window to give the settings content pane itself
// the phone width.
async function fitSettingsPane(
  page: Page,
  viewport: { width: number; height: number }
): Promise<void> {
  if (viewport.width >= 1000) {
    return;
  }
  await page.setViewportSize({ width: 1200, height: viewport.height });
  const left = await page
    .locator('.Preferences__content')
    .evaluate(element => element.getBoundingClientRect().left);
  await page.setViewportSize({
    width: Math.ceil(left) + viewport.width,
    height: viewport.height,
  });
}

async function scrollTo(locator: Locator): Promise<void> {
  await locator.evaluate(element =>
    element.scrollIntoView({ block: 'start', behavior: 'instant' })
  );
}

describe('smart chat tabs and search filter design', function (this: Mocha.Suite) {
  this.timeout(600_000);

  it('renders search filters, chat folder rules and the rule builder at desktop and phone widths', async function (this: Mocha.Context) {
    const bootstrap = new Bootstrap({ contactCount: 6, linkedDevices: 0 });
    let app: App | undefined;
    try {
      await bootstrap.init();
      const { phone, contacts } = bootstrap;
      const [actor, direct, friend] = contacts;
      strictAssert(
        actor != null && direct != null && friend != null,
        'Expected synthetic contacts'
      );
      const book = await actor.createGroup({
        title: 'Book club',
        members: [phone, ...contacts.slice(0, 5)],
      });
      const work = await actor.createGroup({
        title: 'Launch team',
        members: [phone, ...contacts.slice(0, 3)],
      });
      const allId = uuid();
      const smallId = uuid();
      await phone.setStorageState(
        contacts
          .reduce(
            (state, contact) =>
              state.addContact(contact, {
                profileKey: contact.profileKey.serialize(),
                whitelisted: true,
              }),
            StorageState.getEmpty().updateAccount({
              profileKey: phone.profileKey.serialize(),
            })
          )
          .addGroup(book, { whitelisted: true })
          .addGroup(work, { whitelisted: true })
          .addRecord({
            type: Proto.ManifestRecord.Identifier.Type.CHAT_FOLDER,
            record: {
              chatFolder: {
                id: uuidToBytes(allId),
                folderType: Proto.ChatFolderRecord.FolderType.ALL,
                name: '',
                position: 0,
                showOnlyUnread: false,
                showMutedChats: true,
                includeAllIndividualChats: true,
                includeAllGroupChats: true,
                includedRecipients: [],
                excludedRecipients: [],
                deletedAtTimestampMs: 0n,
              },
            },
          })
          .addRecord({
            type: Proto.ManifestRecord.Identifier.Type.CHAT_FOLDER,
            record: {
              chatFolder: {
                id: uuidToBytes(smallId),
                folderType: Proto.ChatFolderRecord.FolderType.CUSTOM,
                name: 'Groups',
                position: 1,
                showOnlyUnread: false,
                showMutedChats: true,
                includeAllIndividualChats: false,
                includeAllGroupChats: true,
                includedRecipients: [],
                excludedRecipients: [],
                deletedAtTimestampMs: 0n,
              },
            },
          })
      );
      app = await bootstrap.startApp();
      await bootstrap.link({ app });
      const { desktop } = bootstrap;
      const page = await app.getWindow();
      await direct.sendText(desktop, 'Did the launch checklist go out?', {
        timestamp: bootstrap.getTimestamp(),
      });
      await friend.sendText(desktop, 'Launch party is on Friday', {
        timestamp: bootstrap.getTimestamp(),
      });
      await actor.sendText(desktop, 'Launch notes are in the doc', {
        group: work,
        timestamp: bootstrap.getTimestamp(),
      });
      await actor.sendText(desktop, 'Next book after the launch', {
        group: book,
        timestamp: bootstrap.getTimestamp(),
      });
      const inbox = page.locator('#LeftPane');
      await expect(
        inbox.getByText('Launch team', { exact: true }).first()
      ).toBeVisible();

      // oxlint-disable no-await-in-loop -- Captures walk themes and viewports sequentially on one window.
      for (const { name: themeName, theme, pureBlack } of themes) {
        await page.setViewportSize({ width: 1200, height: 800 });
        await setTheme(page, theme, pureBlack);
        for (const viewport of viewports) {
          const shot = (
            screen: string,
            options?: Readonly<{ checkWindowOverflow?: boolean }>
          ) =>
            capture(page, `${screen}-${viewport.name}-${themeName}`, options);
          await page.setViewportSize(viewport);

          // Message search with filters.
          await page.getByRole('tab', { name: 'Chats' }).click();
          const search = inbox.getByRole('textbox', { name: 'Search' });
          await search.fill('launch');
          await expect(
            inbox.getByText('Launch notes are in the doc').first()
          ).toBeVisible();
          if (phase === 'after') {
            await expectFitsViewport(
              inbox.locator('.LeftPaneSearchInput__messageFilters'),
              `search-filters-${viewport.name}-${themeName}`
            );
          }
          await shot('search-filters', {
            checkWindowOverflow: viewport.width >= 1000,
          });
          if (phase === 'after') {
            await inbox.getByRole('button', { name: /^From/ }).click();
            const menu = page.getByRole('menu');
            await expect(menu).toBeVisible();
            await expectFitsViewport(
              menu,
              `search-filter-from-${viewport.name}-${themeName}`
            );
            await shot('search-filter-from', {
              checkWindowOverflow: viewport.width >= 1000,
            });
            await page.keyboard.press('Escape');
            await inbox.getByRole('button', { name: /^Date/ }).click();
            const dialog = page.getByRole('dialog');
            await expect(dialog).toBeVisible();
            await expectFitsViewport(
              dialog,
              `search-filter-date-${viewport.name}-${themeName}`
            );
            await shot('search-filter-date', {
              checkWindowOverflow: viewport.width >= 1000,
            });
            await page.keyboard.press('Escape');
          }
          await search.fill('');

          // Chat folders list.
          await page.setViewportSize({ width: 1200, height: viewport.height });
          await openSettingsPage(page, 'Chats');
          await page
            .getByRole('region', { name: 'Chat folders' })
            .getByRole('button', {
              name: /^Add a chat folder$|^Add or edit folders$/,
            })
            .click();
          const folderList = page.getByTestId('ChatFoldersList');
          await expect(folderList).toBeVisible();
          await fitSettingsPane(page, viewport);
          if (phase === 'after') {
            await expectNoPaneOverflow(
              page,
              '.Preferences__settings-pane',
              `chat-folders-${viewport.name}-${themeName}`
            );
          }
          await shot('chat-folders');

          // Simple automatic rules.
          await folderList.getByTestId(`ChatFolder--${smallId}`).click();
          const groupChats =
            phase === 'after'
              ? page.getByRole('radiogroup', { name: 'Group chats' })
              : page.getByLabel('Group chats');
          if (phase === 'after') {
            await expectItalic(
              page.getByText('Automatic rules', { exact: true })
            );
            await expectItalic(
              page.getByText('Direct messages', { exact: true })
            );
            await expectItalic(page.getByText('Group chats', { exact: true }));
            await scrollTo(page.getByText('Automatic rules', { exact: true }));
            await expectNoPaneOverflow(
              page,
              '.Preferences__settings-pane',
              `edit-folder-rules-${viewport.name}-${themeName}`
            );
          } else {
            await scrollTo(groupChats);
          }
          await shot('edit-folder-rules');

          // Advanced rule builder and the matched-chat inspector.
          await page
            .getByRole('button', { name: 'Use advanced rules' })
            .click();
          await page
            .getByRole('button', { name: 'Or match another set' })
            .click();
          if (phase === 'after') {
            await expectItalic(page.getByText('Sort by', { exact: true }));
            await expectItalic(
              page.getByText('Matched chats', { exact: true })
            );
            await expectNoPaneOverflow(
              page,
              '.Preferences__settings-pane',
              `rule-builder-${viewport.name}-${themeName}`
            );
          }
          await scrollTo(page.getByText('Use simple rules'));
          await shot('rule-builder');
          if (phase === 'after') {
            const preview = page.getByRole('list', { name: 'Matched chats' });
            await scrollTo(
              page.getByRole('heading', { name: 'Matched chats' })
            );
            await preview
              .getByRole('button', { name: /Launch team/ })
              .first()
              .click();
          } else {
            await page
              .getByLabel('Choose an item to see why')
              .selectOption({ index: 1 });
          }
          const why = page.getByText(/A set matched|No set matched/).first();
          await expect(why).toBeVisible();
          if (phase === 'after') {
            await scrollTo(
              page.getByRole('heading', { name: 'Matched chats' })
            );
            await expectNoPaneOverflow(
              page,
              '.Preferences__settings-pane',
              `rule-inspector-${viewport.name}-${themeName}`
            );
          } else {
            await scrollTo(why);
          }
          await shot('rule-inspector');
          await page
            .getByRole('button', { name: 'Cancel', exact: true })
            .click();
          const discard = page.getByRole('button', { name: 'Discard' });
          if (await discard.isVisible()) {
            await discard.click();
          }

          // Catch-all tab editor.
          await folderList.getByTestId(`ChatFolder--${allId}`).click();
          await page
            .getByRole('radio', { name: /Uncategorized chats only/ })
            .click();
          if (phase === 'after') {
            await expectItalic(page.getByText('Tab name', { exact: true }));
            await expectItalic(
              page.getByText('Hide tab when empty', { exact: true })
            );
            await expectNoPaneOverflow(
              page,
              '.Preferences__settings-pane',
              `catch-all-${viewport.name}-${themeName}`
            );
          }
          await shot('catch-all');
          await page
            .getByRole('button', { name: 'Cancel', exact: true })
            .click();
          if (await discard.isVisible()) {
            await discard.click();
          }
        }
      }
      // oxlint-enable no-await-in-loop
    } catch (error) {
      await bootstrap.saveLogs(app, this.test?.fullTitle());
      throw error;
    } finally {
      await app?.close();
      await bootstrap.teardown();
    }
  });
});
