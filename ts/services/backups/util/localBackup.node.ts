// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { renameDirectoryExclusive } from '@signalapp/clonefile';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import {
  lstat,
  open,
  type FileHandle,
  readdir,
  readFile,
  rmdir,
  stat,
  unlink,
} from 'node:fs/promises';
import { constants, createReadStream } from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createLogger } from '../../../logging/log.std.ts';
import * as Bytes from '../../../Bytes.std.ts';
import * as Errors from '../../../types/errors.std.ts';
import { Signal } from '../../../protobuf/index.std.ts';
import { DelimitedStream } from '../../../util/DelimitedStream.node.ts';
import { strictAssert } from '../../../util/assert.std.ts';
import { encodeDelimited } from '../../../util/encodeDelimited.std.ts';
import { decryptAesCtr, encryptAesCtr } from '../../../Crypto.node.ts';
import type { LocalBackupMetadataVerificationType } from '../../../types/backups.node.ts';
import {
  LOCAL_BACKUP_VERSION,
  LOCAL_BACKUP_BACKUP_ID_IV_LENGTH,
} from '../constants.std.ts';
import { getTimestampForFolder } from '../../../util/timestamp.std.ts';
import { isPathInside } from '../../../util/isPathInside.node.ts';

const log = createLogger('localBackup');

const LOCAL_BACKUP_SNAPSHOT_DIR_PREFIX = 'signal-backup-';
export const LOCAL_BACKUP_SNAPSHOT_DIR_PATTERN =
  /^signal-backup-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}$/;

export const LOCAL_BACKUP_DIR_NAME = 'SignalBackups';

export function getLocalBackupSnapshotDirectory(
  backupsBaseDir: string,
  timestamp: number
): string {
  return join(
    backupsBaseDir,
    `${LOCAL_BACKUP_SNAPSHOT_DIR_PREFIX}${getTimestampForFolder(timestamp)}`
  );
}

export function getLocalBackupFilesDirectory({
  backupsBaseDir,
}: {
  backupsBaseDir: string;
}): string {
  return join(backupsBaseDir, 'files');
}

export type CheckBackupDirectory = {
  (directory: string): Promise<void>;
  rootPath?: string;
  marker?: string;
  stagingId?: string;
};

// Open before checking so a subsequent rename cannot redirect the operation.
// Node has no portable directory-relative unlink/rename. Linux exposes the
// held directory via procfs. Elsewhere we still check the path and bind new
// file contents to an exclusively opened handle before writing any bytes.
export async function withBackupDirectory<T>(
  path: string,
  check: CheckBackupDirectory,
  run: (directory: string) => Promise<T>
): Promise<T> {
  const handle =
    process.platform === 'linux'
      ? await open(path, constants.O_DIRECTORY)
      : undefined;
  try {
    const bound = handle ? `/proc/self/fd/${handle.fd}` : path;
    const held = await stat(bound, { bigint: true });
    await check(path);
    const current = await stat(path, { bigint: true });
    if (
      !held.isDirectory() ||
      held.dev !== current.dev ||
      held.ino !== current.ino
    ) {
      throw new Error('Backup directory changed');
    }
    return await run(bound);
  } finally {
    await handle?.close();
  }
}

export function openBackupFile(
  path: string,
  check?: CheckBackupDirectory
): Promise<FileHandle>;
export function openBackupFile(
  path: string,
  check: CheckBackupDirectory,
  isCanceled: (() => boolean) | undefined
): Promise<FileHandle | undefined>;
export async function openBackupFile(
  path: string,
  check?: CheckBackupDirectory,
  isCanceled?: () => boolean
): Promise<FileHandle | undefined> {
  if (!check) {
    return open(path, 'wx', 0o600);
  }
  const parent = dirname(path);
  return withBackupDirectory(parent, check, async directory => {
    // Directory validation can yield. Check immediately before exclusive creation.
    if (isCanceled?.()) {
      return undefined;
    }
    const file = await open(join(directory, basename(path)), 'wx', 0o600);
    try {
      await check(parent);
      const [held, current] = await Promise.all([
        file.stat({ bigint: true }),
        lstat(path, { bigint: true }),
      ]);
      if (
        !current.isFile() ||
        !held.ino ||
        held.dev !== current.dev ||
        held.ino !== current.ino
      ) {
        throw new Error('Backup file changed');
      }
      return file;
    } catch (error) {
      await file.close();
      throw error;
    }
  });
}

