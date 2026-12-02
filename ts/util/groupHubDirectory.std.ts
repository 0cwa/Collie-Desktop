// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type DirectoryGroup = Readonly<{
  name: string;
  enabledInviteLink?: string;
}>;

export type DirectorySelection = Readonly<{
  groupId: string;
  includeInviteLink: boolean;
}>;

export function formatGroupHubDirectory(
  heading: string,
  availableGroups: ReadonlyMap<string, DirectoryGroup>,
  selection: ReadonlyArray<DirectorySelection>
): string | undefined {
  if (selection.length === 0) {
    return undefined;
  }

  const lines = [];
  for (const { groupId, includeInviteLink } of selection) {
    const group = availableGroups.get(groupId);
    if (!group || (includeInviteLink && !group.enabledInviteLink)) {
      return undefined;
    }

    const name = group.name.trim().replaceAll(/\s+/gu, ' ');
    lines.push(
      includeInviteLink ? `${name}\n${group.enabledInviteLink}` : name
    );
  }

  return `${heading}\n\n${lines.join('\n\n')}`;
}
