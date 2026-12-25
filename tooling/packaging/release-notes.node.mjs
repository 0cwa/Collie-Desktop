// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const DISCLAIMER_START = '<!-- collie-platform-availability:start -->';
export const DISCLAIMER_END = '<!-- collie-platform-availability:end -->';
export const RUN_URL_RE =
  /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/[0-9]+$/;

/**
 * Validate that a GitHub Actions run URL points to a specific run on github.com.
 *
 * @param {string} runUrl
 * @returns {string}
 */
export function validateRunUrl(runUrl) {
  if (typeof runUrl !== 'string' || !RUN_URL_RE.test(runUrl)) {
    throw new Error(`Invalid GitHub Actions run URL: ${runUrl}`);
  }
  return runUrl;
}

/**
 * @typedef {{
 *   id: string;
 *   label: string;
 *   jobName: string;
 *   artifactName: string;
 *   rules: ReadonlyArray<{ label: string; pattern: RegExp; count: number }>;
 * }} PlatformSpec
 */

/** @type {ReadonlyArray<PlatformSpec>} */
export const RELEASE_PLATFORMS = Object.freeze([
  {
    id: 'linux-x64',
    label: 'Linux (x64 .deb, .AppImage)',
    jobName: 'Build Linux packages (x64)',
    artifactName: 'collie-desktop-linux-x64',
    rules: [
      { label: 'amd64 .deb', pattern: /_amd64\.deb$/, count: 1 },
      { label: 'x86_64 .AppImage', pattern: /_x86_64\.AppImage$/, count: 1 },
    ],
  },
  {
    id: 'linux-arm64',
    label: 'Linux (arm64 .deb, .AppImage)',
    jobName: 'Build Linux packages (arm64)',
    artifactName: 'collie-desktop-linux-arm64',
    rules: [
      { label: 'arm64 .deb', pattern: /_arm64\.deb$/, count: 1 },
      { label: 'arm64 .AppImage', pattern: /_arm64\.AppImage$/, count: 1 },
    ],
  },
  {
    id: 'linux-flatpak',
    label: 'Linux Flatpak (x86_64)',
    jobName: 'Build Linux Flatpak (x86_64)',
    artifactName: 'collie-desktop-flatpak-x86_64',
    rules: [{ label: 'x86_64 .flatpak', pattern: /\.flatpak$/, count: 1 }],
  },
  {
    id: 'macos',
    label: 'macOS (.dmg, .zip)',
    jobName: 'Build macOS packages',
    artifactName: 'collie-desktop-macos',
    rules: [
      { label: 'macOS .dmg', pattern: /\.dmg$/, count: 1 },
      { label: 'macOS .zip', pattern: /\.zip$/, count: 2 },
    ],
  },
  {
    id: 'windows-x64',
    label: 'Windows (x64 .exe)',
    jobName: 'Build Windows installer (x64)',
    artifactName: 'collie-desktop-windows-x64',
    rules: [{ label: 'Windows .exe', pattern: /\.exe$/, count: 1 }],
  },
]);

/**
 * Validate that a list of filenames satisfies every rule of a PlatformSpec
 * and contains no unexpected extra files.
 *
 * @param {PlatformSpec} spec
 * @param {ReadonlyArray<string>} filenames
 * @returns {{ complete: boolean; matchedFiles: string[]; errors: string[] }}
 */
export function validatePlatformFiles(spec, filenames) {
  /** @type {string[]} */
  const errors = [];
  /** @type {Set<string>} */
  const matched = new Set();

  for (const rule of spec.rules) {
    const matches = filenames.filter(name => rule.pattern.test(name));
    if (matches.length !== rule.count) {
      errors.push(
        `Expected ${rule.count} ${rule.label} file(s) for ${spec.label}, found ${matches.length}`
      );
    }
    for (const file of matches) {
      matched.add(file);
    }
  }

  return {
    complete: errors.length === 0,
    matchedFiles: [...matched].sort(),
    errors,
  };
}

