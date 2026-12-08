// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type JSX } from 'react';
import classNames from 'classnames';
import { useEscapeHandling } from '../hooks/useEscapeHandling.dom.ts';
import type {
  HideToastAction,
  ShowToastAction,
} from '../state/ducks/toast.dom.ts';
import type { PeakType } from '../types/Audio.dom.tsx';
import { ErrorDialogAudioRecorderType } from '../types/AudioRecorder.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';
import type { AnyToast } from '../types/Toast.std.ts';
import { ToastType } from '../types/Toast.std.ts';
import { DurationInSeconds, SECOND } from '../util/durations/index.std.ts';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import { durationToPlaybackText } from '../util/durationToPlaybackText.std.ts';
import { RecordingComposer } from './RecordingComposer.dom.tsx';
import { AxoConfirmDialog } from '../axo/dialogs/AxoConfirmDialog.dom.tsx';

export type Props = Readonly<{
  i18n: LocalizerType;
  onCancel: () => void;
  onSend: () => void;
  onPause: () => void;
  onResume: () => void;
  isPaused: boolean;
  errorRecording: (e: ErrorDialogAudioRecorderType) => unknown;
  errorDialogAudioRecorderType?: ErrorDialogAudioRecorderType;
  peaks: ReadonlyArray<PeakType>;
  saveDraftRecordingIfNeeded: () => void;
  showToast: ShowToastAction;
  hideToast: HideToastAction;
}>;

export function CompositionRecording({
  i18n,
  onCancel,
  onSend,
  onPause,
  onResume,
  isPaused,
  errorRecording,
  errorDialogAudioRecorderType,
  peaks,
  saveDraftRecordingIfNeeded,
  showToast,
  hideToast,
}: Props): JSX.Element {
  useEscapeHandling(onCancel);

  // switched to another app
  useEffect(() => {
    window.addEventListener('blur', saveDraftRecordingIfNeeded);
    return () => {
      window.removeEventListener('blur', saveDraftRecordingIfNeeded);
    };
  }, [saveDraftRecordingIfNeeded]);

  useEffect(() => {
    const toast: AnyToast = { toastType: ToastType.VoiceNoteLimit };
    showToast(toast);

    return () => hideToast(toast);
  }, [showToast, hideToast]);

  // oxlint-disable-next-line react/purity
  const segmentStartTime = useRef(Date.now());
  const elapsedMs = useRef(0);
  const didTimeout = useRef(false);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    if (isPaused) {
      elapsedMs.current += Date.now() - segmentStartTime.current;
      setDuration(elapsedMs.current / SECOND);
      return;
    }
    segmentStartTime.current = Date.now();
    const intervalId = setInterval(() => {
      const activeDuration =
        elapsedMs.current + Date.now() - segmentStartTime.current;
      setDuration(activeDuration / SECOND);
      if (
        !didTimeout.current &&
        DurationInSeconds.fromMillis(activeDuration) >= DurationInSeconds.HOUR
      ) {
        didTimeout.current = true;
        errorRecording(ErrorDialogAudioRecorderType.Timeout);
      }
    }, SECOND);
    return () => clearInterval(intervalId);
  }, [errorRecording, isPaused]);

  let confirmationDialog: JSX.Element | undefined;
  if (errorDialogAudioRecorderType === ErrorDialogAudioRecorderType.Timeout) {
    confirmationDialog = (
      <AxoConfirmDialog.Root
        open
        onOpenChange={onCancel}
        // @ts-expect-error ConfirmationDialog migration: Needs title
        title={null}
        description={i18n('icu:voiceRecordingInterruptedMax')}
      >
        <AxoConfirmDialog.Cancel>{i18n('icu:discard')}</AxoConfirmDialog.Cancel>
        <AxoConfirmDialog.Action variant="strong-primary" onClick={onSend}>
          {i18n('icu:sendAnyway')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    );
  } else if (
    errorDialogAudioRecorderType === ErrorDialogAudioRecorderType.ErrorRecording
  ) {
    confirmationDialog = (
      <AxoConfirmDialog.Root
        open
        onOpenChange={onCancel}
        // @ts-expect-error ConfirmationDialog migration: Needs title
        title={null}
        description={i18n('icu:voiceNoteError')}
      >
        <AxoConfirmDialog.Ok />
      </AxoConfirmDialog.Root>
    );
  }

  return (
    <RecordingComposer
      i18n={i18n}
      onCancel={onCancel}
      onSend={onSend}
      onPause={onPause}
      onResume={onResume}
      isPaused={isPaused}
    >
      <span className={tw('sr-only')} role="status" aria-live="polite">
        {isPaused
          ? i18n('icu:RecordingComposer__paused')
          : i18n('icu:RecordingComposer__recording')}
      </span>
      {isPaused ? (
        <span
          aria-hidden
          className={tw(
            'flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary'
          )}
        >
          <AxoSymbol.Icon symbol="pause" size={12} label={null} />
        </span>
      ) : (
        <div aria-hidden className="CompositionRecording__microphone" />
      )}
      <div
        className={classNames(
          'CompositionRecording__timer',
          tw(
            'shrink-0 font-medium tabular-nums',
            isPaused ? 'text-secondary' : 'text-primary'
          )
        )}
      >
        {durationToPlaybackText(duration)}
      </div>
      {isPaused && (
        <span
          aria-hidden
          className={tw(
            'hidden shrink-0 rounded-full bg-secondary px-2 py-0.5 type-caption font-medium text-secondary sm:inline-flex'
          )}
        >
          {i18n('icu:RecordingComposer__paused')}
        </span>
      )}
      <div
        className={tw(
          'min-w-0 shrink grow overflow-hidden',
          'flex flex-row-reverse items-center gap-0.5',
          'bg-surface-message-incoming',
          'h-full basis-0 rounded-sm',
          isPaused ? 'opacity-60' : null
        )}
      >
        {peaks.toReversed().map(({ value, index }) => {
          return (
            <b
              key={index}
              style={{ height: `${(value / 255) * 100}%` }}
              className={tw(
                'rounded-sm bg-(--axo-color-label-placeholder) p-px'
              )}
            />
          );
        })}
      </div>

      {confirmationDialog}
    </RecordingComposer>
  );
}
