// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { AccountStorage } from '../../../app/accountStorage.std.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';

function setup() {
  const writes = explodePromise<void>();
  const actions: Array<string> = [];
  const storage = new AccountStorage({
    configDir: 'synthetic-account',
    eraseConfig: () => undefined,
    sql: {
      sqlRead: async () => {
        throw new Error('Unexpected SQL read');
      },
      sqlWrite: async () => {
        throw new Error('Unexpected SQL write');
      },
      pauseWriteAccess: () => {
        throw new Error('Unexpected pause');
      },
      resumeWriteAccess: () => writes.resolve(),
      removeDB: async () => {
        actions.push('remove');
      },
    },
  });
  return { actions, storage, writes };
}

describe('AccountStorage', () => {
  it('lets accepted work finish, discards stale replies, and drains detached work', async () => {
    const { actions, storage, writes } = setup();
    const detached = explodePromise<void>();
    const request = storage.run(async ({ configDir }, trackDetachedWork) => {
      await writes.promise;
      actions.push(configDir);
      trackDetachedWork(detached.promise);
      return 'stale reply';
    });
    const stale = assert.isRejected(
      request,
      'Account storage has been revoked'
    );

    const closing = (async () => {
      await storage.revokeAndDrain();
      actions.push('closed');
    })();
    await assert.isRejected(
      storage.run(() => actions.push('unexpected')),
      'Account storage has been revoked'
    );
    await stale;
    assert.deepEqual(actions, ['synthetic-account']);

    detached.resolve();
    await closing;
    assert.deepEqual(actions, ['synthetic-account', 'closed']);
  });

  it('drains before removing the database and allows only erase actions afterward', async () => {
    const { actions, storage } = setup();
    const deleting = explodePromise<void>();
    await storage.run((_storage, trackDetachedWork) => {
      trackDetachedWork(deleting.promise);
    });
    const removal = storage.removeDatabase();
    await assert.isRejected(
      storage.run(() => actions.push('unexpected')),
      'Account storage database is unavailable'
    );
    assert.isEmpty(actions);

    deleting.resolve();
    await removal;
    await assert.isRejected(
      storage.run(() => actions.push('unexpected')),
      'Account storage database is unavailable'
    );
    await storage.erase(() => actions.push('erase'));
    assert.deepEqual(actions, ['remove', 'erase']);

    await storage.revokeAndDrain();
    await assert.isRejected(
      storage.erase(() => actions.push('unexpected')),
      'Account storage has been revoked'
    );
  });
});
