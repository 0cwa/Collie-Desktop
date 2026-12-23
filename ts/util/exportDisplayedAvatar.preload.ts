// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createReadStream } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { v4 as generateUuid } from 'uuid';
import { concatenate } from '../Bytes.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import type { ContactAvatarType } from '../types/Avatar.std.ts';
import { setAttachmentDownloadAttributes } from '../windows/main/attachments.preload.ts';
import {
  IMAGE_JPEG,
  IMAGE_PNG,
  IMAGE_WEBP,
  IMAGE_GIF,
} from '../types/MIME.std.ts';
import { sniffImageMimeType } from './sniffImageMimeType.std.ts';
import { getFileExtension } from './Attachment.std.ts';
import { getAvatar, getAvatarExportIdentity } from './avatarUtils.preload.ts';
import {
  getAbsoluteAttachmentPath,
  readAttachmentData,
} from './migrations.preload.ts';
import { hasLostFileAccess, saveInNewSandbox } from './lostFileAccess.node.ts';
import { getRegistrationSession } from './registration.dom.ts';

const MAX_EXPORTED_AVATAR_BYTES = 5 * 1024 * 1024;

type LocalAvatar = Extract<ContactAvatarType, { path: string }>;

async function readAvatar(
  avatar: LocalAvatar
): Promise<Uint8Array<ArrayBuffer>> {
  const { size, path, version, localKey } = avatar;
  if (
    size != null &&
    (!Number.isSafeInteger(size) ||
      size <= 0 ||
      size > MAX_EXPORTED_AVATAR_BYTES)
  ) {
    throw new Error('Invalid avatar size');
  }
  if (version === 2) {
    // Read the file backing the viewer, ignoring any in-memory data.
    return readAttachmentData({ path, version, localKey, size });
  }
  // The stream end is inclusive. Read at most one extra byte to detect
  // oversized legacy files even when size metadata is absent or inaccurate.
  await using stream = createReadStream(getAbsoluteAttachmentPath(path), {
    end: MAX_EXPORTED_AVATAR_BYTES,
  });
  return concatenate(await stream.toArray());
}

export async function exportDisplayedAvatar(
  conversationId: string,
  displayedAvatarIdentity: string
): Promise<void> {
  const session = getRegistrationSession();
  const owner = itemStorage.user.getCheckedAci();
  function requireCurrentAvatar(): LocalAvatar {
    if (
      !session ||
      session !== getRegistrationSession() ||
      owner !== itemStorage.user.getAci()
    ) {
      throw new Error('Displayed avatar is no longer available');
    }
    const conversation = window.ConversationController.get(conversationId);
    const avatar = conversation && getAvatar(conversation.attributes);
    if (
      !avatar?.path ||
      getAvatarExportIdentity(avatar) !== displayedAvatarIdentity
    ) {
      throw new Error('Displayed avatar is no longer available');
    }
    return avatar;
  }

  const bytes = await readAvatar(requireCurrentAvatar());
  if (!bytes.length || bytes.length > MAX_EXPORTED_AVATAR_BYTES) {
    throw new Error('Invalid avatar size');
  }
  const contentType = sniffImageMimeType(bytes);
  if (
    !contentType ||
    ![IMAGE_JPEG, IMAGE_PNG, IMAGE_WEBP, IMAGE_GIF].includes(contentType)
  ) {
    throw new Error('Unsupported avatar image format');
  }
  const extension = getFileExtension({ contentType });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  requireCurrentAvatar();
  const { canceled, filePath } = await window.IPC.showSaveDialog(
    `photo-${timestamp}.${extension}`,
    true
  );
  if (canceled) {
    return;
  }
  if (!filePath) {
    throw new Error('Missing photo destination');
  }
  requireCurrentAvatar();

  if (await hasLostFileAccess(filePath)) {
    await saveInNewSandbox(
      filePath,
      Readable.from([bytes]),
      requireCurrentAvatar
    );
    return;
  }

  // Only clean up a file we created. Never truncate the selected destination.
  const staging = join(dirname(filePath), `.photo-${generateUuid()}.tmp`);
  const file = await open(staging, 'wx', 0o600);
  try {
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
    await setAttachmentDownloadAttributes(staging);
    requireCurrentAvatar();
    await rename(staging, filePath);
  } catch (error) {
    await unlink(staging);
    throw error;
  }
}
