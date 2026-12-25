// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyDisclaimerToReleaseBody,
  DISCLAIMER_END,
  DISCLAIMER_START,
  prepareReleaseAssets,
  summarizeFailureReason,
} from './release-notes.node.mjs';

void test('summarizeFailureReason detects unavailable GitHub Actions hosted runners', () => {
  assert.equal(
    summarizeFailureReason({
      conclusion: 'failure',
      annotations: [
        {
          annotation_level: 'failure',
          message:
            'The job was not acquired by Runner of type hosted even after multiple attempts',
        },
      ],
    }),
    'GitHub Actions hosted runners were unavailable'
  );

  assert.equal(
    summarizeFailureReason({ conclusion: 'cancelled' }),
    'the build job was cancelled'
  );
  assert.equal(
    summarizeFailureReason({ conclusion: 'timed_out' }),
    'the build job timed out'
  );
  assert.equal(
    summarizeFailureReason({ conclusion: 'failure' }),
    'the build job failed'
  );
});

void test('applyDisclaimerToReleaseBody adds, updates, and removes disclaimer cleanly', () => {
  const baseNotes = "## What's Changed\n* Feature A by @0cwa";
  const withMacMissing = applyDisclaimerToReleaseBody(
    baseNotes,
    [
      {
        label: 'macOS (.dmg, .zip)',
        reason: 'GitHub Actions hosted runners were unavailable',
        jobUrl: 'https://github.com/0cwa/Collie-Desktop/actions/runs/1/job/2',
      },
    ],
    'https://github.com/0cwa/Collie-Desktop/actions/runs/1'
  );

  assert.ok(withMacMissing.includes(DISCLAIMER_START));
  assert.ok(withMacMissing.includes(DISCLAIMER_END));
  assert.ok(
    withMacMissing.includes(
      '**macOS (.dmg, .zip):** Unavailable because GitHub Actions hosted runners were unavailable'
    )
  );
  assert.ok(withMacMissing.endsWith(baseNotes));

  // Manual edit after the disclaimer is preserved when the disclaimer is removed.
  const edited = `${withMacMissing}\n\nExtra maintainer note.`;
  const cleared = applyDisclaimerToReleaseBody(edited, []);
  assert.equal(cleared, `${baseNotes}\n\nExtra maintainer note.`);
  assert.ok(!cleared.includes(DISCLAIMER_START));
});

