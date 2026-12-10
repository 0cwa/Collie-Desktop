// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const APP_ID = 'io.github._0cwa.CollieDesktop';
const SUPPORTED_VERSION_RE =
  /^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|staging|axolotl|adhoc)\.[0-9]+)?$/;
const VALID_PLATFORMS = new Set(['linux', 'mac', 'win']);
const VALID_ARCHS = new Set(['x64', 'arm64', 'universal']);
const VALID_LINUX_TARGETS = new Set(['deb', 'AppImage', 'dir']);
const VALID_MAC_TARGETS = new Set(['dmg', 'zip', 'dir']);
const VALID_WIN_TARGETS = new Set(['nsis', 'dir']);

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  /** @type {{
   *   packageJsonPath: string;
   *   platform?: string;
   *   targets?: string[];
   *   archs?: string[];
   *   version?: string;
   * }} */
  const opts = {
    packageJsonPath: 'package.json',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--package-json' && next) {
      opts.packageJsonPath = next;
      i += 1;
    } else if (arg === '--platform' && next) {
      opts.platform = next;
      i += 1;
    } else if (arg === '--targets' && next) {
      const parsed = next.split(',').filter(Boolean);
      if (parsed.length === 0) {
        throw new Error('Empty --targets list');
      }
      opts.targets = parsed;
      i += 1;
    } else if (arg === '--archs' && next) {
      const parsed = next.split(',').filter(Boolean);
      if (parsed.length === 0) {
        throw new Error('Empty --archs list');
      }
      opts.archs = parsed;
      i += 1;
    } else if (arg === '--version' && next) {
      opts.version = next.replace(/^v/, '');
      i += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (opts.platform && !VALID_PLATFORMS.has(opts.platform)) {
    throw new Error(`Unsupported platform: ${opts.platform}`);
  }
  if (opts.archs) {
    for (const arch of opts.archs) {
      if (!VALID_ARCHS.has(arch)) {
        throw new Error(`Unsupported arch: ${arch}`);
      }
    }
  }

  return opts;
}

/**
 * Apply Collie Desktop release branding and unsigned packaging configuration
 * to a parsed package.json object.
 *
 * @param {Record<string, any>} pkg
 * @param {{ platform?: string; targets?: string[]; archs?: string[]; version?: string }} opts
 */
export function applyCollieBranding(pkg, opts = {}) {
  const updated = JSON.parse(JSON.stringify(pkg));

  updated.name = 'collie-desktop';
  updated.productName = 'Collie Desktop';
  updated.desktopName = `${APP_ID}.desktop`;
  if (opts.version) {
    updated.version = opts.version;
  }

  // Validate that the version matches scripts/utils/parseVersion.mjs grammar
  // without requiring node_modules so prepare-branding.mjs stays zero-dependency.
  if (
    typeof updated.version !== 'string' ||
    !SUPPORTED_VERSION_RE.test(updated.version)
  ) {
    throw new TypeError(
      `Unsupported release version for Signal/Collie build scripts: ${updated.version}`
    );
  }

  updated.build ??= {};
  updated.build.appId = APP_ID;

  // Never point Collie builds at upstream Signal Desktop update servers.
  for (const key of ['linux', 'mac', 'win']) {
    if (updated.build[key]) {
      updated.build[key].publish = [];
    }
  }

  // Linux branding
  if (updated.build.linux) {
    updated.build.linux.executableName = 'collie-desktop';
    updated.build.linux.desktop = {
      ...updated.build.linux.desktop,
      entry: {
        ...updated.build.linux.desktop?.entry,
        StartupWMClass: APP_ID,
      },
    };
  }

  // For unsigned macOS builds, remove upstream Signal's custom signing scripts
  // and configure ad-hoc signing ('-') without hardenedRuntime so
  // electron-builder re-signs the app after @electron/fuses patches Electron
  // Framework (required for Apple Silicon). Use .icns so packaging works on
  // Xcode 16 runners without requiring Xcode 26's actool for .icon bundles.
  if (updated.build.mac) {
    delete updated.build.mac.sign;
    delete updated.build.mac.signInstaller;
    updated.build.mac.identity = '-';
    updated.build.mac.hardenedRuntime = false;
    updated.build.mac.icon = 'build/dmg/icon.icns';
  }

  // Strip upstream Signal Windows signing certificate metadata so
  // scripts/sign-windows.mjs skips signing cleanly in unsigned CI builds.
  if (updated.build.win?.signtoolOptions) {
    delete updated.build.win.signtoolOptions.certificateSubjectName;
    delete updated.build.win.signtoolOptions.certificateSha1;
    delete updated.build.win.signtoolOptions.publisherName;
  }

  if (opts.platform === 'linux' && updated.build.linux) {
    const targets = opts.targets ?? ['deb', 'AppImage'];
    const archs = opts.archs ?? ['x64'];
    for (const t of targets) {
      if (!VALID_LINUX_TARGETS.has(t)) {
        throw new Error(`Unsupported Linux target: ${t}`);
      }
    }
    updated.build.linux.target = targets.map(target => ({
      target,
      arch: archs,
    }));
  }

  if (opts.platform === 'mac' && updated.build.mac) {
    if (opts.targets) {
      const archs = opts.archs ?? ['universal'];
      for (const t of opts.targets) {
        if (!VALID_MAC_TARGETS.has(t)) {
          throw new Error(`Unsupported macOS target: ${t}`);
        }
      }
      updated.build.mac.target = opts.targets.map(target => ({
        target,
        arch: archs,
      }));
    }
  }

  if (opts.platform === 'win' && updated.build.win) {
    const targets = opts.targets ?? ['nsis'];
    const archs = opts.archs ?? ['x64'];
    for (const t of targets) {
      if (!VALID_WIN_TARGETS.has(t)) {
        throw new Error(`Unsupported Windows target: ${t}`);
      }
    }
    updated.build.win.target = targets.map(target => ({
      target,
      arch: archs,
    }));
  }

  return updated;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const opts = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(readFileSync(opts.packageJsonPath, 'utf8'));
  const updated = applyCollieBranding(pkg, opts);
  writeFileSync(
    opts.packageJsonPath,
    `${JSON.stringify(updated, null, 2)}\n`,
    'utf8'
  );
  process.stdout.write(
    `Applied Collie Desktop branding to ${opts.packageJsonPath} (version=${updated.version}, platform=${opts.platform ?? 'default'})\n`
  );
}
