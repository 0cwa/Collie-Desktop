// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

// Checks a finger with fprintd, https://fprint.freedesktop.org/fprintd-dev/

import { on } from 'node:events';

import { SECOND } from '../util/durations/index.std.ts';
import { DBusConnection, type DBusMessageType } from '../util/dbus.node.ts';

const FPRINTD = 'net.reactivated.Fprint';
// Settings wait for this answer.
const CHECK_TIMEOUT = 3 * SECOND;
const DEVICE = 'net.reactivated.Fprint.Device';

export type FingerFailureType = 'no-match' | 'retry';

async function getDevice(connection: DBusConnection): Promise<string> {
  const [path] = await connection.call({
    destination: FPRINTD,
    path: '/net/reactivated/Fprint/Manager',
    interface: 'net.reactivated.Fprint.Manager',
    member: 'GetDefaultDevice',
  });
  return String(path);
}

/** Whether there is a reader, and this user has a finger enrolled on it. */
export async function hasEnrolledFinger(): Promise<boolean> {
  if (process.platform !== 'linux') {
    return false;
  }
  let connection: DBusConnection | undefined;
  let timeout: NodeJS.Timeout | undefined;
  try {
    connection = await DBusConnection.open('system');
    timeout = setTimeout(() => connection?.close(), CHECK_TIMEOUT);
    const [fingers] = await connection.call({
      destination: FPRINTD,
      path: await getDevice(connection),
      interface: DEVICE,
      member: 'ListEnrolledFingers',
      // An empty name is the user who asks.
      args: [''],
    });
    return Array.isArray(fingers) && fingers.length > 0;
  } catch {
    // No fprintd, no reader or no finger: fprintd answers each with an error.
    return false;
  } finally {
    clearTimeout(timeout);
    connection?.close();
  }
}

/**
 * Waits for fingers until one matches, `signal` aborts or the reader fails.
 * Reports each finger that did not match.
 */
export async function waitForFinger({
  signal,
  onReady,
  onFailure,
}: Readonly<{
  signal: AbortSignal;
  onReady: () => void;
  onFailure: (failure: FingerFailureType) => void;
}>): Promise<boolean> {
  const connection = await DBusConnection.open('system');
  // Closing the connection also makes fprintd release the reader.
  const stop = () => connection.close();
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    const path = await getDevice(connection);
    const call = async (member: string, args?: ReadonlyArray<string>) =>
      connection.call({
        destination: FPRINTD,
        path,
        interface: DEVICE,
        member,
        args,
      });

    await call('Claim', ['']);
    // Any program may send us a signal. Only trust the one that has the name.
    const owner = await connection.getNameOwner(FPRINTD);
    await connection.addMatch(
      `type='signal',sender='${FPRINTD}',path='${path}',interface='${DEVICE}'`
    );
    const messages = on(connection, 'signal', {
      close: ['close'],
    }) as AsyncIterable<[DBusMessageType]>;

    await call('VerifyStart', ['any']);
    onReady();
    for await (const [message] of messages) {
      if (
        message.sender !== owner ||
        message.path !== path ||
        message.interface !== DEVICE ||
        message.member !== 'VerifyStatus'
      ) {
        continue;
      }
      const status = String(message.body[0]);
      if (status === 'verify-match') {
        return !signal.aborted;
      }
      if (status === 'verify-no-match') {
        onFailure('no-match');
        await call('VerifyStop');
        await call('VerifyStart', ['any']);
      } else if (/^verify-(retry-scan|swipe-too-short|finger-)/.test(status)) {
        onFailure('retry');
      } else {
        // The reader was unplugged or failed.
        return false;
      }
    }
    return false;
  } finally {
    signal.removeEventListener('abort', stop);
    connection.close();
  }
}
