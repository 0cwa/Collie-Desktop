// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { Writable } from 'node:stream';

import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import { hasLostFileAccess, readInNewSandbox } from './lostFileAccess.node.ts';

const log = createLogger('getReadableFile');

const BLOB_SIZE = 4 * 1024 * 1024;

/**
 * Returns a copy of a picked file if the app lost access to it. See
 * lostFileAccess.node.ts. If that fails, reading the returned file fails too.
 *
 * The size of a picked file is unknown without access. Pass `sizeLimit` to not
 * copy much more than that, and reject a copy that is larger.
 */
export async function getReadableFile(
  file: File,
  sizeLimit?: number
): Promise<File> {
  // Empty for files that do not come from the disk, such as a pasted image.
  const path = window.IPC.getPathForFile(file);
  if (!path || !(await hasLostFileAccess(path))) {
    return file;
  }

  // Blobs, because the browser can move those out of memory.
  const blobs: Array<Blob> = [];
  let chunks: Array<Uint8Array<ArrayBuffer>> = [];
  let chunksSize = 0;
  try {
    await readInNewSandbox(
      path,
      new Writable({
        write(chunk: Uint8Array<ArrayBuffer>, _encoding, callback) {
          chunks.push(chunk);
          chunksSize += chunk.byteLength;
          if (chunksSize >= BLOB_SIZE) {
            blobs.push(new Blob(chunks));
            chunks = [];
            chunksSize = 0;
          }
          callback();
        },
      }),
      sizeLimit == null ? undefined : sizeLimit + 1
    );
  } catch (error) {
    log.error('Failed to read:', Errors.toLogFormat(error));
    return file;
  }
  return new File([...blobs, ...chunks], file.name, { type: file.type });
}
