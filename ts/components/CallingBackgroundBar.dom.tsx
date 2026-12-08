// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { AxoIconButton } from '../axo/AxoIconButton.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import type { SetLocalAudioType } from '../state/ducks/calling.preload.ts';
import { CallMode } from '../types/CallDisposition.std.ts';
import type { ActiveCallType } from '../types/Calling.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';

export const CALLING_BACKGROUND_BAR_OUTLET_ID = 'calling-background-bar-outlet';

function formatCallDuration(ms: number): string {
  const clamped = Math.max(0, ms);
  const secs = Math.floor((clamped / 1000) % 60)
    .toString()
    .padStart(2, '0');
  const mins = Math.floor((clamped / 60000) % 60)
    .toString()
    .padStart(2, '0');
  const hours = Math.floor(clamped / 3600000);
  if (hours > 0) {
    return `${hours}:${mins}:${secs}`;
  }
  return `${mins}:${secs}`;
}

export function CallingBackgroundBar({
  activeCall,
  hangUpActiveCall,
  i18n,
  returnToActiveCall,
  setLocalAudio,
}: Readonly<{
  activeCall: ActiveCallType;
  hangUpActiveCall: (reason: string) => void;
  i18n: LocalizerType;
  returnToActiveCall: () => void;
  setLocalAudio: SetLocalAudioType;
}>): JSX.Element {
  const { joinedAt } = activeCall;
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (joinedAt == null) {
      return undefined;
    }
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [joinedAt]);

  const elapsedMs = joinedAt != null ? Math.max(0, now - joinedAt) : undefined;

  const hasRemoteMedia = activeCall.remoteParticipants.some(
    participant =>
      participant.hasRemoteVideo ||
      participant.presenting ||
      ('sharingScreen' in participant && participant.sharingScreen)
  );
  const durationText =
    elapsedMs != null ? formatCallDuration(elapsedMs) : undefined;
  const statusText = hasRemoteMedia
    ? i18n('icu:CallingBackgroundBar__videoAvailable')
    : i18n('icu:CallingBackgroundBar__label');

  const bar = (
    <section
      aria-label={i18n('icu:CallingBackgroundBar__label')}
      className={tw(
        'flex flex-nowrap items-center justify-between gap-2 border-b border-secondary bg-affirmative-tint px-3 py-1.5 text-primary'
      )}
    >
      <button
        type="button"
        onClick={returnToActiveCall}
        aria-label={`${i18n('icu:calling__return')} — ${activeCall.conversation.title}`}
        className={tw(
          'flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1 text-start transition-colors hover:bg-primary focus-visible:axo-focus-ring'
        )}
      >
        <span
          aria-hidden
          className={tw(
            'flex size-8 shrink-0 items-center justify-center rounded-full bg-affirmative text-primary-oncolor'
          )}
        >
          <AxoSymbol.Icon symbol="phone-fill" size={16} label={null} />
        </span>
        <span className={tw('min-w-0 flex-1')}>
          <span className={tw('block truncate font-semibold text-primary')}>
            {activeCall.conversation.title}
          </span>
          <span
            role="status"
            className={tw(
              'flex items-center gap-1.5 truncate type-body-small text-secondary'
            )}
          >
            {durationText != null && (
              <span
                className={tw(
                  'shrink-0 font-medium text-affirmative tabular-nums'
                )}
              >
                {durationText}
              </span>
            )}
            {durationText != null && <span aria-hidden>·</span>}
            <span className={tw('truncate')}>{statusText}</span>
          </span>
        </span>
        <span
          aria-hidden
          className={tw(
            'hidden shrink-0 items-center rounded-full bg-secondary px-2.5 py-1 type-body-small font-medium text-primary sm:inline-flex'
          )}
        >
          {i18n('icu:calling__return')}
        </span>
      </button>
      <div
        className={tw(
          'flex shrink-0 flex-nowrap items-center gap-2 [&_button]:min-h-10 [&_button]:min-w-10 [&_button]:justify-center'
        )}
      >
        <AxoIconButton.Root
          variant={
            activeCall.hasLocalAudio ? 'subtle-secondary' : 'strong-secondary'
          }
          size="lg"
          symbol={activeCall.hasLocalAudio ? 'mic' : 'mic-slash'}
          label={
            activeCall.hasLocalAudio
              ? i18n('icu:CallingBackgroundBar__mute')
              : i18n('icu:CallingBackgroundBar__unmute')
          }
          pressed={!activeCall.hasLocalAudio}
          onClick={() => setLocalAudio()}
        />
        <AxoIconButton.Root
          variant="strong-destructive"
          size="lg"
          symbol="phone-horiztonal"
          label={i18n(
            activeCall.callMode === CallMode.Direct
              ? 'icu:CallControls__JoinLeaveButton--hangup-1-1-tooltip'
              : 'icu:CallControls__JoinLeaveButton--hangup-group-tooltip'
          )}
          onClick={() => hangUpActiveCall('background call bar')}
        />
      </div>
    </section>
  );

  // The other call views live in a modal portal. Reserve space for the
  // background bar at the top of the app, above the inbox and away from
  // the composer and toasts.
  const outlet = document.getElementById(CALLING_BACKGROUND_BAR_OUTLET_ID);
  return outlet ? createPortal(bar, outlet) : bar;
}
