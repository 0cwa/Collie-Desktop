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
import type {
  LocalBackupFolders,
  LocalBackupRoot,
} from '../../../types/LocalExport.std.ts';
import {
  LOCAL_BACKUP_DIR_NAME,
  LOCAL_BACKUP_SNAPSHOT_DIR_PATTERN,
} from './localBackup.node.ts';

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

// Keep the full-width Windows file index and Unix inode across JSON storage.
// Creation time distinguishes reused inodes on filesystems which expose it.
async function directoryIdentity(path: string): Promise<string> {
  const entry = await stat(path, { bigint: true });
  if (!entry.isDirectory() || !entry.ino) {
    throw new Error('Cannot identify backup directory');
  }
  return `${entry.dev}:${entry.ino}:${entry.birthtimeNs}`;
}

export async function identifyBackupRoot(
  path: string
): Promise<LocalBackupRoot> {
  return { path, identity: await directoryIdentity(path) };
}

export async function checkBackupRoot(root: LocalBackupRoot): Promise<void> {
  if ((await directoryIdentity(root.path)) !== root.identity) {
    throw new Error('Backup directory changed');
  }
}

// A bind mount can expose just files/ab, with neither the original root nor
// its name in the new ancestry. Remember directories, never media filenames.
export async function rememberBackupTree(
  folders: LocalBackupFolders
): Promise<Array<string>> {
  const ids = new Set<string>();
  const { current } = folders;
  if (current) {
    await checkBackupRoot(current);
    const pending = [current.path];
    while (pending.length) {
      const path = pending.pop();
      if (!path) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop
      const id = await directoryIdentity(path);
      if (ids.has(id)) {
        continue;
      }
      ids.add(id);
      // oxlint-disable-next-line no-await-in-loop
      const entries = await readdir(path, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          pending.push(join(path, entry.name));
        }
      }
    }
    await checkBackupRoot(current);
  }
  return Array.from(new Set([...folders.excluded, ...ids]));
}

// Never follow a symlink in place of files/ or a media subdirectory, or
// recreate a missing parent after the destination has been checked.
export async function ensureBackupSubdirectory(path: string): Promise<void> {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST' || !(await lstat(path)).isDirectory()) {
      throw error;
    }
  }
}

// A valid snapshot must not turn a mixed-use directory into a deletion
// target. Local media names are hexadecimal hashes in two-digit buckets.
async function checkMediaDirectory(path: string): Promise<void> {
  const buckets = await readdir(path, { withFileTypes: true });
  for (const bucket of buckets) {
    if (!bucket.isDirectory() || !/^[a-f0-9]{2}$/.test(bucket.name)) {
      throw new Error('Unexpected backup media directory');
    }
    // oxlint-disable-next-line no-await-in-loop
    const files = await readdir(join(path, bucket.name), {
      withFileTypes: true,
    });
    if (
      files.some(
        file =>
          !file.isFile() ||
          !file.name.startsWith(bucket.name) ||
          !/^[a-f0-9]{64}$/.test(file.name)
      )
    ) {
      throw new Error('Unexpected backup media file');
    }
  }
}

type VerifySnapshot = (snapshotDir: string) => Promise<void>;

// A pre-upgrade configuration has no recorded directory identity. Authenticate
// every snapshot with the existing local backup metadata check before adopting
// nonempty storage. Never infer ownership from a name or a files directory.
export async function checkBackupContents(
  path: string,
  verify: VerifySnapshot
): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true });
  if (!entries.length) {
    return;
  }
  let hasSnapshot = false;
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      throw new Error('Unexpected backup entry');
    }
    if (entry.name === 'files') {
      // oxlint-disable-next-line no-await-in-loop
      await checkMediaDirectory(join(path, entry.name));
      continue;
    }
    if (!LOCAL_BACKUP_SNAPSHOT_DIR_PATTERN.test(entry.name)) {
      throw new Error('Unexpected backup directory');
    }
    const snapshot = join(path, entry.name);
    // oxlint-disable-next-line no-await-in-loop
    const files = await readdir(snapshot, { withFileTypes: true });
    if (
      files.length !== 3 ||
      !files.every(
        file =>
          file.isFile() && ['main', 'metadata', 'files'].includes(file.name)
      )
    ) {
      throw new Error('Invalid snapshot contents');
    }
    // oxlint-disable-next-line no-await-in-loop
    await verify(snapshot);
    hasSnapshot = true;
  }
  if (!hasSnapshot) {
    throw new Error('Cannot verify backup ownership');
  }
}

export async function prepareBackupFolder(
  selectedParent: string,
  folders: LocalBackupFolders,
  verify: VerifySnapshot
): Promise<LocalBackupFolders | undefined> {
  const parent = await realpath(selectedParent);
  const target = join(parent, LOCAL_BACKUP_DIR_NAME);
  const { current } = folders;
  if (current) {
    const previous = await realpath(current.path);
    if (relative(previous, target) === '') {
      await checkBackupRoot(current);
      return undefined;
    }
    if (contains(previous, target) || contains(target, previous)) {
      throw new Error('Overlapping backup folders');
    }
  }

  const excluded = new Set(await rememberBackupTree(folders));
  if (parent.split(sep).includes(LOCAL_BACKUP_DIR_NAME)) {
    throw new Error('Cannot nest backup directories');
  }
  for (let path = parent; excluded.size; path = dirname(path)) {
    // oxlint-disable-next-line no-await-in-loop
    if (excluded.has(await directoryIdentity(path))) {
      throw new Error('Nested backup folder');
    }
    if (dirname(path) === path) {
      break;
    }
  }

  try {
    await mkdir(target, { mode: 0o700 });
  } catch (error) {
    if (error?.code !== 'EEXIST') {
      throw error;
    }
  }
  const root = await identifyBackupRoot(target);
  const resume = !current && folders.resume === root.identity;
  if (!resume && !(await lstat(target)).isDirectory()) {
    throw new Error('Expected a backup directory');
  }
  if (excluded.has(root.identity) && !resume) {
    throw new Error('Overlapping backup folders');
  }
  const mayResume = !current && (resume || !excluded.size);
  const checkContents = async () => {
    if (mayResume) {
      await checkBackupContents(target, verify);
    } else if ((await readdir(target)).length) {
      throw new Error('Expected an empty backup directory');
    }
  };
  await checkContents();
  await checkBackupRoot(root);
  const probe = join(target, `.write-test-${randomUUID()}`);
  const file = await open(probe, 'wx', 0o600);
  try {
    try {
      await file.writeFile('test');
    } finally {
      await file.close();
    }
  } finally {
    await checkBackupRoot(root);
    await unlink(probe);
  }

  await checkContents();
  if (!resume && (await realpath(target)) !== target) {
    throw new Error('Backup directory changed during validation');
  }
  await checkBackupRoot(root);
  excluded.delete(root.identity);
  return { current: root, excluded: Array.from(excluded) };
}
