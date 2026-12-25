// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(
  new URL('../../tooling/ci/check-test-results.node.mjs', import.meta.url)
);
const sentinel = 'synthetic-result-report-secret';
const settingsPanes = 'settings settings tab and all panes load when opened';
const phonePrivacy =
  'settings masks the own phone number until revealed and resets on navigation';

describe('Desktop test result evidence', () => {
  let scratch;
  let cwd;
  let args;
  let commit;
  let tree;
  let summary;

  function git(...command) {
    return execFileSync('git', command, { cwd, encoding: 'utf8' }).trim();
  }

  function report(name, data) {
    writeFileSync(join(scratch, `${name}.json`), JSON.stringify(data));
  }

  function run(overrides = {}) {
    return spawnSync(
      process.execPath,
      [
        cli,
        ...Object.entries({ ...args, ...overrides }).flatMap(([key, value]) =>
          value == null ? [] : [`--${key}`, value]
        ),
      ],
      {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          // The plain JavaScript CLI runs from a checkout without tsx.
          NODE_OPTIONS: undefined,
          ELECTRON_RUN_AS_NODE: '1',
          GITHUB_STEP_SUMMARY: summary,
        },
      }
    );
  }

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), 'collie-evidence-'));
    cwd = join(scratch, 'checkout');
    mkdirSync(cwd);
    git('init', '--quiet', '--object-format=sha1');
    writeFileSync(join(cwd, 'tracked.txt'), 'fixture');
    git('add', 'tracked.txt');
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--quiet',
      '-m',
      'Fixture'
    );
    commit = git('rev-parse', 'HEAD');
    tree = git('rev-parse', 'HEAD^{tree}');
    summary = join(scratch, 'summary.md');

    const mocha = {
      stats: { passes: 2, failures: 0, pending: 1, tests: 3 },
      tests: [{ title: sentinel }],
    };
    report('node', mocha);
    report('settings', {
      ...mocha,
      passes: [{ fullTitle: settingsPanes }, { fullTitle: phonePrivacy }],
    });
    report('electron', { suite: 'electron', passed: 4, failed: 0, total: 4 });
    args = {
      commit,
      tree,
      'electron-version': 'v45.4.1',
      node: join(scratch, 'node.json'),
      settings: join(scratch, 'settings.json'),
      electron: join(scratch, 'electron.json'),
    };
  });

  afterEach(() => {
    rmSync(scratch, { force: true, recursive: true });
  });

  it('emits exact-source counts and a summary without raw test data', () => {
    const result = run();
    const markdown = readFileSync(summary, 'utf8');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      commit,
      tree,
      platform: `${process.platform}/${process.arch}`,
      electronVersion: 'v45.4.1',
      suites: {
        node: { passed: 2, failed: 0, skipped: 1, total: 3 },
        electron: { passed: 4, failed: 0, skipped: null, total: 4 },
        settings: { passed: 2, failed: 0, skipped: 1, total: 3 },
      },
    });
    assert.match(markdown, /\| Settings smoke \| 2 \| 0 \| 1 \| 3 \|/);
    assert.ok(!result.stdout.includes(sentinel));
    assert.ok(!markdown.includes(sentinel));
  });

  it('accepts a focused mock report without full quality reports', () => {
    report('settings', {
      stats: { passes: 2, failures: 0, pending: 1, tests: 3 },
    });
    const result = run({
      node: undefined,
      electron: undefined,
      settings: undefined,
      mock: join(scratch, 'settings.json'),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).suites, {
      mock: { passed: 2, failed: 0, skipped: 1, total: 3 },
    });
    assert.match(
      readFileSync(summary, 'utf8'),
      /\| Focused linked-app \| 2 \|/
    );
  });

  it('rejects combining focused and full quality reports', () => {
    const result = run({ mock: join(scratch, 'settings.json') });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /either a focused mock report or the full/);
  });

  it('rejects a Settings report with only unrelated passes', () => {
    report('settings', {
      stats: { passes: 1, failures: 0, pending: 0, tests: 1 },
      passes: [{ fullTitle: sentinel }],
    });
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Settings smoke did not pass.*all panes/);
    assert.equal(result.stdout, '');
    assert.ok(!result.stderr.includes(sentinel));
  });

  it('rejects the phone privacy case when it is pending', () => {
    report('settings', {
      stats: { passes: 1, failures: 0, pending: 1, tests: 2 },
      passes: [{ fullTitle: settingsPanes }],
      pending: [{ fullTitle: phonePrivacy }],
    });
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Settings smoke did not pass.*phone number/);
    assert.equal(result.stdout, '');
  });

  /** @type {Array<[string, Record<string, string | undefined>, RegExp]>} */
  const invalidArguments = [
    [
      'missing report',
      { settings: 'absent.json' },
      /Settings smoke report is missing/,
    ],
    ['omitted report', { node: undefined }, /Node report is required/],
    ['wrong commit', { commit: 'a'.repeat(40) }, /commit does not match/],
    ['wrong tree', { tree: 'b'.repeat(40) }, /tree does not match/],
    [
      'invalid Electron version',
      { 'electron-version': sentinel },
      /Expected an Electron version/,
    ],
  ];
  for (const [label, overrides, error] of invalidArguments) {
    it(`rejects ${label}`, () => {
      const result = run(overrides);
      assert.equal(result.status, 1);
      assert.match(result.stderr, error);
      assert.equal(result.stdout, '');
      assert.ok(!result.stderr.includes(sentinel));
    });
  }

  /** @type {Array<[string, string, unknown, RegExp]>} */
  const invalidReports = [
    [
      'zero Electron tests',
      'electron',
      { suite: 'electron', passed: 0, failed: 0, total: 0 },
      /zero executed tests/,
    ],
    [
      'all Mocha tests skipped',
      'node',
      { stats: { passes: 0, failures: 0, pending: 2, tests: 2 } },
      /zero executed tests/,
    ],
    [
      'a failed Settings suite',
      'settings',
      { stats: { passes: 2, failures: 1, pending: 0, tests: 3 } },
      /reported 1 failed test/,
    ],
    [
      'inconsistent counts',
      'electron',
      { suite: 'electron', passed: 2, failed: 0, total: 3 },
      /invalid counts/,
    ],
    [
      'a wrong Electron suite label',
      'electron',
      { suite: sentinel, passed: 2, failed: 0, total: 2 },
      /wrong suite name/,
    ],
  ];
  for (const [label, suite, data, error] of invalidReports) {
    it(`rejects ${label}`, () => {
      report(suite, data);
      const result = run();
      assert.equal(result.status, 1);
      assert.match(result.stderr, error);
      assert.equal(result.stdout, '');
      assert.ok(!result.stderr.includes(sentinel));
    });
  }

  it('rejects tracked changes after tests', () => {
    writeFileSync(join(cwd, 'tracked.txt'), 'edited');
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Checkout has tracked or untracked changes/);
    assert.equal(result.stdout, '');
  });

  it('rejects untracked source files after tests', () => {
    writeFileSync(join(cwd, 'extra.js'), 'fixture');
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Checkout has tracked or untracked changes/);
    assert.equal(result.stdout, '');
  });
});
