<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Passphrase lock

The passphrase wraps the key of the local database
([`keyWrap.node.ts`](../../ts/passphraseLock/keyWrap.node.ts)). Collie asks for it
at every start. It can also lock while it is running
([`runningLock.main.ts`](../../ts/passphraseLock/runningLock.main.ts)): on request, after a
time without use, or with the computer.

## What a lock protects while Collie runs

|                              | Hide Collie | Close chats    |
| ---------------------------- | ----------- | -------------- |
| Someone at your computer     | Yes         | Yes            |
| Malware or a memory dump     | No          | No key to find |
| Messages and calls arrive    | Yes         | No             |
| Unlocking without passphrase | Possible    | Not possible   |

- **Hide Collie** hides the main window and closes the others. The database stays open and its
  key stays in memory. Notifications show no name or text. The hidden page also blanks itself,
  in case something shows its window.
- **Close chats** restarts Collie, which then waits at the startup lock. The new process has
  never seen the key.
- An active call is never cut off. Collie hides itself, and closes after the call if set to.
- Electron does not report a locked screen on Linux, so only sleep locks Collie there.

## Later

- **Security key:** wait for Electron to collect a key's PIN on Linux
  ([electron/electron#55426](https://github.com/electron/electron/pull/55426), open in
  December 2026). Until then WebAuthn cannot use a PIN-protected key there, and talking to keys
  ourselves would be security-critical code to maintain. When it ships: derive a secret with
  the WebAuthn PRF extension, wrap the database key with it next to the passphrase, and keep
  the passphrase as the way back in.
- **Fingerprint:** unlocks a hidden Collie only. The reader answers yes or no and holds no
  secret that could open a closed database.
- **Notices while chats are closed:** CollieSocket already learns that messages are waiting
  without being able to read them. Collie Pack could pass that on through UnifiedPush, also on
  the same computer, so a closed Collie can say that something arrived.