export function isBackupMediaFile(
  name: string,
  bucket: string,
  stagingId?: string
): boolean {
  const hash = name.slice(0, 64);
  return (
    hash.startsWith(bucket) &&
    /^[a-f0-9]{64}$/.test(hash) &&
    (name === hash ||
      (stagingId != null &&
        name.slice(0, -16) === `${hash}.tmp-${stagingId}-` &&
        /^[a-f0-9]{16}$/.test(name.slice(-16))))
  );
}

export async function removeBackupFile(
  path: string,
  check: CheckBackupDirectory
): Promise<void> {
  await withBackupDirectory(dirname(path), check, async directory => {
    const file = join(directory, basename(path));
    if (!(await lstat(file)).isFile()) {
      throw new Error('Expected a regular backup file');
    }
    await unlink(file);
  });
}

// Once a marked directory has been retired, its name carries the identity
// verified before the rename. A fresh process can finish rmdir even if the
// in-directory marker has already been unlinked.
async function retiredName(directory: string, marker: string): Promise<string> {
  const entry = await lstat(directory, { bigint: true });
  if (!entry.isDirectory() || !entry.ino || !entry.birthtimeNs) {
    throw new Error('Cannot identify retiring backup directory');
  }
  return `${marker}.remove-${entry.dev}-${entry.ino}-${entry.birthtimeNs}`;
}

export async function checkRetiredDirectory(
  path: string,
  marker: string
): Promise<void> {
  if ((await retiredName(path, marker)) !== basename(path)) {
    throw new Error('Retired backup directory changed');
  }
  const entries = await readdir(path);
  if (entries.length) {
    const file = await lstat(join(path, marker));
    if (entries.length !== 1 || !file.isFile() || file.size !== 0) {
      throw new Error('Unexpected retired backup contents');
    }
  }
}

export async function finishRetiredDirectory(
  path: string,
  check: CheckBackupDirectory
): Promise<void> {
  const { marker } = check;
  strictAssert(marker, 'Missing backup marker');
  await withBackupDirectory(dirname(path), check, async parent => {
    const retired = join(parent, basename(path));
    await withBackupDirectory(
      retired,
      async () => checkRetiredDirectory(retired, marker),
      async directory => {
        await unlink(join(directory, marker)).catch(error => {
          if (error.code !== 'ENOENT') {
            throw error;
          }
        });
      }
    );
    await check(dirname(path));
    await checkRetiredDirectory(retired, marker);
    await rmdir(retired);
  });
}

export async function removeBackupDirectory(
  path: string,
  names: ReadonlyArray<string>,
  check: CheckBackupDirectory
): Promise<void> {
  const marker =
    basename(path) === LOCAL_BACKUP_DIR_NAME ? undefined : check.marker;
  // Refuse an unsupported directory identity before removing its contents.
  const retiredBase = marker ? await retiredName(path, marker) : undefined;
  for (const name of names) {
    // oxlint-disable-next-line no-await-in-loop
    await removeBackupFile(join(path, name), check);
  }
  const retired = await withBackupDirectory(
    dirname(path),
    () => check(path),
    async parent => {
      const directory = join(parent, basename(path));
      if (retiredBase && marker) {
        const entries = await readdir(directory);
        if (
          entries.length !== 1 ||
          entries[0] !== marker ||
          (await retiredName(directory, marker)) !== retiredBase
        ) {
          throw new Error('Backup directory changed before removal');
        }
        await check(path);
        renameDirectoryExclusive(directory, join(parent, retiredBase));
        return join(dirname(path), retiredBase);
      }
      await rmdir(directory);
      return undefined;
    }
  );
  if (retired) {
    await finishRetiredDirectory(retired, check);
  }
}