/**
 * Summarize why a build job did not produce artifacts in plain language.
 *
 * @param {{
 *   conclusion?: string | null;
 *   status?: string | null;
 *   annotations?: ReadonlyArray<{ annotation_level?: string; message?: string }>;
 * } | undefined} jobInfo
 * @returns {string}
 */
export function summarizeFailureReason(jobInfo) {
  if (!jobInfo) {
    return 'the build job did not produce artifacts';
  }

  const messages = (jobInfo.annotations ?? [])
    .map(a => (typeof a?.message === 'string' ? a.message.trim() : ''))
    .filter(Boolean);

  for (const msg of messages) {
    if (
      /not acquired by runner/i.test(msg) ||
      /runner.*unavailable/i.test(msg) ||
      /no runner matching/i.test(msg)
    ) {
      return 'GitHub Actions hosted runners were unavailable';
    }
  }

  if (jobInfo.conclusion === 'cancelled') {
    return 'the build job was cancelled';
  }
  if (jobInfo.conclusion === 'skipped') {
    return 'the build job was skipped';
  }
  if (jobInfo.conclusion === 'timed_out') {
    return 'the build job timed out';
  }

  if (messages.length > 0) {
    const firstLine = messages[0].split(/\r?\n/)[0].trim();
    const cleaned = firstLine.replace(/\s+/g, ' ').slice(0, 160);
    if (cleaned.length > 0) {
      return `the build job failed (${cleaned})`;
    }
  }

  return 'the build job failed';
}

/**
 * Build the disclaimer block for missing platforms, or an empty string when
 * all platforms are available.
 *
 * @param {ReadonlyArray<{ label: string; reason: string; jobUrl?: string }>} missingPlatforms
 * @param {string} [runUrl]
 * @returns {string}
 */
export function buildDisclaimerBlock(missingPlatforms, runUrl) {
  if (missingPlatforms.length === 0) {
    return '';
  }

  const lines = [
    DISCLAIMER_START,
    '> [!NOTE]',
    '> **Some platform installers are not yet available for this release:**',
  ];

  for (const entry of missingPlatforms) {
    const refUrl = entry.jobUrl || runUrl;
    const linkSuffix = refUrl ? ` ([build log](${refUrl}))` : '';
    lines.push(
      `> - **${entry.label}:** Unavailable because ${entry.reason}${linkSuffix}.`
    );
  }

  lines.push('>');
  lines.push(
    '> Installers for the missing platform(s) will be added to this release once their build job succeeds, and these release notes and `SHA256SUMS.txt` will be updated automatically.'
  );
  lines.push(DISCLAIMER_END);

  return lines.join('\n');
}

/**
 * Parse previously recorded per-platform disclaimer entries from an existing
 * release body so backfilling one platform preserves failure details for any
 * other platform that is still missing.
 *
 * @param {string} existingBody
 * @returns {Map<string, { reason: string; jobUrl?: string }>}
 */
export function parseDisclaimerEntries(existingBody) {
  /** @type {Map<string, { reason: string; jobUrl?: string }>} */
  const entries = new Map();
  const startIdx = existingBody.indexOf(DISCLAIMER_START);
  const endIdx = existingBody.indexOf(DISCLAIMER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return entries;
  }

  const block = existingBody.slice(startIdx + DISCLAIMER_START.length, endIdx);
  for (const line of block.split(/\r?\n/)) {
    const match =
      /^>\s*-\s*\*\*(.+?):\*\*\s*Unavailable because\s+(.+?)(?:\s+\(\[build log\]\(([^)]+)\)\))?\.\s*$/.exec(
        line.trim()
      );
    if (!match) continue;
    const [, label, reason, jobUrl] = match;
    entries.set(label, { reason, ...(jobUrl ? { jobUrl } : {}) });
  }
  return entries;
}

/**
 * Strip any existing disclaimer block from a release body and optionally
 * prepend a new one. Preserves all other release note content verbatim.
 *
 * @param {string} existingBody
 * @param {ReadonlyArray<{ label: string; reason: string; jobUrl?: string }>} missingPlatforms
 * @param {string} [runUrl]
 * @returns {string}
 */
