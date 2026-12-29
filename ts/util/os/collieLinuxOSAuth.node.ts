// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { exec } from 'node:child_process';

import { createLogger } from '../../logging/log.std.ts';

const log = createLogger('collieLinuxOSAuth');

export type LinuxOSAuthReasonType =
  | 'enable-backups'
  | 'link-device'
  | 'plaintext-export'
  | 'view-aep';

export type LinuxOSAuthResultType =
  | 'canceled'
  | 'error'
  | 'success'
  | 'unauthorized'
  | 'unsupported';

export type LinuxOSAuthCommandResult = Readonly<{
  code: number | null;
  stderr: string;
}>;

const ACTION_IDS: Readonly<Record<LinuxOSAuthReasonType, string>> = {
  'enable-backups': 'org.signalapp.enable-backups',
  'link-device': 'org.signalapp.link-device',
  'plaintext-export': 'org.signalapp.plaintext-export',
  'view-aep': 'org.signalapp.view-aep',
};

export function isBackupOSAuthReason(reason: LinuxOSAuthReasonType): boolean {
  return reason === 'enable-backups' || reason === 'view-aep';
}

export function isPolkitPolicyMissingError(
  actionId: string,
  stderr: string
): boolean {
  const normalized = stderr.toLowerCase();
  const normalizedId = actionId.toLowerCase();
  return (
    normalized.includes(`no action with action id ${normalizedId}`) ||
    normalized.includes(`action ${normalizedId} is not registered`)
  );
}

export function isBackupPolkitPolicyMissing(
  reason: LinuxOSAuthReasonType,
  stderr: string
): boolean {
  return (
    isBackupOSAuthReason(reason) &&
    isPolkitPolicyMissingError(ACTION_IDS[reason], stderr)
  );
}

export type LinuxPkactionOutcome = 'available' | 'error' | 'unsupported';

export function classifyLinuxPkactionOutcome({
  reason,
  code,
  stderr,
  isPackaged,
  isAppImage,
}: Readonly<{
  reason: LinuxOSAuthReasonType;
  code: number | null;
  stderr: string;
  isPackaged: boolean;
  isAppImage: boolean;
}>): LinuxPkactionOutcome {
  if (code === 0) {
    return 'available';
  }
  if (!isPackaged) {
    log.info(
      'isPromptOsAuthAvailable: action not registered due to non-packaged app'
    );
    return 'unsupported';
  }
  if (isBackupPolkitPolicyMissing(reason, stderr)) {
    log.warn(
      isAppImage
        ? `isPromptOsAuthAvailable: ${reason} polkit policy is not registered (AppImage); falling back`
        : `isPromptOsAuthAvailable: ${reason} polkit policy is not registered; falling back`
    );
    return 'unsupported';
  }
  return 'error';
}

export function classifyLinuxPkcheckOutcome(
  reason: LinuxOSAuthReasonType,
  code: number | null,
  stderr: string
): LinuxOSAuthResultType {
  if (code === 0) {
    return 'success';
  }
  if (code === 3) {
    // pkcheck exits with 3 when the user dismisses the dialog
    return 'canceled';
  }
  if (code !== 1 && isBackupPolkitPolicyMissing(reason, stderr)) {
    log.warn(
      `promptOSAuthLinux: ${reason} polkit policy is not registered; falling back`
    );
    return 'unsupported';
  }
  log.warn(`promptOSAuthLinux: Got code ${code} from call to pkcheck`);
  return 'error';
}

export function runLinuxCommand(
  command: string,
  options?: Readonly<{ env?: NodeJS.ProcessEnv }>
): Promise<LinuxOSAuthCommandResult> {
  return new Promise(resolve => {
    exec(command, { env: options?.env }, (error, _stdout, stderr) => {
      let code: number | null = 0;
      if (error != null) {
        code = typeof error.code === 'number' ? error.code : null;
      }
      resolve({
        code,
        stderr: typeof stderr === 'string' ? stderr : '',
      });
    });
  });
}
