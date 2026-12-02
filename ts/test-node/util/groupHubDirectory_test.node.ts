// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { strictEqual } from 'node:assert';
import { formatGroupHubDirectory } from '../../util/groupHubDirectory.std.ts';

describe('groupHubDirectory', () => {
  const available = new Map([
    [
      'selected',
      {
        name: 'Selected\n group',
        enabledInviteLink: 'https://signal.group/#fixture',
      },
    ],
    ['unselected', { name: 'Private unselected group' }],
  ]);

  it('only formats a selected group and omits the invite unless selected', () => {
    strictEqual(
      formatGroupHubDirectory('General directory', available, [
        { groupId: 'selected', includeInviteLink: false },
      ]),
      'General directory\n\nSelected group'
    );
    strictEqual(
      formatGroupHubDirectory('General directory', available, [
        { groupId: 'selected', includeInviteLink: true },
      ]),
      'General directory\n\nSelected group\nhttps://signal.group/#fixture'
    );
  });

  it('rejects empty or stale selections rather than changing the preview', () => {
    strictEqual(
      formatGroupHubDirectory('General directory', available, []),
      undefined
    );
    strictEqual(
      formatGroupHubDirectory('General directory', available, [
        { groupId: 'selected', includeInviteLink: false },
        { groupId: 'unavailable', includeInviteLink: false },
      ]),
      undefined
    );
    strictEqual(
      formatGroupHubDirectory(
        'General directory',
        new Map([['selected', { name: 'Selected group' }]]),
        [{ groupId: 'selected', includeInviteLink: true }]
      ),
      undefined
    );
  });
});
