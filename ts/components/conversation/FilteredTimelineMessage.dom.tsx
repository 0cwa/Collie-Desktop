// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState, type JSX, type ReactNode } from 'react';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import { InlineNotificationWrapper } from './InlineNotificationWrapper.dom.tsx';
import type { Props as InlineNotificationProps } from './InlineNotificationWrapper.dom.tsx';

export function FilteredTimelineMessage({
  children,
  i18n,
  ...wrapperProps
}: Readonly<
  InlineNotificationProps & { children: ReactNode; i18n: LocalizerType }
>): JSX.Element {
  const [revealed, setRevealed] = useState(false);
  const contentsId = useId();

  if (wrapperProps.isSelectMode && revealed) {
    return <>{children}</>;
  }

  return (
    <>
      <InlineNotificationWrapper {...wrapperProps}>
        {wrapperProps.isSelectMode ? (
          i18n('icu:MessageTextFilters__hidden')
        ) : (
          <AxoButton.Root
            variant="subtle-secondary"
            size="sm"
            expanded={revealed}
            controls={contentsId}
            onClick={event => {
              event.stopPropagation();
              setRevealed(!revealed);
            }}
          >
            {revealed
              ? i18n('icu:MessageTextFilters__hide')
              : i18n('icu:MessageTextFilters__reveal')}
          </AxoButton.Root>
        )}
      </InlineNotificationWrapper>
      <div id={contentsId} hidden={!revealed}>
        {revealed ? children : null}
      </div>
    </>
  );
}
