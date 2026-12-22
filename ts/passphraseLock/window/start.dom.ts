// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import type {
  FingerprintStateType,
  PassphraseLockWindowApiType,
} from '../types.std.ts';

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
  const inputLabel = byId<HTMLLabelElement>('passphrase-label');
  const toggleVisibility = byId<HTMLButtonElement>('toggle-visibility');
  const iconShow = document.getElementById('icon-show');
  const iconHide = document.getElementById('icon-hide');
  const button = byId<HTMLButtonElement>('submit');
  const status = byId<HTMLElement>('status');
  const label = byId<HTMLElement>('submit-label');
  const recoveryActions = byId<HTMLElement>('recovery-actions');
  const retryButton = byId<HTMLButtonElement>('retry');
  const quitButton = byId<HTMLButtonElement>('quit');

  const fingerprint = byId<HTMLElement>('fingerprint');

  let newerState: FingerprintStateType | undefined;
  let showFingerprintState = (state: FingerprintStateType) => {
    newerState = state;
  };
  api.onFingerprintState(state => showFingerprintState(state));
  const strings = await api.getInfo();
  showFingerprintState = state => {
    fingerprint.textContent = state === 'off' ? '' : strings.fingerprint[state];
  };
  showFingerprintState(newerState ?? strings.fingerprintState);
  const docEl = document.documentElement;
  docEl.lang = strings.locale || 'en';
  docEl.dir = strings.direction || 'ltr';
  docEl.dataset.theme = strings.theme;
  docEl.dataset.pureBlack = strings.pureBlack ? 'true' : 'false';
  if (strings.appearancePalette.startsWith('#')) {
    docEl.style.setProperty('--appearance-seed', strings.appearancePalette);
    docEl.dataset.palette = 'custom';
  } else {
    docEl.style.removeProperty('--appearance-seed');
    docEl.dataset.palette = strings.appearancePalette || 'collie';
  }

  document.title = strings.title;
  byId('title').textContent = strings.title;
  byId('prompt').textContent = strings.prompt;
  inputLabel.textContent = strings.placeholder;
  input.placeholder = strings.placeholder;
  label.textContent = strings.unlock;
  retryButton.textContent = strings.retry;
  quitButton.textContent = strings.quit;

  let isRevealed = false;
  const syncVisibility = () => {
    input.type = isRevealed ? 'text' : 'password';
    toggleVisibility.setAttribute(
      'aria-pressed',
      isRevealed ? 'true' : 'false'
    );
    toggleVisibility.setAttribute(
      'aria-label',
      isRevealed ? strings.hide : strings.show
    );
    if (iconShow) {
      iconShow.toggleAttribute('hidden', isRevealed);
    }
    if (iconHide) {
      iconHide.toggleAttribute('hidden', !isRevealed);
    }
  };
  syncVisibility();

  toggleVisibility.addEventListener('click', () => {
    isRevealed = !isRevealed;
    syncVisibility();
    input.focus();
  });

  root.hidden = false;
  input.focus();

  const setBusy = (busy: boolean) => {
    input.disabled = busy;
    toggleVisibility.disabled = busy;
    button.disabled = busy;
    button.dataset.busy = busy ? 'true' : 'false';
    label.textContent = busy ? strings.checking : strings.unlock;
  };

  retryButton.addEventListener('click', () => {
    status.textContent = '';
    recoveryActions.hidden = true;
    input.focus();
  });

  quitButton.addEventListener('click', () => {
    void api.quit();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!input.value || button.disabled) {
      return;
    }

    setBusy(true);
    status.textContent = '';
    recoveryActions.hidden = true;
    const passphrase = input.value;
    input.value = '';
    if (isRevealed) {
      isRevealed = false;
      syncVisibility();
    }

    try {
      const result = await api.unlock(passphrase);
      if (result.status === 'unlocked') {
        return;
      }
      if (result.status === 'database-error') {
        status.textContent = strings.databaseError;
        recoveryActions.hidden = false;
      } else if (result.status === 'recovery-error') {
        status.textContent = strings.recoveryError;
        recoveryActions.hidden = false;
      } else {
        status.textContent = strings.wrong;
      }
    } catch {
      status.textContent = strings.recoveryError;
      recoveryActions.hidden = false;
    }

    setBusy(false);
    if (!recoveryActions.hidden) {
      quitButton.focus();
    } else {
      input.focus();
    }
  });
}

void start();
