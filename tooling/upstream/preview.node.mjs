// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file. */
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { devNull } from 'node:os';
import process from 'node:process';
import { TextDecoder } from 'node:util';

const usage =
  'Usage: node tooling/upstream/preview.node.mjs <baseline-commit> <collie-head-commit> <signal-head-commit>';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function git(...args) {
  return execFileSync(
    'git',
    ['--no-replace-objects', '--no-lazy-fetch', '--no-optional-locks', ...args],
    {
      env: { ...process.env, GIT_GRAFT_FILE: devNull },
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    }
  );
}

function comparePathBytes(left, right) {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function changedPaths(base, head) {
  // Latin-1 gives each byte its own code unit for exact matching and byte sorting.
  return git(
    'diff-tree',
    '-r',
    '-z',
    '--name-only',
    '--no-commit-id',
    '--no-renames',
    '--no-ext-diff',
    '--no-textconv',
    '--ignore-submodules=none',
    base,
    head,
    '--'
  )
    .toString('latin1')
    .split('\0')
    .filter(Boolean)
    .sort(comparePathBytes);
}

function collectParentOverlaps(paths, otherPaths, result) {
  for (const path of paths) {
    let slash = path.lastIndexOf('/');
    while (slash > 0) {
      const parent = path.slice(0, slash);
      if (otherPaths.has(parent)) {
        result.add(parent);
      }
      slash = parent.lastIndexOf('/');
    }
  }
}

function displayPath(path) {
  const bytes = Buffer.from(path, 'latin1');
  try {
    return utf8.decode(bytes);
  } catch {
    return { bytesHex: bytes.toString('hex') };
  }
}

function preview(pins) {
  const format = git('rev-parse', '--show-object-format').toString().trim();
  const oid = format === 'sha256' ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{40}$/;
  if (pins.length !== 3 || pins.some(pin => !oid.test(pin))) {
    throw new Error(`Provide three full lowercase ${format} commit IDs.`);
  }
  if (
    git('rev-parse', '--is-shallow-repository').toString().trim() === 'true'
  ) {
    throw new Error('Shallow history is unsupported. Use a complete clone.');
  }

  const [baseline, collie, signal] = pins;
  for (const pin of pins) {
    let type;
    try {
      type = git('cat-file', '-t', pin).toString().trim();
    } catch (error) {
      throw new Error(
        `Could not read object ${pin}. Check that it is available locally.`,
        {
          cause: error,
        }
      );
    }
    if (type !== 'commit') {
      throw new Error(`Expected a commit for ${pin}, found ${type}.`);
    }
  }

  let mergeBases;
  try {
    mergeBases = git('merge-base', '--all', collie, signal).toString().trim();
  } catch (error) {
    if (error.status === 1) {
      throw new Error('The Collie and Signal heads have no common ancestor.');
    }
    throw error;
  }
  if (mergeBases !== baseline) {
    throw new Error(
      `The supplied baseline must be the unique merge-base. Git returned ${mergeBases.split('\n').join(', ')}.`
    );
  }

  const colliePaths = changedPaths(baseline, collie);
  const signalPaths = changedPaths(baseline, signal);
  const collieSet = new Set(colliePaths);
  const signalSet = new Set(signalPaths);
  const exact = colliePaths.filter(path => signalSet.has(path));
  const prefixes = new Set();
  collectParentOverlaps(colliePaths, signalSet, prefixes);
  collectParentOverlaps(signalPaths, collieSet, prefixes);

  return {
    pins: { baseline, collie, signal },
    changes: {
      collie: colliePaths.map(displayPath),
      signal: signalPaths.map(displayPath),
    },
    overlap: {
      exact: exact.map(displayPath),
      directoryFilePrefixes: [...prefixes]
        .sort(comparePathBytes)
        .map(displayPath),
    },
    conflictReviewNeeded: exact.length > 0 || prefixes.size > 0,
  };
}

try {
  const report = preview(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  const message = error.stderr?.toString().trim() || error.message;
  process.stderr.write(`${message}\n${usage}\n`);
  process.exitCode = 1;
}
