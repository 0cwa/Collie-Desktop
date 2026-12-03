// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import process from 'node:process';
import { mock } from 'node:test';
import { URL } from 'node:url';

assert.ok(process.env.COLLIE_TRANSLATION_TEST_BUNDLE, 'Missing test bundle');
const modelDirectory = process.env.COLLIE_TRANSLATION_TEST_MODELS;
assert.ok(modelDirectory, 'Missing test model directory');

mock.module('electron', {
  exports: {
    app: {
      isPackaged: false,
      getPath(key) {
        assert.equal(key, 'userData');
        return dirname(dirname(modelDirectory));
      },
    },
  },
});
mock.module(new URL('../../ts/environment.std.ts', import.meta.url), {
  exports: { isMockEnvironment: () => true },
});

// Only this probe forwards diagnostics. Its input is a fixed synthetic phrase.
mock.module('node:child_process', {
  exports: {
    spawn(executable, args, options) {
      const stdio = options.stdio.slice();
      stdio[2] = 'inherit';
      return spawn(executable, args, { ...options, stdio });
    },
  },
});

const { getInstalledLocalTranslationFiles } =
  await import('../../app/localTranslationProvider.main.ts');
const { runLocalTranslation } =
  await import('../../app/localTranslationWorker.node.ts');
const files = await getInstalledLocalTranslationFiles();
assert.ok(files?.syntheticOnly, 'The fixture installation was not approved');
assert.equal(files.modelDirectory, modelDirectory);
const result = await runLocalTranslation(
  files,
  async () => 'Buenos días.',
  new globalThis.AbortController().signal
);
assert.equal(
  result,
  'Good morning.',
  'The installed fixture did not translate'
);
process.stdout.write(
  'The Desktop launcher approved and used the installed fixture\n'
);
