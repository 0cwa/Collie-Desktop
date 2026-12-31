// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type {
  MessageAttributesType,
  ReadonlyMessageAttributesType,
} from '../model-types.std.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';
import {
  isSent,
  SendStatus,
  type SendStateByConversationId,
} from './MessageSendState.std.ts';

export type LocalSend = Readonly<{
  jobId: string;
  phase: 'queued' | 'started' | 'stopped';
}>;

export type CancelResult =
  | 'canceled'
  | 'accepted'
  | 'partial'
  | 'unknown'
  | 'unavailable';

type RecipientStates = Pick<
  ReadonlyMessageAttributesType,
  'sendStateByConversationId'
>;

function recipients(message: RecipientStates, ourId: string) {
  const entries = Object.entries(message.sendStateByConversationId ?? {});
  // The sync copy is not evidence that the peer's send was accepted.
  return entries.filter(([id]) => id !== ourId || entries.length === 1);
}

export function cancelableTimestamp(
  message: ReadonlyMessageAttributesType,
  ourId: string
): number | undefined {
  const timestamp = message.editMessageTimestamp ?? message.sent_at;
  const send = message.localSends?.[timestamp];
  if (
    message.type !== 'outgoing' ||
    message.isErased ||
    message.deletedForEveryone ||
    !send ||
    send.phase === 'stopped' ||
    !recipients(message, ourId).some(
      ([, state]) => state.status === SendStatus.Pending
    )
  ) {
    return undefined;
  }
  return timestamp;
}

export function cancellationResult(
  message: RecipientStates,
  ourId: string,
  attempted: boolean
): CancelResult {
  const targets = recipients(message, ourId);
  const successes = targets.filter(
    ([, state]) => state.status !== SendStatus.Skipped && isSent(state.status)
  );
  if (successes.length > 0) {
    return successes.length === targets.length ? 'accepted' : 'partial';
  }
  return attempted ? 'unknown' : 'canceled';
}

export type LocalSendFields = Partial<
  Pick<
    ReadonlyMessageAttributesType,
    'localSends' | 'sent_at' | 'editMessageTimestamp'
  >
>;

// A crash can leave a durable stop between the initial save and settlement
// of in-flight requests. A single receipt must not hide unconfirmed peers.
export function stoppedSendStatus(
  message: RecipientStates & LocalSendFields,
  ourId: string | undefined
): 'partial-sent' | 'error' | undefined {
  const timestamp = message.editMessageTimestamp ?? message.sent_at;
  if (
    !ourId ||
    timestamp == null ||
    message.localSends?.[timestamp]?.phase !== 'stopped'
  ) {
    return undefined;
  }
  const result = cancellationResult(message, ourId, true);
  if (result === 'accepted') {
    return undefined;
  }
  return result === 'partial' ? 'partial-sent' : 'error';
}

export function withoutLocalSend(
  message: ReadonlyMessageAttributesType,
  timestamp: number
): MessageAttributesType['localSends'] {
  const localSends = { ...message.localSends };
  delete localSends[timestamp];
  return Object.keys(localSends).length ? localSends : undefined;
}

export function completedLocalSend(
  message: ReadonlyMessageAttributesType,
  timestamp: number,
  states: SendStateByConversationId | undefined
): Partial<MessageAttributesType> | undefined {
  // Cancellation owns final settlement, including skipped recipients.
  const local = message.localSends?.[timestamp];
  if (
    local &&
    local.phase !== 'stopped' &&
    states &&
    Object.values(states).every(state => isSent(state.status))
  ) {
    return { localSends: withoutLocalSend(message, timestamp) };
  }
  return undefined;
}

export function rollbackEdit(
  message: MessageAttributesType,
  timestamp: number
): Partial<MessageAttributesType> | undefined {
  const [current, previous, ...older] = message.editHistory ?? [];
  if (
    message.editMessageTimestamp !== timestamp ||
    current?.timestamp !== timestamp ||
    !previous
  ) {
    return undefined;
  }
  const wasEdited = older.length > 0;
  return {
    localSends: withoutLocalSend(message, timestamp),
    attachments: previous.attachments,
    body: previous.body,
    bodyAttachment: previous.bodyAttachment,
    bodyRanges: previous.bodyRanges,
    preview: previous.preview,
    quote: previous.quote,
    sendStateByConversationId: previous.sendStateByConversationId,
    editHistory: wasEdited ? [previous, ...older] : undefined,
    editMessageTimestamp: wasEdited ? previous.timestamp : undefined,
    editMessageReceivedAt: wasEdited ? previous.received_at : undefined,
    editMessageReceivedAtMs: wasEdited ? previous.received_at_ms : undefined,
    dataMessage: undefined,
    errors: [],
  };
}

// A single conversation queue runs these serially, including retries. Keep
// references only for the lifetime of the attempt, never for queued messages.
const active = new Map<string, SendAttempt>();

export class SendAttempt {
  readonly done = Promise.withResolvers<void>();
  readonly accepted = new Set<ServiceIdString>();
  readonly cancellation = new AbortController();

  get stopped(): boolean {
    return this.cancellation.signal.aborted;
  }
  attempted: boolean;

  constructor(previousAttempt: boolean) {
    this.attempted = previousAttempt;
  }

  readonly check = (): void => {
    if (this.stopped) {
      throw new Error('Send canceled');
    }
  };

  readonly onRequest = (): void => {
    this.check();
    this.attempted = true;
  };

  readonly onAccepted = (id: ServiceIdString): void => {
    this.accepted.add(id);
  };
}

export async function runSendAttempt(
  message: ReadonlyMessageAttributesType,
  timestamp: number,
  run: (attempt: SendAttempt) => Promise<void>
): Promise<void> {
  const local = message.localSends?.[timestamp];
  // Jobs already loaded by JobQueue can still run after their SQL row is
  // removed. Never let the edit helpers fall back to another revision.
  if (
    local?.phase === 'stopped' ||
    (timestamp !== message.sent_at &&
      !message.editHistory?.some(edit => edit.timestamp === timestamp))
  ) {
    return;
  }
  const attempt = new SendAttempt(local?.phase === 'started');
  if (local) {
    active.set(local.jobId, attempt);
  }
  try {
    await run(attempt);
  } finally {
    if (local) {
      active.delete(local.jobId);
    }
    attempt.done.resolve();
  }
}

export function stopSendAttempt(jobId: string): SendAttempt | undefined {
  const attempt = active.get(jobId);
  if (attempt) {
    attempt.cancellation.abort();
  }
  return attempt;
}
