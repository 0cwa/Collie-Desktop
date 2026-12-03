// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { parseArgs } from 'node:util';

/**
 * @typedef {{
 *   passed: number;
 *   failed: number;
 *   skipped: number | null;
 *   total: number;
 * }} Counts
 */

const selectors = {
  node: 'Node',
  electron: 'Electron',
  settings: 'Settings smoke',
  mock: 'Focused linked-app',
};

const requiredSettingsTests = [
  'settings settings tab and all panes load when opened',
  'settings masks the own phone number until revealed and resets on navigation',
];

/** @param {string} expression */
function revParse(expression) {
  return execFileSync('git', ['rev-parse', '--verify', expression], {
    encoding: 'utf8',
  }).trim();
}

/**
 * @param {keyof typeof selectors} suite
 * @param {string | undefined} file
 * @returns {Counts}
 */
function readCounts(suite, file) {
  const name = selectors[suite];
  if (!file) {
    throw new Error(`${name} report is required`);
  }

  let report;
  try {
    report = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`${name} report is missing or unreadable`);
  }

  if (suite === 'electron' && report?.suite !== suite) {
    throw new Error(`${name} report has the wrong suite name`);
  }

  const isMocha = suite !== 'electron';
  const passed = isMocha ? report?.stats?.passes : report.passed;
  const failed = isMocha ? report?.stats?.failures : report.failed;
  const total = isMocha ? report?.stats?.tests : report.total;
  const skipped = isMocha ? report?.stats?.pending : null;
  const counts = isMocha
    ? [passed, failed, total, skipped]
    : [passed, failed, total];

  if (
    !counts.every(value => Number.isSafeInteger(value) && value >= 0) ||
    passed + failed + (skipped ?? 0) !== total
  ) {
    throw new Error(`${name} report has invalid counts`);
  }
  if (failed > 0) {
    if (suite === 'mock' && Array.isArray(report.failures)) {
      for (const failure of report.failures) {
        const title = failure?.fullTitle;
        const details = failure?.err?.stack ?? failure?.err?.message;
        if (typeof title === 'string' && typeof details === 'string') {
          process.stderr.write(`${title}\n${details}\n`);
        }
      }
    }
    throw new Error(`${name} reported ${failed} failed test(s)`);
  }
  if (passed === 0) {
    throw new Error(`${name} reported zero executed tests`);
  }
  if (suite === 'settings') {
    const passes = Array.isArray(report.passes) ? report.passes : [];
    for (const title of requiredSettingsTests) {
      if (!passes.some(test => test?.fullTitle === title)) {
        throw new Error(`${name} did not pass the required test "${title}"`);
      }
    }
  }

  return { passed, failed, skipped, total };
}

try {
  const { values } = parseArgs({
    options: {
      commit: { type: 'string' },
      tree: { type: 'string' },
      'electron-version': { type: 'string' },
      node: { type: 'string' },
      electron: { type: 'string' },
      settings: { type: 'string' },
      mock: { type: 'string' },
    },
  });
  const { commit, tree } = values;
  const electronVersion = values['electron-version'];
  const oid = /^[0-9a-f]{40}$/;
  if (!commit || !oid.test(commit) || commit !== revParse('HEAD')) {
    throw new Error('Expected commit does not match checked-out HEAD');
  }
  if (!tree || !oid.test(tree) || tree !== revParse('HEAD^{tree}')) {
    throw new Error('Expected tree does not match checked-out HEAD tree');
  }
  if (
    execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'])
      .length
  ) {
    throw new Error('Checkout has tracked or untracked changes');
  }
  if (
    !electronVersion ||
    !/^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(electronVersion)
  ) {
    throw new Error('Expected an Electron version from the test executable');
  }

  if (
    values.mock != null &&
    (values.node || values.electron || values.settings)
  ) {
    throw new Error(
      'Use either a focused mock report or the full quality reports'
    );
  }
  const suites =
    values.mock == null
      ? {
          node: readCounts('node', values.node),
          electron: readCounts('electron', values.electron),
          settings: readCounts('settings', values.settings),
        }
      : { mock: readCounts('mock', values.mock) };
  const platform = `${process.platform}/${process.arch}`;
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = Object.entries(suites).map(([suite, counts]) => {
      const name = selectors[/** @type {keyof typeof selectors} */ (suite)];
      const { passed, failed, skipped, total } = counts;
      return `| ${name} | ${passed} | ${failed} | ${skipped ?? '—'} | ${total} |`;
    });
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        '## Desktop test results',
        '',
        `- Tested commit: \`${commit}\``,
        `- Tested tree: \`${tree}\``,
        `- Platform: \`${platform}\``,
        `- Electron: \`${electronVersion}\``,
        '',
        '| Suite | Passed | Failed | Skipped | Total |',
        '| --- | ---: | ---: | ---: | ---: |',
        ...rows,
        '',
        '',
      ].join('\n')
    );
  }
  process.stdout.write(
    `${JSON.stringify({ commit, tree, platform, electronVersion, suites })}\n`
  );
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Test result verification failed'}\n`
  );
  process.exitCode = 1;
}
