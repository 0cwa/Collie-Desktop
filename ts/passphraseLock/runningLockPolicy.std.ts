// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

export const RUNNING_LOCK_CONFIG_KEY = 'passphraseLockWhileRunning';

export const IDLE_MINUTES = [0, 1, 5, 15, 30, 60] as const;

export type RunningLockSettingsType = Readonly<{
  // `cover` hides the app, which keeps receiving messages and calls.
  // `close` restarts it, so the database is closed and its key is gone.
  mode: 'cover' | 'close';
  // Lock after this long without input. 0 means never.
  idleMinutes: (typeof IDLE_MINUTES)[number];
  // Lock when the computer sleeps or its screen locks.
  withComputer: boolean;
  // Let an enrolled finger show a hidden Collie again.
  fingerprint: boolean;
}>;

export const DEFAULT_RUNNING_LOCK_SETTINGS: RunningLockSettingsType = {
  mode: 'cover',
  idleMinutes: 0,
  withComputer: false,
  fingerprint: false,
};

export type LockTriggerType = 'user' | 'idle' | 'computer' | 'call-ended';

export type LockActionType = 'none' | 'cover' | 'close';

export function parseRunningLockSettings(
  value: unknown
): RunningLockSettingsType | undefined {
  if (typeof value !== 'object' || value == null) {
    return undefined;
  }
  const { mode, idleMinutes, withComputer, fingerprint } = value as Record<
    string,
    unknown
  >;
  const minutes = IDLE_MINUTES.find(option => option === idleMinutes);
  if (
    (mode !== 'cover' && mode !== 'close') ||
    minutes === undefined ||
    typeof withComputer !== 'boolean'
  ) {
    return undefined;
  }
  return {
    mode,
    idleMinutes: minutes,
    withComputer,
    // Settings saved by earlier versions don't have it.
    fingerprint: fingerprint === true,
  };
}

export function decideLock({
  settings,
  trigger,
  isLocked,
  isCallActive,
}: Readonly<{
  settings: RunningLockSettingsType;
  trigger: LockTriggerType;
  isLocked: boolean;
  isCallActive: boolean;
}>): LockActionType {
  if (trigger === 'computer' && !settings.withComputer) {
    return 'none';
  }
  if (isCallActive) {
    // People talk without touching the app, and closing it would hang up. Any
    // other lock covers the call; `close` follows when the call ends.
    return trigger === 'idle' || isLocked ? 'none' : 'cover';
  }
  if (settings.mode === 'close') {
    return 'close';
  }
  return isLocked ? 'none' : 'cover';
}
