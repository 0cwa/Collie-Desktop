// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie-specific tooling.
// @ts-check
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { prepareReleaseAssets, validateRunUrl } from './release-notes.node.mjs';

export const RELEASE_TAG_RE =
  /^v[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|staging|axolotl|adhoc)\.[0-9]+)?$/;
export const SHA40_RE = /^[0-9a-fA-F]{40}$/;
export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_TAG_PEEL_HOPS = 5;

/**
 * @param {string} tag
 * @returns {string}
 */
export function validateReleaseTag(tag) {
  if (typeof tag !== 'string' || !RELEASE_TAG_RE.test(tag)) {
    throw new Error(
      `Invalid release tag (must match Signal/Collie semver channel): ${tag}`
    );
  }
  return tag;
}

/**
 * @param {string} sha
 * @returns {string}
 */
export function validateSourceSha(sha) {
  if (typeof sha !== 'string' || !SHA40_RE.test(sha)) {
    throw new Error(`Invalid source SHA (expected 40-char hex): ${sha}`);
  }
  return sha.toLowerCase();
}

/**
 * @param {string} repo
 * @returns {string}
 */
export function validateRepo(repo) {
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) {
    throw new Error(`Invalid GitHub repository slug: ${repo}`);
  }
  return repo;
}

/**
 * @param {ReadonlyArray<string>} args
 * @returns {string}
 */
