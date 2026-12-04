// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import type { PassphraseLockWindowApiType } from '../types.std.ts';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`passphrase lock window: missing #${id}`);
  }
  return element as T;
}

async function start(): Promise<void> {
  const api: PassphraseLockWindowApiType | undefined =
    window.PassphraseLockWindow;
  if (!api) {
    throw new Error('passphrase lock window: preload API missing');
  }

  const root = byId<HTMLElement>('root');
  const form = byId<HTMLFormElement>('form');
  const input = byId<HTMLInputElement>('passphrase');
  const button = byId<HTMLButtonElement>('submit');
  const status = byId<HTMLElement>('status');
  const label = byId<HTMLElement>('submit-label');

  const strings = await api.getInfo();
  document.documentElement.dataset.theme = strings.theme;
  document.title = strings.title;
  byId('title').textContent = strings.title;
  byId('prompt').textContent = strings.prompt;
  label.textContent = strings.unlock;
  input.placeholder = strings.placeholder;
  input.setAttribute('aria-label', strings.placeholder);
  root.hidden = false;
  input.focus();

  const setBusy = (busy: boolean) => {
    input.disabled = busy;
    button.disabled = busy;
    label.textContent = busy ? strings.checking : strings.unlock;
  };

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!input.value || button.disabled) {
      return;
    }

    setBusy(true);
    status.textContent = '';
    const passphrase = input.value;
    input.value = '';

    try {
      const result = await api.unlock(passphrase);
      if (result.status === 'unlocked') {
        return;
      }
      if (result.status === 'database-error') {
        status.textContent = strings.databaseError;
        label.textContent = strings.unlock;
        return;
      }
      if (result.status === 'recovery-error') {
        status.textContent = strings.recoveryError;
      } else {
        status.textContent = strings.wrong;
      }
    } catch {
      status.textContent = strings.recoveryError;
    }

    setBusy(false);
    input.focus();
  });
}

void start();
