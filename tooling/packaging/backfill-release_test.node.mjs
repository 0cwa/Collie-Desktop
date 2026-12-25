// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  backfillRelease,
  parseCliArgs,
  validateReleaseTag,
  validateSourceSha,
  verifyReleaseTagCommit,
} from './backfill-release.node.mjs';
import { DISCLAIMER_END, DISCLAIMER_START } from './release-notes.node.mjs';

const VALID_SHA = 'd7582e862d672c1cbca796dd5de1b5ed615bd788';
const OTHER_SHA = '1111111111111111111111111111111111111111';
const ANNOTATED_TAG_SHA = '2222222222222222222222222222222222222222';

function createLogCollector() {
  /** @type {string[]} */
  const logs = [];
  return {
    logs,
    /** @param {string} line */
    log: line => {
      logs.push(line);
    },
  };
}

/**
 * @param {string} content
 * @returns {string}
 */
function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * @param {string} root
 */
function writeMacArtifacts(root) {
  const macDir = join(root, 'dist-artifacts', 'collie-desktop-macos');
  mkdirSync(macDir, { recursive: true });
  writeFileSync(
    join(macDir, 'collie-desktop-mac-universal-8.40.0.dmg'),
    'dmg-bytes'
  );
  writeFileSync(
    join(macDir, 'collie-desktop-mac-arm64-8.40.0.zip'),
    'arm64-zip-bytes'
  );
  writeFileSync(
    join(macDir, 'collie-desktop-mac-x64-8.40.0.zip'),
    'x64-zip-bytes'
  );
  return join(root, 'dist-artifacts');
}

void test('validateReleaseTag and validateSourceSha enforce expected formats', () => {
  assert.equal(validateReleaseTag('v8.40.0'), 'v8.40.0');
  assert.equal(validateReleaseTag('v8.40.0-beta.4'), 'v8.40.0-beta.4');
  assert.throws(() => validateReleaseTag('8.40.0'), /Invalid release tag/);
  assert.throws(
    () => validateReleaseTag('v8.40.0-collie.1'),
    /Invalid release tag/
  );

  assert.equal(validateSourceSha(VALID_SHA.toUpperCase()), VALID_SHA);
  assert.throws(() => validateSourceSha('abc123'), /Invalid source SHA/);
  assert.throws(
    () => validateSourceSha('z'.repeat(40)),
    /Invalid source SHA/
  );
});

