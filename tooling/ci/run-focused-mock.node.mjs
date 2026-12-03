// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const isWindows = process.platform === 'win32';
const suitePath =
  /^ts\/test-mock\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+_test\.node\.ts$/;

/** @param {...string} args */
function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/**
 * @param {string} label
 * @param {string} executable
 * @param {Array<string>} args
 * @param {NodeJS.ProcessEnv} [env]
 */
function run(label, executable, args, env = process.env) {
  const start = performance.now();
  const result = spawnSync(executable, args, { env, stdio: 'inherit' });
  process.stderr.write(
    `${label}: ${Math.round(performance.now() - start)} ms\n`
  );
  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

/**
 * @param {string} label
 * @param {number} status
 */
function requireSuccess(label, status) {
  if (status !== 0) {
    process.exitCode = status;
    throw new Error(`${label} failed (exit ${status})`);
  }
}

try {
  const { values } = parseArgs({
    options: {
      commit: { type: 'string' },
      grep: { type: 'string' },
      suite: { type: 'string', multiple: true },
    },
  });
  const suites = [...new Set(values.suite)];
  if (suites.length === 0) {
    throw new Error(
      'Pass --suite with a tracked ts/test-mock/*_test.node.ts path'
    );
  }
  process.chdir(git('rev-parse', '--show-toplevel'));
  const commit = git('rev-parse', '--verify', 'HEAD');
  const tree = git('rev-parse', '--verify', 'HEAD^{tree}');
  if (values.commit != null && values.commit !== commit) {
    throw new Error('Expected commit does not match checked-out HEAD');
  }
  if (git('status', '--porcelain', '--untracked-files=normal')) {
    throw new Error('Run focused mock tests from a clean checkout');
  }
  for (const suite of suites) {
    if (
      !suitePath.test(suite) ||
      !git('ls-tree', tree, '--', suite).startsWith('100644 blob ')
    ) {
      throw new Error('Each --suite must be a tracked mock test file');
    }
  }
  if (values.grep != null) {
    // Fail before generation if the supplied Mocha expression is invalid.
    new RegExp(values.grep);
  }

  const electronVersion = execFileSync(
    require('electron'),
    ['-p', 'process.versions.electron'],
    {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    }
  ).trim();
  // Use the existing CI generation path, which leaves tracked schema docs alone.
  requireSuccess(
    'Generate',
    run(
      'Generate',
      isWindows ? 'cmd.exe' : 'pnpm',
      isWindows ? ['/d', '/c', 'pnpm', 'run', 'generate'] : ['run', 'generate'],
      { ...process.env, CI: 'true' }
    )
  );
  if (git('status', '--porcelain', '--untracked-files=normal')) {
    throw new Error('Generation changed the checkout');
  }

  const scratch = mkdtempSync(join(tmpdir(), 'cm-'));
  try {
    const config = join(scratch, 'config');
    const data = join(scratch, 'data');
    const cache = join(scratch, 'cache');
    const runtime = join(scratch, 'runtime');
    for (const dir of [config, data, cache, runtime]) {
      mkdirSync(dir, { mode: 0o700 });
    }
    /** @type {NodeJS.ProcessEnv} */
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      // The local mock server requires libsignal's test native bindings.
      LIBSIGNAL_TESTING: '1',
      HOME: scratch,
      TMPDIR: scratch,
      XDG_CONFIG_HOME: config,
      XDG_DATA_HOME: data,
      XDG_CACHE_HOME: cache,
      XDG_RUNTIME_DIR: runtime,
    };
    if (isWindows) {
      env.USERPROFILE = scratch;
      env.APPDATA = config;
      env.LOCALAPPDATA = cache;
      env.TEMP = scratch;
      env.TMP = scratch;
    }
    const { WAYLAND_DISPLAY, XDG_RUNTIME_DIR } = process.env;
    if (WAYLAND_DISPLAY && XDG_RUNTIME_DIR && !isAbsolute(WAYLAND_DISPLAY)) {
      env.WAYLAND_DISPLAY = resolve(XDG_RUNTIME_DIR, WAYLAND_DISPLAY);
    }
    delete env.ARTIFACTS_DIR;
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.MOCHA_OPTIONS;
    delete env.SIGNAL_CI_CONFIG;

    const report = join(scratch, 'mock.json');
    for (const suite of suites) {
      const mochaStatus = run(
        suite,
        process.execPath,
        [
          require.resolve('mocha/bin/mocha.js'),
          '--require',
          'ts/test-mock/setup-ci.node.ts',
          '--fail-zero',
          '--reporter',
          'json',
          '--reporter-option',
          `output=${report}`,
          ...(values.grep == null ? [] : [`--grep=${values.grep}`]),
          '--',
          suite,
        ],
        env
      );
      const reportStatus = run('Verify test results', process.execPath, [
        'tooling/ci/check-test-results.node.mjs',
        '--commit',
        commit,
        '--tree',
        tree,
        '--electron-version',
        electronVersion,
        '--mock',
        report,
      ]);
      requireSuccess(suite, mochaStatus);
      requireSuccess('Verify test results', reportStatus);
      rmSync(report);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Focused mock tests failed'}\n`
  );
  process.exitCode ||= 1;
}
