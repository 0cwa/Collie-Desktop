// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';

import type { MainSQL } from '../../ts/sql/main.main.ts';
import { DAY } from '../../ts/util/durations/constants.std.ts';
import { isValidUuid } from '../../ts/util/isValidUuid.std.ts';
import {
  getLocalTranslationMessage,
  LocalTranslationChannel,
} from '../../ts/util/localTranslation.std.ts';
import type { LocalTranslationReply } from '../../ts/util/localTranslation.std.ts';
import {
  getMessageAgeCutoff,
  isMessageAgeLimitDays,
  isMessagePastAgeLimit,
} from '../../ts/util/messageAgeLimit.std.ts';
import type { getInstalledLocalTranslationFiles } from '../localTranslationProvider.main.ts';
import type { runLocalTranslation } from '../localTranslationWorker.node.ts';

const SYNTHETIC_PROBE = 'Buenos días.';
export const MAX_QUEUED_LOCAL_TRANSLATION_REQUESTS = 8;

type TranslationFiles = Awaited<
  ReturnType<typeof getInstalledLocalTranslationFiles>
>;

export type LocalTranslationSessionOptions = Readonly<{
  sql: MainSQL;
  getMainWindow: () => BrowserWindow | undefined;
  ipc: Pick<IpcMain, 'handle'>;
  getInstalledFiles: () => Promise<TranslationFiles>;
  runTranslation: typeof runLocalTranslation;
  getMessageAgeLimitDays: () => unknown;
}>;

type QueuedTranslationRequest = Readonly<{
  id: string;
  conversationId: string;
  controller: AbortController;
  stillAllowed: () => boolean;
  execute: () => Promise<LocalTranslationReply | undefined>;
  resolve: (reply: LocalTranslationReply | undefined) => void;
}>;