export async function removeBackupSnapshot(
  path: string,
  check: CheckBackupDirectory
): Promise<void> {
  await check(path);
  const files = await readdir(path, { withFileTypes: true });
  if (
    !files.every(
      file =>
        file.isFile() &&
        (file.name === check.marker ||
          ['main', 'metadata', 'files'].includes(file.name))
    )
  ) {
    throw new Error('Unexpected snapshot contents');
  }
  await removeBackupDirectory(
    path,
    files.map(file => file.name).filter(name => name !== check.marker),
    check
  );
}

async function getAllPathsInLocalBackupFilesDirectory(
  backupsBaseDir: string,
  check: CheckBackupDirectory
): Promise<Array<string>> {
  const filesDir = getLocalBackupFilesDirectory({ backupsBaseDir });
  try {
    await lstat(filesDir);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  await check(filesDir);
  const paths = new Array<string>();
  for (const bucket of await readdir(filesDir, { withFileTypes: true })) {
    if (!bucket.isDirectory() || !/^[a-f0-9]{2}$/.test(bucket.name)) {
      continue;
    }
    const path = join(filesDir, bucket.name);
    // oxlint-disable-next-line no-await-in-loop
    await check(path);
    // oxlint-disable-next-line no-await-in-loop
    for (const file of await readdir(path, { withFileTypes: true })) {
      if (
        file.isFile() &&
        isBackupMediaFile(file.name, bucket.name, check.stagingId)
      ) {
        paths.push(join(path, file.name));
      }
    }
  }
  return paths;
}

async function getSortedLocalBackupSnapshotDirs({
  backupsBaseDir,
}: {
  backupsBaseDir: string;
}): Promise<Array<string>> {
  const entries = await readdir(backupsBaseDir, { withFileTypes: true });
  const snapshotDirs = new Array<string>();

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    if (!entry.name.startsWith(LOCAL_BACKUP_SNAPSHOT_DIR_PREFIX)) {
      continue;
    }

    if (LOCAL_BACKUP_SNAPSHOT_DIR_PATTERN.test(entry.name)) {
      snapshotDirs.push(join(backupsBaseDir, entry.name));
    }
  }

  return snapshotDirs.sort().reverse();
}

export async function pruneLocalBackups({
  backupsBaseDir,
  numSnapshotsToKeep,
  checkDestination,
}: {
  backupsBaseDir: string;
  numSnapshotsToKeep: number;
  checkDestination: CheckBackupDirectory;
}): Promise<void> {
  const fnLog = log.child('pruneLocalBackups');

  await checkDestination(backupsBaseDir);
  if (checkDestination.marker) {
    for (const entry of await readdir(backupsBaseDir)) {
      if (entry.startsWith(`${checkDestination.marker}.remove-`)) {
        // oxlint-disable-next-line no-await-in-loop
        await finishRetiredDirectory(
          join(backupsBaseDir, entry),
          checkDestination
        );
      }
    }
  }
  const snapshotDirs = await getSortedLocalBackupSnapshotDirs({
    backupsBaseDir,
  });

  const snapshotDirsToKeep = snapshotDirs.slice(0, numSnapshotsToKeep);
  const snapshotDirsToDelete = snapshotDirs.slice(numSnapshotsToKeep);

  if (snapshotDirsToDelete.length > 0) {
    if (snapshotDirsToDelete.length === 1) {
      fnLog.info('pruning one snapshot');
    } else {
      fnLog.warn(`pruning ${snapshotDirsToDelete.length} snapshots`);
    }

    for (const snapshotDir of snapshotDirsToDelete) {
      strictAssert(
        isPathInside(snapshotDir, backupsBaseDir),
        'ensure snapshot dir inside backups dir'
      );
      // oxlint-disable-next-line no-await-in-loop
      await removeBackupSnapshot(snapshotDir, checkDestination);
    }
  }

  const referencedMediaNames = new Set<string>();
  for (const snapshotDir of snapshotDirsToKeep) {
    // oxlint-disable-next-line no-await-in-loop
    await checkDestination(snapshotDir);
    // oxlint-disable-next-line no-await-in-loop
    const mediaNames = await readLocalBackupFilesList(snapshotDir);
    for (const mediaName of mediaNames) {
      referencedMediaNames.add(mediaName);
    }
  }

  const allMediaPaths = await getAllPathsInLocalBackupFilesDirectory(
    backupsBaseDir,
    checkDestination
  );

  const mediaPathsToDelete = allMediaPaths.filter(
    mediaPath => !referencedMediaNames.has(basename(mediaPath))
  );

  if (mediaPathsToDelete.length > 0) {
    fnLog.info(
      `Deleting ${mediaPathsToDelete.length} files no longer referenced`
    );
    const filesDirectory = getLocalBackupFilesDirectory({ backupsBaseDir });
    for (const mediaPath of mediaPathsToDelete) {
      strictAssert(
        isPathInside(mediaPath, filesDirectory),
        'ensure mediaPath inside backup files dir'
      );
      // oxlint-disable-next-line no-await-in-loop
      await removeBackupFile(mediaPath, checkDestination);
    }
  }
}

