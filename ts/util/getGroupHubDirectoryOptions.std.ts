// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { SignalService as Proto } from '../protobuf/index.std.ts';
import type { DirectoryGroup } from './groupHubDirectory.std.ts';
import type { JoinedGroupV2 } from './groupHubs.dom.ts';

const { ANY, ADMINISTRATOR } = Proto.AccessControl.AccessRequired;

export function getGroupHubDirectoryOptions(
  groups: ReadonlyArray<JoinedGroupV2>
): ReadonlyMap<string, DirectoryGroup> {
  return new Map(
    groups.map(group => {
      const access = group.accessControlAddFromInviteLink;
      return [
        group.groupId,
        {
          name: group.title,
          enabledInviteLink:
            access === ANY || access === ADMINISTRATOR
              ? group.groupLink
              : undefined,
        },
      ];
    })
  );
}
