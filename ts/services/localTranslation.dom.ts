// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  LOCAL_TRANSLATION_TARGET_LANGUAGE,
  type LocalTranslationReply,
  type LocalTranslationResult,
} from '../util/localTranslation.std.ts';
import { LongTimeout } from '../util/timeout.std.ts';

const consentByChat = new Map<string, boolean | null>();
const loading = new Set<string>();
const listeners = new Set<() => void>();
let visible:
  | Readonly<{ id: string; messages: ReadonlySet<string> }>
  | undefined;
let agePolicyRevision = 0;

export function invalidateLocalTranslationAgePolicy(): void {
  agePolicyRevision += 1;
  notify();
}

function subscribeWindowFocus(listener: () => void): () => void {
  window.addEventListener('focus', listener);
  window.addEventListener('blur', listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    window.removeEventListener('focus', listener);
    window.removeEventListener('blur', listener);
    document.removeEventListener('visibilitychange', listener);
  };
}

function isWindowFocused(): boolean {
  return !document.hidden && document.hasFocus();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateConsent(id: string, value: boolean | null): void {
  consentByChat.set(id, value);
  notify();
}

export function updateLocalTranslationVisibility(
  id: string,
  messageIds: ReadonlyArray<string>
): void {
  if (messageIds.length) {
    visible = { id, messages: new Set(messageIds) };
  } else if (visible?.id === id) {
    visible = undefined;
  }
  notify();
}

function useConsent(id: string): boolean | null | undefined {
  return useSyncExternalStore(subscribe, () => consentByChat.get(id));
}

async function loadConsent(id: string): Promise<void> {
  if (consentByChat.has(id) || loading.has(id)) {
    return;
  }
  loading.add(id);
  try {
    const value = await window.IPC.localTranslation.status(id);
    updateConsent(id, typeof value === 'boolean' ? value : null);
  } catch {
    updateConsent(id, null);
  } finally {
    loading.delete(id);
  }
}

async function toggleConsent(id: string, canEnable: boolean): Promise<void> {
  const previous = consentByChat.get(id);
  if (
    typeof previous !== 'boolean' ||
    loading.has(id) ||
    (!canEnable && !previous)
  ) {
    return;
  }
  loading.add(id);
  if (previous) {
    // Retire all visible results immediately, before the main process replies.
    updateConsent(id, false);
  }
  try {
    const accepted = await window.IPC.localTranslation.setConsent(
      id,
      !previous
    );
    if (accepted === true) {
      updateConsent(id, !previous);
    }
  } catch {
    updateConsent(id, false);
  } finally {
    loading.delete(id);
  }
}

async function cancelRequest(id: string): Promise<void> {
  try {
    await window.IPC.localTranslation.cancel(id);
  } catch {
    // The main process also retires requests when the app window is unloaded.
  }
}

export function useLocalTranslationConsent(
  id: string,
  canEnable: boolean
): Readonly<{ enabled: boolean; toggle: () => void }> | undefined {
  const enabled = useConsent(id);

  useEffect(() => {
    if (canEnable) {
      void loadConsent(id);
    }
  }, [canEnable, id]);

  const toggle = useCallback(() => {
    void toggleConsent(id, canEnable);
  }, [canEnable, id]);

  return typeof enabled === 'boolean' && (canEnable || enabled)
    ? { enabled, toggle }
    : undefined;
}

export function useMessageTranslation(
  conversationId: string,
  messageId: string,
  source: Readonly<{ text: string; revision: number }> | undefined
): Readonly<{
  result: LocalTranslationResult | undefined;
  onTranslate: (() => void) | undefined;
  onHide: (() => void) | undefined;
}> {
  const isFocused = useSyncExternalStore(subscribeWindowFocus, isWindowFocused);
  const enabled = useConsent(conversationId) === true;
  const ageRevision = useSyncExternalStore(subscribe, () => agePolicyRevision);
  const isVisible = useSyncExternalStore(
    subscribe,
    () => visible?.id === conversationId && visible.messages.has(messageId)
  );
  const sourceText = source?.text;
  const revision = source?.revision;
  const scope = useMemo(
    () =>
      isFocused &&
      isVisible &&
      enabled &&
      sourceText != null &&
      revision != null
        ? { conversationId, messageId, revision, sourceText, ageRevision }
        : undefined,
    [
      conversationId,
      enabled,
      isFocused,
      isVisible,
      messageId,
      revision,
      sourceText,
      ageRevision,
    ]
  );
  const request = useRef<string>(undefined);
  const [last, setLast] = useState<{
    scope: NonNullable<typeof scope>;
    result: LocalTranslationResult;
    expiresAt?: number;
  }>();

  if (last && last.scope !== scope) {
    setLast(undefined);
  }

  // Cancel before the updated row is painted on edits, navigation, opt-out,
  // deletion, hiding a row, and loss of window focus.
  useLayoutEffect(() => {
    if (!scope) {
      return;
    }
    return () => {
      const id = request.current;
      request.current = undefined;
      if (id) {
        void cancelRequest(id);
      }
    };
  }, [scope]);

  const expiresAt = last?.scope === scope ? last?.expiresAt : undefined;
  useLayoutEffect(() => {
    if (expiresAt == null) {
      return;
    }
    const timer = new LongTimeout(
      () => setLast(undefined),
      Math.max(0, expiresAt - Date.now())
    );
    return () => timer.clear();
  }, [expiresAt]);

  const translate = useCallback(async () => {
    if (
      !scope ||
      request.current ||
      !isWindowFocused() ||
      consentByChat.get(conversationId) !== true ||
      visible?.id !== conversationId ||
      !visible.messages.has(messageId)
    ) {
      return;
    }
    const id = window.crypto.randomUUID();
    request.current = id;
    setLast({ scope, result: { type: 'pending' } });
    let response: LocalTranslationReply | undefined;
    try {
      response = await window.IPC.localTranslation.request(
        id,
        conversationId,
        messageId,
        scope.revision
      );
    } catch {
      // The UI can offer a retry without logging or retaining an IPC error.
    }
    if (request.current === id) {
      request.current = undefined;
      if (response?.expiresAt != null && response.expiresAt <= Date.now()) {
        setLast(undefined);
        return;
      }
      setLast({
        scope,
        expiresAt: response?.expiresAt,
        result:
          typeof response?.text === 'string'
            ? {
                type: 'translated',
                text: response.text,
                language: LOCAL_TRANSLATION_TARGET_LANGUAGE,
              }
            : { type: 'unavailable' },
      });
    }
  }, [conversationId, messageId, scope]);

  const hide = useCallback(() => {
    const id = request.current;
    request.current = undefined;
    if (id) {
      void cancelRequest(id);
    }
    setLast(undefined);
  }, []);

  const result = last?.scope === scope ? last?.result : undefined;
  return {
    result,
    onTranslate: scope && result?.type !== 'pending' ? translate : undefined,
    onHide: result ? hide : undefined,
  };
}