export function applyDisclaimerToReleaseBody(
  existingBody,
  missingPlatforms,
  runUrl
) {
  const startIdx = existingBody.indexOf(DISCLAIMER_START);
  const endIdx = existingBody.indexOf(DISCLAIMER_END);

  let baseBody = existingBody;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existingBody.slice(0, startIdx).trimEnd();
    const after = existingBody
      .slice(endIdx + DISCLAIMER_END.length)
      .trimStart();
    if (before && after) {
      baseBody = `${before}\n\n${after}`;
    } else {
      baseBody = before || after;
    }
  } else {
    baseBody = existingBody.trim();
  }

  const disclaimer = buildDisclaimerBlock(missingPlatforms, runUrl);
  if (!disclaimer) {
    return baseBody;
  }
  return baseBody ? `${disclaimer}\n\n${baseBody}` : disclaimer;
}

/**
 * Parse a standard `sha256sum` text file into a Map<filename, sha256>.
 *
 * @param {string} text
 * @returns {Map<string, string>}
 */
export function parseSha256Sums(text) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!match) {
      throw new Error(`Invalid SHA256SUMS.txt line: ${rawLine}`);
    }
    map.set(match[2], match[1].toLowerCase());
  }
  return map;
}

/**
 * Format a Map<filename, sha256> into deterministic C-locale sorted SHA256SUMS.txt.
 *
 * @param {Map<string, string>} checksums
 * @returns {string}
 */
export function formatSha256Sums(checksums) {
  const entries = [...checksums.entries()].sort(([a], [b]) => {
    if (a < b) {
      return -1;
    }
    if (a > b) {
      return 1;
    }
    return 0;
  });
  return `${entries.map(([name, hash]) => `${hash}  ${name}`).join('\n')}\n`;
}

/**
 * @param {string} filePath
 * @returns {string}
 */
function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

/**
 * Prepare release upload directory, merged SHA256SUMS.txt, and release notes.
 *
 * @param {{
 *   artifactsDir: string;
 *   uploadDir: string;
 *   existingAssets: ReadonlyArray<string>;
 *   existingChecksumsText: string;
 *   existingBody: string;
 *   jobsByName: Record<string, { conclusion?: string | null; status?: string | null; html_url?: string; annotations?: ReadonlyArray<{ annotation_level?: string; message?: string }> }>;
 *   runUrl?: string;
 * }} opts
 */
