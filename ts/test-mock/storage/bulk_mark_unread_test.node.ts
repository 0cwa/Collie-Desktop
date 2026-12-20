// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Proto } from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect } from 'playwright/test';
import { v4 as generateUuid } from 'uuid';
import * as durations from '../../util/durations/index.std.ts';
import { sleep } from '../../util/sleep.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { uuidToBytes } from '../../util/uuidToBytes.std.ts';
import { initStorage } from './fixtures.node.ts';

describe('bulk mark unread', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  it('marks selected chats across a reorder and folder filter without changing messages', async function (this: Mocha.Context) {
    const { bootstrap, app, group } = await initStorage();
    const { phone, contacts, desktop } = bootstrap;
    try {
      const [readContact, unreadContact, neighbor, otherReadContact] = contacts;
      strictAssert(
        readContact != null &&
          unreadContact != null &&
          neighbor != null &&
          otherReadContact != null,
        'Expected contacts'
      );
      const state = await phone.expectStorageState('before bulk mark unread');
      const seeded = await phone.setStorageState(
        state
          .updateAccount({ readReceipts: true })
          .updateContact(readContact, { markedUnread: false })
          .updateContact(unreadContact, { markedUnread: false })
          .updateContact(otherReadContact, { markedUnread: false })
          .updateContact(neighbor, { markedUnread: false })
          .updateGroup(group, { markedUnread: false })
          .addRecord({
            type: Proto.ManifestRecord.Identifier.Type.CHAT_FOLDER,
            record: {
              chatFolder: {
                id: uuidToBytes(generateUuid()),
                folderType: Proto.ChatFolderRecord.FolderType.CUSTOM,
                name: 'Groups only',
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
      await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
      await app.waitForManifestVersion(seeded.version);

      await unreadContact.sendText(desktop, 'Leave this message unread', {
        timestamp: bootstrap.getTimestamp(),
        sealed: true,
      });
      await otherReadContact.sendText(desktop, 'Another chat to mark unread', {
        timestamp: bootstrap.getTimestamp(),
        sealed: true,
      });
      await neighbor.sendText(desktop, 'Leave this chat unchanged', {
        timestamp: bootstrap.getTimestamp(),
      });

      const window = await app.getWindow();
      const leftPane = window.locator('#LeftPane');
      const readRow = leftPane.getByTestId(readContact.device.aci);
      const unreadRow = leftPane.getByTestId(unreadContact.device.aci);
      const groupRow = leftPane.getByTestId(group.id);
      const otherReadRow = leftPane.getByTestId(otherReadContact.device.aci);
      const neighborRow = leftPane.getByTestId(neighbor.device.aci);
      const numberedBadge =
        '.module-conversation-list__item--contact-or-conversation__unread-indicator--unread-messages';
      const markedBadge =
        '.module-conversation-list__item--contact-or-conversation__unread-indicator--marked-unread';

      // Both fixture messages (direct and group) came from readContact.
      // Drain each read receipt before measuring the effect of the bulk action.
      async function waitForRead(
        contact: (typeof contacts)[number]
      ): Promise<void> {
        let receipt;
        do {
          // oxlint-disable-next-line eslint/no-await-in-loop -- Drain earlier delivery receipts in order.
          ({ receiptMessage: receipt } = await contact.waitForReceipt());
        } while (receipt.type !== Proto.ReceiptMessage.Type.READ);
      }
      await readRow.click();
      await waitForRead(readContact);
      await groupRow.click();
      await waitForRead(readContact);
      await otherReadRow.click();
      await waitForRead(otherReadContact);
      await neighborRow.click();
      await expect(readRow.locator(numberedBadge)).toHaveCount(0);
      await expect(unreadRow.locator(numberedBadge).first()).toHaveText('1');
      await expect(groupRow.locator(numberedBadge)).toHaveCount(0);

      const moreActions = leftPane.getByRole('button', {
        name: 'More actions',
        exact: true,
      });
      await moreActions.press('Enter');
      await window
        .getByRole('menuitem', { name: 'Select chats', exact: true })
        .press('Enter');
      const markUnread = leftPane.getByRole('button', {
        name: 'Mark as unread',
        exact: true,
      });
      await expect(markUnread).toBeDisabled();
      const readCheckbox = readRow.getByRole('checkbox');
      const unreadCheckbox = unreadRow.getByRole('checkbox');
      const otherReadCheckbox = otherReadRow.getByRole('checkbox');
      const groupCheckbox = groupRow.getByRole('checkbox');
      await readCheckbox.press('Space');
      await unreadCheckbox.press('Space');
      await expect(
        leftPane.getByRole('button', { name: 'Mark read', exact: true })
      ).toBeEnabled();
      await unreadCheckbox.press('Space');
      await otherReadCheckbox.press('Space');
      await groupCheckbox.press('Space');
      await expect(markUnread).toBeEnabled();

      const rows = leftPane.locator(
        '.module-conversation-list__item--contact-or-conversation'
      );
      const before = await rows.evaluateAll(items =>
        items.map(item => item.getAttribute('data-testid'))
      );
      const latest = await phone.expectStorageState(
        'before unpinning the group'
      );
      const reordered = await phone.setStorageState(latest.unpinGroup(group));
      await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
      await app.waitForManifestVersion(reordered.version);
      const after = await rows.evaluateAll(items =>
        items.map(item => item.getAttribute('data-testid'))
      );
      assert.notDeepEqual(after, before);
      await expect(readCheckbox).toBeChecked();
      await expect(otherReadCheckbox).toBeChecked();
      await expect(groupCheckbox).toBeChecked();

      await leftPane.getByText('Groups only', { exact: true }).click();
      await expect(groupCheckbox).toBeChecked();
      await expect(readRow).toBeHidden();
      await expect(otherReadRow).toBeHidden();
      await expect(
        leftPane.getByText('3 chats selected; 2 hidden by filters', {
          exact: true,
        })
      ).toBeVisible();
      const readReceipts = readContact.getReceiptQueueSize();
      const otherReadReceipts = otherReadContact.getReceiptQueueSize();
      const unreadReceipts = unreadContact.getReceiptQueueSize();

      await markUnread.press('Enter');
      const marked = await phone.waitForStorageState({
        after: reordered,
        predicate: next =>
          next.getContact(readContact)?.markedUnread === true &&
          next.getContact(otherReadContact)?.markedUnread === true &&
          next.getGroup(group)?.markedUnread === true,
      });
      assert.isFalse(marked.getContact(unreadContact)?.markedUnread);
      assert.isFalse(marked.getContact(neighbor)?.markedUnread);
      await expect(window.getByText('3 chats marked unread')).toBeVisible();
      await expect(moreActions).toBeFocused();

      await leftPane.getByText('All chats', { exact: true }).click();
      const visibleBadge = `${markedBadge}:visible`;
      await expect(readRow.locator(visibleBadge)).toBeVisible();
      await expect(readRow.locator(numberedBadge)).toHaveCount(0);
      await expect(unreadRow.locator(numberedBadge).first()).toHaveText('1');
      await expect(groupRow.locator(numberedBadge)).toHaveCount(0);
      await expect(otherReadRow.locator(visibleBadge)).toBeVisible();
      await expect(groupRow.locator(visibleBadge)).toBeVisible();
      await expect(neighborRow.locator(markedBadge)).toHaveCount(0);
      await sleep(durations.SECOND);
      assert.equal(readContact.getReceiptQueueSize(), readReceipts);
      assert.equal(otherReadContact.getReceiptQueueSize(), otherReadReceipts);
      assert.equal(unreadContact.getReceiptQueueSize(), unreadReceipts);
    } finally {
      await bootstrap.maybeSaveLogs(this.currentTest, app);
      await app.close();
      await bootstrap.teardown();
    }
  });
});
