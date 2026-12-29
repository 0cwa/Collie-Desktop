// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { renameDirectoryExclusive } from '@signalapp/clonefile';
import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rmdir,
  stat,
  unlink,
} from 'node:fs/promises';
import { basename, dirname, join, relative, sep, isAbsolute } from 'node:path';
import { isValidUuid } from '../../../util/isValidUuid.std.ts';
import type {
  LocalBackupFolders,
  LocalBackupRoot,
} from '../../../types/LocalExport.std.ts';
import {
  type CheckBackupDirectory,
  checkRetiredDirectory,
  finishRetiredDirectory,
  isBackupMediaFile,
  openBackupFile,
  removeBackupFile,
  withBackupDirectory,
  removeBackupDirectory,
  LOCAL_BACKUP_DIR_NAME,
  LOCAL_BACKUP_SNAPSHOT_DIR_PATTERN,
} from './localBackup.node.ts';

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

// Keep the full-width Windows file index and Unix inode across JSON storage.
// Creation time distinguishes reused inodes on filesystems which expose it.
async function directoryIdentity(path: string, follow = true): Promise<string> {
  const entry = await (follow ? stat : lstat)(path, { bigint: true });
  if (!entry.isDirectory() || !entry.ino) {
    throw new Error('Cannot identify backup directory');
  }
  return `${entry.dev}:${entry.ino}:${entry.birthtimeNs}`;
}

export async function identifyBackupRoot(
  path: string
): Promise<LocalBackupRoot> {
  return {
    path,
    identity: await directoryIdentity(path),
    stagingId: randomUUID(),
  };
}

export async function checkBackupRoot(
  root: LocalBackupRoot,
  follow = true
): Promise<void> {
  if ((await directoryIdentity(root.path, follow)) !== root.identity) {
    throw new Error('Backup directory changed');
  }
}

// Remember each directory seen during this operation, including the path to a
// bucket. A child can be replaced without changing the root's identity.
export function createBackupDirectoryCheck(
  root: LocalBackupRoot,
  excluded: ReadonlyArray<string>,
  checkCurrent: () => void,
  followRoot = true
): CheckBackupDirectory {
  if (
    (root.marker != null && !isMarkerName(root.marker)) ||
    (root.stagingId != null && !isValidUuid(root.stagingId))
  ) {
    throw new Error('Invalid backup ownership');
  }
  const forbidden = new Set(excluded);
  const seen = new Map<string, string>();
  const check = async (directory: string) => {
    if (!contains(root.path, directory) || forbidden.has(root.identity)) {
      throw new Error('Unexpected backup destination');
    }
    await checkBackupRoot(root, followRoot);
    let path = root.path;
    for (const part of relative(root.path, directory).split(sep)) {
      if (!part) {
        break;
      }
      path = join(path, part);
      // oxlint-disable-next-line no-await-in-loop
      const id = await directoryIdentity(path, false);
      if (forbidden.has(id)) {
        throw new Error('Directory belongs to an earlier backup');
      }
      if (seen.has(path) && seen.get(path) !== id) {
        throw new Error('Backup directory changed');
      }
      seen.set(path, id);
      // A moved directory may have an entirely new filesystem ID. Only
      // directories we created for this selection may contain its backups.
      if (root.marker) {
        // oxlint-disable-next-line no-await-in-loop
        await checkMarker(path, root.marker);
      }
    }
    checkCurrent();
  };
  return Object.assign(check, {
    rootPath: root.path,
    marker: root.marker,
    stagingId: root.stagingId,
  });
}

function isMarkerName(name: string): boolean {
  return (
    name.startsWith('.collie-') && isValidUuid(name.slice('.collie-'.length))
  );
}

