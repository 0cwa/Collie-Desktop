// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import lodash from 'lodash';
import * as sinon from 'sinon';

import { STORAGE_KEY, ChallengeHandler } from '../challenge.dom.ts';
import type {
  ChallengeAnswerResult,
  RegisteredChallengeType,
} from '../challenge.dom.ts';
import { SendMessageChallengeError } from '../textsecure/Errors.std.ts';
import { HTTPError } from '../types/HTTPError.std.ts';
import { toLogFormat } from '../types/errors.std.ts';
import { DAY, MINUTE, SECOND } from '../util/durations/index.std.ts';

const { noop } = lodash;

type CreateHandlerOptions = {
  readonly autoSolve?: boolean;
  readonly challengeError?: Error;
  readonly challengeResult?: ChallengeAnswerResult;
  readonly expireAfter?: number;
  readonly onChallengeSolved?: () => void;
  readonly onChallengeFailed?: (retryAt?: number) => void;
};

const NOW = Date.now();
const NEVER_RETRY = NOW + DAY;
const IMMEDIATE_RETRY = NOW - DAY;

// Various timeouts in milliseconds
const DEFAULT_RETRY_AFTER = 25;
const SOLVE_AFTER = 5;

describe('ChallengeHandler', () => {
  // oxlint-disable-next-line typescript/no-explicit-any
  const storage = new Map<string, any>();
  let challengeStatus = 'idle';
  let queuesStarted: Array<string> = [];

  beforeEach(function (this: Mocha.Context) {
    storage.clear();
    challengeStatus = 'idle';
    queuesStarted = [];

    this.sandbox = sinon.createSandbox();
    this.clock = this.sandbox.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setTimeout', 'clearTimeout'],
    });
  });

  afterEach(function (this: Mocha.Context) {
    this.sandbox.restore();
    this.clock.runAll();
  });

  const createChallenge = (
    conversationId: string,
    options: Partial<RegisteredChallengeType> = {}
  ): RegisteredChallengeType => {
    return {
      conversationId,
      token: '1',
      retryAt: NOW + DEFAULT_RETRY_AFTER,
      createdAt: NOW - SECOND,
      reason: 'test',
      silent: false,
      ...options,
    };
  };

  const createHandler = async ({
    autoSolve = false,
    challengeError,
    challengeResult = { type: 'accepted' },
    expireAfter,
    onChallengeSolved = noop,
    onChallengeFailed = noop,
  }: CreateHandlerOptions = {}): Promise<ChallengeHandler> => {
    const handler = new ChallengeHandler({
      expireAfter,

      storage: {
        get(key: string) {
          return storage.get(key);
        },
        async put(key: string, value: unknown) {
          storage.set(key, value);
        },
      },

      startQueue(conversationId: string) {
        queuesStarted.push(conversationId);
      },

      onChallengeSolved,
      onChallengeFailed,

      requestChallenge(request) {
        if (!autoSolve) {
          return;
        }

        setTimeout(() => {
          handler.onResponse({
            seq: request.seq,
            data: { captcha: 'captcha' },
          });
        }, SOLVE_AFTER);
      },

      async sendChallengeResponse() {
        if (challengeError) {
          throw challengeError;
        }
        return challengeResult;
      },

      setChallengeStatus(status) {
        challengeStatus = status;
      },
    });
    await handler.load();
    await handler.onOnline();
    return handler;
  };

  const isInStorage = (conversationId: string) => {
    return (storage.get(STORAGE_KEY) || []).some(
      ({ conversationId: storageId }: { conversationId: string }) => {
        return storageId === conversationId;
      }
    );
  };

  it('should log why a challenge is waiting without logging the response', async function (this: Mocha.Context) {
    const handler = await createHandler();
    const errorLog = this.sandbox.stub(console, 'error');
    const sentinel = 'synthetic-challenge-response-secret';

    await handler.register(createChallenge('unsupported'), {
      options: [sentinel],
    });

    const malformed = new SendMessageChallengeError(
      'malformed',
      new HTTPError('Challenge required', {
        code: 428,
        headers: {},
        response: { options: { value: sentinel } },
      })
    );
    await handler.register(createChallenge('malformed'), malformed.data);

    await handler.register(
      createChallenge('missing-token', { token: undefined }),
      {
        options: ['captcha', sentinel],
      }
    );

    const logs = errorLog.args.flat().join(' ');
    assert.include(
      logs,
      'unsupported is waiting; no supported challenge option'
    );
    assert.include(logs, 'malformed is waiting; no supported challenge option');
    assert.include(logs, 'missing-token is waiting; no challenge token');
    assert.isFalse(
      logs.includes(sentinel),
      'Challenge data reached diagnostics'
    );
    assert.isTrue(handler.isRegistered('unsupported'));
    assert.isTrue(handler.isRegistered('malformed'));
    assert.isTrue(handler.isRegistered('missing-token'));
  });

  it('should format a send challenge error without including the original error', () => {
    const sentinel = 'synthetic-send-challenge-secret';
    const data = { token: sentinel, options: ['captcha'] };
    const error = new SendMessageChallengeError(
      'synthetic-user.1',
      new HTTPError(sentinel, {
        code: 428,
        headers: { 'retry-after': '5' },
        response: data,
        stack: sentinel,
        cause: new Error(sentinel),
      })
    );

    const formatted = toLogFormat(error);
    assert.include(formatted, 'SendMessageChallengeError');
    assert.isFalse(
      formatted.includes(sentinel),
      'Challenge error reached diagnostics'
    );
    assert.equal(error.code, 428);
    assert.equal(error.identifier, 'synthetic-user');
    assert.equal(error.retryAt, NOW + 5 * SECOND);
    assert.deepEqual(error.data, data);
  });

  it('should automatically start queue after timeout', async function (this: Mocha.Context) {
    const handler = await createHandler();

    const one = createChallenge('1');
    await handler.register(one);
    assert.isTrue(isInStorage(one.conversationId));
    assert.equal(challengeStatus, 'required');

    await this.clock.nextAsync();

    assert.deepEqual(queuesStarted, [one.conversationId]);
    assert.equal(challengeStatus, 'idle');
    assert.isFalse(isInStorage(one.conversationId));
  });

  it('should send challenge response', async function (this: Mocha.Context) {
    const handler = await createHandler({ autoSolve: true });

    const one = createChallenge('1', {
      retryAt: NEVER_RETRY,
    });
    await handler.register(one, { token: one.token, options: ['captcha'] });
    assert.equal(challengeStatus, 'required');

    await this.clock.nextAsync();

    assert.deepEqual(queuesStarted, [one.conversationId]);
    assert.isFalse(isInStorage(one.conversationId));
    assert.equal(challengeStatus, 'idle');
  });

  it('should send old challenges', async function (this: Mocha.Context) {
    const handler = await createHandler();

    const challenges = [
      createChallenge('1'),
      createChallenge('2'),
      createChallenge('3'),
    ];
    for (const challenge of challenges) {
      // oxlint-disable-next-line no-await-in-loop
      await handler.register(challenge);
    }

    assert.equal(challengeStatus, 'required');
    assert.deepEqual(queuesStarted, []);

    for (const challenge of challenges) {
      assert.isTrue(
        isInStorage(challenge.conversationId),
        `${challenge.conversationId} should be in storage`
      );
    }

    await handler.onOffline();

    // Wait for challenges to mature
    await this.clock.nextAsync();

    // Create new handler to load old challenges from storage; it will start up online
    await createHandler();

    for (const challenge of challenges) {
      // oxlint-disable-next-line no-await-in-loop
      await handler.unregister(challenge.conversationId, 'test');
    }

    for (const challenge of challenges) {
      assert.isFalse(
        isInStorage(challenge.conversationId),
        `${challenge.conversationId} should not be in storage`
      );
    }

    // The order has to be correct
    assert.deepEqual(queuesStarted, ['1', '2', '3']);
    assert.equal(challengeStatus, 'idle');
  });

  it('should send challenge immediately if it is ready', async () => {
    const handler = await createHandler();

    const one = createChallenge('1', {
      retryAt: IMMEDIATE_RETRY,
    });
    await handler.register(one);

    assert.equal(challengeStatus, 'idle');
    assert.deepEqual(queuesStarted, [one.conversationId]);
  });

  it('should not retry expired challenges', async function (this: Mocha.Context) {
    const handler = await createHandler();

    const one = createChallenge('1');
    await handler.register(one);
    assert.isTrue(isInStorage(one.conversationId));

    const newHandler = await createHandler({
      autoSolve: true,
      expireAfter: -1,
    });
    await handler.unregister(one.conversationId, 'test');

    challengeStatus = 'idle';
    await newHandler.load();

    assert.equal(challengeStatus, 'idle');
    assert.deepEqual(queuesStarted, []);

    await this.clock.nextAsync();

    assert.equal(challengeStatus, 'idle');
    assert.deepEqual(queuesStarted, []);
    assert.isFalse(isInStorage(one.conversationId));
  });

  it('should send challenges that matured while we were offline', async function (this: Mocha.Context) {
    const handler = await createHandler();

    const one = createChallenge('1');
    await handler.register(one);

    assert.isTrue(isInStorage(one.conversationId));
    assert.deepEqual(queuesStarted, []);
    assert.equal(challengeStatus, 'required');

    await handler.onOffline();

    // Let challenges mature
    await this.clock.nextAsync();

    assert.isTrue(isInStorage(one.conversationId));
    assert.deepEqual(queuesStarted, []);
    assert.equal(challengeStatus, 'required');

    // Go back online
    await handler.onOnline();

    // startQueue awaits this.unregister() before calling options.startQueue
    await this.clock.nextAsync();

    assert.isFalse(isInStorage(one.conversationId));
    assert.deepEqual(queuesStarted, [one.conversationId]);
    assert.equal(challengeStatus, 'idle');
  });

  it('should trigger onChallengeSolved', async function (this: Mocha.Context) {
    const onChallengeSolved = sinon.stub();

    const handler = await createHandler({
      autoSolve: true,
      onChallengeSolved,
    });

    const one = createChallenge('1', {
      retryAt: NEVER_RETRY,
    });
    await handler.register(one);

    // Let the challenge go through
    await this.clock.nextAsync();

    sinon.assert.calledOnce(onChallengeSolved);
  });

  it('should trigger onChallengeFailed', async function (this: Mocha.Context) {
    const onChallengeFailed = sinon.stub();
    const errorLog = this.sandbox.stub(console, 'error');
    const sentinel = 'synthetic-challenge-answer-secret';

    const handler = await createHandler({
      autoSolve: true,
      challengeError: new Error(sentinel),
      onChallengeFailed,
    });

    const one = createChallenge('1', {
      retryAt: NEVER_RETRY,
    });
    await handler.register(one);

    // Let the challenge go through
    await this.clock.nextAsync();

    sinon.assert.calledOnce(onChallengeFailed);
    const logs = errorLog.args.flat().join(' ');
    assert.include(logs, 'failed to send challenge answer');
    assert.isFalse(
      logs.includes(sentinel),
      'Challenge answer reached diagnostics'
    );
  });

  it('should let the user retry right away when the answer is rejected', async function (this: Mocha.Context) {
    const onChallengeFailed = sinon.stub();

    const handler = await createHandler({
      autoSolve: true,
      challengeResult: { type: 'rejected' },
      onChallengeFailed,
    });

    const one = createChallenge('1', {
      retryAt: NEVER_RETRY,
    });
    await handler.register(one);

    // Let the challenge go through
    await this.clock.nextAsync();

    sinon.assert.calledOnceWithExactly(onChallengeFailed, 0);
    assert.equal(challengeStatus, 'idle');
  });

  it('should wait out a rate limit before retrying', async function (this: Mocha.Context) {
    const onChallengeFailed = sinon.stub();

    const handler = await createHandler({
      autoSolve: true,
      challengeResult: { type: 'rateLimited', retryAfter: MINUTE },
      onChallengeFailed,
    });

    const one = createChallenge('1', {
      retryAt: NEVER_RETRY,
    });
    await handler.register(one);

    // Let the challenge go through
    await this.clock.nextAsync();

    sinon.assert.calledOnceWithExactly(onChallengeFailed, MINUTE);
    assert.deepEqual(queuesStarted, []);

    // The queue starts once the rate limit is over
    await this.clock.tickAsync(MINUTE);

    assert.deepEqual(queuesStarted, [one.conversationId]);
  });
});
