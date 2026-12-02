// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file. */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { URL, fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./preview.node.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'upstream-preview-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  const options = { cwd, env, encoding: 'utf8' };
  const git = (...args) => execFileSync('git', args, options).trim();
  const write = (path, contents = 'example') =>
    writeFileSync(join(cwd, path), contents);
  const commit = message => {
    git('add', '--all');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const invoke = (...pins) =>
    spawnSync(process.execPath, [script, ...pins], options);
  const run = (...pins) => {
    const result = invoke(...pins);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return result.stdout;
  };
  const reject = (message, ...pins) => {
    const result = invoke(...pins);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  };

  git(
    'init',
    '-q',
    '--template=',
    '--initial-branch=signal',
    '--object-format=sha1'
  );
  write('old-name');
  const base = commit('baseline');
  git('branch', 'collie');
  return { cwd, git, write, commit, run, reject, base };
}

void test('reports net differences, rename endpoints and both file/directory overlap directions', t => {
  const { base, commit, cwd, git, run, write } = fixture(t);
  mkdirSync(join(cwd, 'fork-file'));
  write('fork-file/child');
  write('upstream-file');
  write('shared', 'upstream');
  git('mv', 'old-name', 'new-name');
  const signal = commit('signal update');

  git('switch', '-q', 'collie');
  mkdirSync(join(cwd, 'upstream-file'));
  write('upstream-file/child');
  write('fork-file');
  write('fork-file-sibling');
  write('old-name', 'fork change');
  write('shared', 'fork');
  const collie = commit('fork change');

  write('staged');
  git('add', 'staged');
  write('untracked');
  const status = git('status', '--porcelain=v2', '--branch');
  const index = readFileSync(join(cwd, '.git', 'index'));
  const refs = git('show-ref');
  const objects = git('count-objects', '-v');

  const output = run(base, collie, signal);
  assert.equal(run(base, collie, signal), output);
  assert.deepEqual(JSON.parse(output), {
    pins: { baseline: base, collie, signal },
    changes: {
      collie: [
        'fork-file',
        'fork-file-sibling',
        'old-name',
        'shared',
        'upstream-file/child',
      ],
      signal: [
        'fork-file/child',
        'new-name',
        'old-name',
        'shared',
        'upstream-file',
      ],
    },
    overlap: {
      exact: ['old-name', 'shared'],
      directoryFilePrefixes: ['fork-file', 'upstream-file'],
    },
    conflictReviewNeeded: true,
  });
  assert.deepEqual(readFileSync(join(cwd, '.git', 'index')), index);
  assert.equal(git('status', '--porcelain=v2', '--branch'), status);
  assert.equal(git('show-ref'), refs);
  assert.equal(git('count-objects', '-v'), objects);
});

void test('reports fast-forward and no-op previews', t => {
  const { base, commit, run, write } = fixture(t);
  write('only-signal');
  const signal = commit('signal update');
  const preview = JSON.parse(run(base, base, signal));
  assert.deepEqual(preview.changes, { collie: [], signal: ['only-signal'] });
  assert.equal(preview.conflictReviewNeeded, false);
  assert.deepEqual(JSON.parse(run(base, base, base)).changes, {
    collie: [],
    signal: [],
  });
});

void test('rejects revisions, non-commits, missing objects and stale baselines', t => {
  const { base, commit, git, reject, write } = fixture(t);
  write('change');
  const signal = commit('signal update');
  git('tag', '-a', 'annotated', '-m', 'tag');
  reject(/full lowercase sha1 commit IDs/, 'HEAD', base, signal);
  reject(/full lowercase sha1 commit IDs/, base, base, signal.slice(0, 10));
  reject(/full lowercase sha1 commit IDs/, base, base, `${signal}^`);
  reject(/found tag/, base, base, git('rev-parse', 'annotated'));
  reject(/Could not read object/, base, base, 'f'.repeat(40));
  reject(/unique merge-base/, base, signal, signal);
});

void test('rejects unrelated or ambiguous histories', t => {
  const { base, git, reject } = fixture(t);
  const tree = git('rev-parse', 'HEAD^{tree}');
  const commitTree = (message, ...parents) =>
    git(
      'commit-tree',
      tree,
      '-m',
      message,
      ...parents.flatMap(parent => ['-p', parent])
    );
  const unrelated = commitTree('unrelated');
  reject(/no common ancestor/, base, base, unrelated);
  const left = commitTree('left', base);
  const right = commitTree('right', base);
  const collie = commitTree('first merge', left, right);
  const signal = commitTree('second merge', right, left);
  reject(/unique merge-base/, base, collie, signal);
});

void test('ignores replacement refs and rejects shallow history', t => {
  const { base, commit, cwd, git, reject, run, write } = fixture(t);
  write('signal-path');
  const signal = commit('signal update');
  const output = run(base, base, signal);
  git('replace', signal, base);
  assert.equal(run(base, base, signal), output);
  writeFileSync(join(cwd, '.git', 'shallow'), `${signal}\n`);
  reject(/Shallow history/, base, base, signal);
});

void test(
  'preserves newlines and non-UTF-8 Git path bytes',
  { skip: process.platform === 'win32' },
  t => {
    const { base, commit, cwd, git, run, write } = fixture(t);
    const path = byte =>
      Buffer.concat([Buffer.from(`${cwd}/`), Buffer.from([byte])]);
    write('line\nbreak');
    writeFileSync(path(0xfe), 'one');
    const signal = commit('signal update');
    git('switch', '-q', 'collie');
    writeFileSync(path(0xff), 'two');
    const collie = commit('fork change');
    const preview = JSON.parse(run(base, collie, signal));
    assert.deepEqual(preview.changes.collie, [{ bytesHex: 'ff' }]);
    assert.deepEqual(preview.changes.signal, [
      'line\nbreak',
      { bytesHex: 'fe' },
    ]);
    assert.equal(preview.conflictReviewNeeded, false);
  }
);
