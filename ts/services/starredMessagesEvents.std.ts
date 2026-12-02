// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

const changes = new EventTarget();

export function notifyStarredMessagesChanged(
  removedIds: ReadonlyArray<string>
): void {
  changes.dispatchEvent(new CustomEvent('change', { detail: removedIds }));
}

export function subscribeToStarredMessages(
  onChange: (removedIds: ReadonlyArray<string>) => void
): () => void {
  function listener(event: Event): void {
    onChange((event as CustomEvent<ReadonlyArray<string>>).detail);
  }
  changes.addEventListener('change', listener);
  return () => changes.removeEventListener('change', listener);
}
