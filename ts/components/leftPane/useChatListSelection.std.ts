// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { createContext, useCallback, useMemo, useState } from 'react';

export type ChatListSelection = Readonly<{
  isSelecting: boolean;
  selectedIds: ReadonlySet<string>;
  /** Enters selection mode, optionally starting with one chat selected. */
  start: (conversationId?: string) => void;
  stop: () => void;
  toggle: (conversationId: string) => void;
  setSelected: (conversationIds: Iterable<string>) => void;
}>;

/**
 * Lets the chat context menu ("Select") enter the chat list's selection mode,
 * like long-pressing a chat on mobile. `null` where selection is unavailable.
 */
export const ChatListSelectionContext = createContext<
  ChatListSelection['start'] | null
>(null);

export function useChatListSelection(): ChatListSelection {
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const start = useCallback((conversationId?: string) => {
    setIsSelecting(true);
    setSelectedIds(new Set(conversationId ? [conversationId] : []));
  }, []);

  const stop = useCallback(() => {
    setIsSelecting(false);
    setSelectedIds(new Set());
  }, []);

  const toggle = useCallback((conversationId: string) => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (next.has(conversationId)) {
        next.delete(conversationId);
      } else {
        next.add(conversationId);
      }
      return next;
    });
  }, []);

  const setSelected = useCallback((conversationIds: Iterable<string>) => {
    setSelectedIds(new Set(conversationIds));
  }, []);

  return useMemo(
    () => ({ isSelecting, selectedIds, start, stop, toggle, setSelected }),
    [isSelecting, selectedIds, start, stop, toggle, setSelected]
  );
}
