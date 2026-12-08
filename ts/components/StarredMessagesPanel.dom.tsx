// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, type JSX } from 'react';
import { AxoContainer } from '../axo/AxoContainer.dom.tsx';
import { AxoIconButton } from '../axo/AxoIconButton.dom.tsx';
import { AxoPanel } from '../axo/AxoPanel.dom.tsx';
import { AxoScrollArea } from '../axo/AxoScrollArea.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import type { AvatarColorType } from '../types/Avatar.std.ts';
import type { LocalizerType, ThemeType } from '../types/Util.std.ts';
import { formatDateTimeShort } from '../util/formatTimestamp.dom.ts';
import { missingCaseError } from '../util/missingCaseError.std.ts';
import { Avatar, AvatarSize } from './Avatar.dom.tsx';
import { Spinner } from './Spinner.dom.tsx';
import { UserText } from './UserText.dom.tsx';

export type StarredMessageCardAttachment = Readonly<{
  kind: 'photo' | 'video' | 'audio' | 'sticker' | 'file';
  fileName?: string | null;
  thumbnailUrl?: string | null;
  extraCount: number;
}>;

export type StarredMessageCardItem = Readonly<{
  id: string;
  conversationId: string;
  senderTitle: string;
  senderProfileName?: string;
  senderAvatarUrl?: string;
  senderAvatarPlaceholderGradient?: Readonly<[string, string]>;
  senderColor?: AvatarColorType;
  senderConversationType: 'direct' | 'group';
  senderNoteToSelf?: boolean;
  contextConversationTitle?: string;
  body: string | null;
  sentAt: number | null;
  attachment?: StarredMessageCardAttachment;
}>;

export type StarredMessagesPanelProps = Readonly<{
  i18n: LocalizerType;
  theme: ThemeType;
  items: ReadonlyArray<StarredMessageCardItem> | undefined;
  isScopedToConversation: boolean;
  hideHeader?: boolean;
  onJumpToMessage: (messageId: string) => void;
  onUnstarMessage: (messageId: string) => void;
}>;

function getAttachmentSymbol(
  kind: StarredMessageCardAttachment['kind']
): AxoSymbol.Name {
  switch (kind) {
    case 'photo':
      return 'album';
    case 'video':
      return 'videocamera';
    case 'audio':
      return 'mic';
    case 'sticker':
      return 'sticker';
    case 'file':
      return 'file';
    default:
      throw missingCaseError(kind);
  }
}

function getAttachmentLabel(
  i18n: LocalizerType,
  attachment: StarredMessageCardAttachment
): string {
  if (attachment.fileName) {
    return attachment.fileName;
  }
  switch (attachment.kind) {
    case 'photo':
      return i18n('icu:StarredMessagesPanel__AttachmentPhoto');
    case 'video':
      return i18n('icu:StarredMessagesPanel__AttachmentVideo');
    case 'audio':
      return i18n('icu:StarredMessagesPanel__AttachmentAudio');
    case 'sticker':
      return i18n('icu:StarredMessagesPanel__AttachmentSticker');
    case 'file':
      return i18n('icu:StarredMessagesPanel__AttachmentFile');
    default:
      throw missingCaseError(attachment.kind);
  }
}

