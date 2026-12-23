// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { Writable } from 'node:stream';

import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import { hasLostFileAccess, readInNewSandbox } from './lostFileAccess.node.ts';

const log = createLogger('getReadableFile');

/**
 * Returns a copy of a picked file if the app lost access to it. See
 * lostFileAccess.node.ts. If that fails, reading the returned file fails too.
 */
export async function getReadableFile(file: File): Promise<File> {
  // Empty for files that do not come from the disk, such as a pasted image.
  const path = window.IPC.getPathForFile(file);
  if (!path || !(await hasLostFileAccess(path))) {
    return file;
  }

  // Blobs, because the browser can move those out of memory.
  const parts: Array<Blob> = [];
  try {
    await readInNewSandbox(
      path,
      new Writable({
        write(chunk: Uint8Array<ArrayBuffer>, _encoding, callback) {
          parts.push(new Blob([chunk]));
          callback();
        },
      })
    );
  } catch (error) {
    log.error('Failed to read:', Errors.toLogFormat(error));
    return file;
  }
  return new File(parts, file.name, { type: file.type });
}
