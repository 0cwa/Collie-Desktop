// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';

import {
  classifyLinuxPkactionOutcome,
  classifyLinuxPkcheckOutcome,
  isBackupPolkitPolicyMissing,
  isPolkitPolicyMissingError,
  runLinuxCommand,
} from '../../util/os/collieLinuxOSAuth.node.ts';

describe('collieLinuxOSAuth', () => {
  it('matches known polkit policy-absence errors only for the matching action', () => {
    assert.isTrue(
      isPolkitPolicyMissingError(
        'org.signalapp.view-aep',
        'No action with action id org.signalapp.view-aep\n'
      )
    );
    assert.isTrue(
      isPolkitPolicyMissingError(
        'org.signalapp.enable-backups',
        'Error checking for authorization org.signalapp.enable-backups: GDBus.Error:org.freedesktop.PolicyKit1.Error.Failed: Action org.signalapp.enable-backups is not registered'
      )
    );
    assert.isFalse(
      isPolkitPolicyMissingError(
        'org.signalapp.view-aep',
        'No action with action id org.signalapp.enable-backups'
      )
    );
    assert.isFalse(
      isPolkitPolicyMissingError(
        'org.signalapp.view-aep',
        'Error getting authority: Error initializing authority: Could not connect'
      )
    );
  });

  it('classifies missing polkit policy as fallback-eligible only for backup prompts', () => {
    assert.isTrue(
      isBackupPolkitPolicyMissing(
        'view-aep',
        'No action with action id org.signalapp.view-aep\n'
      )
    );
    assert.isTrue(
      isBackupPolkitPolicyMissing(
        'enable-backups',
        'GDBus.Error:org.freedesktop.PolicyKit1.Error.Failed: Action org.signalapp.enable-backups is not registered'
      )
    );
    assert.isFalse(
      isBackupPolkitPolicyMissing(
        'view-aep',
        'Error getting authority: Could not connect to D-Bus\n'
      )
    );
    assert.isFalse(
      isBackupPolkitPolicyMissing(
        'link-device',
        'No action with action id org.signalapp.link-device\n'
      )
    );
    assert.isFalse(
      isBackupPolkitPolicyMissing(
        'plaintext-export',
        'No action with action id org.signalapp.plaintext-export\n'
      )
    );
  });

  it('classifies pkaction outcomes for AppImage, packaged, and unpackaged builds', () => {
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'view-aep',
        code: 0,
        stderr: '',
        isPackaged: true,
        isAppImage: true,
      }),
      'available'
    );

    // Unpackaged builds still fall back to unsupported during development.
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'link-device',
        code: 1,
        stderr: 'Error getting authority: daemon unavailable',
        isPackaged: false,
        isAppImage: false,
      }),
      'unsupported'
    );

    // AppImage falls back to unsupported only for recognized missing-policy errors on backup prompts.
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'enable-backups',
        code: 1,
        stderr: 'No action with action id org.signalapp.enable-backups\n',
        isPackaged: true,
        isAppImage: true,
      }),
      'unsupported'
    );
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'view-aep',
        code: 1,
        stderr:
          'GDBus.Error:org.freedesktop.PolicyKit1.Error.Failed: Action org.signalapp.view-aep is not registered',
        isPackaged: true,
        isAppImage: true,
      }),
      'unsupported'
    );

    // AppImage must fail closed on daemon errors even for backup prompts.
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'view-aep',
        code: 1,
        stderr:
          'Error getting authority: Error initializing authority: Could not connect',
        isPackaged: true,
        isAppImage: true,
      }),
      'error'
    );

    // AppImage must fail closed for non-backup prompts even when policy is missing.
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'link-device',
        code: 1,
        stderr: 'No action with action id org.signalapp.link-device\n',
        isPackaged: true,
        isAppImage: true,
      }),
      'error'
    );
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'plaintext-export',
        code: 1,
        stderr: 'Action org.signalapp.plaintext-export is not registered\n',
        isPackaged: true,
        isAppImage: true,
      }),
      'error'
    );

    // Non-AppImage packaged builds follow the same strict rule.
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'enable-backups',
        code: 1,
        stderr: 'No action with action id org.signalapp.enable-backups\n',
        isPackaged: true,
        isAppImage: false,
      }),
      'unsupported'
    );
    assert.strictEqual(
      classifyLinuxPkactionOutcome({
        reason: 'enable-backups',
        code: 1,
        stderr: 'Error getting authority: Could not connect to D-Bus\n',
        isPackaged: true,
        isAppImage: false,
      }),
      'error'
    );
  });

  it('classifies pkcheck outcomes: success, canceled, denied, missing policy, and unexpected error', () => {
    assert.strictEqual(
      classifyLinuxPkcheckOutcome('view-aep', 0, ''),
      'success'
    );
    assert.strictEqual(
      classifyLinuxPkcheckOutcome('view-aep', 3, ''),
      'canceled'
    );

    // Auth denial (exit code 1) must stay closed even if stderr mentions the action.
    assert.strictEqual(
      classifyLinuxPkcheckOutcome(
        'view-aep',
        1,
        'Action org.signalapp.view-aep is not registered'
      ),
      'error'
    );

    // Missing policy reported directly by pkcheck on backup prompts falls back to unsupported.
    assert.strictEqual(
      classifyLinuxPkcheckOutcome(
        'view-aep',
        127,
        'Error checking for authorization org.signalapp.view-aep: GDBus.Error:org.freedesktop.PolicyKit1.Error.Failed: Action org.signalapp.view-aep is not registered'
      ),
      'unsupported'
    );
    assert.strictEqual(
      classifyLinuxPkcheckOutcome(
        'enable-backups',
        127,
        'Error checking for authorization org.signalapp.enable-backups: GDBus.Error:org.freedesktop.PolicyKit1.Error.Failed: Action org.signalapp.enable-backups is not registered'
      ),
      'unsupported'
    );

    // Non-backup prompts stay closed on missing policy.
    assert.strictEqual(
      classifyLinuxPkcheckOutcome(
        'link-device',
        127,
        'Error checking for authorization org.signalapp.link-device: GDBus.Error:org.freedesktop.PolicyKit1.Error.Failed: Action org.signalapp.link-device is not registered'
      ),
      'error'
    );

    // Unexpected pkcheck failure stays closed.
    assert.strictEqual(
      classifyLinuxPkcheckOutcome(
        'view-aep',
        127,
        'Error getting authority: daemon unavailable'
      ),
      'error'
    );
  });

  it('captures exit code and stderr via runLinuxCommand', async () => {
    const ok = await runLinuxCommand('exit 0');
    assert.deepEqual(ok, { code: 0, stderr: '' });

    const fail = await runLinuxCommand(
      'echo "No action with action id org.signalapp.view-aep" >&2; exit 1'
    );
    assert.strictEqual(fail.code, 1);
    assert.include(
      fail.stderr,
      'No action with action id org.signalapp.view-aep'
    );
  });
});
