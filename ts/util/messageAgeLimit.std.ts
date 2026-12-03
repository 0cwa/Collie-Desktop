// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { DAY } from './durations/constants.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';

export function isMessageAgeLimitDays(days: unknown): days is number {
  return (
    typeof days === 'number' &&
    days > 0 &&
    Number.isInteger(days) &&
    Number.isSafeInteger(days * DAY)
  );
}

export function getMessageAgeCutoff(now: number, days: number): number {
  return now - days * DAY;
}

export function isMessagePastAgeLimit(
  message: Pick<
    MessageAttributesType,
    'type' | 'received_at_ms' | 'sent_at' | 'callId'
  >,
  cutoff: number
): boolean {
  return (
    (message.type === 'incoming' || message.type === 'outgoing') &&
    message.callId == null &&
    (message.received_at_ms ?? message.sent_at) <= cutoff
  );
}
