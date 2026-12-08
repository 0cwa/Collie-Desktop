// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactNode, JSX } from 'react';
import type { LocalizerType } from '../types/I18N.std.ts';
import { AxoIconButton } from '../axo/AxoIconButton.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';

type Props = {
  i18n: LocalizerType;
  children: ReactNode;
  onCancel: () => void;
  onSend: () => void;
  onPause?: () => void;
  onResume?: () => void;
  isPaused?: boolean;
};

export function RecordingComposer({
  i18n,
  onCancel,
  onSend,
  onPause,
  onResume,
  isPaused,
  children,
}: Props): JSX.Element {
  return (
    <div className="RecordingComposer">
      <div
        className={tw(
          'flex shrink-0 items-center [&_button]:min-h-10 [&_button]:min-w-10 [&_button]:justify-center'
        )}
      >
        <AxoIconButton.Root
          variant="subtle-destructive"
          size="lg"
          symbol="trash"
          label={i18n('icu:RecordingComposer__discard')}
          onClick={onCancel}
        />
      </div>
      <div className="RecordingComposer__content">{children}</div>
      <div
        className={tw(
          'flex shrink-0 items-center gap-2 [&_button]:min-h-10 [&_button]:min-w-10 [&_button]:justify-center'
        )}
      >
        {onPause && onResume && (
          <AxoIconButton.Root
            variant={isPaused ? 'subtle-primary' : 'subtle-secondary'}
            size="lg"
            symbol={isPaused ? 'mic' : 'pause'}
            label={
              isPaused
                ? i18n('icu:RecordingComposer__resumeLabel')
                : i18n('icu:RecordingComposer__pauseLabel')
            }
            pressed={Boolean(isPaused)}
            onClick={isPaused ? onResume : onPause}
          />
        )}
        <AxoIconButton.Root
          variant="strong-primary"
          size="lg"
          symbol="send-fill"
          label={i18n('icu:RecordingComposer__sendLabel')}
          onClick={onSend}
        />
      </div>
    </div>
  );
}
