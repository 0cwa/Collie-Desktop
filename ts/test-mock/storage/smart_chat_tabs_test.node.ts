// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import {
  Proto,
  StorageState,
  type Group,
  type PrimaryDevice,
} from '@signalapp/mock-server';
import { expect, type Page } from 'playwright/test';
import { v4 as uuid } from 'uuid';
import { strictAssert } from '../../util/assert.std.ts';
import { uuidToBytes, bytesToUuid } from '../../util/uuidToBytes.std.ts';
import {
  Bootstrap,
  getChatFolderRecordPredicate,
  type App,
} from './fixtures.node.ts';
import { selectAxoOption } from '../helpers.node.ts';
import type { SmartChatFolders } from '../../types/SmartChatFolders.std.ts';

const unknownField = Uint8Array.of(0xa0, 0x06, 0x2a);
const customUnknownField = Uint8Array.of(0xa8, 0x06, 0x35);
const allRecord = getChatFolderRecordPredicate('ALL', '', false);
const smallRecord = getChatFolderRecordPredicate('CUSTOM', 'Small', false);
const contextMenuKey =
  process.platform === 'darwin' ? 'Meta+F12' : 'Control+Shift+F10';

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Settings' }).click();
  await page
    .getByRole('tabpanel', { name: 'Settings' })
    .getByRole('navigation')
    .getByRole('button', { name: 'Chats', exact: true })
    .click();
  await page
    .getByRole('region', { name: 'Chat folders' })
    .getByRole('button', { name: /^Add a chat folder$|^Add or edit folders$/ })
    .click();
}

async function chooseException(
  page: Page,
  action: string,
  chat: string
): Promise<void> {
  await page.getByRole('button', { name: action, exact: true }).click();
  const chooser = page.getByRole('dialog');
  await chooser.getByRole('textbox').fill(chat);
  await chooser.getByText(chat, { exact: true }).click();
  await chooser.getByRole('button', { name: 'Done' }).click();
}

async function addFullMember(
  bootstrap: Bootstrap,
  group: Group,
  actor: PrimaryDevice,
  newMember: PrimaryDevice
): Promise<void> {
  const serverGroup = await bootstrap.server.getGroup(
    group.publicParams.serialize()
  );
  strictAssert(serverGroup != null, 'Expected group to be present');
  const profile = await bootstrap.server.getProfileKeyPresentation({
    aci: newMember.device.aci,
    profileKey: newMember.profileKey,
    groupParams: group.secretParams,
  });
  const result = await bootstrap.server.modifyGroup({
    group: serverGroup,
    actions: {
      ...Proto.GroupChange.Actions.decode(new Uint8Array()),
      version: 1,
      terminateGroup: null,
      modifyDisappearingMessageTimer: null,
      addMembers: [
        {
          added: {
            ...Proto.Member.decode(new Uint8Array()),
            role: Proto.Member.Role.DEFAULT,
            presentation: profile.serialize(),
          },
          joinFromInviteLink: false,
        },
      ],
    },
    aciCiphertext: group.encryptServiceId(actor.device.aci),
    pniCiphertext: undefined,
    inviteLinkPassword: null,
  });
  strictAssert(
    !result.conflict && result.signedChange != null,
    'Expected signed group change'
  );
  const timestamp = bootstrap.getTimestamp();
  await actor.sendRaw(
    bootstrap.desktop,
    {
      ...Proto.Content.decode(new Uint8Array()),
      content: {
        dataMessage: {
          ...Proto.DataMessage.decode(new Uint8Array()),
          timestamp: BigInt(timestamp),
          groupV2: {
            masterKey: group.secretParams.getMasterKey().serialize(),
            revision: 1,
            groupChange: Proto.GroupChange.encode(result.signedChange),
          },
        },
      },
    },
    { timestamp }
  );
}

async function readOverlay(page: Page): Promise<SmartChatFolders | undefined> {
  return page.evaluate(() =>
    (
      globalThis as unknown as {
        SignalDebug: {
          getStorageItem(
            key: 'collieChatFolderRules'
          ): SmartChatFolders | undefined;
        };
      }
    ).SignalDebug.getStorageItem('collieChatFolderRules')
  );
}