async function checkMarker(path: string, marker: string): Promise<void> {
  const entry = await lstat(join(path, marker)).catch(error => {
    if (error.code === 'ENOENT') {
      throw new Error('Unowned backup directory');
    }
    throw error;
  });
  if (!entry.isFile() || entry.size !== 0) {
    throw new Error('Invalid backup directory marker');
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
  return Array.from(ids);
}

// Never follow a symlink in place of files/ or a media subdirectory, or
// recreate a missing parent after the destination has been checked.
export async function ensureBackupSubdirectory(
  path: string,
  check: CheckBackupDirectory,
  exclusive = false
): Promise<void> {
  const { marker, rootPath } = check;
  const parentPath = dirname(path);
  await withBackupDirectory(parentPath, check, async parent => {
    const destination = join(parent, basename(path));
    if (!marker) {
      try {
        await mkdir(destination, { mode: 0o700 });
      } catch (error) {
        if (exclusive || error.code !== 'EEXIST') {
          throw error;
        }
      }
      return;
    }
    // Existing buckets are shared by concurrent attachment jobs. Check their
    // ownership even when we did not need to publish a new directory.
    if (!exclusive) {
      try {
        await lstat(destination);
        return;
      } catch (error) {
        if (error.code !== 'ENOENT') {
          throw error;
        }
      }
    }
    if (!rootPath) {
      throw new Error('Missing backup staging location');
    }
    // Stage alongside the selected root, never inside the backup format.
    // After termination a private stage without a recorded identity cannot
    // safely be reclaimed. A new process never opens an old stage.
    await withBackupDirectory(
      dirname(rootPath),
      () => check(rootPath),
      async volume => {
        const stage = join(volume, `.collie-stage-${randomUUID()}`);
        await mkdir(stage, { mode: 0o700 });
        const identity = await directoryIdentity(stage, false);
        const checkStage = async () => {
          await check(parentPath);
          if ((await directoryIdentity(stage, false)) !== identity) {
            throw new Error('Backup staging directory changed');
          }
        };
        await withBackupDirectory(stage, checkStage, async held => {
          if ((await readdir(held)).length) {
            throw new Error('Expected an empty backup stage');
          }
          const file = await open(join(held, marker), 'wx', 0o600);
          await file.close();
          await checkStage();
          const entries = await readdir(held);
          if (entries.length !== 1 || entries[0] !== marker) {
            throw new Error('Unexpected backup staging contents');
          }
          await checkMarker(held, marker);
          try {
            renameDirectoryExclusive(stage, destination);
          } catch (error) {
            // A second job may have published the same bucket first. Remove
            // only our own marker and the directory bound to this attempt.
            await checkStage();
            await checkMarker(held, marker);
            await unlink(join(held, marker));
            await checkStage();
            await rmdir(stage);
            if (exclusive || error.code !== 'EEXIST') {
              throw error;
            }
            return;
          }
          if ((await directoryIdentity(destination, false)) !== identity) {
            throw new Error('Published backup directory changed');
          }
        });
      }
    );
  });
  await check(path);
}

function readDirectory(path: string) {
  return readdir(path, { withFileTypes: true });
}

// A valid snapshot must not turn a mixed-use directory into a deletion
// target. Local media names are hexadecimal hashes in two-digit buckets.
async function checkMediaDirectory(
  path: string,
  read: typeof readDirectory,
  stagingId?: string
): Promise<void> {
  const buckets = await read(path);
  for (const bucket of buckets) {
    if (!bucket.isDirectory() || !/^[a-f0-9]{2}$/.test(bucket.name)) {
      throw new Error('Unexpected backup media directory');
    }
    // oxlint-disable-next-line no-await-in-loop
    const files = await read(join(path, bucket.name));
    if (
      files.some(
        file =>
          !file.isFile() ||
          !isBackupMediaFile(file.name, bucket.name, stagingId)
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
  verify: VerifySnapshot,
  ownership?: Pick<LocalBackupRoot, 'marker' | 'stagingId'>,
  readForDeletion?: typeof readDirectory
): Promise<void> {
  const read = async (dir: string) => {
    const allEntries = await (readForDeletion ?? readDirectory)(dir);
    const entries = [];
    for (const entry of allEntries) {
      if (
        ownership?.marker &&
        entry.name.startsWith(`${ownership.marker}.remove-`)
      ) {
        // oxlint-disable-next-line no-await-in-loop
        await checkRetiredDirectory(join(dir, entry.name), ownership.marker);
      } else {
        entries.push(entry);
      }
    }
    if (!ownership?.marker || dir === path) {
      return entries;
    }
    if (!readForDeletion) {
      await checkMarker(dir, ownership.marker);
    }
    return entries.filter(entry => entry.name !== ownership.marker);
  };
  const entries = await read(path);
  if (!entries.length) {
    return;
  }
  let hasSnapshot = false;
  let hasMedia = false;
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      throw new Error('Unexpected backup entry');
    }
    if (entry.name === 'files') {
      hasMedia = true;
      continue;
    }
    if (!LOCAL_BACKUP_SNAPSHOT_DIR_PATTERN.test(entry.name)) {
      throw new Error('Unexpected backup directory');
    }
    const snapshot = join(path, entry.name);
    // oxlint-disable-next-line no-await-in-loop
    const files = await read(snapshot);
    // An interrupted Turn off can leave an empty directory or a partial
    // snapshot. Require authenticated metadata for every remaining file.
    // Setup and legacy adoption still require all three files.
    if (readForDeletion && !files.length) {
      continue;
    }
    if (
      (!readForDeletion && files.length !== 3) ||
      !files.some(file => file.name === 'metadata') ||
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
  // An unsuccessful first export can leave just the marked media tree.
  // Never apply that exception to legacy adoption or an unmarked tree.
  if (!hasSnapshot && (!readForDeletion || (hasMedia && !ownership?.marker))) {
    throw new Error('Cannot verify backup ownership');
  }
  // Visit media last so deletion in reverse order leaves the authenticated
  // snapshots available for a retry if a bucket disappears or changes.
  if (hasMedia) {
    await checkMediaDirectory(join(path, 'files'), read, ownership?.stagingId);
  }
}

// Validate the whole tree before touching it. Only remove the entries we
// validated, children first. New or unexpected entries prevent rmdir.
export async function deleteBackupFolder(
  root: LocalBackupRoot,
  excluded: ReadonlyArray<string>,
  verify: VerifySnapshot,
  checkCurrent: () => void
): Promise<void> {
  const check = createBackupDirectoryCheck(root, excluded, checkCurrent, false);
  const directories = new Array<{
    path: string;
    names: Array<string>;
    retired: Array<string>;
  }>();
  await checkBackupContents(root.path, verify, root, async path => {
    await check(path);
    const entries = await readDirectory(path);
    const names = entries
      .filter(entry => entry.isFile() && entry.name !== root.marker)
      .map(entry => entry.name);
    // Keep proof of ownership until the last unlink in each snapshot.
    const metadata = names.indexOf('metadata');
    if (metadata !== -1) {
      names.splice(metadata, 1);
      names.push('metadata');
    }
    const retired = entries
      .filter(
        entry => root.marker && entry.name.startsWith(`${root.marker}.remove-`)
      )
      .map(entry => entry.name);
    directories.push({ path, names, retired });
    return entries;
  });

  for (const { path, names, retired } of directories.reverse()) {
    for (const name of retired) {
      // oxlint-disable-next-line no-await-in-loop
      await finishRetiredDirectory(join(path, name), check);
    }
    // oxlint-disable-next-line no-await-in-loop
    await removeBackupDirectory(path, names, check);
  }
}

export async function prepareBackupFolder(
  selectedParent: string,
  folders: LocalBackupFolders,
  verify: VerifySnapshot,
  isCanceled?: () => boolean
): Promise<LocalBackupFolders | undefined> {
  if (isCanceled?.()) {
    return undefined;
  }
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

  const excluded = new Set([
    ...folders.excluded,
    ...(folders.resumeTree ?? []),
    ...(await rememberBackupTree(folders)),
  ]);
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

  if (isCanceled?.()) {
    return undefined;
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
  let ownership = resume ? folders.resumeOwnership : undefined;
  // A fresh installation can reselect its own complete same-key backup.
  // A discovered marker is never a substitute for checking every snapshot,
  // and cannot confer ownership during a switch or over an excluded tree.
  if (!current && !excluded.size && !resume) {
    const snapshot = (await readdir(target, { withFileTypes: true })).find(
      entry =>
        entry.isDirectory() &&
        LOCAL_BACKUP_SNAPSHOT_DIR_PATTERN.test(entry.name)
    );
    if (snapshot) {
      const marker = (await readdir(join(target, snapshot.name))).find(
        isMarkerName
      );
      if (marker) {
        ownership = { marker };
      }
    }
  }
  const mayResume = !current && (resume || !excluded.size);
  const checkContents = async () => {
    if (mayResume) {
      await checkBackupContents(target, verify, ownership);
    } else if ((await readdir(target)).length) {
      throw new Error('Expected an empty backup directory');
    }
  };
  await checkContents();
  await checkBackupRoot(root);
  if (isCanceled?.()) {
    return undefined;
  }
  const probe = join(target, `.write-test-${randomUUID()}`);
  const check = () => checkBackupRoot(root);
  const file = await openBackupFile(probe, check, isCanceled);
  if (!file) {
    return undefined;
  }
  // Once created, always close and remove the probe, even after cancellation.
  try {
    try {
      if (isCanceled?.()) {
        return undefined;
      }
      await file.writeFile('test');
    } finally {
      await file.close();
    }
  } finally {
    await removeBackupFile(probe, check);
  }
  if (isCanceled?.()) {
    return undefined;
  }

  await checkContents();
  if (!resume && (await realpath(target)) !== target) {
    throw new Error('Backup directory changed during validation');
  }
  await checkBackupRoot(root);
  if (isCanceled?.()) {
    return undefined;
  }
  if (resume) {
    // Older exclusions still apply even if an earlier tree was mounted
    // inside this one when backups were turned off.
    return {
      current: { ...root, ...ownership },
      excluded: folders.excluded.filter(id => id !== root.identity),
    };
  }
  // A switch always starts with an empty folder. Never stamp existing
  // legacy backups or a previous destination to establish ownership.
  const currentRoot = excluded.size
    ? { ...root, marker: `.collie-${randomUUID()}` }
    : { ...root, ...ownership };
  return { current: currentRoot, excluded: Array.from(excluded) };
}
