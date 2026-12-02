// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { DataWriter } from '../sql/Client.preload.ts';
import { notifyStarredMessagesChanged } from './starredMessagesEvents.std.ts';

export async function setMessageStarred(
  messageId: string,
  starred: boolean
): Promise<boolean> {
  const updated = await DataWriter.setMessageStarred(messageId, starred);
  if (updated) {
    notifyStarredMessagesChanged(starred ? [] : [messageId]);
  }
  return updated;
}
