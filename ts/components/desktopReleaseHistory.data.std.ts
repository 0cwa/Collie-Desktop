// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import type { DesktopReleaseHistoryReleaseType } from './desktopReleaseHistory.std.ts';

// Keep the bundled notes in sync with each release.
export const desktopReleaseHistory: ReadonlyArray<DesktopReleaseHistoryReleaseType> =
  [
    {
      version: '8.40.0-alpha.4',
      publishedAt: '2026-12-21',
      entries: [
        {
          topic: 'features',
          text: 'Choose a different folder for local backups.',
          pullRequest: 137,
        },
        {
          topic: 'features',
          text: 'Open location links from messages in a maps app.',
          pullRequest: 136,
        },
        {
          topic: 'features',
          text: 'Save an expanded chat photo to your computer.',
          pullRequest: 135,
        },
        {
          topic: 'packaging',
          text: 'Update controls now reflect how you installed Desktop.',
          pullRequest: 138,
        },
        {
          topic: 'features',
          text: 'Read release notes in Desktop even when offline.',
          pullRequest: 140,
        },
      ],
    },
    {
      version: '8.40.0-alpha.3',
      publishedAt: '2026-12-12',
      entries: [
        {
          topic: 'reliability',
          text: 'Improved the chat history scrollbar click area.',
          pullRequest: 127,
        },
      ],
    },
    {
      version: '8.40.0-alpha.2',
      publishedAt: '2026-12-11',
      entries: [
        {
          topic: 'packaging',
          text: 'Published signed Flatpak releases automatically.',
          pullRequest: 125,
        },
        {
          topic: 'appearance',
          text: 'Updated Collie branding throughout Desktop.',
          pullRequest: 126,
        },
      ],
    },
    {
      version: '8.40.0-alpha.1',
      publishedAt: '2026-12-10',
      entries: [
        {
          topic: 'features',
          text: 'Added bulk archive actions to the chat list.',
          pullRequest: 12,
        },
        {
          topic: 'features',
          text: 'Added Jump to date in conversations.',
          pullRequest: 24,
        },
        {
          topic: 'features',
          text: 'Added a continuous chat history scrubber.',
          pullRequest: 16,
        },
        {
          topic: 'appearance',
          text: 'Added the Pure Black appearance palette.',
          pullRequest: 4,
        },
        {
          topic: 'appearance',
          text: 'Added system accent chat color.',
          pullRequest: 11,
        },
        {
          topic: 'privacy',
          text: 'Added reversible local filters for chat timelines.',
          pullRequest: 8,
        },
        {
          topic: 'features',
          text: 'Added private starred messages.',
          pullRequest: 35,
        },
        {
          topic: 'reliability',
          text: 'Redacted challenge data from diagnostic logs.',
          pullRequest: 15,
        },
        {
          topic: 'privacy',
          text: 'Added verified sending-device details to message information.',
          pullRequest: 72,
        },
      ],
    },
  ];
