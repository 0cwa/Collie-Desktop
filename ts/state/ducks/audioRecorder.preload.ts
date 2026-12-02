// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { v4 as generateUuid } from 'uuid';
import type { ReadonlyDeep } from 'type-fest';
import { createLogger } from '../../logging/log.std.ts';
import type { InMemoryAttachmentDraftType } from '../../types/Attachment.std.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { drop } from '../../util/drop.std.ts';
import { AudioRecorder } from '../../services/audioRecorder.dom.ts';
import { AUDIO_MPEG } from '../../types/MIME.std.ts';
import type { PeakType } from '../../types/Audio.dom.tsx';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';
import { getComposerStateForConversation } from './composer.preload.ts';
import * as Errors from '../../types/errors.std.ts';
import {
  ErrorDialogAudioRecorderType,
  RecordingState,
} from '../../types/AudioRecorder.std.ts';
import { getSelectedConversationId } from '../selectors/nav.std.ts';
import type { AsyncStateThunk } from '../types.std.ts';

const log = createLogger('audioRecorder');
const MAX_PEAKS = 400;

let recorder: AudioRecorder | undefined;
let lastPeakIndex = 0;

// State

export type AudioRecorderStateType = ReadonlyDeep<{
  recordingState: RecordingState;
  peaks: Array<PeakType>;
  errorDialogAudioRecorderType?: ErrorDialogAudioRecorderType;
}>;

// Actions

const CANCEL_RECORDING = 'audioRecorder/CANCEL_RECORDING';
const COMPLETE_RECORDING = 'audioRecorder/COMPLETE_RECORDING';
const ERROR_RECORDING = 'audioRecorder/ERROR_RECORDING';
const NOW_RECORDING = 'audioRecorder/NOW_RECORDING';
const START_RECORDING = 'audioRecorder/START_RECORDING';
const PEAK = 'audioRecorder/PEAK';
const PAUSE_RECORDING = 'audioRecorder/PAUSE_RECORDING';
const RESUME_RECORDING = 'audioRecorder/RESUME_RECORDING';

type CancelRecordingAction = ReadonlyDeep<{
  type: typeof CANCEL_RECORDING;
  payload: undefined;
}>;
type CompleteRecordingAction = ReadonlyDeep<{
  type: typeof COMPLETE_RECORDING;
  payload: undefined;
}>;
type ErrorRecordingAction = ReadonlyDeep<{
  type: typeof ERROR_RECORDING;
  payload: ErrorDialogAudioRecorderType;
}>;
type StartRecordingAction = ReadonlyDeep<{
  type: typeof START_RECORDING;
  payload: undefined;
}>;
type NowRecordingAction = ReadonlyDeep<{
  type: typeof NOW_RECORDING;
  payload: undefined;
}>;
type PeakAction = ReadonlyDeep<{
  type: typeof PEAK;
  payload: number;
}>;
type PauseRecordingAction = ReadonlyDeep<{
  type: typeof PAUSE_RECORDING;
  payload: undefined;
}>;
type ResumeRecordingAction = ReadonlyDeep<{
  type: typeof RESUME_RECORDING;
  payload: undefined;
}>;

type AudioPlayerActionType = ReadonlyDeep<
  | CancelRecordingAction
  | CompleteRecordingAction
  | ErrorRecordingAction
  | NowRecordingAction
  | StartRecordingAction
  | PeakAction
  | PauseRecordingAction
  | ResumeRecordingAction
>;

export function getIsRecording(audioRecorder: AudioRecorderStateType): boolean {
  return (
    audioRecorder.recordingState === RecordingState.Recording ||
    audioRecorder.recordingState === RecordingState.Paused
  );
}

// Action Creators

export const actions = {
  cancelRecording,
  completeRecording,
  errorRecording,
  startRecording,
  warmupRecording,
  pauseRecording,
  resumeRecording,
};

export const useAudioRecorderActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

function warmupRecording(): AsyncStateThunk {
  return async () => {
    drop(AudioRecorder.warmup());
  };
}

function pauseRecording(): AsyncStateThunk<PauseRecordingAction> {
  return async dispatch => {
    recorder?.pause();
    dispatch({ type: PAUSE_RECORDING, payload: undefined });
  };
}

function resumeRecording(): AsyncStateThunk<
  ResumeRecordingAction | ErrorRecordingAction
> {
  return async dispatch => {
    const recording = recorder;
    if (!recording) {
      return;
    }

    try {
      const resumed = await recording.resume();
      if (recorder !== recording || !resumed) {
        return;
      }
      dispatch({ type: RESUME_RECORDING, payload: undefined });
    } catch (err) {
      if (recorder !== recording) {
        return;
      }
      log.error('RESUME_RECORDING', Errors.toLogFormat(err));
      drop(recording.stop());
      recorder = undefined;
      dispatch({
        type: ERROR_RECORDING,
        payload: ErrorDialogAudioRecorderType.ErrorRecording,
      });
    }
  };
}

