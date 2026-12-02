// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { itemStorage } from '../textsecure/Storage.preload.ts';
import type { ChatPrivacyChoices } from './chatPrivacyPolicy.std.ts';
import {
  getChatPrivacyOverride,
  resolveChatPrivacyPolicy,
  updateChatPrivacyOverride,
} from './chatPrivacyPolicy.std.ts';
import { getReadReceiptSetting } from './Settings.preload.ts';

export function getChatReadReceiptPolicy(
  conversationId: string
): ChatPrivacyChoices {
  return resolveChatPrivacyPolicy(
    getChatPrivacyOverride(
      itemStorage.get('chatReadReceiptPolicies'),
      conversationId
    ),
    getReadReceiptSetting()
  );
}

export const LEGACY_READ_RECEIPT_SEND_TOKEN = '0:0';

export function getChatReadReceiptSendToken(
  conversationId: string
): string | undefined {
  const override = getChatPrivacyOverride(
    itemStorage.get('chatReadReceiptPolicies'),
    conversationId
  );
  if (!resolveChatPrivacyPolicy(override, getReadReceiptSetting()).send) {
    return undefined;
  }
  const globalGeneration = override?.custom
    ? 'custom'
    : itemStorage.get('readReceiptGlobalSendGeneration', 0);
  return `${override?.sendGeneration ?? 0}:${globalGeneration}`;
}

export async function setChatReadReceiptPolicy(
  conversationId: string,
  custom: ChatPrivacyChoices | undefined,
  allowEnablingSend: boolean
): Promise<void> {
  const overrides = itemStorage.get('chatReadReceiptPolicies');
  const updated = updateChatPrivacyOverride(
    getChatPrivacyOverride(overrides, conversationId),
    custom,
    getReadReceiptSetting(),
    allowEnablingSend
  );
  if (updated) {
    await itemStorage.put('chatReadReceiptPolicies', {
      ...overrides,
      [conversationId]: updated,
    });
  }
}