export function prepareReleaseAssets(opts) {
  const runUrl = opts.runUrl ? validateRunUrl(opts.runUrl) : undefined;
  const existingAssetSet = new Set(
    opts.existingAssets.filter(name => name !== 'SHA256SUMS.txt')
  );
  const checksums = opts.existingChecksumsText
    ? parseSha256Sums(opts.existingChecksumsText)
    : new Map();

  // Keep only checksums for assets actually present on the existing release.
  for (const name of [...checksums.keys()]) {
    if (!existingAssetSet.has(name)) {
      checksums.delete(name);
    }
  }

  const priorDisclaimers = parseDisclaimerEntries(opts.existingBody);

  mkdirSync(opts.uploadDir, { recursive: true });

  /** @type {string[]} */
  const availablePlatforms = [];
  /** @type {Array<{ id: string; label: string; reason: string; jobUrl?: string }>} */
  const missingPlatforms = [];
  /** @type {string[]} */
  const newFilesToUpload = [];

  for (const spec of RELEASE_PLATFORMS) {
    const dir = join(opts.artifactsDir, spec.artifactName);
    let builtFiles = /** @type {string[]} */ ([]);
    if (existsSync(dir) && statSync(dir).isDirectory()) {
      builtFiles = readdirSync(dir)
        .filter(name => statSync(join(dir, name)).isFile())
        .sort();
    }

    if (builtFiles.length > 0) {
      const check = validatePlatformFiles(spec, builtFiles);
      if (!check.complete) {
        throw new Error(
          `Incomplete artifact ${spec.artifactName}: ${check.errors.join('; ')}`
        );
      }
      if (check.matchedFiles.length !== builtFiles.length) {
        const unexpected = builtFiles.filter(
          f => !check.matchedFiles.includes(f)
        );
        throw new Error(
          `Unexpected file(s) in artifact ${spec.artifactName}: ${unexpected.join(', ')}`
        );
      }

      for (const file of check.matchedFiles) {
        const src = join(dir, file);
        if (!existingAssetSet.has(file)) {
          const dest = join(opts.uploadDir, file);
          copyFileSync(src, dest);
          checksums.set(file, sha256File(dest));
          newFilesToUpload.push(file);
        } else if (!checksums.has(file)) {
          checksums.set(file, sha256File(src));
        }
      }
      availablePlatforms.push(spec.id);
      continue;
    }

    // Not built in this run: check whether the existing release already has it.
    const existingCheck = validatePlatformFiles(spec, [...existingAssetSet]);
    if (existingCheck.complete) {
      availablePlatforms.push(spec.id);
      continue;
    }

    const jobInfo = opts.jobsByName[spec.jobName];
    const prior = !jobInfo ? priorDisclaimers.get(spec.label) : undefined;
    missingPlatforms.push({
      id: spec.id,
      label: spec.label,
      reason: prior ? prior.reason : summarizeFailureReason(jobInfo),
      jobUrl: jobInfo?.html_url ?? prior?.jobUrl,
    });
  }

  if (availablePlatforms.length === 0) {
    throw new Error(
      'No platform produced complete release artifacts; refusing to publish an empty release.'
    );
  }

  const sha256Text = formatSha256Sums(checksums);
  const sha256Path = join(opts.uploadDir, 'SHA256SUMS.txt');
  writeFileSync(sha256Path, sha256Text, 'utf8');

  const releaseBody = applyDisclaimerToReleaseBody(
    opts.existingBody,
    missingPlatforms,
    runUrl
  );

  return {
    availablePlatforms,
    missingPlatforms,
    newFilesToUpload,
    sha256Path,
    sha256Text,
    releaseBody,
  };
}

/**
 * @param {string[]} argv
 */
function parseCliArgs(argv) {
  /** @type {Record<string, string>} */
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key.startsWith('--') || value === undefined) {
      throw new Error(`Invalid argument: ${key}`);
    }
    args[key.slice(2)] = value;
    i += 1;
  }
  return args;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = parseCliArgs(process.argv.slice(2));
  const artifactsDir = args['artifacts-dir'];
  const uploadDir = args['upload-dir'];
  const notesOut = args['notes-out'];
  const summaryOut = args['summary-out'];

  if (!artifactsDir || !uploadDir || !notesOut) {
    throw new Error(
      'Required flags: --artifacts-dir <dir> --upload-dir <dir> --notes-out <file>'
    );
  }

  const existingAssets = args['existing-assets-json']
    ? JSON.parse(readFileSync(args['existing-assets-json'], 'utf8'))
    : [];
  const existingChecksumsText =
    args['existing-checksums'] && existsSync(args['existing-checksums'])
      ? readFileSync(args['existing-checksums'], 'utf8')
      : '';
  const existingBody =
    args['base-notes'] && existsSync(args['base-notes'])
      ? readFileSync(args['base-notes'], 'utf8')
      : '';
  const jobsByName =
    args['jobs-json'] && existsSync(args['jobs-json'])
      ? JSON.parse(readFileSync(args['jobs-json'], 'utf8'))
      : {};

  const result = prepareReleaseAssets({
    artifactsDir,
    uploadDir,
    existingAssets,
    existingChecksumsText,
    existingBody,
    jobsByName,
    runUrl: args['run-url'],
  });

  writeFileSync(notesOut, `${result.releaseBody}\n`, 'utf8');
  if (summaryOut) {
    writeFileSync(
      summaryOut,
      `${JSON.stringify(
        {
          availablePlatforms: result.availablePlatforms,
          missingPlatforms: result.missingPlatforms,
          newFilesToUpload: result.newFilesToUpload,
        },
        null,
        2
      )}\n`,
      'utf8'
    );
  }
}
