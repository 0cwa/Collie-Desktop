// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { readFileSync } from 'node:fs';

import { hasConfiguredUpdater } from '../../util/updateCapability.std.ts';

describe('update capability', () => {
  const packagedWindows = {
    isPackaged: true,
    updatesEnabled: true,
    platform: 'win32' as NodeJS.Platform,
    isAppImage: false,
    isMacAppStore: false,
  };

  it('accepts a packaged Windows updater with updates enabled', () => {
    assert.isTrue(hasConfiguredUpdater(packagedWindows));
  });

  it('uses the enabled value in the checked-in production config', () => {
    const releaseConfig = JSON.parse(
      readFileSync(
        new URL('../../../config/production.json', import.meta.url),
        'utf8'
      )
    ) as { updatesEnabled: boolean };

    assert.isTrue(releaseConfig.updatesEnabled);
    assert.isTrue(
      hasConfiguredUpdater({
        ...packagedWindows,
        updatesEnabled: releaseConfig.updatesEnabled,
      })
    );
  });

  it('accepts a non-store macOS updater', () => {
    assert.isTrue(
      hasConfiguredUpdater({ ...packagedWindows, platform: 'darwin' })
    );
  });

  it('rejects a Mac App Store build', () => {
    assert.isFalse(
      hasConfiguredUpdater({
        ...packagedWindows,
        platform: 'darwin',
        isMacAppStore: true,
      })
    );
  });

  it('accepts a packaged AppImage updater', () => {
    assert.isTrue(
      hasConfiguredUpdater({
        ...packagedWindows,
        platform: 'linux',
        isAppImage: true,
      })
    );
  });

  it('rejects Flatpak and other Linux package backends', () => {
    assert.isFalse(
      hasConfiguredUpdater({ ...packagedWindows, platform: 'linux' })
    );
    assert.isFalse(
      hasConfiguredUpdater({
        ...packagedWindows,
        updatesEnabled: false,
        platform: 'linux',
      })
    );
  });

  it('rejects packaged Windows, macOS, and AppImage builds when disabled', () => {
    assert.isFalse(
      hasConfiguredUpdater({ ...packagedWindows, updatesEnabled: false })
    );
    assert.isFalse(
      hasConfiguredUpdater({
        ...packagedWindows,
        platform: 'darwin',
        updatesEnabled: false,
      })
    );
    assert.isFalse(
      hasConfiguredUpdater({
        ...packagedWindows,
        platform: 'linux',
        isAppImage: true,
        updatesEnabled: false,
      })
    );
  });

  it('rejects unpackaged, ad hoc, and unsupported builds', () => {
    assert.isFalse(
      hasConfiguredUpdater({ ...packagedWindows, isPackaged: false })
    );
    // Ad hoc macOS builds are not packaged updater builds.
    assert.isFalse(
      hasConfiguredUpdater({
        ...packagedWindows,
        platform: 'darwin',
        isPackaged: false,
      })
    );
    assert.isFalse(
      hasConfiguredUpdater({ ...packagedWindows, platform: 'aix' })
    );
  });
});