void test('prepareReleaseAssets allows partial platform release and supports macOS backfill', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-release-notes-test-'));
  try {
    const artifacts1 = join(root, 'artifacts-1');
    const upload1 = join(root, 'upload-1');

    // Initial release: Linux + Flatpak + Windows succeed, macOS is missing.
    mkdirSync(join(artifacts1, 'collie-desktop-linux-x64'), {
      recursive: true,
    });
    writeFileSync(
      join(
        artifacts1,
        'collie-desktop-linux-x64',
        'collie-desktop_8.40.0_amd64.deb'
      ),
      'deb-x64'
    );
    writeFileSync(
      join(
        artifacts1,
        'collie-desktop-linux-x64',
        'collie-desktop_8.40.0_x86_64.AppImage'
      ),
      'appimage-x64'
    );

    mkdirSync(join(artifacts1, 'collie-desktop-linux-arm64'), {
      recursive: true,
    });
    writeFileSync(
      join(
        artifacts1,
        'collie-desktop-linux-arm64',
        'collie-desktop_8.40.0_arm64.deb'
      ),
      'deb-arm64'
    );
    writeFileSync(
      join(
        artifacts1,
        'collie-desktop-linux-arm64',
        'collie-desktop_8.40.0_arm64.AppImage'
      ),
      'appimage-arm64'
    );

    mkdirSync(join(artifacts1, 'collie-desktop-flatpak-x86_64'), {
      recursive: true,
    });
    writeFileSync(
      join(
        artifacts1,
        'collie-desktop-flatpak-x86_64',
        'collie-desktop-linux-x86_64-8.40.0.flatpak'
      ),
      'flatpak-x64'
    );

    mkdirSync(join(artifacts1, 'collie-desktop-windows-x64'), {
      recursive: true,
    });
    writeFileSync(
      join(
        artifacts1,
        'collie-desktop-windows-x64',
        'collie-desktop-win-x64-8.40.0.exe'
      ),
      'win-x64'
    );

    const initial = prepareReleaseAssets({
      artifactsDir: artifacts1,
      uploadDir: upload1,
      existingAssets: [],
      existingChecksumsText: '',
      existingBody: "## What's Changed\n* Ship 8.40.0",
      jobsByName: {
        'Build macOS packages': {
          conclusion: 'failure',
          html_url:
            'https://github.com/0cwa/Collie-Desktop/actions/runs/10/job/20',
          annotations: [
            {
              message:
                'The job was not acquired by Runner of type hosted even after multiple attempts',
            },
          ],
        },
      },
      runUrl: 'https://github.com/0cwa/Collie-Desktop/actions/runs/10',
    });

    assert.deepEqual(initial.availablePlatforms, [
      'linux-x64',
      'linux-arm64',
      'linux-flatpak',
      'windows-x64',
    ]);
    assert.equal(initial.missingPlatforms.length, 1);
    assert.equal(initial.missingPlatforms[0].id, 'macos');
    assert.equal(initial.newFilesToUpload.length, 6);
    assert.ok(initial.releaseBody.includes('macOS (.dmg, .zip)'));
    assert.ok(
      initial.releaseBody.includes(
        'GitHub Actions hosted runners were unavailable'
      )
    );

    // Later backfill: macOS succeeds and is added to the existing release.
    const artifacts2 = join(root, 'artifacts-2');
    const upload2 = join(root, 'upload-2');
    mkdirSync(join(artifacts2, 'collie-desktop-macos'), { recursive: true });
    writeFileSync(
      join(
        artifacts2,
        'collie-desktop-macos',
        'collie-desktop-mac-universal-8.40.0.dmg'
      ),
      'mac-dmg'
    );
    writeFileSync(
      join(
        artifacts2,
        'collie-desktop-macos',
        'collie-desktop-mac-arm64-8.40.0.zip'
      ),
      'mac-arm64-zip'
    );
    writeFileSync(
      join(
        artifacts2,
        'collie-desktop-macos',
        'collie-desktop-mac-x64-8.40.0.zip'
      ),
      'mac-x64-zip'
    );

    const backfill = prepareReleaseAssets({
      artifactsDir: artifacts2,
      uploadDir: upload2,
      existingAssets: [...initial.newFilesToUpload, 'SHA256SUMS.txt'],
      existingChecksumsText: readFileSync(initial.sha256Path, 'utf8'),
      existingBody: initial.releaseBody,
      jobsByName: {},
      runUrl: 'https://github.com/0cwa/Collie-Desktop/actions/runs/10',
    });

    assert.equal(backfill.missingPlatforms.length, 0);
    assert.deepEqual(backfill.availablePlatforms, [
      'linux-x64',
      'linux-arm64',
      'linux-flatpak',
      'macos',
      'windows-x64',
    ]);
    assert.deepEqual(backfill.newFilesToUpload, [
      'collie-desktop-mac-arm64-8.40.0.zip',
      'collie-desktop-mac-universal-8.40.0.dmg',
      'collie-desktop-mac-x64-8.40.0.zip',
    ]);
    assert.equal(backfill.releaseBody, "## What's Changed\n* Ship 8.40.0");

    const finalSums = readFileSync(backfill.sha256Path, 'utf8')
      .trim()
      .split('\n');
    assert.equal(finalSums.length, 9);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('prepareReleaseAssets refuses to publish when no platform succeeded', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-release-empty-test-'));
  try {
    assert.throws(
      () =>
        prepareReleaseAssets({
          artifactsDir: join(root, 'empty'),
          uploadDir: join(root, 'upload'),
          existingAssets: [],
          existingChecksumsText: '',
          existingBody: '',
          jobsByName: {},
        }),
      /No platform produced complete release artifacts/
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test('prepareReleaseAssets preserves other missing platform reasons when backfilling macOS', () => {
  const root = mkdtempSync(join(tmpdir(), 'collie-release-partial-backfill-'));
  try {
    const artifacts1 = join(root, 'artifacts-1');
    const upload1 = join(root, 'upload-1');

    mkdirSync(join(artifacts1, 'collie-desktop-linux-x64'), { recursive: true });
    writeFileSync(
      join(artifacts1, 'collie-desktop-linux-x64', 'collie-desktop_8.40.0_amd64.deb'),
      'deb-x64'
    );
    writeFileSync(
      join(artifacts1, 'collie-desktop-linux-x64', 'collie-desktop_8.40.0_x86_64.AppImage'),
      'appimage-x64'
    );

    const initial = prepareReleaseAssets({
      artifactsDir: artifacts1,
      uploadDir: upload1,
      existingAssets: [],
      existingChecksumsText: '',
      existingBody: "## What's Changed\n* Ship 8.40.0",
      jobsByName: {
        'Build Linux packages (arm64)': {
          conclusion: 'timed_out',
          html_url: 'https://github.com/0cwa/Collie-Desktop/actions/runs/10/job/21',
        },
        'Build macOS packages': {
          conclusion: 'failure',
          html_url: 'https://github.com/0cwa/Collie-Desktop/actions/runs/10/job/20',
          annotations: [
            {
              message:
                'The job was not acquired by Runner of type hosted even after multiple attempts',
            },
          ],
        },
      },
      runUrl: 'https://github.com/0cwa/Collie-Desktop/actions/runs/10',
    });

    const artifacts2 = join(root, 'artifacts-2');
    const upload2 = join(root, 'upload-2');
    mkdirSync(join(artifacts2, 'collie-desktop-macos'), { recursive: true });
    writeFileSync(
      join(artifacts2, 'collie-desktop-macos', 'collie-desktop-mac-universal-8.40.0.dmg'),
      'mac-dmg'
    );
    writeFileSync(
      join(artifacts2, 'collie-desktop-macos', 'collie-desktop-mac-arm64-8.40.0.zip'),
      'mac-arm64-zip'
    );
    writeFileSync(
      join(artifacts2, 'collie-desktop-macos', 'collie-desktop-mac-x64-8.40.0.zip'),
      'mac-x64-zip'
    );

    const backfill = prepareReleaseAssets({
      artifactsDir: artifacts2,
      uploadDir: upload2,
      existingAssets: [...initial.newFilesToUpload, 'SHA256SUMS.txt'],
      existingChecksumsText: readFileSync(initial.sha256Path, 'utf8'),
      existingBody: initial.releaseBody,
      jobsByName: {},
      runUrl: 'https://github.com/0cwa/Collie-Desktop/actions/runs/10',
    });

    assert.ok(!backfill.releaseBody.includes('macOS (.dmg, .zip)'));
    assert.ok(
      backfill.releaseBody.includes(
        '**Linux (arm64 .deb, .AppImage):** Unavailable because the build job timed out ([build log](https://github.com/0cwa/Collie-Desktop/actions/runs/10/job/21)).'
      )
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
