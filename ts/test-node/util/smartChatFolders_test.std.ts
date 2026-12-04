// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { assert } from 'chai';
import { MuteExpiration } from '@signalapp/types';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import {
  ALL_CHATS_FOLDER_REQUIRED_PARAMS,
  CHAT_FOLDER_DEFAULTS,
  ChatFolderType,
  type ChatFolderId,
} from '../../types/ChatFolder.std.ts';
import {
  CurrentChatFolders,
  type CurrentChatFolder,
} from '../../types/CurrentChatFolders.std.ts';
import {
  countChatFolderMatches,
  createChatFolderView,
  parseGroupSizeRule,
  pruneSmartChatFolderRules,
  setGroupSizeRule,
  type SmartChatFolders,
} from '../../types/SmartChatFolders.std.ts';
import type { ConversationType } from '../../state/ducks/conversations.preload.ts';
import {
  getDefaultConversation,
  getDefaultGroup,
} from '../../test-helpers/getDefaultConversation.std.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

function folder(
  id: string,
  params: Partial<CurrentChatFolder>
): CurrentChatFolder {
  return {
    ...CHAT_FOLDER_DEFAULTS,
    folderType: ChatFolderType.CUSTOM,
    id: id as ChatFolderId,
    position: 0,
    deletedAtTimestampMs: 0,
    storageID: null,
    storageUnknownFields: null,
    storageVersion: null,
    storageNeedsSync: false,
    ...params,
  };
}

function group(
  id: string,
  count: number,
  extra: Partial<ConversationType> = {}
): ConversationType {
  return getDefaultGroup({
    id,
    activeAt: 1,
    membersV2: Array.from({ length: count }, () => ({
      aci: generateAci(),
      role: Proto.Member.Role.DEFAULT,
      joinedAtVersion: 0,
    })),
    ...extra,
  });
}

describe('smart chat tabs', () => {
  const all = folder('all', {
    ...ALL_CHATS_FOLDER_REQUIRED_PARAMS,
    folderType: ChatFolderType.ALL,
    position: 2,
  });
  const small = folder('small', {
    includeAllGroupChats: true,
    includedConversationIds: ['family', 'work', 'explicit-direct'],
    excludedConversationIds: ['work'],
    showMutedChats: false,
  });
  const unread = folder('unread', {
    position: 1,
    includeAllGroupChats: true,
    includeAllIndividualChats: true,
    showOnlyUnread: true,
  });
  const folders = CurrentChatFolders.fromArray([all, small, unread]);
  const preferences: SmartChatFolders = {
    rules: {
      [small.id]: { groupSizeRule: { minMembers: null, maxMembers: 6 } },
    },
    catchAll: {
      mode: 'uncategorized',
      customName: 'Loose ends',
      hideWhenEmpty: true,
    },
  };

  it('uses the five shared chats and responds to reads and membership changes', () => {
    const bookClub = group('book', 6, {
      membersCount: 9,
      pendingMemberships: [{ serviceId: generateAci() }],
      pendingApprovalMemberships: [{ aci: generateAci() }],
      bannedMemberships: [generateAci()],
    });
    const family = group('family', 12);
    const work = group('work', 4);
    const nightShift = group('night', 4, {
      muteExpiresAt: MuteExpiration.ALWAYS,
    });
    const direct = getDefaultConversation({
      id: 'direct',
      activeAt: 1,
      unreadCount: 1,
    });
    const conversations = [bookClub, family, work, nightShift, direct];
    const view = createChatFolderView(folders, preferences, conversations);
    assert.deepEqual(
      conversations
        .filter(chat => view.match(small, chat))
        .map(chat => chat.id),
      ['book', 'family']
    );
    assert.deepEqual(
      conversations.filter(chat => view.match(all, chat)).map(chat => chat.id),
      ['work', 'night', 'direct']
    );
    assert.deepEqual(
      view.visibleFolders.map(item => item.id),
      ['small', 'unread', 'all']
    );
    assert.isTrue(view.match(unread, direct));
    assert.isFalse(view.match(unread, { ...direct, unreadCount: 0 }));
    assert.isTrue(view.match(all, { ...direct, unreadCount: 0 }));
    const promoted = group('book', 7);
    assert.isFalse(view.match(small, promoted));
    assert.isTrue(view.match(all, promoted));
    assert.isFalse(view.match(all, { ...work, isArchived: true }));
    assert.isFalse(view.match(small, { ...bookClub, isArchived: true }));

    const updated = CurrentChatFolders.fromArray([
      { ...small, includedConversationIds: ['family', 'book'] },
      all,
      unread,
    ]);
    const organized = createChatFolderView(updated, preferences, [
      promoted,
      family,
    ]);
    assert.equal(organized.uncategorizedCount, 0);
    assert.deepEqual(
      organized.visibleFolders.map(item => item.id),
      ['small', 'unread']
    );
    assert.equal(
      createChatFolderView(updated, preferences, [
        promoted,
        family,
        direct,
      ]).visibleFolders.at(-1),
      all
    );
  });

  it('matches inclusive bounds and allows explicit exceptions without full membership', () => {
    const range = setGroupSizeRule(preferences, small.id, {
      minMembers: 3,
      maxMembers: 6,
    });
    const { match } = createChatFolderView(folders, range, []);
    assert.isFalse(match(small, group('two', 2)));
    assert.isTrue(match(small, group('three', 3)));
    assert.isTrue(match(small, group('six', 6)));
    assert.isFalse(match(small, group('seven', 7)));
    const maxOnly = createChatFolderView(folders, preferences, []);
    assert.isFalse(
      maxOnly.match(
        small,
        group('unknown', 0, { membersCount: 4, membersV2: undefined })
      )
    );
    assert.isFalse(maxOnly.match(small, group('empty', 0)));
    assert.isTrue(maxOnly.match(small, group('family', 0)));
    const direct = getDefaultConversation({
      id: 'explicit-direct',
      activeAt: 1,
    });
    assert.isTrue(match(small, direct));
    assert.deepEqual(
      countChatFolderMatches(small, { minMembers: 3, maxMembers: 6 }, [
        direct,
        group('six', 6),
      ]),
      { direct: 1, groups: 1 }
    );
    assert.isTrue(
      createChatFolderView(folders, undefined, []).match(
        small,
        group('seven', 7)
      )
    );
  });

  it('validates integer bounds, supports open ranges and prunes only removed custom IDs', () => {
    assert.isNull(parseGroupSizeRule('', ''));
    assert.deepEqual(parseGroupSizeRule('7', ''), {
      minMembers: 7,
      maxMembers: null,
    });
    assert.isUndefined(parseGroupSizeRule('7', '6'));
    assert.isUndefined(parseGroupSizeRule('', '1'));
    assert.isUndefined(parseGroupSizeRule('', '2.5'));
    assert.isUndefined(parseGroupSizeRule('3e2', ''));
    assert.equal(
      pruneSmartChatFolderRules(preferences, [all, small, unread]),
      preferences
    );
    assert.deepEqual(pruneSmartChatFolderRules(preferences, [all, unread]), {
      ...preferences,
      rules: {},
    });
  });
});
