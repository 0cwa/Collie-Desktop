// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import {
  getGroupHubsForAci,
  getResolvedGroupHubMembers,
  isJoinedGroupV2,
  updateGroupHubSelection,
} from '../../util/groupHubs.dom.ts';
import {
  getDefaultConversation,
  getDefaultGroup,
  generateGroupId,
} from '../../test-helpers/getDefaultConversation.std.ts';

describe('groupHubs', () => {
  it('only reads a saved hub mapping for its owning ACI', () => {
    const ownerAci = generateAci();
    const hubs = {
      ownerAci,
      byGroupId: { general: ['group'] },
    };

    assert.deepEqual(getGroupHubsForAci(hubs, ownerAci), {
      general: ['group'],
    });
    assert.deepEqual(getGroupHubsForAci(hubs, generateAci()), {});
    assert.deepEqual(getGroupHubsForAci(hubs, undefined), {});
  });

  it('resolves only existing joined V2 groups and excludes self', () => {
    const ownerGroupId = generateGroupId();
    const joinedGroupId = generateGroupId();
    const leftGroupId = generateGroupId();
    const invitedGroupId = generateGroupId();
    const approvalGroupId = generateGroupId();
    const selfGroupId = generateGroupId();
    const owner = getDefaultGroup({ groupId: ownerGroupId });
    const joined = getDefaultGroup({
      id: 'local-joined',
      groupId: joinedGroupId,
    });
    const left = getDefaultGroup({ groupId: leftGroupId, left: true });
    const invited = getDefaultGroup({
      groupId: invitedGroupId,
      areWePending: true,
    });
    const waiting = getDefaultGroup({
      groupId: approvalGroupId,
      areWePendingApproval: true,
    });
    const self = getDefaultGroup({ groupId: selfGroupId, isMe: true });
    const direct = getDefaultConversation();
    const conversations = new Map(
      [owner, joined, left, invited, waiting, self, direct]
        .filter(isJoinedGroupV2)
        .map(conversation => [conversation.groupId, conversation] as const)
    );

    assert.isTrue(isJoinedGroupV2(joined));
    assert.isFalse(isJoinedGroupV2(left));
    assert.deepEqual(
      getResolvedGroupHubMembers(
        [
          joinedGroupId,
          leftGroupId,
          invitedGroupId,
          approvalGroupId,
          selfGroupId,
          direct.id,
          'missing',
          ownerGroupId,
        ],
        conversations,
        ownerGroupId
      ).map(conversation => conversation.id),
      ['local-joined']
    );
  });

  it('preserves other hubs and unresolved memberships when saving', () => {
    const ownerAci = generateAci();
    const current = {
      ownerAci,
      byGroupId: {
        general: ['joined', 'left'],
        other: ['another-group'],
      },
    };

    assert.deepEqual(
      updateGroupHubSelection(
        current,
        ownerAci,
        'general',
        ['new-selection'],
        new Set(['general', 'joined', 'new-selection'])
      ),
      {
        ownerAci,
        byGroupId: {
          general: ['left', 'new-selection'],
          other: ['another-group'],
        },
      }
    );
    assert.isUndefined(
      updateGroupHubSelection(current, undefined, 'general', [], new Set())
    );
    assert.isUndefined(
      updateGroupHubSelection(current, ownerAci, 'general', [], new Set())
    );
  });
});
