// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

const observers = new Map<string, Set<() => void>>();

export function observePublishedGroupHubSource(
  messageId: string,
  onChange: () => void
): () => void {
  let listeners = observers.get(messageId);
  if (!listeners) {
    listeners = new Set();
    observers.set(messageId, listeners);
  }
  listeners.add(onChange);

  return () => {
    listeners.delete(onChange);
    if (!listeners.size) {
      observers.delete(messageId);
    }
  };
}

export function notifyPublishedGroupHubSourceChanged(messageId: string): void {
  observers.get(messageId)?.forEach(listener => listener());
}