function defaultRunGh(args) {
  return execFileSync('gh', [...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

/**
 * @param {unknown} err
 * @returns {boolean}
 */
function isGitHubNotFoundError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const e = /** @type {{ stderr?: unknown; stdout?: unknown; message?: unknown }} */ (
    err
  );
  const text = [e.stderr, e.stdout, e.message]
    .filter(value => typeof value === 'string')
    .join('\n');
  return /\bHTTP 404\b|Not Found/i.test(text);
}

/**
 * Verify that `sourceSha` matches either the git tag `releaseTag` on GitHub
 * or (when `requireTag` is false and the tag does not exist yet, e.g. a draft)
 * the release's `target_commitish`.
 *
 * @param {{
 *   repo: string;
 *   releaseTag: string;
 *   sourceSha: string;
 *   requireTag: boolean;
 *   releaseTargetCommitish: string;
 *   runGh: (args: ReadonlyArray<string>) => string;
 * }} opts
 */
export function verifyReleaseTagCommit(opts) {
  const { repo, releaseTag, sourceSha, requireTag, releaseTargetCommitish, runGh } =
    opts;

  /** @type {string | undefined} */
  let rawRef;
  try {
    rawRef = runGh(['api', `repos/${repo}/git/ref/tags/${releaseTag}`]);
  } catch (err) {
    if (!isGitHubNotFoundError(err)) {
      throw err;
    }
  }

  if (rawRef === undefined) {
    if (requireTag) {
      throw new Error(`Git tag ${releaseTag} does not exist in ${repo}`);
    }
    if (releaseTargetCommitish.toLowerCase() !== sourceSha) {
      throw new Error(
        `Release ${releaseTag} target_commitish (${releaseTargetCommitish}) does not match ${sourceSha}`
      );
    }
    return;
  }

  let refObj = JSON.parse(rawRef)?.object;
  if (
    !refObj ||
    typeof refObj.sha !== 'string' ||
    typeof refObj.type !== 'string' ||
    !SHA40_RE.test(refObj.sha)
  ) {
    throw new Error(`Malformed tag ref response for ${releaseTag}`);
  }

  let hops = 0;
  while (refObj.type === 'tag') {
    if (hops >= MAX_TAG_PEEL_HOPS) {
      throw new Error(
        `Git tag ${releaseTag} exceeded ${MAX_TAG_PEEL_HOPS} annotated tag hops`
      );
    }
    const rawTag = runGh([
      'api',
      `repos/${repo}/git/tags/${refObj.sha.toLowerCase()}`,
    ]);
    refObj = JSON.parse(rawTag)?.object;
    if (
      !refObj ||
      typeof refObj.sha !== 'string' ||
      typeof refObj.type !== 'string' ||
      !SHA40_RE.test(refObj.sha)
    ) {
      throw new Error(`Malformed annotated tag response for ${releaseTag}`);
    }
    hops += 1;
  }

  if (refObj.type !== 'commit') {
    throw new Error(
      `Git tag ${releaseTag} points to ${refObj.type}, expected commit`
    );
  }

  const resolvedSha = refObj.sha.toLowerCase();
  if (resolvedSha !== sourceSha) {
    throw new Error(
      `Git tag ${releaseTag} resolves to ${resolvedSha}, not ${sourceSha}`
    );
  }
}

/**
 * Fetch an existing GitHub Release, merge newly built artifacts into
 * SHA256SUMS.txt and release notes via release-notes.node.mjs, upload only
 * missing installers (never --clobber on installers), upload SHA256SUMS.txt
 * with --clobber, and update release notes via gh release edit.
 *
 * @param {{
 *   repo: string;
 *   releaseTag: string;
 *   sourceSha?: string;
 *   requireTag?: boolean;
 *   artifactsDir: string;
 *   workDir?: string;
 *   runUrl?: string;
 *   dryRun?: boolean;
 *   runGh?: (args: ReadonlyArray<string>) => string;
 *   log?: (line: string) => void;
 * }} opts
 */
export function backfillRelease(opts) {
  const repo = validateRepo(opts.repo);
  const releaseTag = validateReleaseTag(opts.releaseTag);
  const sourceSha = opts.sourceSha
    ? validateSourceSha(opts.sourceSha)
    : undefined;
  const requireTag = Boolean(opts.requireTag);
  if (requireTag && !sourceSha) {
    throw new Error('requireTag requires a valid sourceSha');
  }
  const runUrl = opts.runUrl ? validateRunUrl(opts.runUrl) : undefined;
  const runGh = opts.runGh ?? defaultRunGh;
  const log = opts.log ?? (line => process.stdout.write(`${line}\n`));

  const releasesRaw = runGh([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/releases?per_page=100`,
  ]);
  const pages = JSON.parse(releasesRaw);
  const releases = Array.isArray(pages) ? pages.flat() : [];
  const release = releases.find(
    entry => entry && typeof entry === 'object' && entry.tag_name === releaseTag
  );

  if (!release) {
    throw new Error(
      `No existing GitHub Release found for tag ${releaseTag} in ${repo}. Refusing to create a new release from backfill.`
    );
  }

  if (sourceSha) {
    verifyReleaseTagCommit({
      repo,
      releaseTag,
      sourceSha,
      requireTag,
      releaseTargetCommitish: String(release.target_commitish ?? ''),
      runGh,
    });
  }

  const assets = Array.isArray(release.assets) ? release.assets : [];
  /** @type {string[]} */
  const existingAssets = assets
    .map(asset => asset?.name)
    .filter(name => typeof name === 'string');

  const sumsAsset = assets.find(asset => asset?.name === 'SHA256SUMS.txt');
  const existingChecksumsText =
    sumsAsset && typeof sumsAsset.id === 'number'
      ? runGh([
          'api',
          '-H',
          'Accept: application/octet-stream',
          `repos/${repo}/releases/assets/${sumsAsset.id}`,
        ])
      : '';

  const existingBody = typeof release.body === 'string' ? release.body : '';

  /** @type {string | undefined} */
  let ownTempDir;
  /** @type {string} */
  let workDir;
  if (opts.workDir) {
    workDir = opts.workDir;
  } else {
    ownTempDir = mkdtempSync(join(tmpdir(), 'collie-backfill-'));
    workDir = ownTempDir;
  }

  try {
    mkdirSync(workDir, { recursive: true });
    const uploadDir = join(workDir, 'dist-upload');
    rmSync(uploadDir, { recursive: true, force: true });

    const result = prepareReleaseAssets({
      artifactsDir: opts.artifactsDir,
      uploadDir,
      existingAssets,
      existingChecksumsText,
      existingBody,
      jobsByName: {},
      runUrl,
    });

    const notesPath = join(workDir, 'release-notes.md');
    writeFileSync(notesPath, `${result.releaseBody}\n`, 'utf8');

    const summaryPath = join(workDir, 'release-summary.json');
    const summary = {
      availablePlatforms: result.availablePlatforms,
      missingPlatforms: result.missingPlatforms,
      newFilesToUpload: result.newFilesToUpload,
    };
    writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

    log(JSON.stringify(summary, null, 2));

    if (!opts.dryRun) {
      const installerPaths = result.newFilesToUpload.map(name =>
        join(uploadDir, name)
      );
      if (installerPaths.length > 0) {
        runGh(['release', 'upload', releaseTag, ...installerPaths, '--repo', repo]);
      } else {
        log(`No new installers to upload for ${releaseTag}.`);
      }

      if (
        result.newFilesToUpload.length > 0 ||
        result.sha256Text !== existingChecksumsText
      ) {
        runGh([
          'release',
          'upload',
          releaseTag,
          result.sha256Path,
          '--repo',
          repo,
          '--clobber',
        ]);
      } else {
        log(`SHA256SUMS.txt already up to date for ${releaseTag}.`);
      }

      if (
        result.newFilesToUpload.length > 0 ||
        result.releaseBody.trim() !== existingBody.trim()
      ) {
        runGh([
          'release',
          'edit',
          releaseTag,
          '--repo',
          repo,
          '--notes-file',
          notesPath,
        ]);
      } else {
        log(`Release notes already up to date for ${releaseTag}.`);
      }
    }

    return {
      releaseTag,
      availablePlatforms: result.availablePlatforms,
      missingPlatforms: result.missingPlatforms,
      newFilesToUpload: result.newFilesToUpload,
      sha256Path: result.sha256Path,
      notesPath,
      summaryPath,
    };
  } finally {
    if (ownTempDir) {
      rmSync(ownTempDir, { recursive: true, force: true });
    }
  }
}

/**
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  /** @type {{
   *   repo: string;
   *   releaseTag?: string;
   *   sourceSha?: string;
   *   requireTag: boolean;
   *   artifactsDir: string;
   *   workDir?: string;
   *   runUrl?: string;
   *   dryRun: boolean;
   * }} */
  const opts = {
    repo: process.env.GITHUB_REPOSITORY || '0cwa/Collie-Desktop',
    requireTag: false,
    artifactsDir: 'dist-artifacts',
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--require-tag') {
      opts.requireTag = true;
      continue;
    }
    if (arg === '--dry-run') {
      opts.dryRun = true;
      continue;
    }
    const next = argv[i + 1];
    if (!arg.startsWith('--') || next === undefined) {
      throw new Error(`Invalid or incomplete argument: ${arg}`);
    }
    i += 1;
    switch (arg) {
      case '--repo':
        opts.repo = next;
        break;
      case '--release-tag':
        opts.releaseTag = next;
        break;
      case '--source-sha':
        opts.sourceSha = next;
        break;
      case '--artifacts-dir':
        opts.artifactsDir = next;
        break;
      case '--work-dir':
        opts.workDir = next;
        break;
      case '--run-url':
        opts.runUrl = next;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!opts.releaseTag) {
    throw new Error('Required flag: --release-tag <tag>');
  }

  return {
    ...opts,
    releaseTag: opts.releaseTag,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const opts = parseCliArgs(process.argv.slice(2));
  backfillRelease(opts);
}
