// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';
import { v4 as generateUuid } from 'uuid';
import lodash from 'lodash';
import {
  type FileHandle,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import type { ReadonlyDeep } from 'type-fest';

import * as Bytes from '../../../Bytes.std.ts';
import { reducer as rootReducer } from '../../../state/reducer.preload.ts';
import { noopAction } from '../../../state/ducks/noop.std.ts';
import {
  ComposerStep,
  ConversationVerificationState,
  OneTimeModalState,
} from '../../../state/ducks/conversationsEnums.std.ts';
import type {
  CancelVerificationDataByConversationActionType,
  ConversationMessageType,
  ConversationType,
  ConversationsStateType,
  MessageType,
  TargetedConversationChangedActionType,
  ToggleConversationInChooseMembersActionType,
  MessageChangedActionType,
  ConversationsUpdatedActionType,
} from '../../../state/ducks/conversations.preload.ts';
import {
  TARGETED_CONVERSATION_CHANGED,
  actions,
  cancelConversationVerification,
  clearCanceledConversationVerification,
  getEmptyState,
  reducer,
  updateConversationLookups,
} from '../../../state/ducks/conversations.preload.ts';
import { ReadStatus } from '../../../messages/MessageReadStatus.std.ts';
import type { SingleServePromiseIdString } from '../../../services/singleServePromise.std.ts';
import { CallMode } from '../../../types/CallDisposition.std.ts';
import type { AciString, PniString } from '../../../types/ServiceId.std.ts';
import { generateStoryDistributionId } from '../../../types/StoryDistributionId.std.ts';
import {
  getDefaultConversation,
  getDefaultConversationWithServiceId,
  getDefaultGroup,
} from '../../../test-helpers/getDefaultConversation.std.ts';
import { getDefaultAvatars } from '../../../types/Avatar.std.ts';
import {
  defaultStartDirectConversationComposerState,
  defaultChooseGroupMembersComposerState,
  defaultSetGroupMetadataComposerState,
} from '../../../test-helpers/defaultComposerStates.std.ts';
import { updateRemoteConfig } from '../../../test-helpers/RemoteConfigStub.std.ts';
import type { ShowSendAnywayDialogActionType } from '../../../state/ducks/globalModals.preload.ts';
import { SHOW_SEND_ANYWAY_DIALOG } from '../../../state/ducks/globalModals.preload.ts';
import type { StoryDistributionListsActionType } from '../../../state/ducks/storyDistributionLists.preload.ts';
import {
  HIDE_MY_STORIES_FROM,
  MARK_AS_DELETED,
  MODIFY_LIST,
  VIEWERS_CHANGED,
} from '../../../state/ducks/storyDistributionLists.preload.ts';
import { MY_STORY_ID } from '../../../types/Stories.std.ts';
import type { ReadonlyMessageAttributesType } from '../../../model-types.std.ts';
import type { AttachmentType } from '../../../types/Attachment.std.ts';
import { IMAGE_PNG } from '../../../types/MIME.std.ts';
import { ToastType } from '../../../types/Toast.std.ts';
import { SHOW_TOAST } from '../../../state/ducks/toast.dom.ts';
import { strictAssert } from '../../../util/assert.std.ts';
import { getConversationCallMode } from '../../../util/getConversationCallMode.std.ts';
import { itemStorage } from '../../../textsecure/Storage.dom.ts';
import * as Registration from '../../../util/registration.dom.ts';
import {
  getAbsoluteAttachmentPath,
  writeNewAttachmentData,
} from '../../../util/migrations.preload.ts';
import { getAvatarExportIdentity } from '../../../util/avatarUtils.preload.ts';
import {
  generateAci,
  getAciFromPrefix,
} from '../../../test-helpers/serviceIdUtils.std.ts';

const { times } = lodash;

const {
  clearGroupCreationError,
  clearInvitedServiceIdsForNewlyCreatedGroup,
  closeContactSpoofingReview,
  closeMaximumGroupSizeModal,
  closeRecommendedGroupSizeModal,
  conversationStoppedByMissingVerification,
  createGroup,
  discardMessages,
  repairNewestMessage,
  repairOldestMessage,
  resetAllChatColors,
  reviewConversationNameCollision,
  setComposeGroupAvatar,
  setComposeGroupName,
  setComposeSearchTerm,
  setPreJoinConversation,
  showArchivedConversations,
  showChooseGroupMembers,
  showConversation,
  showInbox,
  startComposing,
  startSettingGroupMetadata,
  toggleConversationInChooseMembers,
} = actions;

// can't use messageChanged action creator because it's a ThunkAction
function messageChanged(
  messageId: string,
  conversationId: string,
  data: ReadonlyMessageAttributesType
): ReadonlyDeep<MessageChangedActionType> {
  return {
    type: 'MESSAGE_CHANGED',
    payload: {
      id: messageId,
      conversationId,
      data,
    },
  };
}

// Makes files in `directory` reachable only through `flatpak-spawn`, which runs
// the command here without its own options.
async function stubNewSandbox(
  sandbox: sinon.SinonSandbox,
  directory: string
): Promise<() => void> {
  const { PATH: originalPath, container } = process.env;
  const bin = path.join(directory, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'flatpak-spawn'),
    '#!/bin/sh\nwhile case "$1" in --*) ;; *) false ;; esac; do shift; done\nexec "$@"\n',
    { mode: 0o700 }
  );
  process.env.PATH = `${bin}:${originalPath}`;
  process.env.container = 'flatpak';
  sandbox
    .stub(fs.promises, 'lstat')
    .callThrough()
    .withArgs(sinon.match(directory))
    .rejects(Object.assign(new Error('ENOTCONN'), { code: 'ENOTCONN' }));
  return () => {
    process.env.PATH = originalPath;
    if (container == null) {
      delete process.env.container;
    } else {
      process.env.container = container;
    }
  };
}

