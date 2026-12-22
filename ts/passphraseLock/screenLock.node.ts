// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

// Asks a Linux desktop when its screen locks, see
// https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Inhibit.html

import { DBusConnection, getNewOwner, ownerRule } from '../util/dbus.node.ts';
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

  let owner = '';
  const createMonitor = async () => {
    // Any call starts the portal, and only then does it have an owner.
    await connection.call({
      ...INHIBIT,
      interface: 'org.freedesktop.DBus.Properties',
      member: 'Get',
      args: [INHIBIT.interface, 'version'],
    });
    owner = await connection.getNameOwner(PORTAL);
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
  connection.on('signal', message => {
    const newOwner = getNewOwner(message, PORTAL);
    if (newOwner !== undefined && newOwner !== owner) {
      // The portal stopped or restarted, and forgot about us.
      owner = newOwner;
      onReady(false);
      if (isScreenLocked) {
        isScreenLocked = false;
        onChange(false);
      }
      if (newOwner !== '') {
        drop(ignoreError(createMonitor()));
      }
      return;
    }
    const [session, entries] = message.body;
    if (
      // Any program can send this signal. Only believe the portal.
      message.sender !== owner ||
      message.interface !== INHIBIT.interface ||
      message.member !== 'StateChanged' ||
      !Array.isArray(entries)
    ) {
      return;
    }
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
      `type='signal',sender='${PORTAL}',interface='${INHIBIT.interface}',member='StateChanged'`
    );
    await connection.addMatch(ownerRule(PORTAL));
    await createMonitor();
  } catch (error) {
    connection.close();
    throw error;
  }
}
