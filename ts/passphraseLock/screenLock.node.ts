// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

// Asks a Linux desktop when its screen locks, see
// https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Inhibit.html

import { DBusConnection } from '../util/dbus.node.ts';
import { drop } from '../util/drop.std.ts';

const PORTAL = 'org.freedesktop.portal.Desktop';
const INHIBIT = {
  destination: PORTAL,
  path: '/org/freedesktop/portal/desktop',
  interface: 'org.freedesktop.portal.Inhibit',
};
const QUERY_END = 2;

/** `onReady` says whether changes can arrive, `onChange` reports each one. */
export async function watchScreenLock({
  onReady,
  onChange,
}: Readonly<{
  onReady: (isReady: boolean) => void;
  onChange: (isScreenLocked: boolean) => void;
}>): Promise<void> {
  const connection = await DBusConnection.open('session');
  let isScreenLocked = false;

  const createMonitor = async () => {
    await connection.call({
      ...INHIBIT,
      member: 'CreateMonitor',
      signature: 'sa{sv}',
      args: ['', [['session_handle_token', ['s', 'collie']]]],
    });
  };

  // What fails here only means that no changes arrive.
  const ignoreError = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch {
      // Nothing to do.
    }
  };

  connection.on('close', () => onReady(false));
  // A program that fakes these signals only makes Collie lock, or not use the
  // fingerprint reader.
  connection.on('signal', message => {
    if (message.member === 'NameOwnerChanged' && message.body[0] === PORTAL) {
      onReady(false);
      if (message.body[2] !== '') {
        // The portal restarted and forgot about us.
        drop(ignoreError(createMonitor()));
      }
      return;
    }
    if (
      message.interface !== INHIBIT.interface ||
      message.member !== 'StateChanged'
    ) {
      return;
    }
    const [session, entries] = message.body;
    const state = new Map(entries as Array<[string, unknown]>);
    onReady(true);
    if (state.get('session-state') === QUERY_END) {
      // The desktop waits for this before it logs out.
      drop(
        ignoreError(
          connection.call({
            ...INHIBIT,
            member: 'QueryEndResponse',
            signature: 'o',
            args: [session],
          })
        )
      );
    }
    const next = state.get('screensaver-active') === true;
    if (next !== isScreenLocked) {
      isScreenLocked = next;
      onChange(next);
    }
  });

  try {
    await connection.addMatch(
      `type='signal',interface='${INHIBIT.interface}',member='StateChanged'`
    );
    await connection.addMatch(
      `type='signal',sender='org.freedesktop.DBus',member='NameOwnerChanged',arg0='${PORTAL}'`
    );
    await createMonitor();
  } catch (error) {
    connection.close();
    throw error;
  }
}
