// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { createPortal } from 'react-dom';
import { AxoButton } from '../axo/AxoButton.dom.tsx';
import { AxoIconButton } from '../axo/AxoIconButton.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import type { SetLocalAudioType } from '../state/ducks/calling.preload.ts';
import { CallMode } from '../types/CallDisposition.std.ts';
import type { ActiveCallType } from '../types/Calling.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';

export const CALLING_BACKGROUND_BAR_OUTLET_ID = 'calling-background-bar-outlet';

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
  const hasRemoteMedia = activeCall.remoteParticipants.some(
    participant =>
      participant.hasRemoteVideo ||
      participant.presenting ||
      ('sharingScreen' in participant && participant.sharingScreen)
  );

  const bar = (
    <section
      aria-label={i18n('icu:CallingBackgroundBar__label')}
      className={tw(
        'flex flex-wrap items-center justify-between gap-2 border-t border-secondary bg-surface-primary px-4 py-2 text-primary'
      )}
    >
      <div className={tw('min-w-24 flex-1')}>
        <div className={tw('truncate font-semibold')}>
          {activeCall.conversation.title}
        </div>
        <div role="status" className={tw('type-body-small text-secondary')}>
          {hasRemoteMedia
            ? i18n('icu:CallingBackgroundBar__videoAvailable')
            : i18n('icu:CallingBackgroundBar__label')}
        </div>
      </div>
      <div className={tw('flex flex-wrap items-center gap-2')}>
        <AxoButton.Root
          variant="strong-secondary"
          size="md"
          onClick={returnToActiveCall}
        >
          {i18n('icu:calling__return')}
        </AxoButton.Root>
        <AxoIconButton.Root
          variant="subtle-secondary"
          size="md"
          symbol={activeCall.hasLocalAudio ? 'mic' : 'mic-slash'}
          label={i18n('icu:CallingBackgroundBar__mute')}
          pressed={!activeCall.hasLocalAudio}
          onClick={() => setLocalAudio()}
        />
        <AxoIconButton.Root
          variant="strong-destructive"
          size="md"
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
  // background bar inside the app, where it cannot cover the inbox.
  const outlet = document.getElementById(CALLING_BACKGROUND_BAR_OUTLET_ID);
  return outlet ? createPortal(bar, outlet) : bar;
}
