// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { itemStorage } from '../textsecure/Storage.preload.ts';
import type { ChatPrivacyChoices } from './chatPrivacyPolicy.std.ts';
import {
  getChatPrivacyOverride,
  resolveChatPrivacyPolicy,
  updateChatPrivacyOverride,
} from './chatPrivacyPolicy.std.ts';
import { getTypingIndicatorSetting } from './Settings.preload.ts';
import { getGroupSendApproval } from './groupSendAdmission.preload.ts';

export function getChatTypingPolicy(
  conversationId: string
): ChatPrivacyChoices {
  return resolveChatPrivacyPolicy(
    getChatPrivacyOverride(
      itemStorage.get('chatTypingPolicies'),
      conversationId
    ),
    getTypingIndicatorSetting()
  );
}

export function getChatTypingSendToken(
  conversationId: string
): string | undefined {
  const override = getChatPrivacyOverride(
    itemStorage.get('chatTypingPolicies'),
    conversationId
  );
  if (!resolveChatPrivacyPolicy(override, getTypingIndicatorSetting()).send) {
    return undefined;
  }
  const approval = getGroupSendApproval(conversationId);
  if (approval === false) {
    return undefined;
  }
  const globalGeneration = override?.custom
    ? 'custom'
    : itemStorage.getTypingIndicatorGeneration();
  const token = `${override?.sendGeneration ?? 0}:${globalGeneration}`;
  return approval ? `${token}:${approval}` : token;
}

export async function setChatTypingPolicy(
  conversationId: string,
  custom: ChatPrivacyChoices | undefined,
  allowEnablingSend: boolean
): Promise<void> {
  const overrides = itemStorage.get('chatTypingPolicies');
  const previous = getChatPrivacyOverride(overrides, conversationId);
  const global = getTypingIndicatorSetting();
  const updated = updateChatPrivacyOverride(
    previous,
    custom,
    global,
    allowEnablingSend
  );
  if (!updated) {
    return;
  }
  const before = resolveChatPrivacyPolicy(previous, global);
  const after = resolveChatPrivacyPolicy(updated, global);
  const conversation = window.ConversationController.get(conversationId);
  if (before.send && !after.send) {
    conversation?.cancelPendingTyping();
  }
  if (before.show && !after.show) {
    conversation?.clearContactTypingTimers();
  }
  await itemStorage.put('chatTypingPolicies', {
    ...overrides,
    [conversationId]: updated,
  });
}
