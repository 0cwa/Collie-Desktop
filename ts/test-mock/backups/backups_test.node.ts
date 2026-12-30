// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import fs, { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import os from 'node:os';
import createDebug from 'debug';
import type { PrimaryDevice } from '@signalapp/mock-server';
import {
  EMPTY_DATA_MESSAGE,
  Proto,
  StorageState,
} from '@signalapp/mock-server';
import { assert } from 'chai';
import { expect } from 'playwright/test';

import * as Bytes from '../../Bytes.std.ts';
import { generateStoryDistributionId } from '../../types/StoryDistributionId.std.ts';
import { MY_STORY_ID } from '../../types/Stories.std.ts';
import { generateBackup } from '../../test-helpers/generateBackup.node.ts';
import { APPLICATION_OCTET_STREAM, IMAGE_PNG } from '../../types/MIME.std.ts';
import { uuidToBytes } from '../../util/uuidToBytes.std.ts';
import * as durations from '../../util/durations/index.std.ts';
import type { App } from '../playwright.node.ts';
import { Bootstrap, type LinkOptionsType } from '../bootstrap.node.ts';
import {
  getMessageInTimelineByTimestamp,
  sendTextMessage,
  sendReaction,
  getLoadedImagesInside,
} from '../helpers.node.ts';
import { toBase64 } from '../../Bytes.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { BackupLevel } from '../../services/backups/types.std.ts';
import {
  getLocalBackupPathForMediaName,
  getLocalBackupSnapshotDirectory,
  readLocalBackupFilesList,
} from '../../services/backups/util/localBackup.node.ts';
import { generateNotificationProfileId } from '../../types/NotificationProfile-node.node.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { Emoji } from '@signalapp/emoji';
import { FakeEmoji } from '../../test-helpers/fakeEmoji.std.ts';

export const debug = createDebug('mock:test:backups');

const IdentifierType = Proto.ManifestRecord.Identifier.Type;

const DISTRIBUTION1 = generateStoryDistributionId();

const CAT_PATH = join(
  __dirname,
  '..',
  '..',
  '..',
  'fixtures',
  'cat-screenshot.png'
);

