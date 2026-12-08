// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoSymbol } from '../../axo/AxoSymbol.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { TargetedMessageSource } from '../../state/ducks/conversationsEnums.std.ts';
import type { LocalizerType } from '../../types/Util.std.ts';
import { InlineNotificationWrapper } from './InlineNotificationWrapper.dom.tsx';
import type { Props as InlineNotificationProps } from './InlineNotificationWrapper.dom.tsx';

export function FilteredTimelineMessage({
  children,
  i18n,
  id,
  conversationId,
  isTargeted,
  isSelectMode,
  isSelected,
  targetMessage,
  toggleSelectMessage,
}: Readonly<
  Omit<InlineNotificationProps, 'children'> & {
    children: ReactNode;
    i18n: LocalizerType;
  }
>): JSX.Element {
  const [revealed, setRevealed] = useState(false);
  const contentsId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isTargeted && !isSelectMode) {
      const button = buttonRef.current;
      if (button && document.activeElement !== button) {
        button.focus();
      }
    }
  }, [isSelectMode, isTargeted]);

  const handleFocus = useCallback(() => {
    targetMessage(id, conversationId, TargetedMessageSource.Focus);
  }, [conversationId, id, targetMessage]);

  if (isSelectMode && revealed) {
    return <>{children}</>;
  }

  if (isSelectMode) {
    return (
      <InlineNotificationWrapper
        id={id}
        conversationId={conversationId}
        isTargeted={isTargeted}
        isSelectMode={isSelectMode}
        isSelected={isSelected}
        targetMessage={targetMessage}
        toggleSelectMessage={toggleSelectMessage}
      >
        <div className={tw('flex justify-center py-1.5 ps-12 pe-4')}>
          <span
            className={tw(
              'inline-flex max-w-full items-center gap-1.5 rounded-full',
              'border border-secondary bg-surface-secondary px-3 py-1.5',
              'type-body-small text-secondary'
            )}
          >
            <AxoSymbol.InlineGlyph symbol="visible-slash" label={null} />
            <span className={tw('truncate')}>
              {i18n('icu:MessageTextFilters__hidden')}
            </span>
          </span>
        </div>
      </InlineNotificationWrapper>
    );
  }

  return (
    <>
      <div
        className={tw('flex justify-center px-4 py-1.5')}
        onFocus={handleFocus}
      >
        <AxoButton.Root
          ref={buttonRef}
          variant="subtle-secondary"
          size="md"
          symbol={revealed ? 'visible' : 'visible-slash'}
          arrow={revealed ? 'collapse' : 'expand'}
          expanded={revealed}
          controls={contentsId}
          onClick={event => {
            event.stopPropagation();
            setRevealed(prev => !prev);
          }}
        >
          {revealed
            ? i18n('icu:MessageTextFilters__hide')
            : i18n('icu:MessageTextFilters__reveal')}
        </AxoButton.Root>
      </div>
      <div id={contentsId} hidden={!revealed}>
        {revealed ? children : null}
      </div>
    </>
  );
}
