// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

// Checks a finger with fprintd, https://fprint.freedesktop.org/fprintd-dev/

import { on } from 'node:events';

import { SECOND } from '../util/durations/index.std.ts';
import {
  DBusConnection,
  getNewOwner,
  ownerRule,
  type DBusMessageType,
} from '../util/dbus.node.ts';

const FPRINTD = 'net.reactivated.Fprint';
// Settings wait for this answer.
const CHECK_TIMEOUT = 3 * SECOND;
const DEVICE = 'net.reactivated.Fprint.Device';

const RETRY = new Set([
  'verify-retry-scan',
  'verify-swipe-too-short',
  'verify-too-fast',
  'verify-finger-not-centered',
  'verify-remove-and-retry',
]);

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
  try {
    connection = await DBusConnection.open(
      'system',
      AbortSignal.timeout(CHECK_TIMEOUT)
    );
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
  // Closing the connection also makes fprintd release the reader.
  const connection = await DBusConnection.open('system', signal);
  try {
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
    await connection.addMatch(ownerRule(FPRINTD));
    const messages = on(connection, 'signal', {
      close: ['close'],
    }) as AsyncIterable<[DBusMessageType]>;

    await call('VerifyStart', ['any']);
    onReady();
    for await (const [message] of messages) {
      if (getNewOwner(message, FPRINTD) !== undefined) {
        // fprintd stopped, and its scan with it.
        return false;
      }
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
      } else if (RETRY.has(status)) {
        onFailure('retry');
      } else {
        // The reader was unplugged or failed.
        return false;
      }
    }
    return false;
  } finally {
    connection.close();
  }
}
