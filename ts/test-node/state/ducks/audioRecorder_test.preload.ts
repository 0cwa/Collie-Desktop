// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import sinon from 'sinon';

import { reducer as rootReducer } from '../../../state/reducer.preload.ts';
import { noopAction } from '../../../state/ducks/noop.std.ts';
import {
  actions,
  getIsRecording,
} from '../../../state/ducks/audioRecorder.preload.ts';
import type { StateDispatch } from '../../../state/types.std.ts';
import { AudioRecorder } from '../../../services/audioRecorder.dom.ts';
import { RecordingState } from '../../../types/AudioRecorder.std.ts';

describe('state/ducks/audioRecorder', () => {
  let sandbox: sinon.SinonSandbox;
  let startStub: sinon.SinonStub;
  let stopStub: sinon.SinonStub;
  let resumeStub: sinon.SinonStub;
  let state: ReturnType<typeof rootReducer>;
  let dispatch: StateDispatch;
  const getState = () => state;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    startStub = sandbox.stub(AudioRecorder.prototype, 'start').resolves(true);
    stopStub = sandbox
      .stub(AudioRecorder.prototype, 'stop')
      .resolves(undefined);
    resumeStub = sandbox.stub(AudioRecorder.prototype, 'resume').resolves(true);
    state = rootReducer(undefined, noopAction('audioRecorder test'));
    dispatch = <A>(action: A): A => {
      state = rootReducer(state, action as never);
      return action;
    };
  });

  afterEach(() => {
    sandbox.restore();
  });

  async function startRecording(): Promise<void> {
    await actions.startRecording('conversation')(dispatch, getState, undefined);
  }

  it('keeps a paused recording active and resumes it', async () => {
    await startRecording();
    await actions.pauseRecording()(dispatch, getState, undefined);

    assert.strictEqual(
      state.audioRecorder.recordingState,
      RecordingState.Paused
    );
    assert.isTrue(getIsRecording(state.audioRecorder));

    await actions.resumeRecording()(dispatch, getState, undefined);

    assert.strictEqual(
      state.audioRecorder.recordingState,
      RecordingState.Recording
    );
    sinon.assert.calledOnce(startStub);
    sinon.assert.calledOnce(resumeStub);
    await actions.cancelRecording()(dispatch, getState, undefined);
  });

  it('does not stop a new recording when a canceled resume rejects late', async () => {
    await startRecording();
    await actions.pauseRecording()(dispatch, getState, undefined);

    const pendingResume = Promise.withResolvers<boolean>();
    resumeStub.onFirstCall().returns(pendingResume.promise);
    const resumeTask = actions.resumeRecording()(dispatch, getState, undefined);

    const pendingStop = Promise.withResolvers<undefined>();
    stopStub.onFirstCall().returns(pendingStop.promise);
    const cancelTask = actions.cancelRecording()(dispatch, getState, undefined);
    pendingResume.reject(new Error('late microphone failure'));
    await resumeTask;
    assert.isUndefined(state.audioRecorder.errorDialogAudioRecorderType);
    pendingStop.resolve(undefined);
    await cancelTask;
    await startRecording();

    sinon.assert.calledOnce(stopStub);
    sinon.assert.calledTwice(startStub);
    assert.strictEqual(
      state.audioRecorder.recordingState,
      RecordingState.Recording
    );
    assert.isUndefined(state.audioRecorder.errorDialogAudioRecorderType);
    await actions.cancelRecording()(dispatch, getState, undefined);
  });
});