export function registerLocalTranslationSession({
  sql,
  getMainWindow,
  ipc,
  getInstalledFiles,
  runTranslation,
  getMessageAgeLimitDays,
}: LocalTranslationSessionOptions): void {
  // Approval belongs to this window session. Neither the conversation IDs nor
  // any message/translation text are sent to the worker or stored on disk.
  const allowedConversations = new Set<string>();
  let windowId: number | undefined;
  let ready: Promise<boolean> | undefined;
  let readyConfirmed = false;
  let currentRequest: QueuedTranslationRequest | undefined;
  const queuedRequests: Array<QueuedTranslationRequest> = [];

  function cancelQueuedRequest(request: QueuedTranslationRequest): void {
    request.controller.abort();
    request.resolve(undefined);
  }

  function abortAllRequests(): void {
    currentRequest?.controller.abort();
    while (queuedRequests.length > 0) {
      const queued = queuedRequests.shift();
      if (queued) {
        cancelQueuedRequest(queued);
      }
    }
  }

  function abortConversationRequests(conversationId: string): void {
    if (currentRequest?.conversationId === conversationId) {
      currentRequest.controller.abort();
    }
    for (let index = queuedRequests.length - 1; index >= 0; index -= 1) {
      if (queuedRequests[index]?.conversationId === conversationId) {
        const [queued] = queuedRequests.splice(index, 1);
        if (queued) {
          cancelQueuedRequest(queued);
        }
      }
    }
  }

  function hasRequestId(id: string): boolean {
    return (
      currentRequest?.id === id ||
      queuedRequests.some(request => request.id === id)
    );
  }

  async function runQueuedRequest(
    request: QueuedTranslationRequest
  ): Promise<void> {
    let reply: LocalTranslationReply | undefined;
    try {
      if (request.stillAllowed()) {
        reply = await request.execute();
      }
    } catch {
      reply = undefined;
    } finally {
      if (currentRequest === request) {
        currentRequest = undefined;
      }
      request.resolve(reply);
      startNextRequest();
    }
  }

  function startNextRequest(): void {
    while (!currentRequest && queuedRequests.length > 0) {
      const next = queuedRequests.shift();
      if (!next) {
        break;
      }
      if (next.controller.signal.aborted) {
        next.resolve(undefined);
        continue;
      }
      currentRequest = next;
      void runQueuedRequest(next);
    }
  }

  function canUse({ sender, senderFrame }: IpcMainInvokeEvent): boolean {
    const mainWindow = getMainWindow();
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      sender.isDestroyed() ||
      mainWindow.webContents !== sender ||
      senderFrame !== sender.mainFrame
    ) {
      return false;
    }
    if (windowId !== sender.id) {
      const newWindowId = sender.id;
      windowId = newWindowId;
      allowedConversations.clear();
      abortAllRequests();
      function clearWindowSession(): void {
        if (windowId === newWindowId) {
          allowedConversations.clear();
          abortAllRequests();
        }
      }
      mainWindow.on('blur', () => {
        if (windowId === newWindowId) {
          abortAllRequests();
        }
      });
      sender.on('did-start-loading', clearWindowSession);
      sender.once('destroyed', clearWindowSession);
    }
    return true;
  }

  function isReady(): Promise<boolean> {
    if (!ready) {
      ready = (async () => {
        try {
          const files = await getInstalledFiles();
          if (!files) {
            return false;
          }
          // Check the installed runtime with public synthetic text before
          // exposing translation in a chat.
          const result = await runTranslation(
            files,
            async () => SYNTHETIC_PROBE,
            new AbortController().signal
          );
          readyConfirmed = result === 'Good morning.';
          return readyConfirmed;
        } catch {
          return false;
        }
      })();
    }
    return ready;
  }

  ipc.handle(
    LocalTranslationChannel.Status,
    async (event, conversationId: unknown) => {
      if (
        !canUse(event) ||
        !isValidUuid(conversationId) ||
        !(await isReady()) ||
        !canUse(event)
      ) {
        return undefined;
      }
      return allowedConversations.has(conversationId);
    }
  );

  ipc.handle(
    LocalTranslationChannel.Consent,
    (event, conversationId: unknown, enabled: unknown) => {
      if (
        !canUse(event) ||
        !isValidUuid(conversationId) ||
        typeof enabled !== 'boolean'
      ) {
        return false;
      }
      if (!enabled) {
        allowedConversations.delete(conversationId);
        abortConversationRequests(conversationId);
        return true;
      }
      if (!readyConfirmed) {
        return false;
      }
      allowedConversations.add(conversationId);
      return true;
    }
  );

  ipc.handle(LocalTranslationChannel.Cancel, (event, id: unknown) => {
    if (!canUse(event) || !isValidUuid(id)) {
      return;
    }
    if (currentRequest?.id === id) {
      currentRequest.controller.abort();
      return;
    }
    const index = queuedRequests.findIndex(request => request.id === id);
    if (index !== -1) {
      const [queued] = queuedRequests.splice(index, 1);
      if (queued) {
        cancelQueuedRequest(queued);
      }
    }
  });

  ipc.handle(
    LocalTranslationChannel.Request,
    (
      event,
      id: unknown,
      conversationId: unknown,
      messageId: unknown,
      revision: unknown
    ): Promise<LocalTranslationReply | undefined> => {
      if (
        !canUse(event) ||
        !isValidUuid(id) ||
        !isValidUuid(conversationId) ||
        !isValidUuid(messageId) ||
        typeof revision !== 'number' ||
        !Number.isSafeInteger(revision) ||
        !allowedConversations.has(conversationId) ||
        hasRequestId(id) ||
        queuedRequests.length >= MAX_QUEUED_LOCAL_TRANSLATION_REQUESTS
      ) {
        return Promise.resolve(undefined);
      }

      const controller = new AbortController();
      const requestedId = id;
      const requestedConversationId = conversationId;
      const requestedMessageId = messageId;
      const { promise, resolve } = Promise.withResolvers<
        LocalTranslationReply | undefined
      >();

      function stillAllowed(): boolean {
        return (
          !controller.signal.aborted &&
          canUse(event) &&
          getMainWindow()?.isFocused() === true &&
          allowedConversations.has(requestedConversationId)
        );
      }

      async function readEligibleMessage() {
        if (!stillAllowed()) {
          return undefined;
        }
        const message = await sql.sqlRead('getMessageById', requestedMessageId);
        if (
          message?.conversationId !== requestedConversationId ||
          !stillAllowed()
        ) {
          return undefined;
        }
        const source = getLocalTranslationMessage(message);
        if (source?.revision !== revision) {
          return undefined;
        }
        const ageLimitDays = getMessageAgeLimitDays();
        if (!isMessageAgeLimitDays(ageLimitDays)) {
          return source;
        }
        if (
          isMessagePastAgeLimit(
            message,
            getMessageAgeCutoff(Date.now(), ageLimitDays)
          )
        ) {
          return undefined;
        }
        return {
          ...source,
          expiresAt:
            (message.received_at_ms ?? message.sent_at) + ageLimitDays * DAY,
        };
      }

      const request: QueuedTranslationRequest = {
        id: requestedId,
        conversationId: requestedConversationId,
        controller,
        stillAllowed,
        resolve,
        async execute() {
          const files = await getInstalledFiles();
          if (!files || !stillAllowed()) {
            return undefined;
          }
          const source: {
            message?: Awaited<ReturnType<typeof readEligibleMessage>>;
          } = {};
          const translated = await runTranslation(
            files,
            async () => {
              source.message = await readEligibleMessage();
              if (
                files.syntheticOnly &&
                source.message?.text !== SYNTHETIC_PROBE
              ) {
                return undefined;
              }
              return source.message?.text;
            },
            controller.signal
          );
          const current =
            translated && stillAllowed()
              ? await readEligibleMessage()
              : undefined;
          return translated &&
            current &&
            source.message &&
            current.revision === source.message.revision &&
            current.text === source.message.text &&
            stillAllowed()
            ? {
                text: translated,
                expiresAt:
                  'expiresAt' in current ? current.expiresAt : undefined,
              }
            : undefined;
        },
      };

      queuedRequests.push(request);
      startNextRequest();
      return promise;
    }
  );
}
