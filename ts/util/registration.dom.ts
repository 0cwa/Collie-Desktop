// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { itemStorage } from '../textsecure/Storage.dom.ts';

// A pending operation must not survive unlink and relink to the same account.
let session: symbol | undefined = Symbol('registration');

export function getRegistrationSession(): symbol | undefined {
  return isDone() ? session : undefined;
}

export function invalidateRegistrationSession(): void {
  session = undefined;
}

async function markEverDone(): Promise<void> {
  await itemStorage.put('chromiumRegistrationDoneEver', '');
}

export async function markDone(): Promise<void> {
  await markEverDone();
  session = Symbol('registration');
  await itemStorage.put('chromiumRegistrationDone', '');
}

export async function remove(): Promise<void> {
  invalidateRegistrationSession();
  await itemStorage.remove('chromiumRegistrationDone');
}

export function isDone(): boolean {
  return itemStorage.get('chromiumRegistrationDone') === '';
}

export function everDone(): boolean {
  return itemStorage.get('chromiumRegistrationDoneEver') === '' || isDone();
}
