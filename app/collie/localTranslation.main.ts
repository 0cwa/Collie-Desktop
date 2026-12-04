// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { ipcMain } from 'electron';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';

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
import { getInstalledLocalTranslationFiles } from '../localTranslationProvider.main.ts';
import { runLocalTranslation } from '../localTranslationWorker.node.ts';
import { userConfig } from '../user_config.main.ts';

const SYNTHETIC_PROBE = 'Buenos días.';

export function registerLocalTranslation(
  sql: MainSQL,
  getMainWindow: () => BrowserWindow | undefined
): void {
  // Approval belongs to this window session. Neither the conversation IDs nor
  // any message/translation text are sent to the worker or stored on disk.
  const allowedConversations = new Set<string>();
  let windowId: number | undefined;
  let ready: Promise<boolean> | undefined;
  let readyConfirmed = false;
  let currentRequest:
    | {
        id: string;
        conversationId: string;
        controller: AbortController;
      }
    | undefined;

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
      currentRequest?.controller.abort();
      function clearWindowSession(): void {
        if (windowId === newWindowId) {
          allowedConversations.clear();
          currentRequest?.controller.abort();
        }
      }
      mainWindow.on('blur', () => {
        if (windowId === newWindowId) {
          currentRequest?.controller.abort();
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
          const files = await getInstalledLocalTranslationFiles();
          if (!files) {
            return false;
          }
          // Check the installed runtime with public synthetic text before
          // exposing translation in a chat.
          const result = await runLocalTranslation(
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

  ipcMain.handle(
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

  ipcMain.handle(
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
        if (currentRequest?.conversationId === conversationId) {
          currentRequest.controller.abort();
        }
        return true;
      }
      if (!readyConfirmed) {
        return false;
      }
      allowedConversations.add(conversationId);
      return true;
    }
  );

  ipcMain.handle(LocalTranslationChannel.Cancel, (event, id: unknown) => {
    if (!canUse(event) || !isValidUuid(id)) {
      return;
    }
    const request = currentRequest;
    if (request?.id === id) {
      request.controller.abort();
    }
  });

  ipcMain.handle(
    LocalTranslationChannel.Request,
    async (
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
        currentRequest ||
        !allowedConversations.has(conversationId)
      ) {
        return undefined;
      }

      const controller = new AbortController();
      const request = { id, conversationId, controller };
      const requestedMessageId = messageId;
      currentRequest = request;

      function stillAllowed(): boolean {
        return (
          !controller.signal.aborted &&
          canUse(event) &&
          getMainWindow()?.isFocused() === true &&
          allowedConversations.has(request.conversationId)
        );
      }

      async function readEligibleMessage() {
        if (!stillAllowed()) {
          return undefined;
        }
        const message = await sql.sqlRead('getMessageById', requestedMessageId);
        if (
          message?.conversationId !== request.conversationId ||
          !stillAllowed()
        ) {
          return undefined;
        }
        const source = getLocalTranslationMessage(message);
        if (source?.revision !== revision) {
          return undefined;
        }
        const ageLimitDays = userConfig.get('messageAgeLimitDays');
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

      try {
        const files = await getInstalledLocalTranslationFiles();
        if (!files || !stillAllowed()) {
          return undefined;
        }
        const source: {
          message?: Awaited<ReturnType<typeof readEligibleMessage>>;
        } = {};
        const translated = await runLocalTranslation(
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
        const current = translated ? await readEligibleMessage() : undefined;
        return translated &&
          current &&
          source.message &&
          current.revision === source.message.revision &&
          current.text === source.message.text &&
          stillAllowed()
          ? {
              text: translated,
              expiresAt: 'expiresAt' in current ? current.expiresAt : undefined,
            }
          : undefined;
      } catch {
        return undefined;
      } finally {
        if (currentRequest === request) {
          currentRequest = undefined;
        }
      }
    }
  );
}
