// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  stat,
  unlink,
} from 'node:fs/promises';
import { dirname, join, relative, sep, isAbsolute } from 'node:path';
import { LOCAL_BACKUP_DIR_NAME } from './localBackup.node.ts';

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

// Compare directory identities too. A bind mount can alias the old root
// without a symlink appearing in either canonical path.
async function assertOutsideRoot(
  parent: string,
  previous: string
): Promise<void> {
  const root = await stat(previous, { bigint: true });
  for (let path = parent; ; path = dirname(path)) {
    // oxlint-disable-next-line no-await-in-loop
    const entry = await stat(path, { bigint: true });
    if (entry.dev === root.dev && entry.ino === root.ino) {
      throw new Error('Nested backup folder');
    }
    if (dirname(path) === path) {
      return;
    }
  }
}

export async function prepareBackupFolder(
  selectedParent: string,
  previous: string | undefined
): Promise<string | undefined> {
  const parent = await realpath(selectedParent);
  const target = join(parent, LOCAL_BACKUP_DIR_NAME);
  if (previous) {
    const current = await realpath(previous);
    if (relative(current, target) === '') {
      return undefined;
    }
    if (contains(current, target) || contains(target, current)) {
      throw new Error('Overlapping backup folders');
    }
    await assertOutsideRoot(parent, current);
  }

  // An earlier destination may no longer be the active one. Never put
  // a new root under its snapshots or prunable files directory.
  if (parent.split(sep).includes(LOCAL_BACKUP_DIR_NAME)) {
    throw new Error('Cannot nest backup directories');
  }

  try {
    await mkdir(target, { mode: 0o700 });
  } catch (error) {
    if (error?.code !== 'EEXIST') {
      throw error;
    }
  }

  const root = await lstat(target, { bigint: true });
  if (!root.isDirectory() || (await readdir(target)).length !== 0) {
    throw new Error('Expected an empty backup directory');
  }
  if (previous) {
    await assertOutsideRoot(target, previous);
  }
  const probe = join(target, `.write-test-${randomUUID()}`);
  const file = await open(probe, 'wx', 0o600);
  try {
    try {
      await file.writeFile('test');
    } finally {
      await file.close();
    }
  } finally {
    await unlink(probe);
  }

  const checked = await lstat(target, { bigint: true });
  if (
    !checked.isDirectory() ||
    checked.dev !== root.dev ||
    checked.ino !== root.ino ||
    (await realpath(target)) !== target ||
    (await readdir(target)).length !== 0
  ) {
    throw new Error('Backup directory changed during validation');
  }
  return target;
}