describe('smart chat tabs', function (this: Mocha.Suite) {
  this.timeout(120_000);

  it('updates rendered tabs as membership, exceptions and archive state change', async function (this: Mocha.Context) {
    const bootstrap = new Bootstrap({
      contactCount: 12,
      linkedDevices: 0,
      appArgs: ['--enable-dev-tools'],
    });
    let app: App | undefined;
    try {
      await bootstrap.init();
      const { phone, contacts } = bootstrap;
      const [actor, direct] = contacts;
      strictAssert(
        actor != null && direct != null,
        'Expected synthetic contacts'
      );
      const book = await actor.createGroup({
        title: 'Book club',
        members: [phone, ...contacts.slice(0, 5)],
      });
      const family = await actor.createGroup({
        title: 'Family',
        members: [phone, ...contacts.slice(0, 11)],
      });
      const work = await actor.createGroup({
        title: 'Work',
        members: [phone, ...contacts.slice(0, 3)],
      });
      const night = await actor.createGroup({
        title: 'Night shift',
        members: [phone, ...contacts.slice(0, 3)],
      });
      const allId = uuid();
      const unreadId = uuid();
      const initialState = contacts
        .reduce(
          (state, contact) =>
            state.addContact(contact, {
              profileKey: contact.profileKey.serialize(),
              systemGivenName:
                contact === direct ? 'Direct message' : contact.profileName,
              whitelisted: true,
            }),
          StorageState.getEmpty().updateAccount({
            profileKey: phone.profileKey.serialize(),
          })
        )
        .addGroup(book, { whitelisted: true })
        .addGroup(family, { whitelisted: true })
        .pinGroup(family)
        .addGroup(work, { whitelisted: true })
        .addGroup(night, {
          whitelisted: true,
          mutedUntilTimestamp: BigInt(Date.now() + 600_000),
        })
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
              $unknown: [unknownField],
            },
          },
        })
        .addRecord({
          type: Proto.ManifestRecord.Identifier.Type.CHAT_FOLDER,
          record: {
            chatFolder: {
              id: uuidToBytes(unreadId),
              folderType: Proto.ChatFolderRecord.FolderType.CUSTOM,
              name: 'Unread',
              position: 1,
              showOnlyUnread: true,
              showMutedChats: true,
              includeAllIndividualChats: true,
              includeAllGroupChats: true,
              includedRecipients: [],
              excludedRecipients: [],
              deletedAtTimestampMs: 0n,
            },
          },
        });
      await phone.setStorageState(initialState);
      app = await bootstrap.startApp();
      await bootstrap.link({ app });
      const { desktop } = bootstrap;
      const page = await app.getWindow();
      const inbox = page.locator('#LeftPane');
      const tab = (name: string) => inbox.getByText(name, { exact: true });
      const row = (name: string) => inbox.getByText(name, { exact: true });
      const folderList = page.getByTestId('ChatFoldersList');
      await Promise.all(
        [book, family, work, night].map(group =>
          actor.sendText(desktop, 'Initial group message', {
            group,
            timestamp: bootstrap.getTimestamp(),
          })
        )
      );
      const directMessageTimestamp = bootstrap.getTimestamp();
      await direct.sendText(desktop, 'Initial direct message', {
        timestamp: directMessageTimestamp,
      });
      await direct.sendText(desktop, 'Another direct message', {
        timestamp: bootstrap.getTimestamp(),
      });
      await tab('All chats').click();
      await Promise.all(
        ['Book club', 'Family', 'Work', 'Night shift', 'Direct message'].map(
          name => expect(row(name)).toBeVisible()
        )
      );

      await openSettings(page);
      await page.getByRole('button', { name: 'Create a folder' }).click();
      await page
        .getByTestId('EditChatFolderName')
        .getByRole('textbox')
        .fill('Small');
      await page
        .getByRole('radiogroup', { name: 'Group chats' })
        .getByRole('radio', { name: 'Small groups' })
        .click();
      await expect(
        page.locator('p[role=status]').filter({ hasText: 'Matches' })
      ).toContainText('Matches 3 chats (0 direct, 3 groups)');
      await page.getByRole('switch', { name: /muted chats/i }).click();
      await expect(
        page.locator('p[role=status]').filter({ hasText: 'Matches' })
      ).toContainText('Matches 2 chats (0 direct, 2 groups)');
      await chooseException(page, 'Always include', 'Family');
      await chooseException(page, 'Always include', 'Work');
      await chooseException(page, 'Always exclude', 'Work');
      await expect(
        page.locator('p[role=status]').filter({ hasText: 'Matches' })
      ).toContainText('Matches 2 chats (0 direct, 2 groups)');
      await bootstrap.screenshotWindow(page, this.test?.fullTitle());
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(
        folderList.getByText('Small', { exact: true })
      ).toBeVisible();

      const allRow = folderList.getByTestId(`ChatFolder--${allId}`);
      await allRow.press('Enter');
      await page
        .getByRole('radio', { name: /Uncategorized chats only/ })
        .check();
      const name = page.getByRole('textbox', { name: 'Tab name' });
      const limitName = 'a'.repeat(31) + '👩‍👩‍👧‍👦';
      await name.fill(limitName);
      await expect(name).toHaveValue(limitName);
      await name.press('End');
      await name.press('x');
      await expect(name).toHaveValue(limitName);
      await name.fill('Loose ends');
      await bootstrap.screenshotWindow(page, this.test?.fullTitle());
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(folderList.getByRole('option').last()).toContainText(
        'Loose ends'
      );

      const stock = await phone.waitForStorageState({
        predicate: state => {
          const record = state.findRecord(allRecord)?.record.chatFolder;
          return record?.position === 3 && state.hasRecord(smallRecord);
        },
      });
      const wireAll = stock.findRecord(allRecord)?.record.chatFolder;
      strictAssert(wireAll?.id != null, 'Expected synced ALL');
      expect(bytesToUuid(wireAll.id)).toBe(allId);
      expect(wireAll.$unknown).toEqual([unknownField]);
      expect(wireAll).toMatchObject({
        name: '',
        includeAllIndividualChats: true,
        includeAllGroupChats: true,
        showMutedChats: true,
        showOnlyUnread: false,
      });
      const wireSmall = stock.findRecord(smallRecord)?.record.chatFolder;
      strictAssert(wireSmall?.id != null, 'Expected synced Small');
      const smallId = bytesToUuid(wireSmall.id);
      strictAssert(smallId != null, 'Expected Small UUID');
      expect(wireSmall.includeAllGroupChats).toBe(true);
      expect(Object.keys(wireSmall)).not.toContain('groupSizeRule');
      await expect
        .poll(() => readOverlay(page))
        .toMatchObject({
          rules: {
            [smallId]: { groupSizeRule: { minMembers: null, maxMembers: 6 } },
          },
          catchAll: {
            mode: 'uncategorized',
            customName: 'Loose ends',
            hideWhenEmpty: true,
          },
        });

      const withCustomUnknown = await phone.setStorageState(
        stock.updateRecord(smallRecord, record => ({
          record: 'chatFolder',
          chatFolder: { ...record.chatFolder, $unknown: [customUnknownField] },
        })),
        stock
      );
      await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
      await app.waitForManifestVersion(withCustomUnknown.version);

      await allRow.press(contextMenuKey);
      await page.getByRole('menuitem', { name: 'Move up' }).press('Enter');
      await expect(folderList.getByRole('option').nth(1)).toContainText(
        'Loose ends'
      );

      await page.getByRole('tab', { name: 'Chats' }).click();
      await tab('Loose ends').click();
      const otherTab = inbox
        .locator('[data-axo-contextmenu-trigger]')
        .filter({ hasText: 'Loose ends' });
      await otherTab.press(contextMenuKey);
      await page
        .getByRole('menuitem', { name: 'Edit catch-all tab' })
        .press('Enter');
      await expect(page.getByRole('textbox', { name: 'Tab name' })).toHaveValue(
        'Loose ends'
      );
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(
        otherTab.getByRole('img', { name: '3 unread chats' })
      ).toBeVisible();
      await expect(row('Work')).toBeVisible();
      await expect(row('Night shift')).toBeVisible();
      await expect(row('Family')).toHaveCount(0);
      await row('Direct message').click();
      await expect(row('Direct message')).toBeVisible();
      await expect(
        otherTab.getByRole('img', { name: '2 unread chats' })
      ).toBeVisible();
      await tab('Unread').click();
      await expect(row('Direct message')).toHaveCount(0);

      await tab('Small').click();
      await row('Book club').click();
      const header = page.locator('.module-ConversationHeader');
      await expect(header).toContainText('Book club');
      const selectedConversation = () =>
        page.evaluate(() =>
          (
            globalThis as unknown as {
              SignalDebug: {
                getSelectedConversation():
                  | {
                      id: string;
                      revision?: number;
                      membersV2?: ReadonlyArray<unknown>;
                    }
                  | undefined;
              };
            }
          ).SignalDebug.getSelectedConversation()
        );
      const bookConversationId = (await selectedConversation())?.id;
      strictAssert(bookConversationId != null, 'Expected open Book club');
      const extra = contacts[6];
      strictAssert(extra != null, 'Expected extra full member');
      await addFullMember(bootstrap, book, actor, extra);
      await expect.poll(selectedConversation).toMatchObject({
        id: bookConversationId,
        revision: 1,
      });
      expect((await selectedConversation())?.membersV2).toHaveLength(7);
      await expect(row('Book club')).toBeVisible();
      await expect(header).toContainText('Book club');
      await tab('Loose ends').click();
      await expect(row('Book club')).toBeVisible();
      await expect(header).toContainText('Book club');
      await bootstrap.screenshotWindow(page, this.test?.fullTitle());

      await openSettings(page);
      await folderList.getByTestId(`ChatFolder--${smallId}`).press('Enter');
      await chooseException(page, 'Always include', 'Book club');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const updatedStock = await phone.waitForStorageState({
        after: withCustomUnknown,
        predicate: state =>
          state.findRecord(smallRecord)?.record.chatFolder.includedRecipients
            ?.length === 3,
      });
      const updatedSmall =
        updatedStock.findRecord(smallRecord)?.record.chatFolder;
      expect(updatedSmall).toMatchObject({
        name: 'Small',
        includeAllGroupChats: true,
        $unknown: [customUnknownField],
      });
      expect(Object.keys(updatedSmall ?? {})).not.toContain('groupSizeRule');
      await page.getByRole('tab', { name: 'Chats' }).click();
      await tab('Loose ends').click();
      await expect(row('Book club')).toHaveCount(0);

      await inbox.getByRole('button', { name: 'Select chats' }).press('Enter');
      for (const id of [work.id, night.id, direct.device.aci]) {
        // oxlint-disable-next-line no-await-in-loop -- Keep each keyboard toggle in order.
        await inbox
          .getByTestId(id)
          .locator('input[type="checkbox"]')
          .press('Space');
      }
      await inbox
        .getByRole('button', { name: 'Archive', exact: true })
        .press('Enter');
      await expect(tab('Loose ends')).toHaveCount(0);
      await expect(row('Book club')).toHaveCount(0);
      await tab('Small').click();
      await expect(row('Book club')).toBeVisible();
      await openSettings(page);
      await expect(allRow).toContainText('Hidden (0)');
      await allRow.press('Enter');
      await page.getByRole('switch', { name: 'Hide tab when empty' }).click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('tab', { name: 'Chats' }).click();
      await tab('Loose ends').click();
      await expect(
        inbox.getByText(
          'All chats are organized — every conversation matches one of your tabs.'
        )
      ).toBeVisible();
      await openSettings(page);
      await allRow.press('Enter');
      await page.getByRole('switch', { name: 'Hide tab when empty' }).click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('tab', { name: 'Chats' }).click();
      await expect(tab('Loose ends')).toHaveCount(0);
      const search = inbox.getByRole('textbox', {
        name: 'Search',
        exact: true,
      });
      await search.fill('Initial direct message');
      await inbox
        .locator('.module-conversation-list__item--contact-or-conversation')
        .filter({ hasText: 'Initial direct message' })
        .click();
      await expect(
        page
          .getByTestId(String(directMessageTimestamp))
          .getByText('Initial direct message', { exact: true })
      ).toBeVisible();
      await expect(tab('Loose ends')).toHaveCount(0);
      await search.press('Escape');
      await row('Book club').click();
      await direct.sendText(desktop, 'This chat is uncategorized again', {
        timestamp: bootstrap.getTimestamp(),
      });
      await expect(tab('Loose ends')).toBeVisible();
      await expect(row('Book club')).toBeVisible();

      await app.close();
      app = await bootstrap.startApp();
      const restarted = await app.getWindow();
      await expect
        .poll(() => readOverlay(restarted))
        .toMatchObject({ catchAll: { customName: 'Loose ends' } });
      const smallSettings = (window: Page) =>
        window.getByTestId(`ChatFolder--${smallId}`);
      const legacySettings = (await readOverlay(restarted))?.rules?.[smallId]
        ?.groupSizeRule;
      await openSettings(restarted);
      await smallSettings(restarted).press('Enter');
      await restarted
        .getByRole('button', { name: 'Use advanced rules' })
        .click();
      await restarted
        .getByRole('button', { name: 'Or match another set' })
        .click();
      await selectAxoOption(
        restarted,
        restarted.getByRole('combobox', { name: 'Sort by', exact: true }),
        { name: 'Chat name', exact: true }
      );
      await restarted
        .getByRole('switch', { name: 'Pinned chats first' })
        .uncheck();
      await restarted
        .getByRole('list', { name: 'Matched chats' })
        .getByRole('button', { name: /Direct message/ })
        .click();
      const why = restarted.getByText('A set matched', { exact: true });
      await expect(why).toBeVisible();
      await why.scrollIntoViewIfNeeded();
      await expect(
        restarted.getByText('Chat type is Direct chat', { exact: true })
      ).toBeVisible();
      await bootstrap.screenshotWindow(restarted, this.test?.fullTitle());
      await restarted
        .getByRole('button', { name: 'Save', exact: true })
        .click();
      await expect(smallSettings(restarted)).toContainText('Direct chat');
      await restarted.getByRole('tab', { name: 'Chats' }).click();
      await expect(
        restarted.locator('#LeftPane').getByText('Loose ends', { exact: true })
      ).toHaveCount(0);

      await app.close();
      app = await bootstrap.startApp();
      const advancedRestart = await app.getWindow();
      const advancedInbox = advancedRestart.locator('#LeftPane');
      await advancedInbox.getByText('Small', { exact: true }).click();
      await expect(
        advancedInbox.getByText('Direct message', { exact: true })
      ).toBeVisible();
      const resultingNames = advancedInbox.locator(
        '.module-conversation-list__item--contact-or-conversation__content__header__name'
      );
      await expect(resultingNames).toHaveText([
        'Book club',
        'Direct message',
        'Family',
      ]);
      const local = (await readOverlay(advancedRestart))?.rules?.[smallId];
      expect(local?.groupSizeRule).toEqual(legacySettings);
      expect(local?.criteria?.sort).toMatchObject({
        primary: 'alphabetical',
        pinnedFirst: false,
      });
      const stockAfterAdvanced = await phone.expectStorageState(
        'after local advanced criteria save'
      );
      expect(
        stockAfterAdvanced.findRecord(smallRecord)?.record.chatFolder
      ).toEqual(updatedSmall);

      await openSettings(advancedRestart);
      await smallSettings(advancedRestart).press('Enter');
      await advancedRestart
        .getByRole('button', { name: 'Use simple rules' })
        .click();
      await expect(
        advancedRestart
          .getByRole('radiogroup', { name: 'Group chats' })
          .getByRole('radio', { name: 'Small groups' })
      ).toBeChecked();
      await advancedRestart
        .getByRole('button', { name: 'Save', exact: true })
        .click();
      await advancedRestart.getByRole('tab', { name: 'Chats' }).click();
      await advancedInbox.getByText('Loose ends', { exact: true }).click();
      await expect(
        advancedInbox.getByText('Direct message', { exact: true })
      ).toBeVisible();
      const restored = (await readOverlay(advancedRestart))?.rules?.[smallId];
      expect(restored?.groupSizeRule).toEqual(legacySettings);
      expect(restored?.criteria).toBeUndefined();

      const beforeTombstone = await phone.expectStorageState(
        'before remote smart tab deletion'
      );
      const deleted = await phone.setStorageState(
        beforeTombstone.updateRecord(smallRecord, record => ({
          record: 'chatFolder',
          chatFolder: {
            ...record.chatFolder,
            deletedAtTimestampMs: BigInt(Date.now()),
          },
        }))
      );
      await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
      await app.waitForManifestVersion(deleted.version);
      await expect
        .poll(
          async () => (await readOverlay(advancedRestart))?.rules?.[smallId]
        )
        .toBeUndefined();
      expect((await readOverlay(advancedRestart))?.catchAll?.customName).toBe(
        'Loose ends'
      );
      await app.unlink();
      await app.waitForUnlink();
      await expect.poll(() => readOverlay(advancedRestart)).toBeUndefined();
    } finally {
      try {
        if (app) {
          await bootstrap.maybeSaveLogs(this.test, app);
          await app.close();
        }
      } finally {
        await bootstrap.teardown();
      }
    }
  });
});
