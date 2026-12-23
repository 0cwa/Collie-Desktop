// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import { ToastType, type AnyToast } from '../types/Toast.std.ts';

const log = createLogger('getSaveFailedToast');

export function getSaveFailedToast(error: unknown): AnyToast {
  // Closing the streams of a failed write fails too, which wraps the error.
  let cause = error;
  while (cause instanceof SuppressedError) {
    cause = cause.suppressed;
  }
  log.error('Failed to save:', Errors.toLogFormat(cause));
  // See lostFileAccess.node.ts. Only a restart helps if that failed as well.
  const isAccessLost = (cause as NodeJS.ErrnoException)?.code === 'ENOTCONN';
  return {
    toastType: isAccessLost ? ToastType.FileAccessLost : ToastType.Error,
  };
}