export function getLocalBackupDirectoryForMediaName({
  backupsBaseDir,
  mediaName,
}: {
  backupsBaseDir: string;
  mediaName: string;
}): string {
  if (mediaName.length < 2) {
    throw new Error('Invalid mediaName input');
  }

  return join(
    getLocalBackupFilesDirectory({ backupsBaseDir }),
    mediaName.substring(0, 2)
  );
}

export function getLocalBackupPathForMediaName({
  backupsBaseDir,
  mediaName,
}: {
  backupsBaseDir: string;
  mediaName: string;
}): string {
  return join(
    getLocalBackupDirectoryForMediaName({ backupsBaseDir, mediaName }),
    mediaName
  );
}

/**
 * Given a target local backup import e.g. /etc/SignalBackups/signal-backup-1743119037066
 * and an attachment, return the attachment's file path within the local backup
 * e.g. /etc/SignalBackups/files/a1/[a1bcdef...]
 *
 * @param {string} snapshotDir - Timestamped local backup directory
 */
export function getAttachmentLocalBackupPathFromSnapshotDir(
  mediaName: string,
  snapshotDir: string
): string {
  return join(
    dirname(snapshotDir),
    'files',
    mediaName.substring(0, 2),
    mediaName
  );
}

function getBackupIdIvAndCounter({
  iv,
}: {
  iv: Uint8Array<ArrayBuffer>;
}): Uint8Array<ArrayBuffer> {
  return Buffer.concat([iv, Buffer.alloc(4)]);
}

export async function writeLocalBackupMetadata({
  snapshotDir,
  backupId,
  metadataKey,
  checkDestination,
}: LocalBackupMetadataVerificationType & {
  checkDestination?: CheckBackupDirectory;
}): Promise<void> {
  const iv = randomBytes(LOCAL_BACKUP_BACKUP_ID_IV_LENGTH);
  const encryptedId = encryptAesCtr(
    metadataKey,
    backupId,
    getBackupIdIvAndCounter({ iv })
  );

  const metadataSerialized = Signal.backup.local.Metadata.encode({
    backupId: {
      iv,
      encryptedId,
    },
    version: LOCAL_BACKUP_VERSION,
  });

  const metadataPath = join(snapshotDir, 'metadata');
  const file = await openBackupFile(metadataPath, checkDestination);
  try {
    await file.writeFile(metadataSerialized);
  } finally {
    await file.close();
  }
}

