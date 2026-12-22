<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Passphrase lock

The passphrase wraps the key of the local database
([`keyWrap.node.ts`](../../ts/passphraseLock/keyWrap.node.ts)). Collie asks for it
at every start. It can also lock while it is running
([`runningLock.main.ts`](../../ts/passphraseLock/runningLock.main.ts)): on request, after a
time without use, or with the computer.

## What a lock protects while Collie runs

|                           | Hide Collie | Close chats    |
| ------------------------- | ----------- | -------------- |
| Someone at your computer  | Yes         | Yes            |
| Malware or a memory dump  | No          | No key to find |
| Messages and calls arrive | Yes         | No             |

- **Hide Collie** hides the main window and closes the others. The database stays open and its
  key stays in memory. Notifications show no name or text. The hidden page also blanks itself,
  in case something shows its window.
- **Close chats** restarts Collie, which then waits at the startup lock. The new process has
  never seen the key.
- Locking never ends a call. Collie hides itself, and closes after the call if set to. Quitting
  from the lock window does end it.
- Electron does not report a locked screen on Linux. Collie asks the desktop through the
  [Inhibit portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Inhibit.html)
  instead, which needs no permission in the Flatpak. Without that portal, _Lock with the
  computer_ only follows sleep.

## Fingerprint (Linux)

With _Unlock with a fingerprint_ on, an enrolled finger shows a hidden Collie again
([`fingerprint.node.ts`](../../ts/passphraseLock/fingerprint.node.ts), through fprintd).

- fprintd only answers whether a finger matched. It holds no secret, so a finger can never open
  a closed database: every start, and _Close chats_, needs the passphrase.
- Turning it on needs the passphrase. After three wrong fingers, so does unlocking.
- Collie only believes the program that owns fprintd's name on the system bus.
- It uses the reader only while its lock window has the focus and the screen is unlocked, so the
  desktop's own lock screen and `sudo` can use it. Without the portal above, Collie can't tell
  that the screen is locked and only goes by the focus.
- The Flatpak may talk to `net.reactivated.Fprint` for this. Adding or removing fingers still needs
  the system's own permission.

## Later

- **Security key:** wait for Electron to collect a key's PIN on Linux
  ([electron/electron#55426](https://github.com/electron/electron/pull/55426), open in
  December 2026). Until then WebAuthn cannot use a PIN-protected key there, and talking to keys
  ourselves would be security-critical code to maintain. When it ships: derive a secret with
  the WebAuthn PRF extension, wrap the database key with it next to the passphrase, and keep
  the passphrase as the way back in.
- **Notices while chats are closed:** CollieSocket already learns that messages are waiting
  without being able to read them. Collie Pack could pass that on through UnifiedPush, also on
  the same computer, so a closed Collie can say that something arrived.
