// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { useFakeTimers } from 'sinon';
import { handleMultipleSendErrors } from '../../jobs/helpers/handleMultipleSendErrors.std.ts';
import type { MessageAttributesType } from '../../model-types.std.ts';
import { SendStatus } from '../../messages/MessageSendState.std.ts';
import {
  cancelableTimestamp,
  cancellationResult,
  rollbackEdit,
  runSendAttempt,
  stopSendAttempt,
  stoppedSendStatus,
} from '../../messages/cancelSend.std.ts';
import { getTargetOfThisEditTimestamp } from '../../util/editHelpers.std.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

const pending = { status: SendStatus.Pending } as const;
const sent = { status: SendStatus.Sent } as const;

function outgoing(): MessageAttributesType {
  return {
    id: 'm',
    conversationId: 'chat',
    type: 'outgoing',
    received_at: 1,
    sent_at: 1,
    timestamp: 1,
    localSends: { 1: { jobId: 'a', phase: 'queued' } },
    sendStateByConversationId: { me: pending, peer: pending },
  };
}

describe('Cancel sending a revision', () => {
  it('only offers cancellation for locally queued, outgoing, pending recipients', () => {
    const message = outgoing();
    assert.equal(cancelableTimestamp(message, 'me'), 1);
    assert.isUndefined(
      cancelableTimestamp({ ...message, type: 'incoming' }, 'me')
    );
    assert.isUndefined(
      cancelableTimestamp({ ...message, localSends: undefined }, 'me')
    );
    assert.isUndefined(
      cancelableTimestamp({ ...message, deletedForEveryone: true }, 'me')
    );
    assert.isUndefined(
      cancelableTimestamp(
        { ...message, sendStateByConversationId: { me: pending, peer: sent } },
        'me'
      )
    );
  });

  it('skips consecutive stopped edits but resumes chaining after a confirmed replacement', () => {
    const message: MessageAttributesType = {
      ...outgoing(),
      localSends: {
        3: { jobId: 'stopped-1', phase: 'stopped' },
        4: { jobId: 'stopped-2', phase: 'stopped' },
      },
      editHistory: [6, 5, 4, 3, 2, 1].map(timestamp => ({
        timestamp,
        received_at: timestamp,
      })),
    };
    const target = (targetTimestamp: number) =>
      getTargetOfThisEditTimestamp({ message, targetTimestamp });
    assert.equal(target(2), 1);
    assert.equal(target(5), 2);
    assert.equal(target(6), 5);
  });

  it('does not count skipped recipients or a linked-device sync as server acceptance', () => {
    assert.equal(
      cancellationResult(
        {
          ...outgoing(),
          sendStateByConversationId: {
            me: sent,
            peer: { status: SendStatus.Skipped },
          },
        },
        'me',
        true
      ),
      'unknown'
    );
    assert.equal(
      cancellationResult(
        { ...outgoing(), sendStateByConversationId: { me: sent } },
        'me',
        true
      ),
      'accepted'
    );
  });

  it('keeps partial group success distinct from an accepted send', () => {
    const message = {
      ...outgoing(),
      sendStateByConversationId: { me: pending, peer: sent, other: pending },
    };
    assert.equal(cancelableTimestamp(message, 'me'), 1);
    assert.equal(cancellationResult(message, 'me', true), 'partial');
    assert.equal(
      cancellationResult(
        {
          ...message,
          sendStateByConversationId: { peer: sent, other: sent, me: pending },
        },
        'me',
        true
      ),
      'accepted'
    );
  });

  it('dispatches both the original and a valid edit for a legacy job without local tracking', async () => {
    const message = {
      ...outgoing(),
      localSends: undefined,
      editMessageTimestamp: 2,
      editHistory: [
        { timestamp: 2, received_at: 2 },
        { timestamp: 1, received_at: 1 },
      ],
    };
    const dispatched: Array<number> = [];
    await runSendAttempt(message, 1, async attempt => {
      attempt.onRequest();
      dispatched.push(1);
    });
    await runSendAttempt(message, 2, async attempt => {
      attempt.onRequest();
      dispatched.push(2);
    });
    assert.deepEqual(dispatched, [1, 2]);
  });

  it('reports a persisted stop with one acknowledged peer as partial even before final cleanup', () => {
    const message = {
      ...outgoing(),
      localSends: { 1: { jobId: 'a', phase: 'stopped' as const } },
      sendStateByConversationId: {
        me: sent,
        peer: { status: SendStatus.Delivered as const },
        other: pending,
      },
    };
    assert.equal(stoppedSendStatus(message, 'me'), 'partial-sent');
    assert.equal(
      stoppedSendStatus(
        { ...message, sendStateByConversationId: { me: sent, peer: pending } },
        'me'
      ),
      'error'
    );
    assert.isUndefined(
      stoppedSendStatus({ ...message, editMessageTimestamp: 2 }, 'me')
    );
    assert.isUndefined(
      stoppedSendStatus(
        { ...message, sendStateByConversationId: { me: pending, peer: sent } },
        'me'
      )
    );
  });

  it('interrupts only the stopped job during Retry-After and releases its timer', async () => {
    const clock = useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const rateLimited = (id: string, code: number) =>
        runSendAttempt(
          { ...outgoing(), localSends: { 1: { jobId: id, phase: 'started' } } },
          1,
          attempt =>
            handleMultipleSendErrors({
              errors: [{ code, responseHeaders: { 'retry-after': '90' } }],
              signal: attempt.cancellation.signal,
              isFinalAttempt: false,
              log: { info: () => undefined },
              timeRemaining: 120000,
              toThrow: new Error('Retry'),
            })
        );
      const stopped = rateLimited('a', 429);
      const other = assert.isRejected(rateLimited('b', 413), 'Retry');
      assert.equal(clock.countTimers(), 2);
      stopSendAttempt('a');
      await stopped;
      assert.equal(clock.countTimers(), 1);
      await clock.tickAsync(89999);
      assert.equal(clock.countTimers(), 1);
      await clock.tickAsync(1);
      await other;
      assert.equal(clock.countTimers(), 0);
    } finally {
      clock.restore();
    }
  });

  it('treats a previously started attempt without acknowledgment as uncertain', async () => {
    await runSendAttempt(
      { ...outgoing(), localSends: { 1: { jobId: 'a', phase: 'started' } } },
      1,
      async attempt => {
        assert.equal(
          cancellationResult(outgoing(), 'me', attempt.attempted),
          'unknown'
        );
      }
    );
  });

  it('blocks stale in-memory retries after rollback without affecting a new edit', async () => {
    const message = {
      ...outgoing(),
      editMessageTimestamp: 3,
      editHistory: [
        { timestamp: 3, received_at: 3 },
        { timestamp: 1, received_at: 1 },
      ],
    };
    const dispatched: Array<number> = [];
    await runSendAttempt(message, 2, async () => {
      dispatched.push(2);
    });
    await runSendAttempt(message, 3, async () => {
      dispatched.push(3);
    });
    await runSendAttempt(
      { ...message, localSends: { 1: { jobId: 'a', phase: 'stopped' } } },
      1,
      async () => {
        dispatched.push(1);
      }
    );
    assert.deepEqual(dispatched, [3]);
  });

  it('stops future requests for the selected job and waits for late recipient results', async () => {
    const reply = Promise.withResolvers<void>();
    const recipient = generateAci();
    const first = runSendAttempt(outgoing(), 1, async attempt => {
      attempt.onRequest();
      await reply.promise;
      attempt.onAccepted(recipient);
      assert.throws(attempt.onRequest, 'Send canceled');
    });
    const stopped = stopSendAttempt('a');
    assert.isDefined(stopped);
    assert.equal(stopped?.accepted.size, 0);
    await runSendAttempt(
      {
        ...outgoing(),
        id: 'other',
        localSends: { 1: { jobId: 'b', phase: 'queued' } },
      },
      1,
      async attempt => {
        assert.doesNotThrow(attempt.onRequest);
      }
    );
    reply.resolve();
    await first;
    assert.isTrue(stopped?.accepted.has(recipient));
    assert.isUndefined(stopSendAttempt('a'));
  });

  it('rolls back only the selected edit, keeping attachment references and earlier history', () => {
    const previous = {
      timestamp: 2,
      received_at: 4,
      received_at_ms: 5,
      body: 'Confirmed',
      sendStateByConversationId: { peer: sent },
      attachments: [],
    };
    const original = { timestamp: 1, received_at: 1, body: 'Original' };
    const message = {
      ...outgoing(),
      editMessageTimestamp: 3,
      editHistory: [{ timestamp: 3, received_at: 6 }, previous, original],
    };
    assert.isUndefined(rollbackEdit(message, 2));
    const rollback = rollbackEdit(message, 3);
    assert.strictEqual(rollback?.attachments, previous.attachments);
    assert.strictEqual(
      rollback?.sendStateByConversationId,
      previous.sendStateByConversationId
    );
    assert.equal(rollback?.editMessageReceivedAtMs, 5);
    assert.equal(rollback?.body, 'Confirmed');
    assert.deepEqual(rollback?.editHistory, [previous, original]);
    const first = rollbackEdit(
      {
        ...message,
        editHistory: [previous, original],
        editMessageTimestamp: 2,
      },
      2
    );
    assert.isUndefined(first?.editMessageTimestamp);
    assert.isUndefined(first?.editHistory);
    assert.equal(first?.body, 'Original');
  });
});
