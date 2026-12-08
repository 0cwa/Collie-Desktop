// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { ReadonlyMessageAttributesType } from '../model-types.std.ts';

export const LOCAL_TRANSLATION_REQUEST_BYTES = 4096;
// The local model only translates Spanish into English.
export const LOCAL_TRANSLATION_SOURCE_LANGUAGE = 'es';
export const LOCAL_TRANSLATION_TARGET_LANGUAGE = 'en';
export const LocalTranslationChannel = {
  AgeLimitChanged: 'local-translation:age-limit-changed',
  Status: 'local-translation:status',
  Consent: 'local-translation:consent',
  Cancel: 'local-translation:cancel',
  Request: 'local-translation:request',
} as const;

export type LocalTranslationReply = Readonly<{
  text: string;
  expiresAt?: number;
}>;

export type LocalTranslationResult =
  | Readonly<{ type: 'pending' | 'unavailable' }>
  | Readonly<{ type: 'translated'; text: string; language?: string }>;

export function getLocalTranslationMessage(
  message: ReadonlyMessageAttributesType | undefined
): Readonly<{ text: string; revision: number }> | undefined {
  if (
    !message ||
    message.type !== 'incoming' ||
    message.sms ||
    message.isViewOnce ||
    message.messageTimer ||
    message.isTapToViewInvalid ||
    message.isErased ||
    message.deletedForEveryone ||
    (message.expireTimer ?? 0) !== 0 ||
    message.expirationStartTimestamp != null ||
    message.flags ||
    message.bodyAttachment ||
    message.attachments?.length ||
    message.locallyRemovedAttachmentIds?.length ||
    message.bodyRanges?.length ||
    message.preview?.length ||
    message.contact?.length ||
    message.errors?.length ||
    message.sticker ||
    message.storyId ||
    message.storyReplyContext ||
    message.storyReaction ||
    message.quote ||
    message.poll ||
    message.pollTerminateNotification ||
    message.pinMessage ||
    message.payment ||
    message.giftBadge ||
    message.callId ||
    message.callToActionId ||
    message.callToActionText
  ) {
    return undefined;
  }

  const text = message.body;
  if (
    !text ||
    text.length > LOCAL_TRANSLATION_REQUEST_BYTES ||
    text.includes('\0') ||
    text.trim().length === 0 ||
    new TextEncoder().encode(text).byteLength > LOCAL_TRANSLATION_REQUEST_BYTES
  ) {
    return undefined;
  }
  return { text, revision: message.editMessageTimestamp ?? message.sent_at };
}
