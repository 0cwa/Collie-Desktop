// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createReadStream, createWriteStream } from 'node:fs';
import { extname, join } from 'node:path';
import { mkdir, rename } from 'node:fs/promises';
import { exists } from 'fs-extra';
import { pipeline } from 'node:stream/promises';

import {
  doesAttachmentExist,
  getAbsoluteAttachmentPath as doGetAbsoluteAttachmentPath,
} from '../util/migrations.preload.ts';
import {
  type CheckBackupDirectory,
  openBackupFile,
  removeBackupFile,
  withBackupDirectory,
  getLocalBackupDirectoryForMediaName,
  getLocalBackupPathForMediaName,
} from '../services/backups/util/localBackup.node.ts';
import { ensureBackupSubdirectory } from '../services/backups/util/backupFolder.node.ts';
import { strictAssert } from '../util/assert.std.ts';
import { redactGenericText } from '../util/privacy.node.ts';
import { readAttachment } from '../util/readAttachment.dom.ts';
import { toWritableStream } from '../util/writableStream.std.ts';
import { getRandomBytes } from '../Crypto.node.ts';
import { isFileDangerous } from '../util/isFileDangerous.std.ts';
import * as Bytes from '../Bytes.std.ts';

import type { CoreAttachmentLocalBackupJobType } from '../types/AttachmentBackup.std.ts';

export class AttachmentPermanentlyMissingError extends Error {}

type RunAttachmentBackupJobDependenciesType = {
  getAbsoluteAttachmentPath: typeof doGetAbsoluteAttachmentPath;
  readAttachment: typeof readAttachment;
};

export function getJobIdForLogging(
  job: CoreAttachmentLocalBackupJobType
): string {
  return redactGenericText(job.mediaName);
}

export async function runAttachmentBackupJob(
  job: CoreAttachmentLocalBackupJobType,
  backupsBaseDir: string,
  checkDestination: CheckBackupDirectory | undefined,
  dependencies: RunAttachmentBackupJobDependenciesType = {
    getAbsoluteAttachmentPath: doGetAbsoluteAttachmentPath,
    readAttachment,
  }
): Promise<void> {
  const { isPlaintextExport, mediaName } = job;
  const { contentType, fileName, localKey, path, size } = job.data;

  if (!path) {
    throw new AttachmentPermanentlyMissingError('No path property');
  }

  const attachmentExists = await doesAttachmentExist(path);
  if (!attachmentExists) {
    throw new AttachmentPermanentlyMissingError('No file at provided path');
  }

  const localBackupFileDir = getLocalBackupDirectoryForMediaName({
    backupsBaseDir,
    mediaName,
  });

  const sourceAttachmentPath = dependencies.getAbsoluteAttachmentPath(path);
  const destinationLocalBackupFilePath = getLocalBackupPathForMediaName({
    backupsBaseDir,
    mediaName,
  });

  if (isPlaintextExport) {
    await mkdir(localBackupFileDir, { recursive: true });
    const extension = getExtension(contentType, fileName);
    const outPath = extension
      ? `${destinationLocalBackupFilePath}.${extension}`
      : destinationLocalBackupFilePath;
    const outFileStream = createWriteStream(outPath);
    await dependencies.readAttachment({
      path,
      localKey,
      size,
      sink: toWritableStream(outFileStream),
    });
  } else {
    strictAssert(checkDestination, 'Missing backup destination check');
    strictAssert(/^[a-f0-9]{64}$/.test(mediaName), 'Invalid local media name');
    await ensureBackupSubdirectory(localBackupFileDir, checkDestination);
    if (await exists(destinationLocalBackupFilePath)) {
      // File already backed up
      return;
    }

    // Keep staging on the destination volume. Its random folder ID survives
    // restart, while a fresh suffix lets a retry proceed before pruning.
    const { stagingId } = checkDestination;
    strictAssert(stagingId, 'Missing backup staging identity');
    const tempName = `${mediaName}.tmp-${stagingId}-${Bytes.toHex(getRandomBytes(8))}`;
    const tempPath = join(localBackupFileDir, tempName);
    const file = await openBackupFile(tempPath, checkDestination);
    try {
      await pipeline(
        createReadStream(sourceAttachmentPath),
        file.createWriteStream()
      );
      await withBackupDirectory(
        localBackupFileDir,
        checkDestination,
        async directory => {
          await rename(join(directory, tempName), join(directory, mediaName));
        }
      );
    } catch (error) {
      await removeBackupFile(tempPath, checkDestination);
      throw error;
    }
  }
}

/** @testexport */
export function getExtension(
  contentType: string | undefined,
  fileName: string | undefined
): string | undefined {
  if (fileName) {
    const extension = extname(fileName).replace(/^./, '');

    if (isValidExtension(extension)) {
      return extension;
    }
  }

  if (!contentType) {
    return undefined;
  }

  if (contentType.startsWith('application/x-')) {
    return normalizeExtension(contentType.replace('application/x-', ''));
  }

  if (contentType.startsWith('application/')) {
    return normalizeExtension(contentType.replace('application/', ''));
  }

  if (contentType.startsWith('audio/')) {
    return normalizeExtension(contentType.replace('audio/', ''));
  }

  if (contentType.startsWith('image/')) {
    return normalizeExtension(contentType.replace('image/', ''));
  }

  if (contentType === 'text/x-signal-plain') {
    return 'txt';
  }
  if (contentType.startsWith('text/x-')) {
    return normalizeExtension(contentType.replace('text/x-', ''));
  }

  if (contentType.startsWith('video/')) {
    return normalizeExtension(contentType.replace('video/', ''));
  }

  return undefined;
}

const VALID_EXTENSION_REGEXP = /^[A-Za-z\d](?:[\w+.-]{0,30}[A-Za-z\d])?$/;

function isValidExtension(extension: string): boolean {
  if (!VALID_EXTENSION_REGEXP.test(extension)) {
    return false;
  }
  // Same check as saving an attachment
  return !isFileDangerous(`.${extension}`);
}

function normalizeExtension(extension: string): string | undefined {
  return isValidExtension(extension) ? extension : undefined;
}
