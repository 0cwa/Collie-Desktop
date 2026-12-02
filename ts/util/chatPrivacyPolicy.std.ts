// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { getOwn } from './getOwn.std.ts';

export type ChatPrivacyChoices = Readonly<{
  send: boolean;
  show: boolean;
}>;

export type ChatPrivacyOverride = Readonly<{
  custom?: ChatPrivacyChoices;
  sendGeneration: number;
}>;

export type ChatPrivacyOverrides = Readonly<
  Record<string, ChatPrivacyOverride>
>;

export function getChatPrivacyOverride(
  overrides: ChatPrivacyOverrides | undefined,
  conversationId: string
): ChatPrivacyOverride | undefined {
  return overrides && getOwn(overrides, conversationId);
}

export function resolveChatPrivacyPolicy(
  override: ChatPrivacyOverride | undefined,
  globalEnabled: boolean
): ChatPrivacyChoices {
  return override?.custom ?? { send: globalEnabled, show: globalEnabled };
}

export function updateChatPrivacyOverride(
  previous: ChatPrivacyOverride | undefined,
  custom: ChatPrivacyChoices | undefined,
  globalEnabled: boolean,
  allowEnablingSend: boolean
): ChatPrivacyOverride | undefined {
  const wasSending = resolveChatPrivacyPolicy(previous, globalEnabled).send;
  const willSend = custom?.send ?? globalEnabled;
  if (!wasSending && willSend && !allowEnablingSend) {
    return undefined;
  }
  // Keep the generation even after returning to global settings. A receipt
  // queued before sending was disabled must not become eligible again.
  return {
    custom,
    sendGeneration:
      (previous?.sendGeneration ?? 0) + Number(wasSending !== willSend),
  };
}
