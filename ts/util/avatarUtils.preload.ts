// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { computeHash } from '../Crypto.node.ts';
import { fromString } from '../Bytes.std.ts';
import type { ConversationAttributesType } from '../model-types.std.ts';
import type { ContactAvatarType } from '../types/Avatar.std.ts';
import { isMe } from './whatTypeOfConversation.dom.ts';
import { isSignalConversation } from './isReservedConversation.dom.ts';
import { getLocalAttachmentUrl } from './getLocalAttachmentUrl.std.ts';
import { getAbsoluteAttachmentPath } from './migrations.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';

export function hasAvatar(
  conversationAttrs: ConversationAttributesType
): boolean {
  return Boolean(
    getAvatar(conversationAttrs) || conversationAttrs.remoteAvatarUrl
  );
}

export function getAvatarHash(
  conversationAttrs: ConversationAttributesType
): undefined | string {
  const avatar = isMe(conversationAttrs)
    ? conversationAttrs.profileAvatar || conversationAttrs.avatar
    : conversationAttrs.avatar || conversationAttrs.profileAvatar;
  return avatar?.hash || undefined;
}

export function getAvatar(
  conversationAttrs: ConversationAttributesType
): undefined | ContactAvatarType {
  const shouldShowProfileAvatar =
    isMe(conversationAttrs) ||
    itemStorage.get('preferContactAvatars') === false;
  const avatar = shouldShowProfileAvatar
    ? conversationAttrs.profileAvatar || conversationAttrs.avatar
    : conversationAttrs.avatar || conversationAttrs.profileAvatar;
  return avatar || undefined;
}

export function getAvatarExportIdentity(
  avatar: ContactAvatarType | undefined
): string | undefined {
  if (!avatar?.path) {
    return undefined;
  }
  // The same remote URL can be downloaded again to a different local file.
  // Keep the attachment key out of the exported identifier.
  return computeHash(
    fromString(
      JSON.stringify([
        avatar.path,
        avatar.version,
        avatar.localKey,
        avatar.size,
        avatar.hash,
        avatar.url,
      ])
    )
  );
}

export function getLocalAvatarUrl(
  conversationAttrs: ConversationAttributesType
): string | undefined {
  const avatar = getAvatar(conversationAttrs);
  if (!avatar) {
    return undefined;
  }

  if (isSignalConversation(conversationAttrs)) {
    return avatar.path;
  }
  return avatar.path ? getLocalAttachmentUrl(avatar) : undefined;
}

// Used only for ts/services/writeProfile.ts
export function getRawAvatarPath(
  conversationAttrs: ConversationAttributesType
): string | undefined {
  const avatar = getAvatar(conversationAttrs);
  if (!avatar?.path) {
    return undefined;
  }

  if (isSignalConversation(conversationAttrs)) {
    return avatar.path;
  }

  return getAbsoluteAttachmentPath(avatar.path);
}

export function getLocalProfileAvatarUrl(
  conversationAttrs: ConversationAttributesType
): string | undefined {
  const avatar = conversationAttrs.profileAvatar || conversationAttrs.avatar;
  return avatar?.path ? getLocalAttachmentUrl(avatar) : undefined;
}
