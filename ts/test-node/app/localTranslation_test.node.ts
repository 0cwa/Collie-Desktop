// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { assert } from 'chai';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';

import { registerLocalTranslationSession } from '../../../app/collie/localTranslationSession.std.ts';
import type { LocalTranslationFiles } from '../../../app/localTranslationWorker.node.ts';
import type { MainSQL } from '../../../ts/sql/main.main.ts';
import type { ReadonlyMessageAttributesType } from '../../../ts/model-types.std.ts';
import { DAY } from '../../../ts/util/durations/constants.std.ts';
import { LocalTranslationChannel } from '../../../ts/util/localTranslation.std.ts';

const CONV_1 = '11111111-1111-4111-8111-111111111111';
const CONV_2 = '22222222-2222-4222-8222-222222222222';
const MSG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MSG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MSG_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MSG_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const REQ_A = '10000000-0000-4000-8000-00000000000a';
const REQ_B = '10000000-0000-4000-8000-00000000000b';
const REQ_C = '10000000-0000-4000-8000-00000000000c';
const REQ_D = '10000000-0000-4000-8000-00000000000d';

const SYNTHETIC_PROBE = 'Buenos días.';
const FAKE_FILES: LocalTranslationFiles & Readonly<{ syntheticOnly: boolean }> =
  {
    executable: '/synthetic/worker',
    libraries: [],
    modelDirectory: '/synthetic/models',
    seccompFilter: Buffer.from([1]),
    syntheticOnly: false,
  };