function startRecording(
  conversationId: string
): AsyncStateThunk<
  StartRecordingAction | NowRecordingAction | PeakAction | ErrorRecordingAction
> {
  return async (dispatch, getState) => {
    const state = getState();

    if (
      getComposerStateForConversation(state.composer, conversationId)
        .attachments.length
    ) {
      return;
    }
    if (state.audioRecorder.recordingState !== RecordingState.Idle) {
      return;
    }

    drop(recorder?.stop());
    recorder = new AudioRecorder();

    dispatch({
      type: START_RECORDING,
      payload: undefined,
    });

    try {
      const started = await recorder.start(peak => {
        dispatch({
          type: PEAK,
          payload: peak,
        });
      });

      if (started) {
        dispatch({
          type: NOW_RECORDING,
          payload: undefined,
        });
      } else {
        dispatch({
          type: ERROR_RECORDING,
          payload: ErrorDialogAudioRecorderType.ErrorRecording,
        });
      }
    } catch (err) {
      log.error('ERROR_RECORDING', Errors.toLogFormat(err));
      dispatch({
        type: ERROR_RECORDING,
        payload: ErrorDialogAudioRecorderType.ErrorRecording,
      });
    }
  };
}

function completeRecordingAction(): CompleteRecordingAction {
  return {
    type: COMPLETE_RECORDING,
    payload: undefined,
  };
}

export function completeRecording(
  conversationId: string,
  onRecordingComplete: (rec: InMemoryAttachmentDraftType) => unknown
): AsyncStateThunk<CancelRecordingAction | CompleteRecordingAction> {
  return async (dispatch, getState) => {
    const state = getState();

    if (getSelectedConversationId(state) !== conversationId) {
      log.warn(
        'completeRecording: Recording started in conversation then user switched away'
      );
    }

    const recording = recorder;
    if (recorder === recording) {
      recorder = undefined;
    }
    const result = await recording?.stop();

    try {
      if (result == null) {
        throw new Error('completeRecording: no data returned');
      }

      const voiceNoteAttachment: InMemoryAttachmentDraftType = {
        pending: false,
        clientUuid: generateUuid(),
        contentType: AUDIO_MPEG,
        data: result.data,
        size: result.data.byteLength,
        flags: Proto.AttachmentPointer.Flags.VOICE_MESSAGE,
        audioWaveform: result.waveform,
        duration: result.duration,
      };

      onRecordingComplete(voiceNoteAttachment);
    } finally {
      dispatch(completeRecordingAction());
    }
  };
}

function cancelRecording(): AsyncStateThunk<CancelRecordingAction> {
  return async dispatch => {
    const recording = recorder;
    if (recorder === recording) {
      recorder = undefined;
    }
    await recording?.stop();

    dispatch({
      type: CANCEL_RECORDING,
      payload: undefined,
    });
  };
}

function errorRecording(
  errorDialogAudioRecorderType: ErrorDialogAudioRecorderType
): ErrorRecordingAction {
  drop(recorder?.stop());

  return {
    type: ERROR_RECORDING,
    payload: errorDialogAudioRecorderType,
  };
}

// Reducer

export function getEmptyState(): AudioRecorderStateType {
  return {
    recordingState: RecordingState.Idle,
    peaks: [],
  };
}

export function reducer(
  state: Readonly<AudioRecorderStateType> = getEmptyState(),
  action: Readonly<AudioPlayerActionType>
): AudioRecorderStateType {
  if (action.type === START_RECORDING) {
    return {
      ...state,
      errorDialogAudioRecorderType: undefined,
      recordingState: RecordingState.Initializing,
    };
  }

  if (action.type === NOW_RECORDING) {
    return {
      ...state,
      errorDialogAudioRecorderType: undefined,
      recordingState: RecordingState.Recording,
      peaks: [],
    };
  }

  if (action.type === PAUSE_RECORDING) {
    return { ...state, recordingState: RecordingState.Paused };
  }

  if (action.type === RESUME_RECORDING) {
    return { ...state, recordingState: RecordingState.Recording };
  }

  if (action.type === CANCEL_RECORDING || action.type === COMPLETE_RECORDING) {
    return {
      ...state,
      errorDialogAudioRecorderType: undefined,
      recordingState: RecordingState.Idle,
      peaks: [],
    };
  }

  if (action.type === ERROR_RECORDING) {
    return {
      ...state,
      errorDialogAudioRecorderType: action.payload,
      peaks: [],
    };
  }

  if (action.type === PEAK) {
    lastPeakIndex += 1;
    // Wrap uint32
    // oxlint-disable-next-line no-bitwise
    lastPeakIndex >>>= 0;
    return {
      ...state,
      peaks: state.peaks.slice(-MAX_PEAKS + 1).concat({
        value: action.payload,
        index: lastPeakIndex,
      }),
    };
  }

  return state;
}
