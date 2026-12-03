// Copyright 2016 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import lodash from 'lodash';
import PQueue from 'p-queue';

import * as Errors from '../types/errors.std.ts';
import { createLogger } from '../logging/log.std.ts';
import {
  DataReader,
  DataWriter,
  removeMessages,
} from '../sql/Client.preload.ts';
import { clearTimeoutIfNecessary } from '../util/clearTimeoutIfNecessary.std.ts';
import { sleep } from '../util/sleep.std.ts';
import { SECOND } from '../util/durations/index.std.ts';
import { MessageModel } from '../models/messages.preload.ts';
import { cleanupMessages } from '../util/cleanup.preload.ts';
import { drop } from '../util/drop.std.ts';
import { getMessageAgeCutoff } from '../util/messageAgeLimit.std.ts';

const { debounce } = lodash;

const log = createLogger('expiringMessagesDeletion');
const ageLimitQueue = new PQueue({ concurrency: 1 });

class ExpiringMessagesDeletionService {
  #timeout?: ReturnType<typeof setTimeout>;
  #destroyingMessages = false;
  readonly #debouncedCheckExpiringMessages = debounce(
    this.#checkExpiringMessages,
    1000
  );

  update() {
    drop(this.#debouncedCheckExpiringMessages());
  }

  async #destroyExpiredMessages() {
    if (this.#destroyingMessages) {
      return;
    }
    this.#destroyingMessages = true;
    try {
      log.info('destroyExpiredMessages: Loading messages...');
      const messages = await DataReader.getExpiredMessages();
      log.info(
        `destroyExpiredMessages: found ${messages.length} messages to expire`
      );

      const messageIds: Array<string> = [];
      const inMemoryMessages: Array<MessageModel> = [];

      messages.forEach(dbMessage => {
        const message = window.MessageCache.register(
          new MessageModel(dbMessage)
        );
        messageIds.push(message.id);
        inMemoryMessages.push(message);
      });

      await DataWriter.removeMessagesById(messageIds, {
        cleanupMessages,
      });

      inMemoryMessages.forEach(message => {
        log.info('Message expired', {
          sentAt: message.get('sent_at'),
        });
      });

      await ageLimitQueue.add(async () => {
        const ageLimitDays = await window.IPC.getMessageAgeLimitDays();
        if (ageLimitDays === undefined) {
          return;
        }
        const agedMessages = await DataReader.getMessagesAtOrBeforeAgeCutoff(
          getMessageAgeCutoff(Date.now(), ageLimitDays)
        );
        if (agedMessages.length) {
          await removeMessages(agedMessages, { cleanupMessages });
        }
      });
    } catch (error) {
      log.error(
        'destroyExpiredMessages: Error deleting expired messages',
        Errors.toLogFormat(error)
      );
      log.info(
        'destroyExpiredMessages: Waiting 30 seconds before trying again'
      );
      await sleep(30 * SECOND);
    } finally {
      this.#destroyingMessages = false;
      this.update();
    }
  }

  async #checkExpiringMessages() {
    if (this.#destroyingMessages) {
      return;
    }
    log.info('checkExpiringMessages: checking for expiring messages');

    const soonestExpiry = await DataReader.getSoonestMessageExpiry();
    let wait =
      soonestExpiry === undefined ? Infinity : soonestExpiry - Date.now();
    try {
      const ageLimitDays = await window.IPC.getMessageAgeLimitDays();
      if (ageLimitDays !== undefined) {
        const oldest = await DataReader.getOldestMessageAgeTimestamp();
        if (oldest !== undefined) {
          wait = Math.min(
            wait,
            oldest - getMessageAgeCutoff(Date.now(), ageLimitDays)
          );
        }
      }
    } catch (error) {
      log.error(
        'Could not schedule message age cleanup',
        Errors.toLogFormat(error)
      );
      wait = Math.min(wait, 30 * SECOND);
    }

    clearTimeoutIfNecessary(this.#timeout);
    if (!Number.isFinite(wait)) {
      log.info('checkExpiringMessages: found no messages to expire');
      return;
    }

    // In the past
    if (wait < 0) {
      wait = 0;
    }

    // Too far in the future, since it's limited to a 32-bit value
    if (wait > 2147483647) {
      wait = 2147483647;
    }

    log.info(`checkExpiringMessages: waiting ${wait} ms before clearing`);
    this.#timeout = setTimeout(this.#destroyExpiredMessages.bind(this), wait);
  }
}

export function initialize(): void {
  if (instance) {
    log.warn('Expiring Messages Deletion service is already initialized!');
    return;
  }
  instance = new ExpiringMessagesDeletionService();
}

export function update(): void {
  if (!instance) {
    throw new Error('Expiring Messages Deletion service not yet initialized!');
  }
  instance.update();
}

export async function setMessageAgeLimitDays(
  days: number | undefined
): Promise<void> {
  // Finish any age deletion already using the previous policy before saving.
  await ageLimitQueue.add(() => window.IPC.setMessageAgeLimitDays(days));
  update();
}

export async function getMessageAgeLimitDaysForBackup(): Promise<
  number | undefined
> {
  // Wait for any in-flight Settings save before deciding what can be restored.
  return (
    (await ageLimitQueue.add(() => window.IPC.getMessageAgeLimitDays())) ??
    undefined
  );
}

let instance: ExpiringMessagesDeletionService;
