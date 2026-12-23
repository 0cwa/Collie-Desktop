// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

// A Flatpak reaches the files that the user picks through a mount that is made
// when the app starts. If the desktop's document portal restarts, that mount is
// dead for as long as the app runs. A new sandbox gets a working one, so these
// functions do the work there.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { v4 as generateUuid } from 'uuid';

const LOST_ACCESS = 'ENOTCONN';
// Tells a failed command apart from a sandbox that did not start.
const COMMAND_FAILED = 64;

class CommandFailedError extends Error {}

export async function hasLostFileAccess(path: string): Promise<boolean> {
  if (process.env.container !== 'flatpak') {
    return false;
  }
  try {
    await lstat(dirname(path));
    return false;
  } catch (error) {
    return error.code === LOST_ACCESS;
  }
}

async function runInNewSandbox(
  command: string,
  args: ReadonlyArray<string>,
  { input, output }: { input?: Readable; output?: Writable } = {}
): Promise<void> {
  const child = spawn(
    'flatpak-spawn',
    [
      '--watch-bus',
      '--clear-env',
      '--no-network',
      '--directory=/',
      'sh',
      '-c',
      `umask 077; { ${command}; } || exit ${COMMAND_FAILED}`,
      'sh',
      ...args,
    ],
    { stdio: [input ? 'pipe' : 'ignore', output ? 'pipe' : 'ignore', 'ignore'] }
  );
  const [closed, sent, received] = await Promise.allSettled([
    once(child, 'close'),
    input && child.stdin ? pipeline(input, child.stdin) : undefined,
    output && child.stdout ? pipeline(child.stdout, output) : undefined,
  ]);
  // Leave out paths, because errors are logged.
  const code = closed.status === 'fulfilled' ? closed.value[0] : undefined;
  if (code === COMMAND_FAILED) {
    throw new CommandFailedError('Command failed in a new sandbox');
  }
  if (code !== 0) {
    throw Object.assign(new Error('Could not start a new sandbox'), {
      code: LOST_ACCESS,
    });
  }
  if (sent.status === 'rejected') {
    throw sent.reason;
  }
  if (received.status === 'rejected') {
    throw received.reason;
  }
}

export async function existsInNewSandbox(path: string): Promise<boolean> {
  try {
    await runInNewSandbox('[ -e "$1" ] || [ -L "$1" ]', [path]);
    return true;
  } catch (error) {
    if (error instanceof CommandFailedError) {
      return false;
    }
    throw error;
  }
}

/** `output` has everything, up to `maxBytes`, only if this resolves. */
export async function readInNewSandbox(
  path: string,
  output: Writable,
  maxBytes?: number
): Promise<void> {
  if (maxBytes == null) {
    await runInNewSandbox('cat < "$1"', [path], { output });
  } else {
    await runInNewSandbox('head -c "$2" < "$1"', [path, String(maxBytes)], {
      output,
    });
  }
}

/**
 * Replaces `path` only once all of `data` is written, and not if `beforeReplace`
 * throws.
 */
export async function saveInNewSandbox(
  path: string,
  data: Readable,
  beforeReplace?: () => void
): Promise<void> {
  const staging = join(dirname(path), `.collie-${generateUuid()}.tmp`);
  try {
    await runInNewSandbox('cat > "$1"', [staging], { input: data });
    beforeReplace?.();
    await runInNewSandbox('mv -fT -- "$1" "$2"', [staging, path]);
  } catch (error) {
    try {
      await runInNewSandbox('rm -f -- "$1"', [staging]);
    } catch {
      // Report why saving failed instead.
    }
    throw error;
  }
}