describe('both/state/ducks/conversations', () => {
  const LIST_ID_1 = generateStoryDistributionId();
  const LIST_ID_2 = generateStoryDistributionId();
  const SERVICE_ID_1 = generateAci();
  const SERVICE_ID_2 = generateAci();
  const SERVICE_ID_3 = generateAci();
  const SERVICE_ID_4 = generateAci();

  const getEmptyRootState = () =>
    rootReducer(undefined, noopAction('getEmptyRootState'));

  let createGroupStub: sinon.SinonStub;

  describe('saving attachments after the document portal restarted', () => {
    let sandbox: sinon.SinonSandbox;
    let attachment: AttachmentType;
    let directory: string;
    let dispatch: sinon.SinonSpy;
    let showSaveDialog: sinon.SinonStub;

    beforeEach(async () => {
      sandbox = sinon.createSandbox();
      dispatch = sandbox.spy();
      directory = path.join(
        window.SignalContext.config.tempPath,
        `collie-lost-access-${generateUuid()}`
      );
      attachment = {
        ...(await writeNewAttachmentData(new Uint8Array(256 * 1024))),
        contentType: IMAGE_PNG,
      };
      showSaveDialog = sandbox.stub(window.IPC, 'showSaveDialog').resolves({
        canceled: false,
        filePath: path.join(directory, 'photo.png'),
      });
      sandbox.stub(window.IPC, 'showOpenFolderDialog').resolves({
        canceled: false,
        dirPath: directory,
      });

      const originalOpen = fs.open;
      sandbox
        .stub(fs, 'open')
        .callsFake((target: fs.PathLike, ...args: Array<unknown>) => {
          if (String(target).startsWith(directory)) {
            const callback = args.at(-1) as (error: Error) => void;
            callback(
              Object.assign(new Error('ENOTCONN'), { code: 'ENOTCONN' })
            );
            return;
          }
          Reflect.apply(originalOpen, fs, [target, ...args]);
        });
    });

    afterEach(() => sandbox.restore());

    function getState() {
      const state = getEmptyRootState();
      return {
        ...state,
        user: { ...state.user, i18n: window.SignalContext.i18n },
      };
    }

    function assertAskedToRestart(): void {
      sinon.assert.calledOnceWithExactly(dispatch, {
        type: SHOW_TOAST,
        payload: { toastType: ToastType.FileAccessLost },
      });
    }

    it('asks to restart when saving one', async () => {
      await actions.saveAttachment(attachment)(dispatch, getState, undefined);
      assertAskedToRestart();
    });

    it('shows an error instead of waiting when the key is damaged', async () => {
      const damaged = { ...attachment, localKey: 'AAAA' };
      showSaveDialog.resolves({
        canceled: false,
        filePath: `${window.SignalContext.config.tempPath}/${generateUuid()}`,
      });
      await actions.saveAttachment(damaged)(dispatch, getState, undefined);
      sinon.assert.calledOnceWithExactly(dispatch, {
        type: SHOW_TOAST,
        payload: { toastType: ToastType.Error },
      });
    });

    describe('with a working new sandbox', () => {
      let restorePath: (() => void) | undefined;

      beforeEach(async function (this: Mocha.Context) {
        if (process.platform !== 'linux') {
          this.skip();
        }
        await mkdir(directory);
        restorePath = await stubNewSandbox(sandbox, directory);
      });

      afterEach(async () => {
        restorePath?.();
        restorePath = undefined;
        await rm(directory, { recursive: true, force: true });
      });

      it('saves one', async () => {
        await writeFile(path.join(directory, 'photo.png'), 'old');
        await actions.saveAttachment(attachment)(dispatch, getState, undefined);
        assert.strictEqual(
          dispatch.firstCall.args[0].payload.toastType,
          ToastType.FileSaved
        );
        assert.deepEqual((await readdir(directory)).sort(), [
          'bin',
          'photo.png',
        ]);
        assert.deepEqual(
          new Uint8Array(await readFile(path.join(directory, 'photo.png'))),
          new Uint8Array(256 * 1024)
        );
      });

      it('keeps the old file when the key is damaged', async () => {
        await writeFile(path.join(directory, 'photo.png'), 'old');
        const damaged = {
          ...attachment,
          localKey: Bytes.toBase64(new Uint8Array(64).fill(1)),
        };
        await actions.saveAttachment(damaged)(dispatch, getState, undefined);
        sinon.assert.calledOnceWithExactly(dispatch, {
          type: SHOW_TOAST,
          payload: { toastType: ToastType.Error },
        });
        assert.deepEqual((await readdir(directory)).sort(), [
          'bin',
          'photo.png',
        ]);
        assert.strictEqual(
          await readFile(path.join(directory, 'photo.png'), 'utf8'),
          'old'
        );
      });

      it('shows an error when the file cannot be replaced', async () => {
        await mkdir(path.join(directory, 'photo.png'));
        await actions.saveAttachment(attachment)(dispatch, getState, undefined);
        sinon.assert.calledOnceWithExactly(dispatch, {
          type: SHOW_TOAST,
          payload: { toastType: ToastType.Error },
        });
        assert.deepEqual((await readdir(directory)).sort(), [
          'bin',
          'photo.png',
        ]);
      });

      it('asks to restart when the new sandbox does not start', async () => {
        await rm(path.join(directory, 'bin', 'flatpak-spawn'));
        await actions.saveAttachment(attachment)(dispatch, getState, undefined);
        assertAskedToRestart();
        assert.deepEqual(await readdir(directory), ['bin']);
      });

      it('saves several without replacing files', async () => {
        const named = { ...attachment, fileName: 'photo.png' };
        await writeFile(path.join(directory, 'photo.png'), 'old');
        await actions.saveAttachments([named, named])(
          dispatch,
          getState,
          undefined
        );
        assert.deepEqual((await readdir(directory)).sort(), [
          'bin',
          'photo-1.png',
          'photo-2.png',
          'photo.png',
        ]);
        assert.strictEqual(
          await readFile(path.join(directory, 'photo.png'), 'utf8'),
          'old'
        );
      });
    });

    it('shows nothing when the dialog is canceled', async () => {
      showSaveDialog.resolves({ canceled: true });
      await actions.saveAttachment(attachment)(dispatch, getState, undefined);
      sinon.assert.notCalled(dispatch);
    });

    it('asks to restart when saving several', async () => {
      await actions.saveAttachments([attachment, attachment])(
        dispatch,
        getState,
        undefined
      );
      assertAskedToRestart();
    });
  });

  describe('saveDisplayedAvatar', () => {
    const conversationId = 'avatar-export-test';
    let exportDirectory: string;
    let sandbox: sinon.SinonSandbox;
    let owner: sinon.SinonStub;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
    let getConversationStub: sinon.SinonStub;
    let showSaveDialogStub: sinon.SinonStub;

    beforeEach(async () => {
      sandbox = sinon.createSandbox();
      exportDirectory = await mkdtemp(
        path.join(window.SignalContext.config.tempPath, 'collie-avatar-export-')
      );
      sandbox
        .stub(window.ConversationController, 'getOurConversation')
        .returns(undefined);
      owner = sandbox.stub(itemStorage.user, 'getAci').returns(generateAci());
      await Registration.markDone();
      getConversationStub = sandbox.stub(window.ConversationController, 'get');
      showSaveDialogStub = sandbox.stub(window.IPC, 'showSaveDialog');
    });

    afterEach(async () => {
      sandbox.restore();
      await Registration.remove();
      await itemStorage.remove('chromiumRegistrationDoneEver');
      if (exportDirectory) {
        await rm(exportDirectory, { recursive: true, force: true });
      }
    });

    async function createLocalAvatar(
      bytes: Uint8Array<ArrayBuffer>,
      url = 'attachment://avatar-export-test'
    ) {
      const attachment = await writeNewAttachmentData(bytes);
      return {
        ...attachment,
        url,
      };
    }

    function setDisplayedAvatar(
      avatar: unknown,
      kind: 'contact' | 'group' = 'contact'
    ): void {
      getConversationStub.withArgs(conversationId).returns({
        attributes: {
          id: conversationId,
          avatar,
          type: kind === 'group' ? 'group' : 'private',
        },
      });
    }

    async function saveDisplayedAvatar(identity: string): Promise<void> {
      await actions.saveDisplayedAvatar(conversationId, identity)(
        () => undefined,
        () => getEmptyRootState()
      );
    }

    it('exports the exact bytes for contact and group avatar images', async () => {
      const bytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03,
      ]);
      const avatar = await createLocalAvatar(bytes);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');

      const kinds = ['contact', 'group'] as const;
      for (const [index, kind] of kinds.entries()) {
        setDisplayedAvatar(avatar, kind);
        const filePath = path.join(exportDirectory, `${kind}.png`);
        showSaveDialogStub.onCall(index).resolves({
          canceled: false,
          filePath,
        });
        // oxlint-disable-next-line no-await-in-loop
        await saveDisplayedAvatar(identity);
        // oxlint-disable-next-line no-await-in-loop
        assert.deepEqual(await readFile(filePath), bytes);
      }
      assert.isTrue(
        showSaveDialogStub.alwaysCalledWith(sinon.match.string, true)
      );
    });

    it('does not save when the dialog is canceled or the avatar is unlinked', async () => {
      const bytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      const avatar = await createLocalAvatar(bytes);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      showSaveDialogStub.resolves({ canceled: true, filePath: undefined });

      await saveDisplayedAvatar(identity);
      assert.equal(showSaveDialogStub.callCount, 1);

      getConversationStub.resetBehavior();
      setDisplayedAvatar({ url: 'https://example.invalid/avatar' });
      await assert.isRejected(
        saveDisplayedAvatar('url:https://example.invalid/avatar')
      );
      assert.equal(showSaveDialogStub.callCount, 1);
    });

    it('can retry after the selected destination denies writing', async () => {
      const bytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01,
      ]);
      const avatar = await createLocalAvatar(bytes);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);

      const deniedPath = path.join(
        exportDirectory,
        'missing-directory',
        'photo.png'
      );
      const retryPath = path.join(exportDirectory, 'retry.png');
      showSaveDialogStub
        .onCall(0)
        .resolves({ canceled: false, filePath: deniedPath })
        .onCall(1)
        .resolves({ canceled: false, filePath: retryPath });

      await assert.isRejected(saveDisplayedAvatar(identity));
      await saveDisplayedAvatar(identity);

      assert.deepEqual(await readFile(retryPath), bytes);
      assert.equal(showSaveDialogStub.callCount, 2);
    });

    it('asks to restart after the document portal restarted', async () => {
      const avatar = await createLocalAvatar(jpeg);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      showSaveDialogStub.resolves({
        canceled: false,
        filePath: path.join(exportDirectory, 'photo.jpg'),
      });
      sandbox
        .stub(fs.promises, 'open')
        .callThrough()
        .withArgs(sinon.match(exportDirectory))
        .rejects(Object.assign(new Error('ENOTCONN'), { code: 'ENOTCONN' }));
      const dispatch = sandbox.spy();

      await assert.isRejected(
        actions.saveDisplayedAvatar(conversationId, identity)(
          dispatch,
          getEmptyRootState,
          undefined
        )
      );
      sinon.assert.calledOnceWithExactly(dispatch, {
        type: SHOW_TOAST,
        payload: { toastType: ToastType.FileAccessLost },
      });
    });

    it('saves in a new sandbox after the document portal restarted', async function (this: Mocha.Context) {
      if (process.platform !== 'linux') {
        this.skip();
      }
      const avatar = await createLocalAvatar(jpeg);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      const filePath = path.join(exportDirectory, 'photo.jpg');
      showSaveDialogStub.resolves({ canceled: false, filePath });
      const restorePath = await stubNewSandbox(sandbox, exportDirectory);
      try {
        await saveDisplayedAvatar(identity);
      } finally {
        restorePath();
      }
      assert.deepEqual(new Uint8Array(await readFile(filePath)), jpeg);
    });

    it('keeps the old file if the account changes while saving in a new sandbox', async function (this: Mocha.Context) {
      if (process.platform !== 'linux') {
        this.skip();
      }
      const avatar = await createLocalAvatar(jpeg);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      const filePath = path.join(exportDirectory, 'photo.jpg');
      await writeFile(filePath, 'original');
      showSaveDialogStub.resolves({ canceled: false, filePath });
      const restorePath = await stubNewSandbox(sandbox, exportDirectory);
      // Looking for the lost mount is the last step before the write.
      (fs.promises.lstat as sinon.SinonStub)
        .withArgs(exportDirectory)
        .callsFake(async () => {
          owner.returns(generateAci());
          throw Object.assign(new Error('ENOTCONN'), { code: 'ENOTCONN' });
        });
      try {
        await assert.isRejected(
          saveDisplayedAvatar(identity),
          'no longer available'
        );
      } finally {
        restorePath();
      }
      assert.equal(await readFile(filePath, 'utf8'), 'original');
      assert.deepEqual((await readdir(exportDirectory)).sort(), [
        'bin',
        'photo.jpg',
      ]);
    });

    it('rejects a replacement downloaded from the same URL', async () => {
      const avatar = await createLocalAvatar(jpeg);
      const replacement = await createLocalAvatar(jpeg);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      assert.notEqual(getAvatarExportIdentity(replacement), identity);
      setDisplayedAvatar(avatar);
      showSaveDialogStub.callsFake(async () => {
        setDisplayedAvatar(replacement);
        return {
          canceled: false,
          filePath: path.join(exportDirectory, 'stale.jpg'),
        };
      });

      await assert.isRejected(saveDisplayedAvatar(identity));
      await assert.isRejected(saveDisplayedAvatar(identity));
      assert.equal(showSaveDialogStub.callCount, 1);
      assert.isEmpty(await readdir(exportDirectory));
    });

    it('ignores a second activation while a chooser is pending and permits retry', async () => {
      const avatar = await createLocalAvatar(jpeg);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      const opened = Promise.withResolvers<void>();
      const close = Promise.withResolvers<void>();
      showSaveDialogStub.callsFake(async () => {
        opened.resolve();
        await close.promise;
        return { canceled: true };
      });
      const first = saveDisplayedAvatar(identity);
      await Promise.race([opened.promise, first]);
      await saveDisplayedAvatar(identity);
      assert.equal(showSaveDialogStub.callCount, 1);
      close.resolve();
      await first;
      await saveDisplayedAvatar(identity);
      assert.equal(showSaveDialogStub.callCount, 2);
    });

    it('rejects unlink and relink even with the same account and retained avatar', async () => {
      const avatar = await createLocalAvatar(jpeg);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      const filePath = path.join(exportDirectory, 'photo.jpg');
      showSaveDialogStub.callsFake(async () => {
        await Registration.remove();
        await Registration.markDone();
        return { canceled: false, filePath };
      });
      await assert.isRejected(saveDisplayedAvatar(identity));
      await Registration.remove();
      await assert.isRejected(saveDisplayedAvatar(identity));
      assert.equal(showSaveDialogStub.callCount, 1);
      assert.isEmpty(await readdir(exportDirectory));
    });

    it('preserves the selected file on partial write failure or account change before rename', async () => {
      const avatar = await createLocalAvatar(jpeg);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      const filePath = path.join(exportDirectory, 'photo.jpg');
      await writeFile(filePath, 'original');
      showSaveDialogStub.resolves({ canceled: false, filePath });
      const handle = await open(filePath);
      const prototype: FileHandle = Object.getPrototypeOf(handle);
      await handle.close();
      const write = sandbox.stub(prototype, 'writeFile');
      write.onFirstCall().callsFake(async function (this: FileHandle) {
        await this.write('partial');
        throw new Error('injected write failure');
      });
      write.onSecondCall().callsFake(async function (this: FileHandle) {
        await this.write(jpeg);
        owner.returns(generateAci());
      });

      await assert.isRejected(
        saveDisplayedAvatar(identity),
        'injected write failure'
      );
      assert.equal(await readFile(filePath, 'utf8'), 'original');
      await assert.isRejected(
        saveDisplayedAvatar(identity),
        'no longer available'
      );
      assert.equal(await readFile(filePath, 'utf8'), 'original');
      assert.deepEqual(await readdir(exportDirectory), ['photo.jpg']);
      write.restore();
      await saveDisplayedAvatar(identity);
      assert.deepEqual(await readFile(filePath), jpeg);
    });

    it('bounds legacy plaintext even without a size and exports a small file', async () => {
      const avatar = { path: generateUuid() };
      const absolute = getAbsoluteAttachmentPath(avatar.path);
      const identity = getAvatarExportIdentity(avatar);
      strictAssert(identity, 'avatar identity exists');
      setDisplayedAvatar(avatar);
      const filePath = path.join(exportDirectory, 'legacy.jpg');
      showSaveDialogStub.resolves({ canceled: false, filePath });
      await writeFile(absolute, jpeg);
      try {
        await truncate(absolute, 5 * 1024 * 1024 + 1);
        await assert.isRejected(
          saveDisplayedAvatar(identity),
          'Invalid avatar size'
        );
        assert.equal(showSaveDialogStub.callCount, 0);
        await truncate(absolute, jpeg.length);
        await saveDisplayedAvatar(identity);
        assert.deepEqual(await readFile(filePath), jpeg);
      } finally {
        await rm(absolute);
      }
    });
  });

  beforeEach(async () => {
    await window.ConversationController.load();

    createGroupStub = sinon.stub();
  });

  describe('helpers', () => {
    describe('getConversationCallMode', () => {
      const fakeConversation: ConversationType = getDefaultConversation();
      const fakeGroup: ConversationType = getDefaultGroup();

      it("returns null if you've left the conversation", () => {
        assert.strictEqual(
          getConversationCallMode({
            ...fakeConversation,
            left: true,
          }),
          null
        );
      });

      it("returns null if you've blocked the other person", () => {
        assert.strictEqual(
          getConversationCallMode({
            ...fakeConversation,
            isBlocked: true,
          }),
          null
        );
      });

      it("returns null if you haven't accepted message requests", () => {
        assert.strictEqual(
          getConversationCallMode({
            ...fakeConversation,
            acceptedMessageRequest: false,
          }),
          null
        );
      });

      it('returns null if the conversation is Note to Self', () => {
        assert.strictEqual(
          getConversationCallMode({
            ...fakeConversation,
            isMe: true,
          }),
          null
        );
      });

      it('returns null for v1 groups', () => {
        assert.strictEqual(
          getConversationCallMode({
            ...fakeGroup,
            groupVersion: 1,
          }),
          null
        );

        assert.strictEqual(
          getConversationCallMode({
            ...fakeGroup,
            groupVersion: undefined,
          }),
          null
        );
      });

      it('returns CallMode.Direct if the conversation is a normal direct conversation', () => {
        assert.strictEqual(
          getConversationCallMode(fakeConversation),
          CallMode.Direct
        );
      });

      it('returns CallMode.Group if the conversation is a v2 group', () => {
        assert.strictEqual(
          getConversationCallMode({
            ...fakeGroup,
            groupVersion: 2,
          }),
          CallMode.Group
        );
      });
    });

    describe('updateConversationLookups', () => {
      it('does not change lookups if no conversations provided', () => {
        const state = getEmptyState();
        const result = updateConversationLookups(undefined, undefined, state);

        assert.strictEqual(
          state.conversationsByE164,
          result.conversationsByE164
        );
        assert.strictEqual(
          state.conversationsByServiceId,
          result.conversationsByServiceId
        );
        assert.strictEqual(
          state.conversationsByGroupId,
          result.conversationsByGroupId
        );
      });

      it('adds and removes e164-only contact', () => {
        const removed = getDefaultConversation({
          id: 'id-removed',
          e164: 'e164-removed',
          serviceId: undefined,
        });

        const state = {
          ...getEmptyState(),
          conversationsByE164: {
            'e164-removed': removed,
          },
        };
        const added = getDefaultConversation({
          id: 'id-added',
          e164: 'e164-added',
          serviceId: undefined,
        });

        const expected = {
          'e164-added': added,
        };

        const actual = updateConversationLookups([added], [removed], state);

        assert.deepEqual(actual.conversationsByE164, expected);
        assert.strictEqual(
          state.conversationsByServiceId,
          actual.conversationsByServiceId
        );
        assert.strictEqual(
          state.conversationsByGroupId,
          actual.conversationsByGroupId
        );
      });

      it('adds and removes uuid-only contact', () => {
        const removed = getDefaultConversationWithServiceId({
          id: 'id-removed',
          e164: undefined,
        });

        const state = {
          ...getEmptyState(),
          conversationsByServiceId: {
            [removed.serviceId]: removed,
          },
        };
        const added = getDefaultConversationWithServiceId({
          id: 'id-added',
          e164: undefined,
        });

        const expected = {
          [added.serviceId]: added,
        };

        const actual = updateConversationLookups([added], [removed], state);

        assert.strictEqual(
          state.conversationsByE164,
          actual.conversationsByE164
        );
        assert.deepEqual(actual.conversationsByServiceId, expected);
        assert.strictEqual(
          state.conversationsByGroupId,
          actual.conversationsByGroupId
        );
      });

      it('adds and removes groupId-only contact', () => {
        const removed = getDefaultConversation({
          id: 'id-removed',
          groupId: 'groupId-removed',
          e164: undefined,
          serviceId: undefined,
        });

        const state: ConversationsStateType = {
          ...getEmptyState(),
          conversationsByGroupId: {
            'groupId-removed': removed,
          },
        };
        const added = getDefaultConversation({
          id: 'id-added',
          groupId: 'groupId-added',
          e164: undefined,
          serviceId: undefined,
        });

        const expected = {
          'groupId-added': added,
        };

        const actual = updateConversationLookups([added], [removed], state);

        assert.strictEqual(
          state.conversationsByE164,
          actual.conversationsByE164
        );
        assert.strictEqual(
          state.conversationsByServiceId,
          actual.conversationsByServiceId
        );
        assert.deepEqual(actual.conversationsByGroupId, expected);
      });
      it('adds and removes multiple conversations', () => {
        const removed = getDefaultConversation({
          id: 'id-removed',
          groupId: 'groupId-removed',
          e164: 'e164-removed',
          serviceId: 'serviceId-removed' as unknown as AciString,
          pni: 'pni-removed' as unknown as PniString,
          username: 'username-removed',
        });
        const stable = getDefaultConversation({
          id: 'id-stable',
          groupId: 'groupId-stable',
          e164: 'e164-stable',
          serviceId: 'serviceId-stable' as unknown as AciString,
          pni: 'pni-stable' as unknown as PniString,
          username: 'username-stable',
        });

        const state: ConversationsStateType = {
          ...getEmptyState(),
          conversationsByServiceId: {
            'serviceId-removed': removed,
            'serviceId-stable': stable,
            'pni-removed': removed,
            'pni-stable': stable,
          },
          conversationsByE164: {
            'e164-removed': removed,
            'e164-stable': stable,
          },
          conversationsByGroupId: {
            'groupId-removed': removed,
            'groupId-stable': stable,
          },
          conversationsByUsername: {
            'username-removed': removed,
            'username-stable': stable,
          },
        };

        const added1 = getDefaultConversation({
          id: 'id-added1',
          groupId: 'groupId-added1',
          e164: 'e164-added1',
          serviceId: 'serviceId-added1' as unknown as AciString,
          pni: 'pni-added1' as unknown as PniString,
          username: 'username-added1',
        });
        const added2 = getDefaultConversation({
          id: 'id-added2',
          groupId: 'groupId-added2',
          e164: undefined,
          serviceId: undefined,
          pni: undefined,
          username: undefined,
        });

        const actual = {
          ...state,
          ...updateConversationLookups([added1, added2], [removed], state),
        };

        const expected = {
          ...getEmptyState(),
          conversationsByServiceId: {
            'serviceId-added1': added1,
            'pni-added1': added1,
            'serviceId-stable': stable,
            'pni-stable': stable,
          },
          conversationsByE164: {
            'e164-added1': added1,
            'e164-stable': stable,
          },
          conversationsByGroupId: {
            'groupId-added1': added1,
            'groupId-stable': stable,
            'groupId-added2': added2,
          },
          conversationsByUsername: {
            'username-added1': added1,
            'username-stable': stable,
          },
        };

        assert.deepEqual(actual, expected);
      });
    });
  });

  describe('reducer', () => {
    const time = Date.now();
    const previousTime = time - 1;
    const conversationId = 'conversation-guid-1';
    const messageId = 'message-guid-1';
    const messageIdTwo = 'message-guid-2';
    const messageIdThree = 'message-guid-3';
    const sourceServiceId = generateAci();

    function getDefaultMessage(id: string): MessageType {
      return {
        attachments: [],
        conversationId,
        id,
        received_at: previousTime,
        sent_at: previousTime,
        source: 'source',
        sourceServiceId,
        timestamp: previousTime,
        type: 'incoming' as const,
        readStatus: ReadStatus.Read,
      };
    }

    function getDefaultConversationMessage(): ConversationMessageType {
      return {
        messageChangeCounter: 0,
        messageIds: [],
        pinnedMessages: [],
        metrics: {
          totalUnseen: 0,
        },
        scrollToMessageCounter: 0,
      };
    }

    describe('showConversation', () => {
      it('selects a conversation and a message', async () => {
        const conversation = getDefaultConversation({
          id: 'abc123',
        });
        const state = {
          ...getEmptyState(),
          conversationLookup: {
            [conversation.id]: conversation,
          },
        };

        const dispatch = sinon.spy();
        await showConversation({
          conversationId: 'abc123',
          messageId: 'xyz987',
        })(dispatch, getEmptyRootState);
        const action = dispatch
          .getCalls()
          .map(call => call.args[0])
          .find(a => a.type === TARGETED_CONVERSATION_CHANGED);
        const nextState = reducer(state, action);

        assert.equal(nextState.targetedMessage, 'xyz987');
      });

      describe('showConversation switchToAssociatedView=true', () => {
        let action: TargetedConversationChangedActionType;

        beforeEach(async () => {
          const dispatch = sinon.spy();
          await showConversation({
            conversationId: 'fake-conversation-id',
            switchToAssociatedView: true,
          })(dispatch, getEmptyRootState);
          action = dispatch
            .getCalls()
            .map(call => call.args[0])
            .find(a => {
              return a.type === TARGETED_CONVERSATION_CHANGED;
            });
        });

        it('shows the inbox if the conversation is not archived', () => {
          const conversation = getDefaultConversation({
            id: 'fake-conversation-id',
          });
          const state = {
            ...getEmptyState(),
            conversationLookup: {
              [conversation.id]: conversation,
            },
          };
          const result = reducer(state, action);

          assert.isUndefined(result.composer);
          assert.isFalse(result.showArchived);
        });

        it('shows the archive if the conversation is archived', () => {
          const conversation = getDefaultConversation({
            id: 'fake-conversation-id',
            isArchived: true,
          });
          const state = {
            ...getEmptyState(),
            conversationLookup: {
              [conversation.id]: conversation,
            },
          };
          const result = reducer(state, action);

          assert.isUndefined(result.composer);
          assert.isTrue(result.showArchived);
        });
      });
    });

    describe('CLEAR_GROUP_CREATION_ERROR', () => {
      it('clears the group creation error', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultSetGroupMetadataComposerState,
            hasError: true as const,
          },
        };
        const action = clearGroupCreationError();
        const result = reducer(state, action);

        assert(
          result.composer?.step === ComposerStep.SetGroupMetadata &&
            // oxlint-disable-next-line typescript/no-unnecessary-boolean-literal-compare
            result.composer.hasError === false
        );
      });
    });

    describe('CLEAR_INVITED_UUIDS_FOR_NEWLY_CREATED_GROUP', () => {
      it('clears the list of invited conversation UUIDs', () => {
        const state = {
          ...getEmptyState(),
          invitedServiceIdsForNewlyCreatedGroup: [generateAci(), generateAci()],
        };
        const action = clearInvitedServiceIdsForNewlyCreatedGroup();
        const result = reducer(state, action);

        assert.isUndefined(result.invitedServiceIdsForNewlyCreatedGroup);
      });
    });

    describe('CLOSE_CONTACT_SPOOFING_REVIEW', () => {
      it('closes the contact spoofing review modal if it was open', () => {
        const state = {
          ...getEmptyState(),
          hasContactSpoofingReview: true,
        };
        const action = closeContactSpoofingReview();
        const actual = reducer(state, action);

        assert.isFalse(actual.hasContactSpoofingReview);
      });

      it("does nothing if the modal wasn't already open", () => {
        const state = getEmptyState();
        const action = closeContactSpoofingReview();
        const actual = reducer(state, action);

        assert.deepEqual(actual, state);
      });
    });

    describe('CLOSE_MAXIMUM_GROUP_SIZE_MODAL', () => {
      it('closes the maximum group size modal if it was open', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            maximumGroupSizeModalState: OneTimeModalState.Showing,
          },
        };
        const action = closeMaximumGroupSizeModal();
        const result = reducer(state, action);

        assert(
          result.composer?.step === ComposerStep.ChooseGroupMembers &&
            result.composer.maximumGroupSizeModalState ===
              OneTimeModalState.Shown,
          'Expected the modal to be closed'
        );
      });

      it('does nothing if the maximum group size modal was never shown', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultChooseGroupMembersComposerState,
        };
        const action = closeMaximumGroupSizeModal();
        const result = reducer(state, action);

        assert.strictEqual(result, state);
      });

      it('does nothing if the maximum group size modal already closed', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            maximumGroupSizeModalState: OneTimeModalState.Shown,
          },
        };
        const action = closeMaximumGroupSizeModal();
        const result = reducer(state, action);

        assert.strictEqual(result, state);
      });
    });

    describe('CLOSE_RECOMMENDED_GROUP_SIZE_MODAL', () => {
      it('closes the recommended group size modal if it was open', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            recommendedGroupSizeModalState: OneTimeModalState.Showing,
          },
        };
        const action = closeRecommendedGroupSizeModal();
        const result = reducer(state, action);

        assert(
          result.composer?.step === ComposerStep.ChooseGroupMembers &&
            result.composer.recommendedGroupSizeModalState ===
              OneTimeModalState.Shown,
          'Expected the modal to be closed'
        );
      });

      it('does nothing if the recommended group size modal was never shown', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultChooseGroupMembersComposerState,
        };
        const action = closeRecommendedGroupSizeModal();
        const result = reducer(state, action);

        assert.strictEqual(result, state);
      });

      it('does nothing if the recommended group size modal already closed', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            recommendedGroupSizeModalState: OneTimeModalState.Shown,
          },
        };
        const action = closeRecommendedGroupSizeModal();
        const result = reducer(state, action);

        assert.strictEqual(result, state);
      });
    });

    describe('createGroup', () => {
      const conversationsState = {
        ...getEmptyState(),
        composer: {
          ...defaultSetGroupMetadataComposerState,
          selectedConversationIds: ['abc123'],
          groupName: 'Foo Bar Group',
          groupAvatar: new Uint8Array([1, 2, 3]),
        },
      };

      it('immediately dispatches a CREATE_GROUP_PENDING action, which puts the composer in a loading state', () => {
        const dispatch = sinon.spy();

        void createGroup()(dispatch, () => ({
          ...getEmptyRootState(),
          conversations: conversationsState,
        }));

        sinon.assert.calledOnce(dispatch);
        sinon.assert.calledWith(dispatch, { type: 'CREATE_GROUP_PENDING' });

        const action = dispatch.getCall(0).args[0];

        const result = reducer(conversationsState, action);

        assert(
          result.composer?.step === ComposerStep.SetGroupMetadata &&
            result.composer.isCreating &&
            !result.composer.hasError
        );
      });

      it('calls groups.createGroupV2', async () => {
        await createGroup(createGroupStub)(sinon.spy(), () => ({
          ...getEmptyRootState(),
          conversations: conversationsState,
        }));

        sinon.assert.calledOnce(createGroupStub);
        sinon.assert.calledWith(createGroupStub, {
          name: 'Foo Bar Group',
          avatar: new Uint8Array([1, 2, 3]),
          avatars: [],
          expireTimer: 0,
          conversationIds: ['abc123'],
        });
      });

      it("trims the group's title before calling groups.createGroupV2", async () => {
        await createGroup(createGroupStub)(sinon.spy(), () => ({
          ...getEmptyRootState(),
          conversations: {
            ...conversationsState,
            composer: {
              ...conversationsState.composer,
              groupName: '  To  Trim \t',
            },
          },
        }));

        sinon.assert.calledWith(
          createGroupStub,
          sinon.match({ name: 'To  Trim' })
        );
      });

      it('dispatches a CREATE_GROUP_REJECTED action if group creation fails, which marks the state with an error', async () => {
        createGroupStub.rejects(new Error('uh oh'));

        const dispatch = sinon.spy();

        const createGroupPromise = createGroup(createGroupStub)(
          dispatch,
          () => ({
            ...getEmptyRootState(),
            conversations: conversationsState,
          })
        );

        const pendingAction = dispatch.getCall(0).args[0];
        const stateAfterPending = reducer(conversationsState, pendingAction);

        await createGroupPromise;

        sinon.assert.calledTwice(dispatch);
        sinon.assert.calledWith(dispatch, { type: 'CREATE_GROUP_REJECTED' });

        const rejectedAction = dispatch.getCall(1).args[0];
        const result = reducer(stateAfterPending, rejectedAction);

        assert(
          result.composer?.step === ComposerStep.SetGroupMetadata &&
            !result.composer.isCreating &&
            result.composer.hasError
        );
      });

      it("when rejecting, does nothing to the left pane if it's no longer in this composer state", async () => {
        createGroupStub.rejects(new Error('uh oh'));

        const dispatch = sinon.spy();

        const createGroupPromise = createGroup(createGroupStub)(
          dispatch,
          () => ({
            ...getEmptyRootState(),
            conversations: conversationsState,
          })
        );

        await createGroupPromise;

        const state = getEmptyState();
        const rejectedAction = dispatch.getCall(1).args[0];
        const result = reducer(state, rejectedAction);

        assert.strictEqual(result, state);
      });

      it('dispatches a CREATE_GROUP_FULFILLED event (which updates the newly-created conversation IDs), triggers a showConversation event and switches to the associated conversation on success', async () => {
        const abc = getAciFromPrefix('abc');
        createGroupStub.resolves({
          id: '9876',
          get: (key: string) => {
            if (key !== 'pendingMembersV2') {
              throw new Error('This getter is not set up for this test');
            }
            return [{ serviceId: abc }];
          },
        });

        const dispatch = sinon.spy();

        await createGroup(createGroupStub)(dispatch, () => ({
          ...getEmptyRootState(),
          conversations: conversationsState,
        }));

        sinon.assert.calledWith(dispatch, {
          type: 'CREATE_GROUP_FULFILLED',
          payload: { invitedServiceIds: [abc] },
        });

        sinon.assert.calledThrice(dispatch);
        assert.isFunction(dispatch.getCall(2).args[0]);

        const fulfilledAction = dispatch.getCall(1).args[0];
        const result = reducer(conversationsState, fulfilledAction);
        assert.deepEqual(result.invitedServiceIdsForNewlyCreatedGroup, [abc]);
      });
    });

    describe('CONVERSATION_STOPPED_BY_MISSING_VERIFICATION', () => {
      it('adds to state, removing duplicates', () => {
        const first = reducer(
          getEmptyState(),
          conversationStoppedByMissingVerification({
            conversationId: 'convo A',
            untrustedServiceIds: [SERVICE_ID_1],
          })
        );
        const second = reducer(
          first,
          conversationStoppedByMissingVerification({
            conversationId: 'convo A',
            untrustedServiceIds: [SERVICE_ID_2],
          })
        );
        const third = reducer(
          second,
          conversationStoppedByMissingVerification({
            conversationId: 'convo A',
            untrustedServiceIds: [SERVICE_ID_1, SERVICE_ID_3],
          })
        );

        assert.deepStrictEqual(third.verificationDataByConversation, {
          'convo A': {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [
              SERVICE_ID_1,
              SERVICE_ID_2,
              SERVICE_ID_3,
            ],
          },
        });
      });

      it('stomps on VerificationCanceled state', () => {
        const state: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            'convo A': {
              type: ConversationVerificationState.VerificationCanceled,
              canceledAt: Date.now(),
            },
          },
        };
        const actual = reducer(
          state,
          conversationStoppedByMissingVerification({
            conversationId: 'convo A',
            untrustedServiceIds: [SERVICE_ID_1, SERVICE_ID_2],
          })
        );

        assert.deepStrictEqual(actual.verificationDataByConversation, {
          'convo A': {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_2],
          },
        });
      });
    });
    describe('SHOW_SEND_ANYWAY_DIALOG', () => {
      it('adds nothing to existing empty state', () => {
        const state = getEmptyState();
        const action: ShowSendAnywayDialogActionType = {
          type: SHOW_SEND_ANYWAY_DIALOG,
          payload: {
            untrustedByConversation: {},
            promiseUuid: generateUuid() as SingleServePromiseIdString,
            source: undefined,
          },
        };
        const actual = reducer(state, action);

        assert.deepStrictEqual(actual.verificationDataByConversation, {});
      });

      it('adds multiple conversations and distribution lists to empty list', () => {
        const state = getEmptyState();
        const action: ShowSendAnywayDialogActionType = {
          type: SHOW_SEND_ANYWAY_DIALOG,
          payload: {
            untrustedByConversation: {
              [LIST_ID_1]: {
                serviceIds: [SERVICE_ID_1, SERVICE_ID_2],
                byDistributionId: {
                  [LIST_ID_1]: {
                    serviceIds: [SERVICE_ID_1, SERVICE_ID_3],
                  },
                  [LIST_ID_2]: {
                    serviceIds: [SERVICE_ID_2, SERVICE_ID_4],
                  },
                },
              },
            },
            promiseUuid: generateUuid() as SingleServePromiseIdString,
            source: undefined,
          },
        };
        const actual = reducer(state, action);

        assert.deepStrictEqual(actual.verificationDataByConversation, {
          [LIST_ID_1]: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_2],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_3],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_2, SERVICE_ID_4],
              },
            },
          },
        });
      });

      it('adds and de-dupes in multiple conversations and distribution lists', () => {
        const state: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            [LIST_ID_1]: {
              type: ConversationVerificationState.PendingVerification,
              serviceIdsNeedingVerification: [SERVICE_ID_1],
              byDistributionId: {
                [LIST_ID_1]: {
                  serviceIdsNeedingVerification: [SERVICE_ID_1],
                },
              },
            },
          },
        };
        const action: ShowSendAnywayDialogActionType = {
          type: SHOW_SEND_ANYWAY_DIALOG,
          payload: {
            untrustedByConversation: {
              [LIST_ID_1]: {
                serviceIds: [SERVICE_ID_1, SERVICE_ID_2],
                byDistributionId: {
                  [LIST_ID_1]: {
                    serviceIds: [SERVICE_ID_1, SERVICE_ID_3],
                  },
                  [LIST_ID_2]: {
                    serviceIds: [SERVICE_ID_2, SERVICE_ID_4],
                  },
                },
              },
            },
            promiseUuid: generateUuid() as SingleServePromiseIdString,
            source: undefined,
          },
        };
        const actual = reducer(state, action);

        assert.deepStrictEqual(actual.verificationDataByConversation, {
          [LIST_ID_1]: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_2],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_3],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_2, SERVICE_ID_4],
              },
            },
          },
        });
      });
    });

    describe('CANCEL_CONVERSATION_PENDING_VERIFICATION', () => {
      function getAction(
        timestamp: number,
        conversationsState: ConversationsStateType
      ): CancelVerificationDataByConversationActionType {
        const dispatch = sinon.spy();

        cancelConversationVerification(timestamp)(dispatch, () => ({
          ...getEmptyRootState(),
          conversations: conversationsState,
        }));

        return dispatch.getCall(0).args[0];
      }

      it('replaces existing PendingVerification state', () => {
        const now = Date.now();
        const state: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            'convo A': {
              type: ConversationVerificationState.PendingVerification,
              serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_2],
            },
          },
        };
        const action = getAction(now, state);
        const actual = reducer(state, action);

        assert.deepStrictEqual(actual.verificationDataByConversation, {
          'convo A': {
            type: ConversationVerificationState.VerificationCanceled,
            canceledAt: now,
          },
        });
      });

      it('updates timestamp for existing VerificationCanceled state', () => {
        const now = Date.now();
        const state: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            'convo A': {
              type: ConversationVerificationState.VerificationCanceled,
              canceledAt: now - 1,
            },
          },
        };
        const action = getAction(now, state);
        const actual = reducer(state, action);

        assert.deepStrictEqual(actual.verificationDataByConversation, {
          'convo A': {
            type: ConversationVerificationState.VerificationCanceled,
            canceledAt: now,
          },
        });
      });

      it('uses newest timestamp when updating existing VerificationCanceled state', () => {
        const now = Date.now();
        const state: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            'convo A': {
              type: ConversationVerificationState.VerificationCanceled,
              canceledAt: now,
            },
          },
        };
        const action = getAction(now, state);
        const actual = reducer(state, action);

        assert.deepStrictEqual(actual.verificationDataByConversation, {
          'convo A': {
            type: ConversationVerificationState.VerificationCanceled,
            canceledAt: now,
          },
        });
      });

      it('does nothing if no existing state', () => {
        const state: ConversationsStateType = getEmptyState();
        const action = getAction(Date.now(), state);
        const actual = reducer(state, action);

        assert.strictEqual(actual, state);
      });
    });

    describe('CANCEL_CONVERSATION_PENDING_VERIFICATION', () => {
      it('removes existing VerificationCanceled state', () => {
        const now = Date.now();
        const state: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            'convo A': {
              type: ConversationVerificationState.VerificationCanceled,
              canceledAt: now,
            },
          },
        };
        const actual = reducer(
          state,
          clearCanceledConversationVerification('convo A')
        );

        assert.deepStrictEqual(actual.verificationDataByConversation, {});
      });

      it('leaves existing PendingVerification state', () => {
        const state: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            'convo A': {
              type: ConversationVerificationState.PendingVerification,
              serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_2],
            },
          },
        };
        const actual = reducer(
          state,
          clearCanceledConversationVerification('convo A')
        );

        assert.deepStrictEqual(actual, state);
      });

      it('does nothing with empty state', () => {
        const state: ConversationsStateType = getEmptyState();
        const actual = reducer(
          state,
          clearCanceledConversationVerification('convo A')
        );

        assert.deepStrictEqual(actual, state);
      });
    });

    describe('REPAIR_NEWEST_MESSAGE', () => {
      it('updates newest', () => {
        const action = repairNewestMessage(conversationId);
        const state: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
              sent_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [messageIdThree, messageIdTwo, messageId],
              metrics: {
                totalUnseen: 0,
              },
            },
          },
        };

        const expected: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
              sent_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [messageIdThree, messageIdTwo, messageId],
              metrics: {
                totalUnseen: 0,
                newest: {
                  id: messageId,
                  received_at: time,
                  sent_at: time,
                },
              },
            },
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual, expected);
      });

      it('clears newest', () => {
        const action = repairNewestMessage(conversationId);
        const state: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [],
              metrics: {
                totalUnseen: 0,
                newest: {
                  id: messageId,
                  received_at: time,
                },
              },
            },
          },
        };

        const expected: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [],
              metrics: {
                newest: undefined,
                totalUnseen: 0,
              },
            },
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual, expected);
      });

      it('returns state if conversation not present', () => {
        const action = repairNewestMessage(conversationId);
        const state: ConversationsStateType = getEmptyState();
        const actual = reducer(state, action);

        assert.equal(actual, state);
      });
    });

    describe('REPAIR_OLDEST_MESSAGE', () => {
      it('updates oldest', () => {
        const action = repairOldestMessage(conversationId);
        const state: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
              sent_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [messageId, messageIdTwo, messageIdThree],
              metrics: {
                totalUnseen: 0,
              },
            },
          },
        };

        const expected: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
              sent_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [messageId, messageIdTwo, messageIdThree],
              metrics: {
                totalUnseen: 0,
                oldest: {
                  id: messageId,
                  received_at: time,
                  sent_at: time,
                },
              },
            },
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual, expected);
      });

      it('clears oldest', () => {
        const action = repairOldestMessage(conversationId);
        const state: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [],
              metrics: {
                totalUnseen: 0,
                oldest: {
                  id: messageId,
                  received_at: time,
                },
              },
            },
          },
        };

        const expected: ConversationsStateType = {
          ...getEmptyState(),
          messagesLookup: {
            [messageId]: {
              ...getDefaultMessage(messageId),
              received_at: time,
            },
          },
          messagesByConversation: {
            [conversationId]: {
              ...getDefaultConversationMessage(),
              messageIds: [],
              metrics: {
                oldest: undefined,
                totalUnseen: 0,
              },
            },
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual, expected);
      });

      it('returns state if conversation not present', () => {
        const action = repairOldestMessage(conversationId);
        const state: ConversationsStateType = getEmptyState();
        const actual = reducer(state, action);

        assert.equal(actual, state);
      });
    });

    describe('REVIEW_CONVERSATION_NAME_COLLISION', () => {
      it('starts reviewing a name collision', () => {
        const state = getEmptyState();
        const action = reviewConversationNameCollision();
        const actual = reducer(state, action);

        assert.isTrue(actual.hasContactSpoofingReview);
      });
    });

    describe('SET_COMPOSE_GROUP_AVATAR', () => {
      it("can clear the composer's group avatar", () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultSetGroupMetadataComposerState,
            groupAvatar: new Uint8Array(2),
          },
        };
        const action = setComposeGroupAvatar(undefined);
        const result = reducer(state, action);

        assert(
          result.composer?.step === ComposerStep.SetGroupMetadata &&
            result.composer.groupAvatar === undefined
        );
      });

      it("can set the composer's group avatar", () => {
        const avatar = new Uint8Array([1, 2, 3]);

        const state = {
          ...getEmptyState(),
          composer: defaultSetGroupMetadataComposerState,
        };
        const action = setComposeGroupAvatar(avatar);
        const result = reducer(state, action);

        assert(
          result.composer?.step === ComposerStep.SetGroupMetadata &&
            result.composer.groupAvatar === avatar
        );
      });
    });

    describe('SET_COMPOSE_GROUP_NAME', () => {
      it("can set the composer's group name", () => {
        const state = {
          ...getEmptyState(),
          composer: defaultSetGroupMetadataComposerState,
        };
        const action = setComposeGroupName('bing bong');
        const result = reducer(state, action);

        assert(
          result.composer?.step === ComposerStep.SetGroupMetadata &&
            result.composer.groupName === 'bing bong'
        );
      });
    });

    describe('SET_COMPOSE_SEARCH_TERM', () => {
      it('updates the contact search term', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultStartDirectConversationComposerState,
        };

        const result = reducer(state, setComposeSearchTerm('foo bar'));

        assert.deepEqual(result.composer, {
          ...defaultStartDirectConversationComposerState,
          searchTerm: 'foo bar',
        });
      });
    });

    describe('DISCARD_MESSAGES', () => {
      const startState: ConversationsStateType = {
        ...getEmptyState(),
        messagesLookup: {
          [messageId]: getDefaultMessage(messageId),
          [messageIdTwo]: getDefaultMessage(messageIdTwo),
          [messageIdThree]: getDefaultMessage(messageIdThree),
        },
        messagesByConversation: {
          [conversationId]: {
            messageChangeCounter: 0,
            metrics: {
              totalUnseen: 0,
            },
            scrollToMessageCounter: 0,
            messageIds: [messageId, messageIdTwo, messageIdThree],
            pinnedMessages: [],
          },
        },
      };

      it('eliminates older messages', () => {
        const toDiscard = {
          conversationId,
          numberToKeepAtBottom: 2,
        };
        const state = reducer(startState, discardMessages(toDiscard));

        assert.deepEqual(
          state.messagesByConversation[conversationId]?.messageIds,
          [messageIdTwo, messageIdThree]
        );
      });

      it('eliminates newer messages', () => {
        const toDiscard = {
          conversationId,
          numberToKeepAtTop: 2,
        };
        const state = reducer(startState, discardMessages(toDiscard));

        assert.deepEqual(
          state.messagesByConversation[conversationId]?.messageIds,
          [messageId, messageIdTwo]
        );
      });
    });

    describe('SET_PRE_JOIN_CONVERSATION', () => {
      const startState = {
        ...getEmptyState(),
      };

      it('starts with empty value', () => {
        assert.isUndefined(startState.preJoinConversation);
      });

      it('sets value as provided', () => {
        const preJoinConversation = {
          title: 'Pre-join group!',
          memberCount: 4,
          approvalRequired: false,
          groupId: 'group-id',
          masterKey: 'master-key',
          secretParams: 'secret-params',
          publicParams: 'public-params',
          inviteLinkPassword: 'invite-link-password',
          revision: null,
          remoteAvatarUrl: null,
          localAvatar: null,
        };
        const stateWithData = reducer(
          startState,
          setPreJoinConversation(preJoinConversation)
        );

        assert.deepEqual(
          stateWithData.preJoinConversation,
          preJoinConversation
        );

        const resetState = reducer(
          stateWithData,
          setPreJoinConversation(undefined)
        );

        assert.isUndefined(resetState.preJoinConversation);
      });
    });

    describe('MESSAGE_CHANGED', () => {
      const startState: ConversationsStateType = {
        ...getEmptyState(),
        conversationLookup: {
          [conversationId]: {
            ...getDefaultConversation(),
            id: conversationId,
            groupVersion: 2,
            groupId: 'dGhpc2lzYWdyb3VwaWR0aGlzaXNhZ3JvdXBpZHRoaXM=',
          },
        },
        messagesByConversation: {
          [conversationId]: {
            messageChangeCounter: 0,
            messageIds: [messageId, messageIdTwo, messageIdThree],
            pinnedMessages: [],
            metrics: {
              totalUnseen: 0,
            },
            scrollToMessageCounter: 0,
          },
        },
        messagesLookup: {
          [messageId]: {
            ...getDefaultMessage(messageId),
            displayLimit: undefined,
          },
          [messageIdTwo]: {
            ...getDefaultMessage(messageIdTwo),
            displayLimit: undefined,
          },
          [messageIdThree]: {
            ...getDefaultMessage(messageIdThree),
            displayLimit: undefined,
          },
        },
      };
      const changedMessage = {
        ...getDefaultMessage(messageId),
        body: 'changed',
        displayLimit: undefined,
        isSpoilerExpanded: undefined,
      };

      it('updates message data', () => {
        const state = reducer(
          startState,
          messageChanged(messageId, conversationId, changedMessage)
        );

        assert.deepEqual(state.messagesLookup[messageId], changedMessage);
        assert.strictEqual(
          state.messagesByConversation[conversationId]?.messageChangeCounter,
          0
        );
      });

      it('does not update lookup if it is a story reply', () => {
        const state = reducer(
          startState,
          messageChanged(messageId, conversationId, {
            ...changedMessage,
            storyId: 'story-id',
          })
        );

        assert.deepEqual(
          state.messagesLookup[messageId],
          startState.messagesLookup[messageId]
        );
        assert.strictEqual(
          state.messagesByConversation[conversationId]?.messageChangeCounter,
          0
        );
      });
    });

    describe('SHOW_ARCHIVED_CONVERSATIONS', () => {
      it('is a no-op when already at the archive', () => {
        const state = {
          ...getEmptyState(),
          showArchived: true,
        };
        const action = showArchivedConversations();
        const result = reducer(state, action);

        assert.isTrue(result.showArchived);
        assert.isUndefined(result.composer);
      });

      it('switches from the inbox to the archive', () => {
        const state = getEmptyState();
        const action = showArchivedConversations();
        const result = reducer(state, action);

        assert.isTrue(result.showArchived);
        assert.isUndefined(result.composer);
      });

      it('switches from the composer to the archive', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultStartDirectConversationComposerState,
        };
        const action = showArchivedConversations();
        const result = reducer(state, action);

        assert.isTrue(result.showArchived);
        assert.isUndefined(result.composer);
      });
    });

    describe('SHOW_INBOX', () => {
      it('is a no-op when already at the inbox', () => {
        const state = getEmptyState();
        const action = showInbox();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.isUndefined(result.composer);
      });

      it('switches from the archive to the inbox', () => {
        const state = {
          ...getEmptyState(),
          showArchived: true,
        };
        const action = showInbox();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.isUndefined(result.composer);
      });

      it('switches from the composer to the inbox', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultStartDirectConversationComposerState,
        };
        const action = showInbox();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.isUndefined(result.composer);
      });
    });

    describe('START_COMPOSING', () => {
      it('does nothing if on the first step of the composer', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultStartDirectConversationComposerState,
        };
        const action = startComposing();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(
          result.composer,
          defaultStartDirectConversationComposerState
        );
      });

      it('if on the second step of the composer, goes back to the first step, clearing the search term', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            searchTerm: 'to be cleared',
          },
        };
        const action = startComposing();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(
          result.composer,
          defaultStartDirectConversationComposerState
        );
      });

      it('if on the third step of the composer, goes back to the first step, clearing everything', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultSetGroupMetadataComposerState,
        };
        const action = startComposing();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(
          result.composer,
          defaultStartDirectConversationComposerState
        );
      });

      it('switches from the inbox to the composer', () => {
        const state = getEmptyState();
        const action = startComposing();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(
          result.composer,
          defaultStartDirectConversationComposerState
        );
      });

      it('switches from the archive to the inbox', () => {
        const state = {
          ...getEmptyState(),
          showArchived: true,
        };
        const action = startComposing();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(
          result.composer,
          defaultStartDirectConversationComposerState
        );
      });
    });

    describe('SHOW_CHOOSE_GROUP_MEMBERS', () => {
      it('switches to the second step of the composer if on the first step', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultStartDirectConversationComposerState,
            searchTerm: 'to be cleared',
          },
        };
        const action = showChooseGroupMembers();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          userAvatarData: getDefaultAvatars(true),
        });
      });

      it('does nothing if already on the second step of the composer', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultChooseGroupMembersComposerState,
        };
        const action = showChooseGroupMembers();
        const result = reducer(state, action);

        assert.strictEqual(result, state);
      });

      it('returns to the second step if on the third step of the composer', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultSetGroupMetadataComposerState,
            groupName: 'Foo Bar Group',
            groupAvatar: new Uint8Array([4, 2]),
          },
        };
        const action = showChooseGroupMembers();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          groupName: 'Foo Bar Group',
          groupAvatar: new Uint8Array([4, 2]),
        });
      });

      it('switches from the inbox to the second step of the composer', () => {
        const state = getEmptyState();
        const action = showChooseGroupMembers();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          userAvatarData: getDefaultAvatars(true),
        });
      });

      it('switches from the archive to the second step of the composer', () => {
        const state = {
          ...getEmptyState(),
          showArchived: true,
        };
        const action = showChooseGroupMembers();
        const result = reducer(state, action);

        assert.isFalse(result.showArchived);
        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          userAvatarData: getDefaultAvatars(true),
        });
      });
    });

    describe('START_SETTING_GROUP_METADATA', () => {
      it('moves from the second to the third step of the composer', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            selectedConversationIds: ['abc', 'def'],
          },
        };
        const action = startSettingGroupMetadata();
        const result = reducer(state, action);

        assert.deepEqual(result.composer, {
          ...defaultSetGroupMetadataComposerState,
          selectedConversationIds: ['abc', 'def'],
        });
      });

      it('maintains state when going from the second to third steps of the composer, if the second step already had some data (likely from a previous visit)', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            searchTerm: 'foo bar',
            selectedConversationIds: ['abc', 'def'],
            groupName: 'Foo Bar Group',
            groupAvatar: new Uint8Array([6, 9]),
          },
        };
        const action = startSettingGroupMetadata();
        const result = reducer(state, action);

        assert.deepEqual(result.composer, {
          ...defaultSetGroupMetadataComposerState,
          selectedConversationIds: ['abc', 'def'],
          groupName: 'Foo Bar Group',
          groupAvatar: new Uint8Array([6, 9]),
        });
      });

      it('does nothing if already on the third step of the composer', () => {
        const state = {
          ...getEmptyState(),
          composer: defaultSetGroupMetadataComposerState,
        };
        const action = startSettingGroupMetadata();
        const result = reducer(state, action);

        assert.strictEqual(result, state);
      });
    });

    describe('TOGGLE_CONVERSATION_IN_CHOOSE_MEMBERS', () => {
      function getAction(
        id: string,
        conversationsState: ConversationsStateType
      ): ToggleConversationInChooseMembersActionType {
        const dispatch = sinon.spy();

        toggleConversationInChooseMembers(id)(dispatch, () => ({
          ...getEmptyRootState(),
          conversations: conversationsState,
        }));

        return dispatch.getCall(0).args[0];
      }

      beforeEach(async () => {
        await updateRemoteConfig([
          { name: 'global.groupsv2.maxGroupSize', value: '22' },
          {
            name: 'global.groupsv2.groupSizeHardLimit',
            value: '33',
          },
        ]);
      });

      it('adds conversation IDs to the list', () => {
        const zero = {
          ...getEmptyState(),
          composer: defaultChooseGroupMembersComposerState,
        };
        const one = reducer(zero, getAction('abc', zero));
        const two = reducer(one, getAction('def', one));

        assert.deepEqual(two.composer, {
          ...defaultChooseGroupMembersComposerState,
          selectedConversationIds: ['abc', 'def'],
        });
      });

      it('removes conversation IDs from the list', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            selectedConversationIds: ['abc', 'def'],
          },
        };
        const action = getAction('abc', state);
        const result = reducer(state, action);

        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          selectedConversationIds: ['def'],
        });
      });

      it('shows the recommended group size modal when first crossing the maximum recommended group size', () => {
        const oldSelectedConversationIds = times(21, () => generateUuid());
        const newUuid = generateUuid();

        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            selectedConversationIds: oldSelectedConversationIds,
          },
        };
        const action = getAction(newUuid, state);
        const result = reducer(state, action);

        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          selectedConversationIds: [...oldSelectedConversationIds, newUuid],
          recommendedGroupSizeModalState: OneTimeModalState.Showing,
        });
      });

      it("doesn't show the recommended group size modal twice", () => {
        const oldSelectedConversationIds = times(21, () => generateUuid());
        const newUuid = generateUuid();

        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            selectedConversationIds: oldSelectedConversationIds,
            recommendedGroupSizeModalState: OneTimeModalState.Shown,
          },
        };
        const action = getAction(newUuid, state);
        const result = reducer(state, action);

        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          selectedConversationIds: [...oldSelectedConversationIds, newUuid],
          recommendedGroupSizeModalState: OneTimeModalState.Shown,
        });
      });

      it('defaults the maximum recommended size to 151', async () => {
        for (const value of [null, 'xyz']) {
          // oxlint-disable-next-line no-await-in-loop
          await updateRemoteConfig(
            [
              {
                name: 'global.groupsv2.groupSizeHardLimit',
                value: '33',
              },
            ].concat(
              value
                ? [
                    {
                      name: 'global.groupsv2.maxGroupSize',
                      value,
                    },
                  ]
                : []
            )
          );

          const state = {
            ...getEmptyState(),
            composer: defaultChooseGroupMembersComposerState,
          };
          const action = getAction(generateUuid(), state);

          assert.strictEqual(action.payload.maxRecommendedGroupSize, 151);
        }
      });

      it('shows the maximum group size modal when first reaching the maximum group size', () => {
        const oldSelectedConversationIds = times(31, () => generateUuid());
        const newUuid = generateUuid();

        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            selectedConversationIds: oldSelectedConversationIds,
            recommendedGroupSizeModalState: OneTimeModalState.Shown,
            maximumGroupSizeModalState: OneTimeModalState.NeverShown,
          },
        };
        const action = getAction(newUuid, state);
        const result = reducer(state, action);

        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          selectedConversationIds: [...oldSelectedConversationIds, newUuid],
          recommendedGroupSizeModalState: OneTimeModalState.Shown,
          maximumGroupSizeModalState: OneTimeModalState.Showing,
        });
      });

      it("doesn't show the maximum group size modal twice", () => {
        const oldSelectedConversationIds = times(31, () => generateUuid());
        const newUuid = generateUuid();

        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            selectedConversationIds: oldSelectedConversationIds,
            recommendedGroupSizeModalState: OneTimeModalState.Shown,
            maximumGroupSizeModalState: OneTimeModalState.Shown,
          },
        };
        const action = getAction(newUuid, state);
        const result = reducer(state, action);

        assert.deepEqual(result.composer, {
          ...defaultChooseGroupMembersComposerState,
          selectedConversationIds: [...oldSelectedConversationIds, newUuid],
          recommendedGroupSizeModalState: OneTimeModalState.Shown,
          maximumGroupSizeModalState: OneTimeModalState.Shown,
        });
      });

      it('cannot select more than the maximum number of conversations', () => {
        const state = {
          ...getEmptyState(),
          composer: {
            ...defaultChooseGroupMembersComposerState,
            selectedConversationIds: times(1000, () => generateUuid()),
          },
        };
        const action = getAction(generateUuid(), state);
        const result = reducer(state, action);

        assert.deepEqual(result, state);
      });

      it('defaults the maximum group size to 1001 if the recommended maximum is smaller', async () => {
        for (const value of [null, 'xyz']) {
          // oxlint-disable-next-line no-await-in-loop
          await updateRemoteConfig(
            [{ name: 'global.groupsv2.maxGroupSize', value: '2' }].concat(
              value
                ? [
                    {
                      name: 'global.groupsv2.groupSizeHardLimit',
                      value,
                    },
                  ]
                : []
            )
          );

          const state = {
            ...getEmptyState(),
            composer: defaultChooseGroupMembersComposerState,
          };
          const action = getAction(generateUuid(), state);

          assert.strictEqual(action.payload.maxGroupSize, 1001);
        }
      });

      it('defaults the maximum group size to (recommended maximum + 1) if the recommended maximum is more than 1001', async () => {
        await updateRemoteConfig([
          {
            name: 'global.groupsv2.maxGroupSize',
            value: '1234',
          },
          {
            name: 'global.groupsv2.groupSizeHardLimit',
            value: '2',
          },
        ]);

        const state = {
          ...getEmptyState(),
          composer: defaultChooseGroupMembersComposerState,
        };
        const action = getAction(generateUuid(), state);

        assert.strictEqual(action.payload.maxGroupSize, 1235);
      });
    });

    describe('COLORS_CHANGED', () => {
      const abc = getDefaultConversationWithServiceId({
        id: 'abc',
        bubbleColor: { bubbleColorPreset: 'wintergreen' },
      });
      const def = getDefaultConversationWithServiceId({
        id: 'def',
        bubbleColor: { bubbleColorPreset: 'infrared' },
      });
      const ghi = getDefaultConversation({
        id: 'ghi',
        e164: 'ghi',
        bubbleColor: { bubbleColorPreset: 'ember' },
      });
      const jkl = getDefaultConversation({
        id: 'jkl',
        groupId: 'jkl',
        bubbleColor: { bubbleColorPreset: 'plum' },
      });
      const getState = () => ({
        ...getEmptyRootState(),
        conversations: {
          ...getEmptyState(),
          conversationLookup: {
            abc,
            def,
            ghi,
            jkl,
          },
          conversationsByServiceId: {
            abc,
            def,
          },
          conversationsByE164: {
            ghi,
          },
          conversationsByGroupId: {
            jkl,
          },
        },
      });

      it('resetAllChatColors', async () => {
        const dispatch = sinon.spy();
        await resetAllChatColors()(dispatch, getState);

        const [action] = dispatch.getCall(0).args;
        const nextState = reducer(getState().conversations, action);

        sinon.assert.calledOnce(dispatch);
        assert.isUndefined(nextState.conversationLookup.abc?.bubbleColor);
        assert.isUndefined(nextState.conversationLookup.def?.bubbleColor);
        assert.isUndefined(nextState.conversationLookup.ghi?.bubbleColor);
        assert.isUndefined(nextState.conversationLookup.jkl?.bubbleColor);
        assert.isUndefined(
          nextState.conversationsByServiceId[abc.serviceId]?.bubbleColor
        );
        assert.isUndefined(
          nextState.conversationsByServiceId[def.serviceId]?.bubbleColor
        );
        assert.isUndefined(nextState.conversationsByE164.ghi?.bubbleColor);
        assert.isUndefined(nextState.conversationsByGroupId.jkl?.bubbleColor);
      });
    });

    // When distribution lists change

    describe('VIEWERS_CHANGED', () => {
      const state: ConversationsStateType = {
        ...getEmptyState(),
        verificationDataByConversation: {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [
                  SERVICE_ID_1,
                  SERVICE_ID_2,
                  SERVICE_ID_3,
                ],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        },
      };

      it('removes uuids now missing from the list', async () => {
        const action: StoryDistributionListsActionType = {
          type: VIEWERS_CHANGED,
          payload: {
            listId: LIST_ID_1,
            memberServiceIds: [SERVICE_ID_1, SERVICE_ID_2],
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_2],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        });
      });
      it('removes now-empty list', async () => {
        const action: StoryDistributionListsActionType = {
          type: VIEWERS_CHANGED,
          payload: {
            listId: LIST_ID_1,
            memberServiceIds: [],
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        });
      });
    });
    describe('HIDE_MY_STORIES_FROM', () => {
      const state: ConversationsStateType = {
        ...getEmptyState(),
        verificationDataByConversation: {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [MY_STORY_ID]: {
                serviceIdsNeedingVerification: [
                  SERVICE_ID_1,
                  SERVICE_ID_2,
                  SERVICE_ID_3,
                ],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        },
      };

      it('removes now hidden uuids', async () => {
        const action: StoryDistributionListsActionType = {
          type: HIDE_MY_STORIES_FROM,
          payload: [SERVICE_ID_1, SERVICE_ID_2],
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [MY_STORY_ID]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        });
      });
      it('eliminates list if all items removed', async () => {
        const action: StoryDistributionListsActionType = {
          type: HIDE_MY_STORIES_FROM,
          payload: [SERVICE_ID_1, SERVICE_ID_2, SERVICE_ID_3],
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        });
      });
    });
    describe('MARK_AS_DELETED', () => {
      const state: ConversationsStateType = {
        ...getEmptyState(),
        verificationDataByConversation: {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [
                  SERVICE_ID_1,
                  SERVICE_ID_2,
                  SERVICE_ID_3,
                ],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        },
      };

      it('eliminates deleted list entirely', async () => {
        const action: StoryDistributionListsActionType = {
          type: MARK_AS_DELETED,
          payload: {
            deletedAtTimestamp: Date.now(),
            listId: LIST_ID_1,
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        });
      });

      it('deletes parent conversation if no other lists, no top-level uuids', async () => {
        const starting: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            convo1: {
              type: ConversationVerificationState.PendingVerification,
              serviceIdsNeedingVerification: [],
              byDistributionId: {
                [LIST_ID_1]: {
                  serviceIdsNeedingVerification: [
                    SERVICE_ID_1,
                    SERVICE_ID_2,
                    SERVICE_ID_3,
                  ],
                },
              },
            },
          },
        };

        const action: StoryDistributionListsActionType = {
          type: MARK_AS_DELETED,
          payload: {
            deletedAtTimestamp: Date.now(),
            listId: LIST_ID_1,
          },
        };

        const actual = reducer(starting, action);
        assert.deepEqual(actual.verificationDataByConversation, {});
      });

      it('deletes byDistributionId if top-level list does have uuids', async () => {
        const starting: ConversationsStateType = {
          ...getEmptyState(),
          verificationDataByConversation: {
            convo1: {
              type: ConversationVerificationState.PendingVerification,
              serviceIdsNeedingVerification: [SERVICE_ID_1],
              byDistributionId: {
                [LIST_ID_1]: {
                  serviceIdsNeedingVerification: [
                    SERVICE_ID_1,
                    SERVICE_ID_2,
                    SERVICE_ID_3,
                  ],
                },
              },
            },
          },
        };

        const action: StoryDistributionListsActionType = {
          type: MARK_AS_DELETED,
          payload: {
            deletedAtTimestamp: Date.now(),
            listId: LIST_ID_1,
          },
        };

        const actual = reducer(starting, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [SERVICE_ID_1],
          },
        });
      });
    });
    describe('MODIFY_LIST', () => {
      const state: ConversationsStateType = {
        ...getEmptyState(),
        verificationDataByConversation: {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [
                  SERVICE_ID_1,
                  SERVICE_ID_2,
                  SERVICE_ID_3,
                ],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        },
      };

      it('removes toRemove uuids for isBlockList = false', async () => {
        const action: StoryDistributionListsActionType = {
          type: MODIFY_LIST,
          payload: {
            id: LIST_ID_1,
            name: 'list1',
            allowsReplies: true,
            isBlockList: false,
            membersToAdd: [SERVICE_ID_2, SERVICE_ID_4],
            membersToRemove: [SERVICE_ID_3],
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [SERVICE_ID_1, SERVICE_ID_2],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        });
      });

      it('removes toAdd uuids for isBlocklist = true', async () => {
        const action: StoryDistributionListsActionType = {
          type: MODIFY_LIST,
          payload: {
            id: LIST_ID_1,
            name: 'list1',
            allowsReplies: true,
            isBlockList: true,
            membersToAdd: [SERVICE_ID_2, SERVICE_ID_1],
            membersToRemove: [SERVICE_ID_3],
          },
        };

        const actual = reducer(state, action);
        assert.deepEqual(actual.verificationDataByConversation, {
          convo1: {
            type: ConversationVerificationState.PendingVerification,
            serviceIdsNeedingVerification: [],
            byDistributionId: {
              [LIST_ID_1]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
              [LIST_ID_2]: {
                serviceIdsNeedingVerification: [SERVICE_ID_3],
              },
            },
          },
        });
      });
    });

    describe('CONVERSATIONS_UPDATED', () => {
      it('adds and updates multiple conversations', () => {
        const conversation1 = getDefaultConversation();
        const conversation2 = getDefaultConversation();
        const newConversation = getDefaultConversation();
        strictAssert(conversation1.serviceId, 'must exist');
        strictAssert(conversation1.e164, 'must exist');
        strictAssert(conversation2.serviceId, 'must exist');
        strictAssert(conversation2.e164, 'must exist');
        strictAssert(newConversation.serviceId, 'must exist');
        strictAssert(newConversation.e164, 'must exist');

        const state = {
          ...getEmptyState(),
          conversationLookup: {
            [conversation1.id]: conversation1,
            [conversation2.id]: conversation2,
          },
          conversationsByE164: {
            [conversation1.e164]: conversation1,
            [conversation2.e164]: conversation2,
          },
          conversationsByServiceId: {
            [conversation1.serviceId]: conversation1,
            [conversation2.serviceId]: conversation2,
          },
        };

        const updatedConversation1 = {
          ...conversation1,
          e164: undefined,
          title: 'new title',
        };
        const updatedConversation2 = {
          ...conversation2,
          active_at: 12345,
        };
        const updatedConversation2Again = {
          ...conversation2,
          active_at: 98765,
        };

        const action: ConversationsUpdatedActionType = {
          type: 'CONVERSATIONS_UPDATED',
          payload: {
            data: [
              updatedConversation1,
              updatedConversation2,
              newConversation,
              updatedConversation2Again,
            ],
          },
        };

        const actual = reducer(state, action);
        const expected: ConversationsStateType = {
          ...state,
          conversationLookup: {
            [conversation1.id]: updatedConversation1,
            [conversation2.id]: updatedConversation2Again,
            [newConversation.id]: newConversation,
          },
          conversationsByE164: {
            [conversation2.e164]: updatedConversation2Again,
            [newConversation.e164]: newConversation,
          },
          conversationsByServiceId: {
            [conversation1.serviceId]: updatedConversation1,
            [conversation2.serviceId]: updatedConversation2Again,
            [newConversation.serviceId]: newConversation,
          },
        };
        assert.deepEqual(actual, expected);
      });
    });
  });
});