export const StarredMessagesPanel = memo(function StarredMessagesPanel({
  i18n,
  theme,
  items,
  isScopedToConversation,
  hideHeader = false,
  onJumpToMessage,
  onUnstarMessage,
}: StarredMessagesPanelProps): JSX.Element {
  const title = i18n('icu:StarredMessagesPanel__Title');

  const bodyContent = (
    <section
      aria-label={title}
      aria-busy={items == null}
      className={tw('flex min-h-full flex-col')}
    >
      {items == null && (
        <div
          className={tw(
            'flex flex-1 flex-col items-center justify-center py-12'
          )}
        >
          <Spinner size="32px" svgSize="normal" />
        </div>
      )}

      {items != null && items.length === 0 && (
        <div
          className={tw(
            'mx-auto flex max-w-[320px] flex-1 flex-col items-center justify-center px-4 py-12 text-center'
          )}
        >
          <div
            className={tw(
              'mb-4 flex size-14 items-center justify-center rounded-full',
              'border border-primary bg-surface-card text-secondary'
            )}
          >
            <AxoSymbol.Icon symbol="star" size={24} label={null} />
          </div>
          <p className={tw('type-title-small font-semibold text-primary')}>
            {i18n('icu:StarredMessagesPanel__Empty')}
          </p>
          <p className={tw('mt-1.5 type-body-small text-secondary')}>
            {isScopedToConversation
              ? i18n('icu:StarredMessagesPanel__EmptyChatHint')
              : i18n('icu:StarredMessagesPanel__EmptyHint')}
          </p>
        </div>
      )}

      {items != null && items.length > 0 && (
        <div role="list" className={tw('flex flex-col gap-2.5')}>
          {items.map(item => {
            const timestampText =
              item.sentAt != null
                ? formatDateTimeShort(i18n, item.sentAt)
                : null;
            const hasBody = Boolean(item.body && item.body.trim().length > 0);
            const attachmentLabel = item.attachment
              ? getAttachmentLabel(i18n, item.attachment)
              : null;

            let messageBodyNode: JSX.Element | null = null;
            if (hasBody) {
              messageBodyNode = (
                <p
                  className={tw(
                    'm-0 line-clamp-3 type-body-medium wrap-break-word text-primary'
                  )}
                >
                  <UserText text={item.body ?? ''} />
                </p>
              );
            } else if (!item.attachment) {
              messageBodyNode = (
                <p className={tw('m-0 type-body-medium text-secondary italic')}>
                  {i18n('icu:StarredMessagesPanel__NoText')}
                </p>
              );
            }

            return (
              <div
                key={item.id}
                role="listitem"
                className={tw(
                  'group relative flex items-start gap-2',
                  'rounded-2xl border border-primary bg-surface-card p-3',
                  'transition-colors hover:bg-primary'
                )}
              >
                <button
                  type="button"
                  onClick={() => onJumpToMessage(item.id)}
                  title={i18n('icu:StarredMessagesPanel__JumpToMessage')}
                  className={tw(
                    'flex min-w-0 flex-1 items-start gap-3 rounded-xl text-start',
                    'cursor-pointer border-0 bg-transparent p-0',
                    'focus-visible:axo-focus-ring'
                  )}
                >
                  <div className={tw('mt-0.5 shrink-0')}>
                    <Avatar
                      avatarPlaceholderGradient={
                        item.senderAvatarPlaceholderGradient
                      }
                      avatarUrl={item.senderAvatarUrl}
                      badge={undefined}
                      color={item.senderColor}
                      conversationType={item.senderConversationType}
                      i18n={i18n}
                      noteToSelf={item.senderNoteToSelf}
                      profileName={item.senderProfileName}
                      size={AvatarSize.THIRTY_TWO}
                      theme={theme}
                      title={item.senderTitle}
                    />
                  </div>

                  <div className={tw('flex min-w-0 flex-1 flex-col gap-1')}>
                    <div
                      className={tw(
                        'flex min-w-0 items-baseline justify-between gap-x-2'
                      )}
                    >
                      <span
                        className={tw(
                          'min-w-0 truncate type-body-medium font-semibold text-primary'
                        )}
                      >
                        <UserText text={item.senderTitle} />
                      </span>
                      {timestampText && (
                        <span
                          className={tw(
                            'shrink-0 type-caption text-secondary tabular-nums'
                          )}
                        >
                          {timestampText}
                        </span>
                      )}
                    </div>
                    {item.contextConversationTitle && (
                      <span
                        className={tw('truncate type-caption text-secondary')}
                      >
                        {i18n('icu:StarredMessagesPanel__InConversation', {
                          conversation: item.contextConversationTitle,
                        })}
                      </span>
                    )}

                    {messageBodyNode}

                    {item.attachment && (
                      <div className={tw('mt-1 flex items-center gap-2')}>
                        {item.attachment.thumbnailUrl && (
                          <img
                            src={item.attachment.thumbnailUrl}
                            alt={attachmentLabel ?? ''}
                            className={tw(
                              'size-10 shrink-0 rounded-lg border border-primary object-cover'
                            )}
                          />
                        )}
                        <span
                          className={tw(
                            'inline-flex max-w-full min-w-0 items-center gap-1.5',
                            'rounded-lg border border-primary bg-surface-secondary px-2 py-1',
                            'type-body-small text-secondary'
                          )}
                        >
                          <AxoSymbol.InlineGlyph
                            symbol={getAttachmentSymbol(item.attachment.kind)}
                            label={null}
                          />
                          <span className={tw('truncate')}>
                            {attachmentLabel}
                          </span>
                          {item.attachment.extraCount > 0 && (
                            <span className={tw('shrink-0 tabular-nums')}>
                              {i18n(
                                'icu:StarredMessagesPanel__MoreAttachments',
                                { count: item.attachment.extraCount }
                              )}
                            </span>
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                </button>

                <div className={tw('shrink-0')}>
                  <AxoIconButton.Root
                    variant="implied-secondary"
                    size="sm"
                    symbol="star-slash"
                    label={i18n('icu:MessageContextMenu__UnstarMessage')}
                    onClick={() => onUnstarMessage(item.id)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  if (hideHeader) {
    return (
      <div className={tw('flex size-full min-h-0 flex-1 flex-col')}>
        <AxoScrollArea.Root scrollbarWidth="wide">
          <AxoScrollArea.Hint edge="top" />
          <AxoScrollArea.Viewport>
            <AxoScrollArea.Content>
              <AxoContainer.Root>{bodyContent}</AxoContainer.Root>
            </AxoScrollArea.Content>
          </AxoScrollArea.Viewport>
        </AxoScrollArea.Root>
      </div>
    );
  }

  return (
    <AxoPanel.Root>
      <AxoPanel.Header>
        <AxoPanel.Label>{title}</AxoPanel.Label>
      </AxoPanel.Header>
      <AxoPanel.Content>{bodyContent}</AxoPanel.Content>
    </AxoPanel.Root>
  );
});
