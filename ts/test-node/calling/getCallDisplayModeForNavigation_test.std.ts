// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { getCallDisplayModeForNavigation } from '../../calling/getCallDisplayModeForNavigation.std.ts';
import type {
  DirectCallStateType,
  GroupCallStateType,
} from '../../state/ducks/calling.preload.ts';
import { CallMode } from '../../types/CallDisposition.std.ts';
import {
  CallDisplayMode,
  CallState,
  GroupCallConnectionState,
  GroupCallJoinState,
} from '../../types/Calling.std.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

const localAudio = { hasLocalVideo: false };
const directCall: DirectCallStateType = {
  callMode: CallMode.Direct,
  conversationId: 'contact',
  callState: CallState.Accepted,
  isIncoming: false,
  isVideoCall: false,
  remoteAudioLevel: 0,
};

describe('getCallDisplayModeForNavigation', () => {
  it('only uses the background bar for an established audio-only call when automatic PiP is off', () => {
    assert.strictEqual(
      getCallDisplayModeForNavigation(localAudio, directCall, true),
      CallDisplayMode.PictureInPicture
    );
    assert.strictEqual(
      getCallDisplayModeForNavigation(localAudio, directCall, false),
      CallDisplayMode.Background
    );
  });

  it('keeps direct calls with video, sharing, or a reconnect in PiP', () => {
    for (const overrides of [
      { hasRemoteVideo: true },
      { isSharingScreen: true },
      { callState: CallState.Reconnecting },
      { callState: CallState.Ringing },
    ]) {
      assert.strictEqual(
        getCallDisplayModeForNavigation(
          localAudio,
          { ...directCall, ...overrides },
          false
        ),
        CallDisplayMode.PictureInPicture
      );
    }
    for (const local of [
      { hasLocalVideo: true },
      {
        hasLocalVideo: false,
        presentingSource: { id: 'display:1', name: 'Display' },
      },
    ]) {
      assert.strictEqual(
        getCallDisplayModeForNavigation(local, directCall, false),
        CallDisplayMode.PictureInPicture
      );
    }
  });

  for (const callMode of [CallMode.Group, CallMode.Adhoc] as const) {
    it(`requires a joined ${callMode} call with no video or screen sharing`, () => {
      const groupCall: GroupCallStateType = {
        callMode,
        conversationId: 'room',
        localDemuxId: 1,
        connectionState: GroupCallConnectionState.Connected,
        joinState: GroupCallJoinState.Joined,
        remoteParticipants: [],
      };
      assert.strictEqual(
        getCallDisplayModeForNavigation(localAudio, groupCall, false),
        CallDisplayMode.Background
      );
      assert.strictEqual(
        getCallDisplayModeForNavigation(
          localAudio,
          { ...groupCall, joinState: GroupCallJoinState.Pending },
          false
        ),
        CallDisplayMode.PictureInPicture
      );
      const audioParticipant = {
        aci: generateAci(),
        demuxId: 3,
        hasRemoteAudio: true,
        hasRemoteVideo: false,
        mediaKeysReceived: true,
        presenting: false,
        sharingScreen: false,
        videoAspectRatio: 1,
      };
      for (const remote of [
        { presenting: true },
        { sharingScreen: true },
        { hasRemoteVideo: true },
      ]) {
        assert.strictEqual(
          getCallDisplayModeForNavigation(
            localAudio,
            {
              ...groupCall,
              remoteParticipants: [{ ...audioParticipant, ...remote }],
            },
            false
          ),
          CallDisplayMode.PictureInPicture
        );
      }
    });
  }
});
