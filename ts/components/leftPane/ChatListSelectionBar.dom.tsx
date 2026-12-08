// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { JSX } from 'react';
import { useId } from 'react';
import { AxoDragRegion } from '../../axo/AxoDragRegion.dom.tsx';
import { AxoIconButton } from '../../axo/AxoIconButton.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';

export type ChatListSelectionBarProps = Readonly<{
  i18n: LocalizerType;
  selectedCount: number;
  hiddenCount: number;
  visibleCount: number;
  allVisibleSelected: boolean;
  /** Archive view unarchives instead of archiving. */
  isArchive: boolean;
  /** Any selected chat is unread, so the read action marks them read. */
  hasUnread: boolean;
  onClose: () => void;
  onToggleAll: () => void;
  onArchive: () => void;
  onMarkRead: () => void;
  onMarkUnread: () => void;
}>;

/**
 * Replaces the chat list header while choosing chats, like mobile's action
 * mode: close and count at the start, actions at the end.
 */
export function ChatListSelectionBar({
  i18n,
  selectedCount,
  hiddenCount,
  visibleCount,
  allVisibleSelected,
  isArchive,
  hasUnread,
  onClose,
  onToggleAll,
  onArchive,
  onMarkRead,
  onMarkUnread,
}: ChatListSelectionBarProps): JSX.Element {
  const titleId = useId();
  const selected = i18n('icu:bulkConversationSelectionCount', {
    count: selectedCount,
  });
  const hidden =
    hiddenCount > 0
      ? i18n('icu:bulkConversationHiddenCount', { count: hiddenCount })
      : null;
  const nothingSelected = selectedCount === 0;

  return (
    <AxoDragRegion.Root>
      <div
        role="toolbar"
        aria-labelledby={titleId}
        data-testid="ChatListSelectionBar"
        className={tw(
          'mb-1.5 flex min-h-[52px] shrink-0 items-center gap-1 border-b border-primary py-2 ps-2 pe-3'
        )}
      >
        <AxoIconButton.Root
          variant="implied-secondary"
          size="lg"
          symbol="x"
          label={i18n('icu:ChatListSelection__Exit')}
          onClick={onClose}
        />
        <div className={tw('min-w-0 flex-1 px-1')}>
          <h2
            id={titleId}
            className={tw('truncate type-title-small text-primary')}
          >
            {selected}
          </h2>
          {hidden && (
            <p className={tw('truncate type-body-small text-secondary')}>
              {hidden}
            </p>
          )}
          <span role="status" className={tw('sr-only')}>
            {hidden
              ? i18n('icu:bulkConversationSelectionWithHiddenCount', {
                  selected,
                  hidden,
                })
              : selected}
          </span>
        </div>
        <div className={tw('flex shrink-0 items-center gap-1')}>
          <AxoIconButton.Root
            variant="implied-secondary"
            size="lg"
            symbol={
              allVisibleSelected
                ? 'check-circle-on-check-circle-fill'
                : 'check-circle-on-check-circle'
            }
            label={i18n(
              allVisibleSelected
                ? 'icu:ChatListSelection__DeselectAll'
                : 'icu:ChatListSelection__SelectAll'
            )}
            disabled={visibleCount === 0}
            onClick={onToggleAll}
          />
          <AxoIconButton.Root
            variant="implied-secondary"
            size="lg"
            symbol={hasUnread ? 'message-check' : 'message-badge'}
            label={i18n(hasUnread ? 'icu:markRead' : 'icu:markUnread')}
            disabled={nothingSelected}
            onClick={hasUnread ? onMarkRead : onMarkUnread}
          />
          <AxoIconButton.Root
            variant="implied-secondary"
            size="lg"
            symbol={isArchive ? 'archive-up' : 'archive'}
            label={i18n(
              isArchive
                ? 'icu:moveConversationToInbox'
                : 'icu:archiveConversation'
            )}
            disabled={nothingSelected}
            onClick={onArchive}
          />
        </div>
      </div>
    </AxoDragRegion.Root>
  );
}