void test('backfillRelease uploads only missing macOS installers, clobbers SHA256SUMS.txt, and clears disclaimer', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-backfill-test-'));
  try {
    const artifactsDir = writeMacArtifacts(root);
    const workDir = join(root, 'work');
    const existingExe = 'collie-desktop-win-x64-8.40.0.exe';
    const existingSums = `${sha256('win-exe')}  ${existingExe}\n`;
    const initialBody = [
      DISCLAIMER_START,
      '> [!NOTE]',
      '> **Some platform installers are not yet available for this release:**',
      '> - **macOS (.dmg, .zip):** Unavailable because GitHub Actions hosted runners were unavailable ([build log](https://github.com/0cwa/Collie-Desktop/actions/runs/10/job/20)).',
      '>',
      '> Installers for the missing platform(s) will be added to this release once their build job succeeds, and these release notes and `SHA256SUMS.txt` will be updated automatically.',
      DISCLAIMER_END,
      '',
      "## What's Changed",
      '* Ship v8.40.0',
    ].join('\n');

    /** @type {Array<ReadonlyArray<string>>} */
    const calls = [];
    /** @type {string | undefined} */
    let editedNotes;
    /** @type {string | undefined} */
    let uploadedSums;

    const { logs, log } = createLogCollector();
    const result = backfillRelease({
      repo: '0cwa/Collie-Desktop',
      releaseTag: 'v8.40.0',
      sourceSha: VALID_SHA,
      requireTag: true,
      artifactsDir,
      workDir,
      runUrl: 'https://github.com/0cwa/Collie-Desktop/actions/runs/10',
      log,
      runGh: args => {
        calls.push(args);
        if (args[0] === 'api' && args.includes('repos/0cwa/Collie-Desktop/releases?per_page=100')) {
          return JSON.stringify([
            [
              {
                id: 99,
                tag_name: 'v8.40.0',
                target_commitish: VALID_SHA,
                body: initialBody,
                assets: [
                  { id: 101, name: existingExe },
                  { id: 102, name: 'collie-desktop_8.40.0_amd64.deb' },
                  { id: 103, name: 'collie-desktop_8.40.0_x86_64.AppImage' },
                  { id: 104, name: 'collie-desktop_8.40.0_arm64.deb' },
                  { id: 105, name: 'collie-desktop_8.40.0_arm64.AppImage' },
                  { id: 106, name: 'collie-desktop-linux-x86_64-8.40.0.flatpak' },
                  { id: 107, name: 'SHA256SUMS.txt' },
                ],
              },
            ],
          ]);
        }
        if (args[0] === 'api' && args[1] === 'repos/0cwa/Collie-Desktop/git/ref/tags/v8.40.0') {
          return JSON.stringify({
            object: { type: 'tag', sha: ANNOTATED_TAG_SHA },
          });
        }
        if (args[0] === 'api' && args[1] === `repos/0cwa/Collie-Desktop/git/tags/${ANNOTATED_TAG_SHA}`) {
          return JSON.stringify({
            object: { type: 'commit', sha: VALID_SHA },
          });
        }
        if (args[0] === 'api' && args.includes('repos/0cwa/Collie-Desktop/releases/assets/107')) {
          return existingSums;
        }
        if (args[0] === 'release' && args[1] === 'upload') {
          if (args.includes('--clobber')) {
            const sumsArg = args.find(arg => arg.endsWith('SHA256SUMS.txt'));
            assert.ok(sumsArg);
            uploadedSums = readFileSync(sumsArg, 'utf8');
          }
          return '';
        }
        if (args[0] === 'release' && args[1] === 'edit') {
          const notesIdx = args.indexOf('--notes-file');
          assert.notEqual(notesIdx, -1);
          editedNotes = readFileSync(args[notesIdx + 1], 'utf8');
          return '';
        }
        throw new Error(`Unexpected gh args: ${args.join(' ')}`);
      },
    });

    assert.deepEqual(result.newFilesToUpload, [
      'collie-desktop-mac-arm64-8.40.0.zip',
      'collie-desktop-mac-universal-8.40.0.dmg',
      'collie-desktop-mac-x64-8.40.0.zip',
    ]);
    assert.equal(result.missingPlatforms.length, 0);

    const uploadInstallersCall = calls.find(
      c => c[0] === 'release' && c[1] === 'upload' && !c.includes('--clobber')
    );
    assert.ok(uploadInstallersCall);
    assert.ok(!uploadInstallersCall.includes('--clobber'));
    assert.ok(
      uploadInstallersCall.some(arg =>
        arg.endsWith('collie-desktop-mac-universal-8.40.0.dmg')
      )
    );

    const uploadSumsCall = calls.find(
      c => c[0] === 'release' && c[1] === 'upload' && c.includes('--clobber')
    );
    assert.ok(uploadSumsCall);
    assert.ok(uploadedSums?.includes('collie-desktop-mac-universal-8.40.0.dmg'));
    assert.ok(uploadedSums?.includes(existingExe));
    assert.equal(editedNotes?.trim(), "## What's Changed\n* Ship v8.40.0");
    assert.equal(logs.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('backfillRelease repairs empty SHA256SUMS.txt without editing unchanged notes', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-backfill-idempotent-'));
  try {
    const artifactsDir = writeMacArtifacts(root);
    const workDir = join(root, 'work');
    /** @type {Array<ReadonlyArray<string>>} */
    const calls = [];
    const { logs, log } = createLogCollector();

    const result = backfillRelease({
      repo: '0cwa/Collie-Desktop',
      releaseTag: 'v8.40.0',
      sourceSha: VALID_SHA,
      requireTag: true,
      artifactsDir,
      workDir,
      log,
      runGh: args => {
        calls.push(args);
        if (args[0] === 'api' && args.includes('repos/0cwa/Collie-Desktop/releases?per_page=100')) {
          return JSON.stringify([
            [
              {
                id: 99,
                tag_name: 'v8.40.0',
                target_commitish: VALID_SHA,
                body: "## What's Changed\n* Ship v8.40.0",
                assets: [
                  { id: 1, name: 'collie-desktop-mac-universal-8.40.0.dmg' },
                  { id: 2, name: 'collie-desktop-mac-arm64-8.40.0.zip' },
                  { id: 3, name: 'collie-desktop-mac-x64-8.40.0.zip' },
                  { id: 4, name: 'collie-desktop-win-x64-8.40.0.exe' },
                  { id: 5, name: 'collie-desktop_8.40.0_amd64.deb' },
                  { id: 6, name: 'collie-desktop_8.40.0_x86_64.AppImage' },
                  { id: 7, name: 'collie-desktop_8.40.0_arm64.deb' },
                  { id: 8, name: 'collie-desktop_8.40.0_arm64.AppImage' },
                  { id: 9, name: 'collie-desktop-linux-x86_64-8.40.0.flatpak' },
                  { id: 10, name: 'SHA256SUMS.txt' },
                ],
              },
            ],
          ]);
        }
        if (args[0] === 'api' && args[1] === 'repos/0cwa/Collie-Desktop/git/ref/tags/v8.40.0') {
          return JSON.stringify({
            object: { type: 'commit', sha: VALID_SHA },
          });
        }
        if (args[0] === 'api' && args.includes('repos/0cwa/Collie-Desktop/releases/assets/10')) {
          return '';
        }
        return '';
      },
    });

    assert.deepEqual(result.newFilesToUpload, []);
    const installerUploads = calls.filter(
      c => c[0] === 'release' && c[1] === 'upload' && !c.includes('--clobber')
    );
    assert.equal(installerUploads.length, 0);
    assert.equal(
      calls.filter(
        c => c[0] === 'release' && c[1] === 'upload' && c.includes('--clobber')
      ).length,
      1
    );
    assert.equal(
      calls.filter(c => c[0] === 'release' && c[1] === 'edit').length,
      0
    );
    assert.ok(logs.some(line => line.includes('Release notes already up to date')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('backfillRelease skips SHA256SUMS.txt upload and release edit on idempotent no-op backfill', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-backfill-noop-'));
  try {
    const artifactsDir = writeMacArtifacts(root);
    const workDir = join(root, 'work');
    /** @type {Array<ReadonlyArray<string>>} */
    const calls = [];
    const { logs, log } = createLogCollector();

    const expectedSums = [
      `${sha256('arm64-zip-bytes')}  collie-desktop-mac-arm64-8.40.0.zip`,
      `${sha256('dmg-bytes')}  collie-desktop-mac-universal-8.40.0.dmg`,
      `${sha256('x64-zip-bytes')}  collie-desktop-mac-x64-8.40.0.zip`,
      `${sha256('win-exe')}  collie-desktop-win-x64-8.40.0.exe`,
    ]
      .sort((a, b) => {
        const nameA = a.split('  ')[1];
        const nameB = b.split('  ')[1];
        if (nameA < nameB) return -1;
        if (nameA > nameB) return 1;
        return 0;
      })
      .join('\n') + '\n';

    const result = backfillRelease({
      repo: '0cwa/Collie-Desktop',
      releaseTag: 'v8.40.0',
      sourceSha: VALID_SHA,
      requireTag: true,
      artifactsDir,
      workDir,
      log,
      runGh: args => {
        calls.push(args);
        if (args[0] === 'api' && args.includes('repos/0cwa/Collie-Desktop/releases?per_page=100')) {
          return JSON.stringify([
            [
              {
                id: 99,
                tag_name: 'v8.40.0',
                target_commitish: VALID_SHA,
                body: "## What's Changed\n* Ship v8.40.0\n",
                assets: [
                  { id: 1, name: 'collie-desktop-mac-universal-8.40.0.dmg' },
                  { id: 2, name: 'collie-desktop-mac-arm64-8.40.0.zip' },
                  { id: 3, name: 'collie-desktop-mac-x64-8.40.0.zip' },
                  { id: 4, name: 'collie-desktop-win-x64-8.40.0.exe' },
                  { id: 5, name: 'collie-desktop_8.40.0_amd64.deb' },
                  { id: 6, name: 'collie-desktop_8.40.0_x86_64.AppImage' },
                  { id: 7, name: 'collie-desktop_8.40.0_arm64.deb' },
                  { id: 8, name: 'collie-desktop_8.40.0_arm64.AppImage' },
                  { id: 9, name: 'collie-desktop-linux-x86_64-8.40.0.flatpak' },
                  { id: 10, name: 'SHA256SUMS.txt' },
                ],
              },
            ],
          ]);
        }
        if (args[0] === 'api' && args[1] === 'repos/0cwa/Collie-Desktop/git/ref/tags/v8.40.0') {
          return JSON.stringify({
            object: { type: 'commit', sha: VALID_SHA },
          });
        }
        if (args[0] === 'api' && args.includes('repos/0cwa/Collie-Desktop/releases/assets/10')) {
          return expectedSums;
        }
        throw new Error(`Unexpected gh args: ${args.join(' ')}`);
      },
    });

    assert.deepEqual(result.newFilesToUpload, []);
    assert.equal(calls.filter(c => c[0] === 'release').length, 0);
    assert.ok(logs.some(line => line.includes('SHA256SUMS.txt already up to date')));
    assert.ok(logs.some(line => line.includes('Release notes already up to date')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('backfillRelease refuses tag SHA mismatch or missing release', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-backfill-errors-'));
  try {
    const artifactsDir = writeMacArtifacts(root);
    const { log } = createLogCollector();

    assert.throws(
      () =>
        backfillRelease({
          repo: '0cwa/Collie-Desktop',
          releaseTag: 'v8.40.0',
          artifactsDir,
          log,
          runGh: () => JSON.stringify([[]]),
        }),
      /No existing GitHub Release found/
    );

    assert.throws(
      () =>
        backfillRelease({
          repo: '0cwa/Collie-Desktop',
          releaseTag: 'v8.40.0',
          requireTag: true,
          artifactsDir,
          log,
          runGh: () => JSON.stringify([[]]),
        }),
      /requireTag requires a valid sourceSha/
    );

    assert.throws(
      () =>
        backfillRelease({
          repo: '0cwa/Collie-Desktop',
          releaseTag: 'v8.40.0',
          artifactsDir,
          runUrl: 'https://evil.example/0cwa/Collie-Desktop/actions/runs/10',
          log,
          runGh: () => JSON.stringify([[]]),
        }),
      /Invalid GitHub Actions run URL/
    );

    assert.throws(
      () =>
        backfillRelease({
          repo: '0cwa/Collie-Desktop',
          releaseTag: 'v8.40.0',
          sourceSha: VALID_SHA,
          requireTag: true,
          artifactsDir,
          log,
          runGh: args => {
            if (args[0] === 'api' && args.includes('repos/0cwa/Collie-Desktop/releases?per_page=100')) {
              return JSON.stringify([[{ id: 1, tag_name: 'v8.40.0', assets: [] }]]);
            }
            if (args[0] === 'api' && args[1] === 'repos/0cwa/Collie-Desktop/git/ref/tags/v8.40.0') {
              return JSON.stringify({
                object: { type: 'commit', sha: OTHER_SHA },
              });
            }
            throw new Error(`Unexpected: ${args.join(' ')}`);
          },
        }),
      /resolves to 1111111111111111111111111111111111111111, not d7582e862d672c1cbca796dd5de1b5ed615bd788/
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('verifyReleaseTagCommit handles v8.404.0 mismatch, bounded tag peeling, and non-commit tags', () => {
  // Tag name containing "404" must not be misclassified as HTTP 404 when SHA mismatches.
  assert.throws(
    () =>
      verifyReleaseTagCommit({
        repo: '0cwa/Collie-Desktop',
        releaseTag: 'v8.404.0',
        sourceSha: VALID_SHA,
        requireTag: false,
        releaseTargetCommitish: VALID_SHA,
        runGh: () =>
          JSON.stringify({
            object: { type: 'commit', sha: OTHER_SHA },
          }),
      }),
    /Git tag v8\.404\.0 resolves to 1111111111111111111111111111111111111111, not d7582e862d672c1cbca796dd5de1b5ed615bd788/
  );

  // Genuine HTTP 404 still falls back to releaseTargetCommitish when requireTag is false.
  verifyReleaseTagCommit({
    repo: '0cwa/Collie-Desktop',
    releaseTag: 'v8.404.0',
    sourceSha: VALID_SHA,
    requireTag: false,
    releaseTargetCommitish: VALID_SHA,
    runGh: () => {
      throw new Error('gh: Not Found (HTTP 404)');
    },
  });

  // Annotated tag loop terminates after max 5 hops.
  let hop = 0;
  assert.throws(
    () =>
      verifyReleaseTagCommit({
        repo: '0cwa/Collie-Desktop',
        releaseTag: 'v8.40.0',
        sourceSha: VALID_SHA,
        requireTag: true,
        releaseTargetCommitish: VALID_SHA,
        runGh: () => {
          hop += 1;
          return JSON.stringify({
            object: {
              type: 'tag',
              sha: String(hop).padStart(40, '0'),
            },
          });
        },
      }),
    /exceeded 5 annotated tag hops/
  );

  // Tag pointing to a non-commit git object (such as tree) is rejected.
  assert.throws(
    () =>
      verifyReleaseTagCommit({
        repo: '0cwa/Collie-Desktop',
        releaseTag: 'v8.40.0',
        sourceSha: VALID_SHA,
        requireTag: true,
        releaseTargetCommitish: VALID_SHA,
        runGh: () =>
          JSON.stringify({
            object: { type: 'tree', sha: VALID_SHA },
          }),
      }),
    /points to tree, expected commit/
  );
});

void test('parseCliArgs parses required and optional backfill flags', () => {
  const parsed = parseCliArgs([
    '--repo',
    '0cwa/Collie-Desktop',
    '--release-tag',
    'v8.40.0',
    '--source-sha',
    VALID_SHA,
    '--require-tag',
    '--artifacts-dir',
    'dist-artifacts',
    '--run-url',
    'https://github.com/0cwa/Collie-Desktop/actions/runs/10',
  ]);
  assert.equal(parsed.repo, '0cwa/Collie-Desktop');
  assert.equal(parsed.releaseTag, 'v8.40.0');
  assert.equal(parsed.sourceSha, VALID_SHA);
  assert.equal(parsed.requireTag, true);
  assert.equal(parsed.artifactsDir, 'dist-artifacts');
  assert.equal(
    parsed.runUrl,
    'https://github.com/0cwa/Collie-Desktop/actions/runs/10'
  );
  assert.throws(() => parseCliArgs([]), /Required flag: --release-tag/);
});