describe('backups', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    bootstrap = new Bootstrap();
    await bootstrap.init();
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }

    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('applies the local message age limit from Settings', async () => {
    const { contacts, phone } = bootstrap;
    const [friend] = contacts as [PrimaryDevice];
    await phone.setStorageState(
      StorageState.getEmpty()
        .addContact(friend, {
          identityKey: friend.publicKey.serialize(),
          profileKey: friend.profileKey.serialize(),
          whitelisted: true,
        })
        .pin(friend)
    );
    app = await bootstrap.link();
    const { desktop } = bootstrap;
    const page = await app.getWindow();
    await page.getByTestId(friend.device.aci).click();

    const old = bootstrap.getTimestamp();
    const recent = bootstrap.getTimestamp();
    await sendTextMessage({
      from: friend,
      to: desktop,
      desktop,
      text: 'Old message',
      timestamp: old,
    });
    await sendTextMessage({
      from: friend,
      to: desktop,
      desktop,
      text: 'Recent message',
      timestamp: recent,
    });
    await expect(getMessageInTimelineByTimestamp(page, recent)).toBeVisible();
    await page.evaluate(
      async ({ oldSentAt, recentSentAt, oldReceipt, newReceipt }) => {
        const { SignalCI } = globalThis.window;
        if (!SignalCI) {
          throw new Error('Expected the synthetic app to expose SignalCI');
        }
        await SignalCI.setMessageReceivedAtForTest(oldSentAt, oldReceipt);
        await SignalCI.setMessageReceivedAtForTest(recentSentAt, newReceipt);
      },
      {
        oldSentAt: old,
        recentSentAt: recent,
        oldReceipt: Date.now() - 15 * durations.DAY,
        newReceipt: Date.now() - durations.DAY,
      }
    );
    assert.lengthOf(await app.getMessagesInDBBySentAt(old), 1);
    assert.lengthOf(await app.getMessagesInDBBySentAt(recent), 1);

    await page.getByRole('tab', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Data usage' }).click();
    await page.getByRole('button', { name: 'Maximum message age' }).click();
    const dialog = page.getByRole('dialog', { name: 'Maximum message age' });
    await expect(
      dialog.getByRole('textbox', { name: 'Age in days' })
    ).toHaveValue('');
    await dialog.getByRole('textbox', { name: 'Age in days' }).fill('10');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => app.getMessagesInDBBySentAt(old)).toHaveLength(0);
    assert.lengthOf(await app.getMessagesInDBBySentAt(recent), 1);
  });

  it('asks before restoring an older local backup and honors the selected age', async () => {
    const { contacts, phone, server } = bootstrap;
    const [friend] = contacts as [PrimaryDevice];
    await phone.setStorageState(
      StorageState.getEmpty()
        .updateAccount({
          profileKey: phone.profileKey.serialize(),
          givenName: phone.profileName,
        })
        .addContact(friend, {
          identityKey: friend.publicKey.serialize(),
          profileKey: friend.profileKey.serialize(),
          whitelisted: true,
        })
        .pin(friend)
    );
    app = await bootstrap.link();
    const { desktop } = bootstrap;
    const sourcePage = await app.getWindow();
    await sourcePage.getByTestId(friend.device.aci).click();

    const send = async (dataMessage: Partial<Proto.DataMessage.Params>) => {
      const timestamp = bootstrap.getTimestamp();
      await friend.sendRaw(
        desktop,
        {
          content: {
            dataMessage: {
              ...EMPTY_DATA_MESSAGE,
              ...dataMessage,
              timestamp: BigInt(timestamp),
            },
          },
          pniSignatureMessage: null,
          senderKeyDistributionMessage: null,
        },
        { timestamp }
      );
      await expect(
        getMessageInTimelineByTimestamp(sourcePage, timestamp)
      ).toBeVisible();
      return timestamp;
    };

    const photo = await bootstrap.encryptAndStoreAttachmentOnCDN(
      await readFile(CAT_PATH),
      IMAGE_PNG
    );
    const old = await send({ body: 'Older history' });
    const intermediate = await send({ body: 'Between four and five days old' });
    const retained = await send({
      body: 'Keep this photo until its original deadline',
      attachments: [photo],
      expireTimer: (2 * durations.DAY) / durations.SECOND,
    });
    const viewOnce = await send({ attachments: [photo], isViewOnce: true });
    await expect(
      getLoadedImagesInside(
        getMessageInTimelineByTimestamp(sourcePage, retained)
      )
    ).toBeVisible();
    await expect
      .poll(async () => {
        const [message] = await app.getMessagesInDBBySentAt(retained);
        return Boolean(message?.expirationStartTimestamp);
      })
      .toBe(true);

    const oldReceipt = Date.now() - 20 * durations.DAY;
    await sourcePage.evaluate(
      async ({
        oldSentAt,
        oldReceivedAt,
        intermediateSentAt,
        intermediateReceivedAt,
      }) => {
        const { SignalCI } = globalThis.window;
        if (!SignalCI) {
          throw new Error('Expected the synthetic app to expose SignalCI');
        }
        await SignalCI.setMessageReceivedAtForTest(oldSentAt, oldReceivedAt);
        await SignalCI.setMessageReceivedAtForTest(
          intermediateSentAt,
          intermediateReceivedAt
        );
      },
      {
        oldSentAt: old,
        oldReceivedAt: oldReceipt,
        intermediateSentAt: intermediate,
        intermediateReceivedAt: Date.now() - 4.5 * durations.DAY,
      }
    );
    const [originalOld] = await app.getMessagesInDBBySentAt(old);
    const [originalRecent] = await app.getMessagesInDBBySentAt(retained);
    strictAssert(
      originalOld?.received_at_ms === oldReceipt,
      'old history was backdated'
    );
    strictAssert(originalRecent, 'active disappearing message exists');

    const backupsBaseDir = await fs.mkdtemp(join(os.tmpdir(), 'SignalBackups'));
    const snapshotDir = getLocalBackupSnapshotDirectory(
      backupsBaseDir,
      Date.now() - 10 * durations.DAY
    );
    await fs.rename(await app.exportLocalBackup(backupsBaseDir), snapshotDir);

    async function configureDeviceAgeLimit(page: typeof sourcePage, days = 30) {
      await page.evaluate(async limit => {
        const { SignalCI } = globalThis.window;
        if (!SignalCI) {
          throw new Error('Expected the synthetic app to expose SignalCI');
        }
        await SignalCI.setMessageAgeLimitDays(limit);
      }, days);
    }

    // Cancel a new selection after previously staging without a limit.
    // The earlier choice must not carry over to the next link.
    await app.stageLocalBackupForImport(snapshotDir);
    await configureDeviceAgeLimit(sourcePage);
    const beforeCancel = await readFile(join(snapshotDir, 'main'));
    const [cancel, cancelClick] = await Promise.allSettled([
      app.stageLocalBackupForImport(snapshotDir),
      sourcePage
        .getByRole('dialog', { name: 'Choose how much history to import' })
        .getByRole('button', { name: 'Cancel' })
        .click(),
    ]);
    assert.equal(cancelClick.status, 'fulfilled');
    assert.equal(cancel.status, 'rejected');
    if (cancel.status === 'rejected') {
      assert.match(String(cancel.reason), /Backup import cancelled/);
    }
    assert.isFalse(
      await sourcePage.evaluate(() =>
        globalThis.window.SignalCI?.isLocalBackupStaged()
      )
    );
    assert.deepEqual((await app.getMessagesInDBBySentAt(old))[0], originalOld);
    assert.deepEqual(
      (await app.getMessagesInDBBySentAt(retained))[0],
      originalRecent
    );
    assert.deepEqual(await readFile(join(snapshotDir, 'main')), beforeCancel);

    await app.close();
    await bootstrap.eraseStorage();
    await server.removeAllCDNAttachments();
    app = await bootstrap.startApp();
    const restorePage = await app.getWindow();
    await configureDeviceAgeLimit(restorePage);

    await Promise.all([
      bootstrap.link({ app, localBackup: snapshotDir }),
      (async () => {
        const dialog = restorePage.getByRole('dialog', {
          name: 'Choose how much history to import',
        });
        await expect(dialog).toContainText(
          'This device keeps messages for up to 30 days.'
        );
        const field = dialog.getByRole('textbox', { name: 'Age in days' });
        const confirm = dialog.getByRole('button', { name: 'Continue' });
        await expect(field).toHaveValue('30');
        await field.fill('31');
        await expect(confirm).toBeDisabled();
        await field.fill('7');
        await confirm.click();
      })(),
    ]);
    await app.waitForBackupImportComplete();
    await app.waitForContactSync();

    assert.isEmpty(await app.getMessagesInDBBySentAt(old));
    assert.lengthOf(await app.getMessagesInDBBySentAt(intermediate), 1);
    const [restored] = await app.getMessagesInDBBySentAt(retained);
    strictAssert(restored, 'recent disappearing message restored');
    assert.equal(restored.body, originalRecent.body);
    assert.equal(
      restored.expirationStartTimestamp,
      originalRecent.expirationStartTimestamp
    );
    assert.equal(restored.expireTimer, originalRecent.expireTimer);
    await expect
      .poll(async () => {
        const [message] = await app.getMessagesInDBBySentAt(retained);
        return Boolean(message?.attachments?.[0]?.path);
      })
      .toBe(true);
    const [restoredViewOnce] = await app.getMessagesInDBBySentAt(viewOnce);
    assert.isTrue(restoredViewOnce?.isViewOnce);
    assert.isEmpty(restoredViewOnce?.attachments ?? []);

    assert.equal(
      await restorePage.evaluate(() =>
        globalThis.window.SignalCI?.getMessageAgeLimitDays()
      ),
      30
    );

    await app.close();
    await bootstrap.eraseStorage();
    app = await bootstrap.startApp();
    const changedLimitPage = await app.getWindow();
    // Stage without a cap, then enable one before the installer registers.
    await app.stageLocalBackupForImport(snapshotDir);
    await configureDeviceAgeLimit(changedLimitPage, 5);
    await Promise.all([
      bootstrap.link({ app }),
      (async () => {
        const dialog = changedLimitPage.getByRole('dialog', {
          name: 'Choose how much history to import',
        });
        await expect(dialog).toContainText(
          'This device keeps messages for up to 5 days.'
        );
        // Simulate a tighter cap arriving while the confirmation is open.
        await configureDeviceAgeLimit(changedLimitPage, 4);
        await dialog.getByRole('button', { name: 'Continue' }).click();
      })(),
    ]);
    await app.waitForBackupImportComplete();
    await app.waitForContactSync();
    assert.isEmpty(await app.getMessagesInDBBySentAt(intermediate));
    assert.lengthOf(await app.getMessagesInDBBySentAt(retained), 1);
  });

  async function generateTestDataThenRestoreBackup(
    thisVal: Mocha.Context,
    exportBackupFn: () => Promise<void>,
    getBootstrapLinkParams: () => LinkOptionsType
  ) {
    let state = StorageState.getEmpty();

    const { phone, contacts } = bootstrap;
    const [friend, pinned] = contacts as [PrimaryDevice, PrimaryDevice];

    state = state.updateAccount({
      profileKey: phone.profileKey.serialize(),
      givenName: phone.profileName,
      readReceipts: true,
      hasCompletedUsernameOnboarding: true,
      backupTier: BigInt(BackupLevel.Paid),
    });

    state = state.addContact(friend, {
      identityKey: friend.publicKey.serialize(),
      profileKey: friend.profileKey.serialize(),
    });

    state = state.addContact(pinned, {
      identityKey: pinned.publicKey.serialize(),
      profileKey: pinned.profileKey.serialize(),
      whitelisted: true,
    });

    state = state.pin(pinned);

    // Create empty My Story
    state = state.addRecord({
      type: IdentifierType.STORY_DISTRIBUTION_LIST,
      record: {
        storyDistributionList: {
          allowsReplies: true,
          identifier: uuidToBytes(MY_STORY_ID),
          isBlockList: true,
          name: MY_STORY_ID,
          recipientServiceIdsBinary: [pinned.device.aciBinary],
          deletedAtTimestamp: null,
        },
      },
    });

    state = state.addRecord({
      type: IdentifierType.STORY_DISTRIBUTION_LIST,
      record: {
        storyDistributionList: {
          allowsReplies: true,
          identifier: uuidToBytes(DISTRIBUTION1),
          isBlockList: false,
          name: 'friend',
          recipientServiceIdsBinary: [friend.device.aciBinary],
          deletedAtTimestamp: null,
        },
      },
    });

    const notificationProfileName1 = 'Work';
    const now = Date.now();
    state = state.addRecord({
      type: IdentifierType.NOTIFICATION_PROFILE,
      record: {
        notificationProfile: {
          id: Bytes.fromHex(generateNotificationProfileId()),
          name: notificationProfileName1,
          color: 0xffff0000,
          createdAtMs: BigInt(now),
          allowAllCalls: true,
          emoji: null,
          allowAllMentions: null,
          allowedMembers: null,
          scheduleEnabled: null,
          scheduleStartTime: null,
          scheduleEndTime: null,
          scheduleDaysEnabled: null,
          deletedAtTimestampMs: null,
        },
      },
    });

    const notificationProfileName2 = 'Driving';
    state = state.addRecord({
      type: IdentifierType.NOTIFICATION_PROFILE,
      record: {
        notificationProfile: {
          id: Bytes.fromHex(generateNotificationProfileId()),
          name: notificationProfileName2,
          color: 0xff00ff00,
          createdAtMs: BigInt(now + 1),
          allowAllMentions: true,
          emoji: null,
          allowAllCalls: null,
          allowedMembers: null,
          scheduleEnabled: null,
          scheduleStartTime: null,
          scheduleEndTime: null,
          scheduleDaysEnabled: null,
          deletedAtTimestampMs: null,
        },
      },
    });

    await phone.setStorageState(state);

    app = await bootstrap.link();

    const { desktop, server } = bootstrap;

    {
      const window = await app.getWindow();
      debug('wait for storage service sync to finish');

      const leftPane = window.locator('#LeftPane');
      const contact = leftPane.locator(
        `[data-testid="${pinned.device.aci}"] >> "${pinned.profileName}"`
      );
      await contact.click();

      debug('setting bubble color');
      const conversationStack = window.locator('.Inbox__conversation-stack');
      await conversationStack
        .getByRole('button', { name: 'More Info' })
        .click();

      await window.getByRole('menuitem', { name: 'Chat settings' }).click();

      await conversationStack
        .getByRole('button', { name: 'Chat color' })
        .click();
      await conversationStack.getByRole('option', { name: 'infrared' }).click();

      const backButton = conversationStack.locator(
        '.ConversationPanel__header__back-button'
      );
      // Go back from colors
      await backButton.first().click();
      // Go back from settings
      await backButton.last().click();
    }

    const sends = new Array<Promise<void>>();

    for (let i = 0; i < 5; i += 1) {
      sends.push(
        sendTextMessage({
          from: phone,
          to: pinned,
          text: `to pinned ${i}`,
          desktop,
          timestamp: bootstrap.getTimestamp(),
        })
      );

      const theirTimestamp = bootstrap.getTimestamp();

      sends.push(
        sendTextMessage({
          from: friend,
          to: desktop,
          text: `msg ${i}`,
          desktop,
          timestamp: theirTimestamp,
        })
      );

      const ourTimestamp = bootstrap.getTimestamp();

      sends.push(
        sendTextMessage({
          from: phone,
          to: friend,
          text: `respond ${i}`,
          desktop,
          timestamp: ourTimestamp,
        })
      );

      const reactionTimestamp = bootstrap.getTimestamp();
      sends.push(
        sendReaction({
          from: friend,
          to: desktop,
          targetAuthor: desktop,
          targetMessageTimestamp: ourTimestamp,
          reactionTimestamp,
          desktop,
          emoji: Emoji.getDefaultVariant(FakeEmoji.THUMBS_UP),
        })
      );
    }

    const catTimestamp = bootstrap.getTimestamp();
    const plaintextCat = await readFile(CAT_PATH);
    const ciphertextCat = await bootstrap.encryptAndStoreAttachmentOnCDN(
      plaintextCat,
      IMAGE_PNG
    );
    sends.push(
      sendTextMessage({
        from: pinned,
        to: desktop,
        text: 'cat photo',
        desktop,
        timestamp: catTimestamp,
        attachments: [ciphertextCat],
      })
    );

    await Promise.all(sends);

    let catPlaintextHash: string;
    {
      const window = await app.getWindow();
      await getLoadedImagesInside(
        getMessageInTimelineByTimestamp(window, catTimestamp)
      ).waitFor();

      const [catMessage] = await app.getMessagesBySentAt(catTimestamp);
      const [image] = catMessage?.attachments ?? [];
      strictAssert(image?.plaintextHash, 'plaintextHash was calculated');
      strictAssert(image.digest, 'digest was calculated at download time');
      strictAssert(
        ciphertextCat.digest,
        'digest was calculated at upload time'
      );
      assert.strictEqual(image.digest, toBase64(ciphertextCat.digest));
      catPlaintextHash = image.plaintextHash;
    }

    await exportBackupFn();

    const comparator = await bootstrap.createScreenshotComparator(
      app,
      async (window, snapshot) => {
        const leftPane = window.locator('#LeftPane');
        const pinnedElem = leftPane.locator(
          `[data-testid="${pinned.device.aci}"] >> "cat photo"`
        );

        debug('Waiting for messages to pinned contact to come through');
        await pinnedElem.click();
        await window
          .locator('.ConversationPanel')
          .locator('.module-message', { hasText: 'cat photo' })
          .waitFor();

        debug('Waiting for pinned conversation to be marked read');
        await expect(
          leftPane
            .getByTestId(pinned.device.aci)
            .locator(
              '.module-conversation-list__item--contact-or-conversation__unread-indicator'
            )
        ).toBeHidden();

        const contactElem = leftPane.locator(
          `[data-testid="${friend.device.aci}"] >> "respond 4"`
        );

        debug('Waiting for messages to regular contact to come through');
        await contactElem.waitFor();

        await snapshot('styled bubbles');

        debug('Waiting for unread count');
        const unreadCount = leftPane
          .locator(
            '.module-conversation-list__item--contact-or-conversation__unread-indicator.module-conversation-list__item--contact-or-conversation__unread-indicator--unread-messages'
          )
          .last();
        await unreadCount.waitFor();

        debug('Going into the conversation');
        await contactElem.click();
        await window
          .locator('.ConversationPanel')
          .locator('.module-message', { hasText: 'respond 4' })
          .waitFor();

        debug('Waiting for conversation to be marked read');
        await unreadCount.waitFor({ state: 'hidden' });

        debug('Switching to stories nav tab');
        await window.getByTestId('NavTabsItem--Stories').click();

        debug('Opening story privacy');
        await window
          .locator('.NavSidebar__HeaderActions')
          .getByRole('button', { name: 'More actions' })
          .click();
        await window.getByRole('menuitem', { name: 'Story Privacy' }).click();

        const dialog = window.getByRole('dialog', { name: 'Story privacy' });
        await dialog.waitFor();
        await expect(
          window.locator('.StoriesSettingsModal .module-modal-host__overlay')
        ).toHaveCSS('opacity', '1');

        await snapshot('story privacy');

        debug('Closing story privacy dialog');
        await dialog.getByRole('button', { name: 'Close' }).click();
        await dialog.waitFor({ state: 'detached' });

        debug('Switching to settings tab');
        await window.getByRole('tab', { name: 'Settings' }).click();

        debug('Opening Notification Profiles list screen');
        await window.getByRole('button', { name: 'Notifications' }).click();
        await window
          .getByRole('button', { name: 'Notification profiles' })
          .click();
        await expect(
          window.getByTestId(`EditProfile--${notificationProfileName1}`)
        ).toBeVisible();
        await expect(
          window.getByTestId(`EditProfile--${notificationProfileName2}`)
        ).toBeVisible();

        await snapshot('notification profile list');
      },
      thisVal.test
    );

    await app.close();

    // Restart
    await bootstrap.eraseStorage();
    await server.removeAllCDNAttachments();
    const bootstrapLinkParams = getBootstrapLinkParams();
    app = await bootstrap.link(bootstrapLinkParams);
    await app.waitForBackupImportComplete();

    // Make sure that contact sync happens after backup import, otherwise the
    // app won't show contacts as "system"
    await app.waitForContactSync();

    debug('Waiting for attachments to be downloaded');
    {
      const window = await app.getWindow();
      await window
        .locator('.BackupMediaDownloadProgress__button-close')
        .click();
    }

    {
      const [catMessage] = await app.getMessagesBySentAt(catTimestamp);
      const [image] = catMessage?.attachments ?? [];
      if (!bootstrapLinkParams.localBackup) {
        strictAssert(
          image?.digest,
          'digest was calculated after download from media tier'
        );
        assert.strictEqual(image.digest, toBase64(ciphertextCat.digest));
      }
      assert.strictEqual(image?.plaintextHash, catPlaintextHash);
    }

    await comparator(app);
  }

  it('exports and imports local backup', async function () {
    let snapshotDir: string;

    await generateTestDataThenRestoreBackup(
      this,
      async () => {
        const backupsBaseDir = await fs.mkdtemp(
          join(os.tmpdir(), 'SignalBackups')
        );
        snapshotDir = await app.exportLocalBackup(backupsBaseDir);
        assert.exists(
          snapshotDir,
          'Local backup export should return backup dir'
        );
      },
      () => ({ localBackup: snapshotDir })
    );
  });

  it('restores a selective local backup without excluded media or changed deadlines', async () => {
    const { contacts, phone, server } = bootstrap;
    const [friend] = contacts as [PrimaryDevice];
    await phone.setStorageState(
      StorageState.getEmpty()
        .addContact(friend, {
          identityKey: friend.publicKey.serialize(),
          profileKey: friend.profileKey.serialize(),
          whitelisted: true,
        })
        .pin(friend)
    );
    app = await bootstrap.link();
    const { desktop } = bootstrap;
    const window = await app.getWindow();
    await window.getByTestId(friend.device.aci).click();

    const [photo, file] = await Promise.all([
      bootstrap.encryptAndStoreAttachmentOnCDN(
        await readFile(CAT_PATH),
        IMAGE_PNG
      ),
      bootstrap.encryptAndStoreAttachmentOnCDN(
        Buffer.from('Synthetic backup test attachment'),
        APPLICATION_OCTET_STREAM
      ),
    ]);

    const send = async (dataMessage: Partial<Proto.DataMessage.Params>) => {
      const timestamp = bootstrap.getTimestamp();
      await friend.sendRaw(
        desktop,
        {
          content: {
            dataMessage: {
              ...EMPTY_DATA_MESSAGE,
              ...dataMessage,
              timestamp: BigInt(timestamp),
            },
          },
          pniSignatureMessage: null,
          senderKeyDistributionMessage: null,
        },
        { timestamp }
      );
      await expect(
        getMessageInTimelineByTimestamp(window, timestamp)
      ).toBeVisible();
      return timestamp;
    };

    const photoTimestamp = await send({
      body: 'Photo and caption with a timer',
      attachments: [photo],
      expireTimer: (2 * durations.DAY) / durations.SECOND,
    });
    const fileTimestamp = await send({
      attachments: [{ ...file, fileName: 'example.bin' }],
    });
    const shortLivedTimestamp = await send({
      body: 'Short-lived message',
      expireTimer: 600,
    });
    const viewOnceTimestamp = await send({
      attachments: [photo],
      isViewOnce: true,
    });

    await expect
      .poll(async () => {
        const [message] = await app.getMessagesInDBBySentAt(photoTimestamp);
        return Boolean(
          message?.attachments?.[0]?.path && message.expirationStartTimestamp
        );
      })
      .toBe(true);
    await expect
      .poll(async () => {
        const [message] = await app.getMessagesInDBBySentAt(fileTimestamp);
        return Boolean(message?.attachments?.[0]?.path);
      })
      .toBe(true);
    const [original] = await app.getMessagesInDBBySentAt(photoTimestamp);
    strictAssert(original, 'original photo message exists');

    const backupsBaseDir = await fs.mkdtemp(join(os.tmpdir(), 'SignalBackups'));
    const fullSnapshot = getLocalBackupSnapshotDirectory(
      backupsBaseDir,
      Date.now() - durations.DAY
    );
    // Keep an earlier snapshot in the same folder to exercise file reuse.
    // Local snapshot names have one-second precision.
    await fs.rename(await app.exportLocalBackup(backupsBaseDir), fullSnapshot);
    await window.evaluate(async folder => {
      const { SignalCI } = globalThis.window;
      if (!SignalCI) {
        throw new Error('Expected the synthetic app to expose SignalCI');
      }
      await SignalCI.configureLocalBackup(folder);
    }, backupsBaseDir);
    await window.getByRole('tab', { name: 'Settings' }).click();
    await window.getByRole('button', { name: 'Backups', exact: true }).click();
    await window
      .getByRole('region', { name: 'Other ways to back up' })
      .getByRole('button', { name: 'Manage', exact: true })
      .click();
    await window.getByRole('button', { name: 'Back up now' }).click();
    const dialog = window.getByRole('dialog', {
      name: 'Choose attachments for this backup',
    });
    await expect(
      dialog.getByRole('checkbox', { name: 'Photos' })
    ).toBeChecked();
    for (const name of [
      'Videos',
      'Audio and voice messages',
      'Other attachments',
    ]) {
      const checkbox = dialog.getByRole('checkbox', { name });
      // oxlint-disable-next-line no-await-in-loop
      await expect(checkbox).toBeChecked();
      // oxlint-disable-next-line no-await-in-loop
      await checkbox.click();
    }
    await dialog.getByRole('button', { name: 'Back up now' }).click();
    await expect(
      window.getByRole('dialog', { name: 'Backup export complete' })
    ).toBeVisible();
    const [snapshotDir] = (await fs.readdir(backupsBaseDir))
      .filter(dir => dir.startsWith('signal-backup-'))
      .map(dir => join(backupsBaseDir, dir))
      .filter(dir => dir !== fullSnapshot);
    strictAssert(
      snapshotDir,
      'Backup settings produced a new encrypted snapshot'
    );
    const fullFiles = await readLocalBackupFilesList(fullSnapshot);
    const selectedFiles = await readLocalBackupFilesList(snapshotDir);
    assert.lengthOf(fullFiles, 2);
    assert.lengthOf(selectedFiles, 1);
    assert.include(fullFiles, selectedFiles[0]);
    const [excludedMediaName] = fullFiles.filter(
      mediaName => !selectedFiles.includes(mediaName)
    );
    strictAssert(excludedMediaName, 'one file excluded from this snapshot');
    await fs.access(
      getLocalBackupPathForMediaName({
        backupsBaseDir,
        mediaName: excludedMediaName,
      })
    );

    const [originalFile] = await app.getMessagesInDBBySentAt(fileTimestamp);
    assert.isString(originalFile?.attachments?.[0]?.path);

    await app.close();
    await bootstrap.eraseStorage();
    await server.removeAllCDNAttachments();
    app = await bootstrap.link({ localBackup: snapshotDir });
    await app.waitForBackupImportComplete();
    await app.waitForContactSync();

    const [restoredPhoto] = await app.getMessagesInDBBySentAt(photoTimestamp);
    strictAssert(restoredPhoto, 'photo message restored');
    assert.equal(restoredPhoto.body, original.body);
    assert.equal(restoredPhoto.expireTimer, original.expireTimer);
    assert.equal(
      restoredPhoto.expirationStartTimestamp,
      original.expirationStartTimestamp
    );
    await expect
      .poll(async () => {
        const [message] = await app.getMessagesInDBBySentAt(photoTimestamp);
        return message?.attachments?.[0]?.plaintextHash;
      })
      .toEqual(original.attachments?.[0]?.plaintextHash);
    await expect
      .poll(async () => {
        const [message] = await app.getMessagesInDBBySentAt(photoTimestamp);
        return Boolean(message?.attachments?.[0]?.path);
      })
      .toBe(true);

    const [restoredFile] = await app.getMessagesInDBBySentAt(fileTimestamp);
    const [unavailable] = restoredFile?.attachments ?? [];
    strictAssert(unavailable, 'attachment-only message restored');
    assert.equal(unavailable.fileName, 'example.bin');
    assert.isTrue(unavailable.error);
    assert.isUndefined(unavailable.path);
    assert.isUndefined(unavailable.localBackupPath);
    assert.isUndefined(unavailable.cdnKey);
    assert.isUndefined(unavailable.backupCdnNumber);
    assert.isEmpty(await app.getMessagesInDBBySentAt(shortLivedTimestamp));
    const [viewOnce] = await app.getMessagesInDBBySentAt(viewOnceTimestamp);
    assert.isTrue(viewOnce?.isViewOnce);
    assert.isEmpty(viewOnce?.attachments ?? []);
  });

  it('exports and imports regular backup', async function () {
    await generateTestDataThenRestoreBackup(
      this,
      async () => {
        await app.uploadBackup();
      },
      () => ({})
    );
  });

  it('imports ephemeral backup', async () => {
    const ephemeralBackupKey = randomBytes(32);
    const cdnKey = randomBytes(16).toString('hex');

    const { phone, server } = bootstrap;

    const contact1 = generateAci();
    const contact2 = generateAci();

    phone.ephemeralBackupKey = ephemeralBackupKey;

    // Store backup attachment in transit tier
    const { stream: backupStream } = generateBackup({
      aci: phone.device.aci,
      profileKey: phone.profileKey.serialize(),
      mediaRootBackupKey: phone.mediaRootBackupKey,
      backupKey: ephemeralBackupKey,
      conversations: 2,
      conversationAcis: [contact1, contact2],
      messages: 50,
    });

    await server.storeAttachmentOnCdn(3, cdnKey, backupStream);

    app = await bootstrap.link({
      ephemeralBackup: {
        cdn: 3,
        key: cdnKey,
      },
    });

    await app.waitForBackupImportComplete();

    const window = await app.getWindow();

    const leftPane = window.locator('#LeftPane');

    const contact1Elem = leftPane.locator(
      `[data-testid="${contact1}"] >> "Message 48"`
    );
    const contact2Elem = leftPane.locator(
      `[data-testid="${contact2}"] >> "Message 49"`
    );
    await contact1Elem.waitFor();

    await contact2Elem.click();
    await window.locator('.module-message >> "Message 33"').waitFor();
  });

  it('handles remote ephemeral backup cancellation', async () => {
    const ephemeralBackupKey = randomBytes(32);

    const { phone, server } = bootstrap;

    phone.ephemeralBackupKey = ephemeralBackupKey;

    app = await bootstrap.link({
      ephemeralBackup: {
        error: 'RELINK_REQUESTED',
      },
    });

    const window = await app.getWindow();
    const modal = window.getByRole('alertdialog', {
      name: 'Error transferring your messages',
    });

    await modal.waitFor();

    await modal.getByRole('button', { name: 'Retry' }).click();

    await window
      .locator('.module-InstallScreenQrCodeNotScannedStep__qr-code--loaded')
      .waitFor();

    debug('waiting for provision');
    const provision = await server.waitForProvision();

    debug('waiting for provision URL');
    const provisionURL = await app.waitForProvisionURL();

    debug('completing provision');
    await provision.complete({
      provisionURL,
      primaryDevice: phone,
    });
  });
});
