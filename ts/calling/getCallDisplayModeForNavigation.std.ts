// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  ActiveCallStateType,
  DirectCallStateType,
  GroupCallStateType,
} from '../state/ducks/calling.preload.ts';
import { CallMode } from '../types/CallDisposition.std.ts';
import {
  CallDisplayMode,
  CallState,
  GroupCallConnectionState,
  GroupCallJoinState,
} from '../types/Calling.std.ts';

export function getCallDisplayModeForNavigation(
  local: Pick<ActiveCallStateType, 'hasLocalVideo' | 'presentingSource'>,
  call: DirectCallStateType | GroupCallStateType | undefined,
  audioOnlyCallPip: boolean
): CallDisplayMode.Background | CallDisplayMode.PictureInPicture {
  if (
    audioOnlyCallPip ||
    local.hasLocalVideo ||
    local.presentingSource ||
    !call
  ) {
    return CallDisplayMode.PictureInPicture;
  }

  const isEstablishedAudioOnlyCall =
    call.callMode === CallMode.Direct
      ? call.callState === CallState.Accepted &&
        !call.hasRemoteVideo &&
        !call.isSharingScreen
      : call.connectionState === GroupCallConnectionState.Connected &&
        call.joinState === GroupCallJoinState.Joined &&
        !call.remoteParticipants.some(
          participant =>
            participant.hasRemoteVideo ||
            participant.presenting ||
            participant.sharingScreen
        );

  return isEstablishedAudioOnlyCall
    ? CallDisplayMode.Background
    : CallDisplayMode.PictureInPicture;
}
