// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { DataReader } from '../sql/Client.dom.ts';
import type { CurrentChatFolder } from '../types/CurrentChatFolders.std.ts';
import { strictAssert } from '../util/assert.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { pruneSmartChatFolderRules } from '../types/SmartChatFolders.std.ts';

let chatFolders: ReadonlyArray<CurrentChatFolder>;

export async function loadChatFolders(): Promise<void> {
  chatFolders = await DataReader.getCurrentChatFolders();
  await pruneDeletedChatFolderRules(chatFolders);
}

export async function pruneDeletedChatFolderRules(
  folders: ReadonlyArray<CurrentChatFolder>
): Promise<void> {
  const preferences = itemStorage.get('collieChatFolderRules');
  if (pruneSmartChatFolderRules(preferences, folders) === preferences) {
    return;
  }
  // Re-read through the write queue so an older refetch cannot prune a rule
  // that was just saved for a newer folder.
  await itemStorage.updateChatFolderRules(async current =>
    pruneSmartChatFolderRules(current, await DataReader.getCurrentChatFolders())
  );
}

export function getChatFoldersForRedux(): ReadonlyArray<CurrentChatFolder> {
  strictAssert(chatFolders != null, 'chatFolders has not been loaded');
  return chatFolders;
}
