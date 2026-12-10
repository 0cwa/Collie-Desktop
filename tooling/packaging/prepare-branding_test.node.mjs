// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { applyCollieBranding, parseArgs } from './prepare-branding.node.mjs';

const repoPackageJson = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')
);

void test('applyCollieBranding applies Collie identity and clears upstream update/signing endpoints', () => {
  const result = applyCollieBranding(repoPackageJson, {
    platform: 'linux',
    targets: ['deb', 'AppImage'],
    archs: ['arm64'],
    version: '8.40.0-alpha.1',
  });

  assert.equal(result.name, 'collie-desktop');
  assert.equal(result.productName, 'Collie Desktop');
  assert.equal(result.desktopName, 'io.github._0cwa.CollieDesktop.desktop');
  assert.equal(result.version, '8.40.0-alpha.1');
  assert.equal(result.build.appId, 'io.github._0cwa.CollieDesktop');
  assert.equal(result.build.linux.executableName, 'collie-desktop');
  assert.equal(
    result.build.linux.desktop.entry.StartupWMClass,
    'io.github._0cwa.CollieDesktop'
  );
  assert.deepEqual(result.build.linux.target, [
    { target: 'deb', arch: ['arm64'] },
    { target: 'AppImage', arch: ['arm64'] },
  ]);
  assert.deepEqual(result.build.linux.publish, []);
  assert.deepEqual(result.build.mac.publish, []);
  assert.deepEqual(result.build.win.publish, []);
  assert.equal(result.build.mac.sign, undefined);
  assert.equal(result.build.mac.signInstaller, undefined);
  assert.equal(result.build.mac.identity, '-');
  assert.equal(result.build.mac.hardenedRuntime, false);
  assert.equal(result.build.mac.icon, 'build/dmg/icon.icns');
  assert.equal(result.build.win.signtoolOptions.certificateSha1, undefined);
  assert.equal(
    result.build.win.signtoolOptions.certificateSubjectName,
    undefined
  );
  assert.equal(result.build.win.signtoolOptions.publisherName, undefined);
});

void test('applyCollieBranding rejects prerelease channels unsupported by parseVersion', () => {
  assert.throws(
    () =>
      applyCollieBranding(repoPackageJson, {
        platform: 'linux',
        version: '8.40.0-collie.1',
      }),
    TypeError
  );
});

void test('applyCollieBranding configures Windows NSIS target without upstream certs', () => {
  const result = applyCollieBranding(repoPackageJson, {
    platform: 'win',
    targets: ['nsis'],
    archs: ['x64'],
  });

  assert.deepEqual(result.build.win.target, [
    { target: 'nsis', arch: ['x64'] },
  ]);
  assert.equal(result.build.win.signtoolOptions.certificateSha1, undefined);
  assert.equal(result.version, repoPackageJson.version);
});

void test('parseArgs strips leading v and rejects invalid platform or empty lists', () => {
  const parsed = parseArgs([
    '--platform',
    'mac',
    '--version',
    'v8.40.0-alpha.1',
  ]);
  assert.equal(parsed.platform, 'mac');
  assert.equal(parsed.version, '8.40.0-alpha.1');

  assert.throws(
    () => parseArgs(['--platform', 'freebsd']),
    /Unsupported platform/
  );
  assert.throws(() => parseArgs(['--targets', ',']), /Empty --targets list/);
  assert.throws(() => parseArgs(['--archs', ',']), /Empty --archs list/);
});
