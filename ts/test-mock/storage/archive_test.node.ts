// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import type { Group, PrimaryDevice } from '@signalapp/mock-server';
import * as durations from '../../util/durations/index.std.ts';
import type { App, Bootstrap } from './fixtures.node.ts';
import { initStorage, debug } from './fixtures.node.ts';

describe('storage service', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;
  let group: Group;

  beforeEach(async () => {
    ({ bootstrap, app, group } = await initStorage());
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }

    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('should archive/unarchive contacts', async () => {
    const { phone, contacts } = bootstrap;
    const [firstContact] = contacts as [PrimaryDevice];

    const window = await app.getWindow();

    const leftPane = window.locator('#LeftPane');
    const conversationStack = window.locator('.Inbox__conversation-stack');

    debug('archiving contact');
    {
      const state = await phone.expectStorageState('consistency check');
      const modifiedState = state
        .updateContact(firstContact, { archived: true })
        .unpin(firstContact);

      const newState = await phone.setStorageState(modifiedState);
      await phone.sendFetchStorage({
        timestamp: bootstrap.getTimestamp(),
      });

      await leftPane
        .locator(`[data-testid="${firstContact.device.aci}"]`)
        .waitFor({ state: 'hidden' });

      await leftPane
        .locator('button.module-conversation-list__item--archive-button')
        .waitFor();

      await app.waitForManifestVersion(newState.version);
    }

    debug('unarchiving pinned contact');
    {
      const state = await phone.expectStorageState('consistency check');
      const modifiedState = state
        .updateContact(firstContact, {
          archived: false,
        })
        .pin(firstContact);

      const newState = await phone.setStorageState(modifiedState);
      await phone.sendFetchStorage({
        timestamp: bootstrap.getTimestamp(),
      });

      await leftPane
        .locator(`[data-testid="${firstContact.device.aci}"]`)
        .waitFor();

      await leftPane
        .locator('button.module-conversation-list__item--archive-button')
        .waitFor({ state: 'hidden' });

      await app.waitForManifestVersion(newState.version);
    }

    debug('archive pinned contact in the app');
    {
      const state = await phone.expectStorageState('consistency check');

      await leftPane
        .locator(`[data-testid="${firstContact.device.aci}"]`)
        .click();

      const moreButton = conversationStack.getByRole('button', {
        name: 'More Info',
      });
      await moreButton.click();

      const archiveButton = window.getByRole('menuitem', {
        name: 'Archive',
        exact: true,
      });
      await archiveButton.click();

      assert.isTrue(state.isPinned(firstContact));
      assert.isFalse(state.getContact(firstContact)?.archived);
      await phone.waitForStorageState({
        after: state,
        predicate: storageState => {
          return (
            !storageState.isPinned(firstContact) &&
            storageState.getContact(firstContact)?.archived === true
          );
        },
      });
    }
  });

  it('should bulk archive and return selected conversations with keyboard controls', async () => {
    const { phone, contacts } = bootstrap;
    const [firstContact, unaffectedContact] = contacts as [
      PrimaryDevice,
      PrimaryDevice,
    ];
    const window = await app.getWindow();
    const leftPane = window.locator('#LeftPane');
    const firstRow = leftPane.locator(
      `[data-testid="${firstContact.device.aci}"]`
    );
    const groupRow = leftPane.locator(`[data-testid="${group.id}"]`);

    const stateBefore = await phone.expectStorageState('before bulk archive');
    const seededState = await phone.setStorageState(
      stateBefore.updateContact(unaffectedContact, { archived: false })
    );
    await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
    await app.waitForManifestVersion(seededState.version);
    await unaffectedContact.sendText(bootstrap.desktop, 'unaffected contact', {
      timestamp: bootstrap.getTimestamp(),
      sealed: true,
    });

    await firstRow.waitFor();
    await groupRow.waitFor();
    await leftPane
      .locator(`[data-testid="${unaffectedContact.device.aci}"]`)
      .waitFor();
    const moreActions = leftPane.getByRole('button', {
      name: 'More actions',
      exact: true,
    });
    const selectChats = window.getByRole('menuitem', {
      name: 'Select chats',
      exact: true,
    });
    async function enterSelection(): Promise<void> {
      await moreActions.press('Enter');
      await selectChats.press('Enter');
    }
    await enterSelection();

    const checkbox = firstRow.getByRole('checkbox');
    await checkbox.waitFor();
    await checkbox.focus();
    await checkbox.press('Space');
    assert.isTrue(await checkbox.isChecked());
    await leftPane
      .getByRole('heading', { name: '1 chat selected', exact: true })
      .waitFor();
    const groupCheckbox = groupRow.getByRole('checkbox');
    await groupCheckbox.focus();
    await groupCheckbox.press('Space');
    assert.isTrue(await groupCheckbox.isChecked());

    // Unpinning the group moves it below the still-pinned contact.
    // The selection remains attached to its conversation ID.
    const rowOrderBefore = await leftPane
      .locator('.module-conversation-list__item--contact-or-conversation')
      .evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')));
    const beforeReorder = await phone.expectStorageState('before reorder');
    const reordered = await phone.setStorageState(
      beforeReorder
        .updateContact(firstContact, { archived: false })
        .unpinGroup(group)
    );
    await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
    await app.waitForManifestVersion(reordered.version);
    await leftPane
      .getByRole('heading', { name: '2 chats selected', exact: true })
      .waitFor();
    assert.isTrue(await checkbox.isChecked());
    assert.isTrue(await groupCheckbox.isChecked());
    const rowOrderAfter = await leftPane
      .locator('.module-conversation-list__item--contact-or-conversation')
      .evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')));
    assert.notDeepEqual(rowOrderAfter, rowOrderBefore);

    // A linked-device update can hide a selected chat without clearing its ID.
    const hidden = await phone.setStorageState(
      reordered.updateGroup(group, { archived: true })
    );
    await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
    await app.waitForManifestVersion(hidden.version);
    await leftPane
      .getByText('2 chats selected; 1 hidden by filters', { exact: true })
      .waitFor();

    const visible = await phone.setStorageState(
      hidden.updateGroup(group, { archived: false })
    );
    await phone.sendFetchStorage({ timestamp: bootstrap.getTimestamp() });
    await app.waitForManifestVersion(visible.version);
    await leftPane
      .getByRole('heading', { name: '2 chats selected', exact: true })
      .waitFor();

    const archiveButton = leftPane.getByRole('button', {
      name: 'Archive',
      exact: true,
    });
    await archiveButton.focus();
    await archiveButton.press('Enter');
    const archivedState = await phone.waitForStorageState({
      after: visible,
      predicate: state =>
        state.getContact(firstContact)?.archived === true &&
        state.getGroup(group)?.archived === true,
    });
    const undoButton = window.getByRole('button', {
      name: 'Undo',
      exact: true,
    });
    await undoButton.focus();
    await undoButton.press('Enter');
    const restored = await phone.waitForStorageState({
      after: archivedState,
      predicate: state =>
        state.getContact(firstContact)?.archived === false &&
        state.getGroup(group)?.archived === false,
    });
    assert.isFalse(restored.getContact(firstContact)?.archived);
    assert.isFalse(restored.isGroupPinned(group));
    assert.isTrue(restored.isPinned(firstContact));

    // Archive the same two IDs again, then return them through Archived.
    await firstRow.waitFor();
    await enterSelection();
    const restoredCheckbox = firstRow.getByRole('checkbox');
    await restoredCheckbox.focus();
    await restoredCheckbox.press('Space');
    const restoredGroupCheckbox = groupRow.getByRole('checkbox');
    await restoredGroupCheckbox.focus();
    await restoredGroupCheckbox.press('Space');
    const archiveAgainButton = leftPane.getByRole('button', {
      name: 'Archive',
      exact: true,
    });
    await archiveAgainButton.focus();
    await archiveAgainButton.press('Enter');
    const archivedAgain = await phone.waitForStorageState({
      after: restored,
      predicate: state =>
        state.getContact(firstContact)?.archived === true &&
        state.getGroup(group)?.archived === true,
    });
    await firstRow.waitFor({ state: 'hidden' });
    await groupRow.waitFor({ state: 'hidden' });

    await leftPane
      .locator('button.module-conversation-list__item--archive-button')
      .click();
    const archivedRow = leftPane.locator(
      `[data-testid="${firstContact.device.aci}"]`
    );
    const archivedGroupRow = leftPane.locator(`[data-testid="${group.id}"]`);
    await archivedRow.waitFor();
    await archivedGroupRow.waitFor();
    await archivedRow.press('Control+Shift+F10');
    await selectChats.press('Enter');
    const archivedCheckbox = archivedRow.getByRole('checkbox');
    assert.isTrue(await archivedCheckbox.isChecked());
    const archivedGroupCheckbox = archivedGroupRow.getByRole('checkbox');
    await archivedGroupCheckbox.focus();
    await archivedGroupCheckbox.press('Space');
    const moveToInboxButton = leftPane.getByRole('button', {
      name: 'Unarchive',
      exact: true,
    });
    await moveToInboxButton.focus();
    await moveToInboxButton.press('Enter');
    const finalState = await phone.waitForStorageState({
      after: archivedAgain,
      predicate: state =>
        state.getContact(firstContact)?.archived === false &&
        state.getGroup(group)?.archived === false,
    });
    assert.isFalse(finalState.getGroup(group)?.archived);
    assert.isFalse(finalState.getContact(unaffectedContact)?.archived);
    await leftPane.getByRole('button', { name: 'Back to inbox' }).click();
    await firstRow.waitFor();
    await enterSelection();
    const finalCheckbox = firstRow.getByRole('checkbox');
    await finalCheckbox.press('Space');
    assert.isTrue(await finalCheckbox.isChecked());
    await finalCheckbox.press('Escape');
    await moreActions.waitFor();
    assert.isTrue(
      await moreActions.evaluate(
        element => element === element.ownerDocument.activeElement
      )
    );

    for (const width of [360, 390, 420]) {
      // oxlint-disable-next-line no-await-in-loop -- Resize the same window in sequence.
      await window.setViewportSize({ width, height: 844 });
      // oxlint-disable-next-line no-await-in-loop -- Measure before the next resize.
      const bounds = await leftPane.getByRole('separator').evaluate(handle => ({
        documentWidth: handle.ownerDocument.documentElement.scrollWidth,
        right: handle.getBoundingClientRect().right,
      }));
      assert.strictEqual(bounds.documentWidth, width);
      assert.isAtMost(bounds.right, width);
    }
  });
});
