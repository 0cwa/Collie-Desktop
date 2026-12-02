// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

describe('workers/mp3Encoder', () => {
  it('excludes paused samples from duration and waveform', async () => {
    const previousAudioWorkletProcessor = Object.getOwnPropertyDescriptor(
      globalThis,
      'AudioWorkletProcessor'
    );
    const previousSampleRate = Object.getOwnPropertyDescriptor(
      globalThis,
      'sampleRate'
    );
    const previousRegisterProcessor = Object.getOwnPropertyDescriptor(
      globalThis,
      'registerProcessor'
    );

    const messages: Array<{
      type: string;
      duration?: number;
      waveform?: ReadonlyArray<number>;
    }> = [];
    class TestAudioWorkletProcessor {
      readonly port = {
        onmessage: undefined as
          | ((event: { data: { type: string } }) => void)
          | undefined,
        postMessage: (data: {
          type: string;
          duration?: number;
          waveform?: ReadonlyArray<number>;
        }) => messages.push(data),
      };
    }

    let processorClass:
      | (new () => {
          port: TestAudioWorkletProcessor['port'];
          process: (inputs: Array<Array<Float32Array>>) => boolean;
        })
      | undefined;

    Object.defineProperty(globalThis, 'AudioWorkletProcessor', {
      configurable: true,
      value: TestAudioWorkletProcessor,
    });
    Object.defineProperty(globalThis, 'sampleRate', {
      configurable: true,
      value: 48_000,
    });
    Object.defineProperty(globalThis, 'registerProcessor', {
      configurable: true,
      value: (_name: string, value: typeof processorClass) => {
        processorClass = value;
      },
    });

    try {
      await import('../../workers/mp3Encoder.std.ts');
      if (!processorClass) {
        throw new Error('Audio worklet processor was not registered');
      }
      const processor = new processorClass();
      const quantum = (value: number) => [new Float32Array(128).fill(value)];

      for (let index = 0; index < 30; index += 1) {
        processor.process([quantum(0.5)]);
      }
      processor.port.onmessage?.({ data: { type: 'pause' } });
      for (let index = 0; index < 375; index += 1) {
        processor.process([quantum(0.99)]);
      }
      processor.port.onmessage?.({ data: { type: 'resume' } });
      for (let index = 0; index < 30; index += 1) {
        processor.process([quantum(0.25)]);
      }
      processor.port.onmessage?.({ data: { type: 'stop' } });

      const complete = messages.find(message => message.type === 'complete');
      assert.isDefined(complete);
      assert.strictEqual(complete.duration, 0.16);

      const expectedMessageIndex = messages.length;
      const expectedProcessor = new processorClass();
      for (let index = 0; index < 30; index += 1) {
        expectedProcessor.process([quantum(0.5)]);
      }
      for (let index = 0; index < 30; index += 1) {
        expectedProcessor.process([quantum(0.25)]);
      }
      expectedProcessor.port.onmessage?.({ data: { type: 'stop' } });
      const expected = messages
        .slice(expectedMessageIndex)
        .find(message => message.type === 'complete');
      assert.deepEqual(complete.waveform, expected?.waveform);
    } finally {
      for (const [key, descriptor] of [
        ['AudioWorkletProcessor', previousAudioWorkletProcessor],
        ['sampleRate', previousSampleRate],
        ['registerProcessor', previousRegisterProcessor],
      ] as const) {
        if (descriptor) {
          Object.defineProperty(globalThis, key, descriptor);
        } else {
          Reflect.deleteProperty(globalThis, key);
        }
      }
    }
  });
});