function reqUuid(index: number): string {
  return `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function makeMessage(
  id: string,
  conversationId: string,
  body: string,
  sentAt = 1_700_000_000_000
): ReadonlyMessageAttributesType {
  return {
    id,
    conversationId,
    type: 'incoming',
    body,
    sent_at: sentAt,
  } as unknown as ReadonlyMessageAttributesType;
}

type FakeWindow = Readonly<{
  window: BrowserWindow;
  contents: EventEmitter & {
    id: number;
    mainFrame: object;
    isDestroyed: () => boolean;
  };
  event: IpcMainInvokeEvent;
  blur: () => void;
  startLoading: () => void;
  destroy: () => void;
  setFocused: (value: boolean) => void;
}>;

function createFakeWindow(id: number): FakeWindow {
  let focused = true;
  let destroyed = false;
  const mainFrame = {};
  const contents = Object.assign(new EventEmitter(), {
    id,
    mainFrame,
    isDestroyed: () => destroyed,
  });
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => destroyed,
    isFocused: () => focused,
  });
  const event = {
    sender: contents,
    senderFrame: mainFrame,
  } as unknown as IpcMainInvokeEvent;
  return {
    window: win as unknown as BrowserWindow,
    contents,
    event,
    blur: () => {
      focused = false;
      win.emit('blur');
    },
    startLoading: () => {
      contents.emit('did-start-loading');
    },
    destroy: () => {
      destroyed = true;
      contents.emit('destroyed');
    },
    setFocused: value => {
      focused = value;
    },
  };
}

type WorkerCall = Readonly<{
  text: string;
  signal: AbortSignal;
  finish: (result: string | undefined) => void;
  fail: (error: unknown) => void;
}>;

type Harness = Readonly<{
  win: FakeWindow;
  setCurrentWindow: (win: FakeWindow | undefined) => void;
  messages: Map<string, ReadonlyMessageAttributesType>;
  sqlCalls: Array<string>;
  workerCalls: Array<WorkerCall>;
  getActiveWorkers: () => number;
  getMaxConcurrentWorkers: () => number;
  enableConsent: (conversationId?: string, win?: FakeWindow) => Promise<void>;
  disableConsent: (conversationId?: string, win?: FakeWindow) => Promise<void>;
  request: (
    id: string,
    conversationId: string,
    messageId: string,
    revision?: number,
    win?: FakeWindow
  ) => Promise<{ text: string; expiresAt?: number } | undefined>;
  cancel: (id: string, win?: FakeWindow) => Promise<void>;
  waitForWorkerCall: (index: number) => Promise<WorkerCall>;
  setGetInstalledFiles: (
    fn: () => Promise<typeof FAKE_FILES | undefined>
  ) => void;
  setMessageAgeLimitDays: (days: number | undefined) => void;
}>;

function createHarness(): Harness {
  const handlers = new Map<
    string,
    (event: IpcMainInvokeEvent, ...args: Array<unknown>) => unknown
  >();
  let currentWindow: FakeWindow | undefined = createFakeWindow(1);
  const messages = new Map<string, ReadonlyMessageAttributesType>();
  const sqlCalls: Array<string> = [];
  const workerCalls: Array<WorkerCall> = [];
  const workerWaiters = new Map<number, Array<(call: WorkerCall) => void>>();
  let activeWorkers = 0;
  let maxConcurrentWorkers = 0;
  let getFilesImpl: () => Promise<typeof FAKE_FILES | undefined> = async () =>
    FAKE_FILES;
  let messageAgeLimitDays: number | undefined;

  const fakeSql = {
    sqlRead: async (method: string, id: string) => {
      assert.strictEqual(method, 'getMessageById');
      sqlCalls.push(id);
      return messages.get(id);
    },
  } as unknown as MainSQL;

  registerLocalTranslationSession({
    sql: fakeSql,
    getMainWindow: () => currentWindow?.window,
    ipc: {
      handle: (channel, handler) => {
        handlers.set(
          channel,
          handler as (
            event: IpcMainInvokeEvent,
            ...args: Array<unknown>
          ) => unknown
        );
      },
    },
    getInstalledFiles: () => getFilesImpl(),
    getMessageAgeLimitDays: () => messageAgeLimitDays,
    runTranslation: async (_files, getCurrentText, signal) => {
      const text = await getCurrentText();
      if (!text) {
        return undefined;
      }
      if (text === SYNTHETIC_PROBE) {
        return 'Good morning.';
      }
      activeWorkers += 1;
      maxConcurrentWorkers = Math.max(maxConcurrentWorkers, activeWorkers);
      const { promise, resolve, reject } = Promise.withResolvers<
        string | undefined
      >();
      const call: WorkerCall = {
        text,
        signal,
        finish: result => resolve(result),
        fail: error => reject(error),
      };
      const index = workerCalls.length;
      workerCalls.push(call);
      const waiters = workerWaiters.get(index);
      if (waiters) {
        workerWaiters.delete(index);
        for (const waiter of waiters) {
          waiter(call);
        }
      }
      try {
        return await promise;
      } finally {
        activeWorkers -= 1;
      }
    },
  });

  async function invoke(
    channel: string,
    win: FakeWindow,
    ...args: Array<unknown>
  ): Promise<unknown> {
    const handler = handlers.get(channel);
    if (!handler) {
      throw new Error(`Missing handler for ${channel}`);
    }
    return handler(win.event, ...args);
  }

  function requireCurrentWindow(): FakeWindow {
    assert.isDefined(currentWindow, 'Expected active fake window');
    if (!currentWindow) {
      throw new Error('Expected active fake window');
    }
    return currentWindow;
  }

  return {
    win: currentWindow,
    setCurrentWindow: next => {
      currentWindow = next;
    },
    messages,
    sqlCalls,
    workerCalls,
    getActiveWorkers: () => activeWorkers,
    getMaxConcurrentWorkers: () => maxConcurrentWorkers,
    enableConsent: async (
      conversationId = CONV_1,
      win = requireCurrentWindow()
    ) => {
      const ready = await invoke(
        LocalTranslationChannel.Status,
        win,
        conversationId
      );
      assert.isBoolean(ready);
      const ok = await invoke(
        LocalTranslationChannel.Consent,
        win,
        conversationId,
        true
      );
      assert.isTrue(ok);
    },
    disableConsent: async (
      conversationId = CONV_1,
      win = requireCurrentWindow()
    ) => {
      const ok = await invoke(
        LocalTranslationChannel.Consent,
        win,
        conversationId,
        false
      );
      assert.isTrue(ok);
    },
    request: async (
      id,
      conversationId,
      messageId,
      revision = 1_700_000_000_000,
      win = requireCurrentWindow()
    ) => {
      return (await invoke(
        LocalTranslationChannel.Request,
        win,
        id,
        conversationId,
        messageId,
        revision
      )) as { text: string; expiresAt?: number } | undefined;
    },
    cancel: async (id, win = requireCurrentWindow()) => {
      await invoke(LocalTranslationChannel.Cancel, win, id);
    },
    waitForWorkerCall: index => {
      const existing = workerCalls[index];
      if (existing) {
        return Promise.resolve(existing);
      }
      const { promise, resolve } = Promise.withResolvers<WorkerCall>();
      const list = workerWaiters.get(index) ?? [];
      list.push(resolve);
      workerWaiters.set(index, list);
      return promise;
    },
    setGetInstalledFiles: fn => {
      getFilesImpl = fn;
    },
    setMessageAgeLimitDays: days => {
      messageAgeLimitDays = days;
    },
  };
}

describe('registerLocalTranslationSession request queue', () => {
  it('serializes overlapping requests FIFO with concurrency 1 and drops queued messages that age out', async () => {
    const h = createHarness();
    const recentSentAt = Date.now();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    h.messages.set(MSG_C, makeMessage(MSG_C, CONV_1, 'Hola C', recentSentAt));
    h.messages.set(MSG_D, makeMessage(MSG_D, CONV_1, 'Hola D'));
    await h.enableConsent(CONV_1);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);
    assert.strictEqual(callA.text, 'Hola A');

    const reqB = h.request(REQ_B, CONV_1, MSG_B);
    const reqC = h.request(REQ_C, CONV_1, MSG_C, recentSentAt);
    await setImmediate();

    // B and C stay queued without touching SQL or spawning another worker.
    assert.strictEqual(h.getActiveWorkers(), 1);
    assert.strictEqual(h.workerCalls.length, 1);
    assert.notInclude(h.sqlCalls, MSG_B);
    assert.notInclude(h.sqlCalls, MSG_C);

    callA.finish('Hello A');
    assert.deepEqual(await reqA, { text: 'Hello A', expiresAt: undefined });

    const callB = await h.waitForWorkerCall(1);
    assert.strictEqual(callB.text, 'Hola B');
    assert.strictEqual(h.getActiveWorkers(), 1);

    callB.finish('Hello B');
    assert.deepEqual(await reqB, { text: 'Hello B', expiresAt: undefined });

    const callC = await h.waitForWorkerCall(2);
    assert.strictEqual(callC.text, 'Hola C');
    const reqD = h.request(REQ_D, CONV_1, MSG_D);
    // D becomes ineligible under the age limit while waiting in the queue.
    h.setMessageAgeLimitDays(1);
    callC.finish('Hello C');
    assert.deepEqual(await reqC, {
      text: 'Hello C',
      expiresAt: recentSentAt + DAY,
    });

    assert.isUndefined(await reqD);
    assert.include(h.sqlCalls, MSG_D);
    assert.strictEqual(h.workerCalls.length, 3);
    assert.notInclude(
      h.workerCalls.map(call => call.text),
      'Hola D'
    );
    assert.strictEqual(h.getMaxConcurrentWorkers(), 1);
    assert.strictEqual(h.getActiveWorkers(), 0);
  });

  it('cancelling the active request waits for exit before running the next queued request', async () => {
    const h = createHarness();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    await h.enableConsent(CONV_1);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);
    const reqB = h.request(REQ_B, CONV_1, MSG_B);

    await h.cancel(REQ_A);
    assert.isTrue(callA.signal.aborted);
    await setImmediate();
    assert.strictEqual(h.workerCalls.length, 1);

    // Simulate a worker that finishes exiting after abort (even with a late reply).
    callA.finish('Stale A');
    assert.isUndefined(await reqA);

    const callB = await h.waitForWorkerCall(1);
    assert.strictEqual(callB.text, 'Hola B');
    callB.finish('Hello B');
    assert.deepEqual(await reqB, { text: 'Hello B', expiresAt: undefined });
    assert.strictEqual(h.getMaxConcurrentWorkers(), 1);
    assert.strictEqual(h.getActiveWorkers(), 0);
  });

  it('cancelling a queued request resolves it immediately without reading SQL or spawning a worker', async () => {
    const h = createHarness();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    h.messages.set(MSG_C, makeMessage(MSG_C, CONV_1, 'Hola C'));
    await h.enableConsent(CONV_1);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);
    const reqB = h.request(REQ_B, CONV_1, MSG_B);
    const reqC = h.request(REQ_C, CONV_1, MSG_C);

    await h.cancel(REQ_B);
    assert.isUndefined(await reqB);
    assert.notInclude(h.sqlCalls, MSG_B);

    callA.finish('Hello A');
    assert.deepEqual(await reqA, { text: 'Hello A', expiresAt: undefined });

    const callC = await h.waitForWorkerCall(1);
    assert.strictEqual(callC.text, 'Hola C');
    callC.finish('Hello C');
    assert.deepEqual(await reqC, { text: 'Hello C', expiresAt: undefined });
    assert.notInclude(h.sqlCalls, MSG_B);
    assert.strictEqual(h.workerCalls.length, 2);
  });

  it('recovers from worker rejections and getInstalledFiles failures and continues draining', async () => {
    const h = createHarness();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    h.messages.set(MSG_C, makeMessage(MSG_C, CONV_1, 'Hola C'));
    await h.enableConsent(CONV_1);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);
    const reqB = h.request(REQ_B, CONV_1, MSG_B);

    callA.fail(new Error('worker crashed'));
    assert.isUndefined(await reqA);

    const callB = await h.waitForWorkerCall(1);
    assert.strictEqual(callB.text, 'Hola B');
    callB.finish('Hello B');
    assert.deepEqual(await reqB, { text: 'Hello B', expiresAt: undefined });

    h.setGetInstalledFiles(async () => {
      throw new Error('bundle unreadable');
    });
    assert.isUndefined(await h.request(REQ_C, CONV_1, MSG_C));

    // Once files are readable again, the queue still accepts new work.
    h.setGetInstalledFiles(async () => FAKE_FILES);
    const reqD = h.request(REQ_D, CONV_1, MSG_B);
    const callD = await h.waitForWorkerCall(2);
    callD.finish('Hello B again');
    assert.deepEqual(await reqD, {
      text: 'Hello B again',
      expiresAt: undefined,
    });
    assert.strictEqual(h.getActiveWorkers(), 0);
  });

  it('revoking conversation consent aborts matching active and queued requests only', async () => {
    const h = createHarness();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    h.messages.set(MSG_C, makeMessage(MSG_C, CONV_2, 'Hola C'));
    await h.enableConsent(CONV_1);
    await h.enableConsent(CONV_2);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);
    const reqB = h.request(REQ_B, CONV_1, MSG_B);
    const reqC = h.request(REQ_C, CONV_2, MSG_C);

    await h.disableConsent(CONV_1);
    assert.isTrue(callA.signal.aborted);
    assert.isUndefined(await reqB);
    assert.notInclude(h.sqlCalls, MSG_B);

    callA.finish('Late A');
    assert.isUndefined(await reqA);

    const callC = await h.waitForWorkerCall(1);
    assert.strictEqual(callC.text, 'Hola C');
    callC.finish('Hello C');
    assert.deepEqual(await reqC, { text: 'Hello C', expiresAt: undefined });
  });

  it('aborts active and queued requests on blur, navigation, and destroy', async () => {
    for (const trigger of ['blur', 'startLoading', 'destroy'] as const) {
      const h = createHarness();
      h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
      h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
      // oxlint-disable-next-line no-await-in-loop -- Run each lifecycle scenario cleanly.
      await h.enableConsent(CONV_1);

      const reqA = h.request(REQ_A, CONV_1, MSG_A);
      // oxlint-disable-next-line no-await-in-loop -- Wait for active request before firing event.
      const callA = await h.waitForWorkerCall(0);
      const reqB = h.request(REQ_B, CONV_1, MSG_B);

      h.win[trigger]();
      assert.isTrue(callA.signal.aborted, `${trigger} should abort active`);
      // oxlint-disable-next-line no-await-in-loop -- Queued request must settle immediately.
      assert.isUndefined(await reqB, `${trigger} should drop queued`);

      callA.finish('Late A');
      // oxlint-disable-next-line no-await-in-loop -- Verify active request discards late reply.
      assert.isUndefined(await reqA, `${trigger} should discard late reply`);
      assert.strictEqual(h.workerCalls.length, 1);
      assert.notInclude(h.sqlCalls, MSG_B);
      assert.strictEqual(h.getActiveWorkers(), 0);
    }
  });

  it('rejects requests delivered while blurred even before the cancelled worker exits', async () => {
    const h = createHarness();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    await h.enableConsent(CONV_1);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);

    h.win.blur();
    assert.isTrue(callA.signal.aborted);

    // Delivered right after blur while the cancelled worker is still exiting.
    const reqB = h.request(REQ_B, CONV_1, MSG_B);
    assert.isUndefined(await reqB);
    assert.notInclude(h.sqlCalls, MSG_B);
    assert.strictEqual(h.workerCalls.length, 1);

    // Returning focus before A finishes exiting must not revive B.
    h.win.setFocused(true);
    callA.finish('Late A');
    assert.isUndefined(await reqA);
    await setImmediate();

    assert.notInclude(h.sqlCalls, MSG_B);
    assert.strictEqual(h.workerCalls.length, 1);
    assert.strictEqual(h.getActiveWorkers(), 0);
  });

  it('enforces a bounded queue and rejects duplicate active or queued request IDs', async () => {
    const h = createHarness();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    await h.enableConsent(CONV_1);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);

    // Duplicate of active ID returns undefined without disturbing A.
    assert.isUndefined(await h.request(REQ_A, CONV_1, MSG_B));

    // Enqueue one request and check duplicate queued-ID rejection while slots remain.
    const queuedPromises: Array<
      Promise<{ text: string; expiresAt?: number } | undefined>
    > = [h.request(reqUuid(1), CONV_1, MSG_B)];
    assert.isUndefined(await h.request(reqUuid(1), CONV_1, MSG_B));

    // Fill the remaining waiting slots up to 8.
    for (let i = 2; i <= 8; i += 1) {
      queuedPromises.push(h.request(reqUuid(i), CONV_1, MSG_B));
    }

    // Next queued request is rejected cleanly because the 8 waiting slots are full.
    assert.isUndefined(await h.request(reqUuid(9), CONV_1, MSG_B));

    // Finishing A promotes slot 1 and frees a slot for one more request.
    callA.finish('Hello A');
    assert.deepEqual(await reqA, { text: 'Hello A', expiresAt: undefined });
    const reqExtra = h.request(reqUuid(10), CONV_1, MSG_B);

    for (let i = 1; i <= 9; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- Drain serialized worker calls in order.
      const call = await h.waitForWorkerCall(i);
      call.finish(`Hello ${i}`);
    }

    const queuedResults = await Promise.all(queuedPromises);
    for (const [index, result] of queuedResults.entries()) {
      assert.deepEqual(result, {
        text: `Hello ${index + 1}`,
        expiresAt: undefined,
      });
    }
    assert.deepEqual(await reqExtra, {
      text: 'Hello 9',
      expiresAt: undefined,
    });
    assert.strictEqual(h.getMaxConcurrentWorkers(), 1);
    assert.strictEqual(h.getActiveWorkers(), 0);
  });

  it('aborts active and queued requests when the main window is replaced', async () => {
    const h = createHarness();
    h.messages.set(MSG_A, makeMessage(MSG_A, CONV_1, 'Hola A'));
    h.messages.set(MSG_B, makeMessage(MSG_B, CONV_1, 'Hola B'));
    await h.enableConsent(CONV_1);

    const reqA = h.request(REQ_A, CONV_1, MSG_A);
    const callA = await h.waitForWorkerCall(0);
    const reqB = h.request(REQ_B, CONV_1, MSG_B);

    const nextWindow = createFakeWindow(2);
    h.setCurrentWindow(nextWindow);
    await h.enableConsent(CONV_1, nextWindow);

    assert.isTrue(callA.signal.aborted);
    assert.isUndefined(await reqB);

    callA.finish('Late A');
    assert.isUndefined(await reqA);

    const reqC = h.request(REQ_C, CONV_1, MSG_B, undefined, nextWindow);
    const callC = await h.waitForWorkerCall(1);
    callC.finish('Hello B on new window');
    assert.deepEqual(await reqC, {
      text: 'Hello B on new window',
      expiresAt: undefined,
    });
    assert.strictEqual(h.getActiveWorkers(), 0);
  });
});