export async function verifyLocalBackupMetadata({
  snapshotDir,
  backupId,
  metadataKey,
}: LocalBackupMetadataVerificationType): Promise<boolean> {
  const metadataPath = join(snapshotDir, 'metadata');
  const metadataSerialized = await readFile(metadataPath);

  const metadata = Signal.backup.local.Metadata.decode(metadataSerialized);
  strictAssert(
    metadata.version === LOCAL_BACKUP_VERSION,
    'verifyLocalBackupMetadata: Local backup version must match'
  );
  strictAssert(
    metadata.backupId,
    'verifyLocalBackupMetadata: Must have backupId'
  );

  const { iv, encryptedId } = metadata.backupId;
  strictAssert(iv, 'verifyLocalBackupMetadata: Must have backupId.iv');
  strictAssert(
    encryptedId,
    'verifyLocalBackupMetadata: Must have backupId.encryptedId'
  );

  const localBackupBackupId = decryptAesCtr(
    metadataKey,
    encryptedId,
    getBackupIdIvAndCounter({ iv })
  );
  strictAssert(
    Bytes.areEqual(backupId, localBackupBackupId),
    'verifyLocalBackupMetadata: backupId must match the local backup backupId'
  );

  return true;
}

export async function writeLocalBackupFilesList({
  snapshotDir,
  mediaNames,
  checkDestination,
}: {
  checkDestination?: CheckBackupDirectory;
  snapshotDir: string;
  mediaNames: Array<string>;
}): Promise<ReadonlyArray<string>> {
  const filesListPath = join(snapshotDir, 'files');
  const file = await openBackupFile(filesListPath, checkDestination);
  const writeStream = file.createWriteStream();

  const files: Array<string> = [];

  function* generateFrames() {
    for (const mediaName of mediaNames) {
      const data = Signal.backup.local.FilesFrame.encode({
        item: {
          mediaName,
        },
      });

      yield* encodeDelimited(data);

      files.push(mediaName);
    }
  }

  const frameGenerator = Readable.from(generateFrames());

  await pipeline(frameGenerator, writeStream);
  return files;
}

export async function readLocalBackupFilesList(
  snapshotDir: string
): Promise<ReadonlyArray<string>> {
  const filesListPath = join(snapshotDir, 'files');
  const readStream = createReadStream(filesListPath);
  const delimitedStream = new DelimitedStream();

  const mediaNames = new Array<string>();
  const parseFilesWritable = new Writable({
    objectMode: true,
    write(data, _enc, callback) {
      try {
        const file = Signal.backup.local.FilesFrame.decode(data);
        if (file.item?.mediaName) {
          mediaNames.push(file.item.mediaName);
        } else {
          log.warn(
            'ParseFilesListTransform: Active file had empty mediaName, ignoring'
          );
        }
        callback(null);
      } catch (error) {
        callback(error);
      }
    },
  });

  try {
    await pipeline(readStream, delimitedStream, parseFilesWritable);
  } catch (error) {
    try {
      readStream.close();
    } catch (closeError) {
      log.error(
        'readLocalBackupFilesList: Error when closing readStream',
        Errors.toLogFormat(closeError)
      );
    }

    throw error;
  }

  readStream.close();

  return mediaNames;
}

export type ValidateLocalBackupStructureResultType =
  | { success: true; error: undefined; snapshotDir: string | undefined }
  | { success: false; error: string; snapshotDir: string | undefined };

export async function validateLocalBackupStructure(
  snapshotDir: string
): Promise<ValidateLocalBackupStructureResultType> {
  try {
    await stat(snapshotDir);
  } catch (error) {
    return {
      success: false,
      error: 'Snapshot directory does not exist',
      snapshotDir,
    };
  }

  for (const file of ['main', 'metadata', 'files']) {
    try {
      const path = join(snapshotDir, file);
      // A file can be present without being readable by this account.
      // oxlint-disable-next-line no-await-in-loop
      if (!(await stat(path)).isFile()) {
        throw new Error('Expected a regular file');
      }
      // oxlint-disable-next-line no-await-in-loop
      const handle = await open(path, 'r');
      // oxlint-disable-next-line no-await-in-loop
      await handle.close();
    } catch (error) {
      return {
        success: false,
        error: `Snapshot directory does not contain a readable ${file} file`,
        snapshotDir,
      };
    }
  }

  return { success: true, error: undefined, snapshotDir };
}
