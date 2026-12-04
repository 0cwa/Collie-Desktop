// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import type { ReadonlyMessageAttributesType } from '../../model-types.std.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { LONG_MESSAGE } from '../../types/MIME.std.ts';
import { DurationInSeconds } from '../../util/durations/index.std.ts';
import { MAX_MESSAGE_BODY_BYTE_LENGTH } from '../../util/longAttachment.std.ts';
import {
  formatPublishedGroupHubDirectory,
  getNewPublishedGroupHubReference,
  getPublishedGroupInviteId,
  parsePublishedGroupHubDirectory,
  readPublishedGroupHubDirectory,
} from '../../util/publishedGroupHubDirectory.node.ts';
import { groupInvitesRoute } from '../../util/signalRoutes.std.ts';

const generalId = 'general-conversation';
const publisher = { aci: generateAci(), device: 2 };
const now = 42_000;
const receivedAfter = now - 1;

function message(
  revision: number,
  overrides: Partial<ReadonlyMessageAttributesType> = {}
): ReadonlyMessageAttributesType {
  return {
    id: 'published-source',
    conversationId: generalId,
    sent_at: now,
    received_at: now,
    timestamp: now,
    type: 'incoming',
    sourceServiceId: publisher.aci,
    verifiedSourceDevice: publisher.device,
    body: formatPublishedGroupHubDirectory(revision, [{ title: 'Planning' }]),
    ...overrides,
  };
}

function invite(passwordSize: number): string {
  const contents = Proto.GroupInviteLink.encode({
    contents: {
      contentsV1: {
        groupMasterKey: new Uint8Array(32).fill(1),
        inviteLinkPassword: new Uint8Array(passwordSize).fill(2),
      },
    },
  });
  return groupInvitesRoute.toWebUrl({
    inviteCode: Buffer.from(contents).toString('base64url'),
  }).href;
}

describe('published Group Hub directory', () => {
  it('round-trips the reviewed ordinary body with explicit room links', () => {
    const link = invite(16);
    const body = formatPublishedGroupHubDirectory(42, [
      { title: 'Planning' },
      { title: 'Equipment\n check', link },
    ]);
    ok(body);
    const groupId = getPublishedGroupInviteId(link);
    ok(groupId);
    deepStrictEqual(parsePublishedGroupHubDirectory(body), {
      revision: 42,
      rooms: [
        { title: 'Planning', link: undefined, groupId: undefined },
        { title: 'Equipment check', link, groupId },
      ],
    });
  });

  it('rejects invalid URLs, identical room names, and repeated invite identities', () => {
    const valid = invite(16);
    strictEqual(
      getPublishedGroupInviteId(
        valid.replace('signal.group', 'not-signal.example')
      ),
      undefined
    );
    strictEqual(getPublishedGroupInviteId(invite(15)), undefined);
    strictEqual(
      formatPublishedGroupHubDirectory(1, [
        { title: 'Planning' },
        { title: 'PLANNING' },
      ]),
      undefined
    );
    strictEqual(
      formatPublishedGroupHubDirectory(1, [
        { title: 'Planning', link: valid },
        { title: 'Equipment', link: valid },
      ]),
      undefined
    );
  });

  it('uses the ordinary message byte limit for preview and receipt', () => {
    const rooms = Array.from({ length: 10 }, (_, index) => ({
      title: `${'界'.repeat(75)}${index}`,
    }));
    const inline = formatPublishedGroupHubDirectory(1, rooms.slice(0, 8));
    ok(inline);
    ok(Buffer.byteLength(inline) <= MAX_MESSAGE_BODY_BYTE_LENGTH);
    strictEqual(formatPublishedGroupHubDirectory(1, rooms), undefined);
    strictEqual(
      parsePublishedGroupHubDirectory(
        `Collie directory v1 (revision 1)\n\n${rooms.map(({ title }) => title).join('\n\n')}`
      ),
      undefined
    );
  });

  it('only advances the saved reference for a newer verified revision', () => {
    const first = getNewPublishedGroupHubReference(
      message(2),
      publisher,
      generalId,
      undefined,
      now,
      receivedAfter,
      now
    );
    ok(first);
    for (const revision of [1, 2]) {
      strictEqual(
        getNewPublishedGroupHubReference(
          message(revision),
          publisher,
          generalId,
          first,
          now,
          receivedAfter,
          now
        ),
        undefined
      );
    }
    const next = getNewPublishedGroupHubReference(
      message(3),
      publisher,
      generalId,
      first,
      now,
      receivedAfter,
      now
    );
    ok(next);
    deepStrictEqual(Object.keys(next).sort(), [
      'digest',
      'messageId',
      'revision',
    ]);
    strictEqual(next.revision, 3);
  });

  it('rejects messages from another sender, conversation or unverified device', () => {
    for (const overrides of [
      { sourceServiceId: generateAci() },
      { conversationId: 'other-general' },
      { verifiedSourceDevice: undefined, sourceDevice: 2 },
      { verifiedSourceDevice: 1 },
    ]) {
      strictEqual(
        getNewPublishedGroupHubReference(
          message(1, overrides),
          publisher,
          generalId,
          undefined,
          now,
          receivedAfter,
          now
        ),
        undefined
      );
    }
  });

  it('only reads new ordinary text received after local consent', () => {
    const original = message(3);
    const reference = getNewPublishedGroupHubReference(
      original,
      publisher,
      generalId,
      undefined,
      now,
      receivedAfter,
      now
    );
    ok(reference);
    const ineligible: ReadonlyArray<Partial<ReadonlyMessageAttributesType>> = [
      { received_at: receivedAfter },
      { received_at: receivedAfter - 1 },
      { storyId: 'original-story' },
      { bodyAttachment: { contentType: LONG_MESSAGE, size: 1 } },
    ];
    for (const overrides of ineligible) {
      const source = { ...original, ...overrides };
      strictEqual(
        getNewPublishedGroupHubReference(
          source,
          publisher,
          generalId,
          undefined,
          now,
          receivedAfter,
          now
        ),
        undefined
      );
      strictEqual(
        readPublishedGroupHubDirectory(
          source,
          publisher,
          generalId,
          reference,
          now,
          receivedAfter
        ),
        undefined
      );
    }
  });

  it('rejects a resent or recovered publication without a new first live receipt', () => {
    const laterTimelinePosition = message(3, { received_at: now + 5 });
    for (const firstLiveReceiptCounter of [receivedAfter, undefined]) {
      strictEqual(
        getNewPublishedGroupHubReference(
          laterTimelinePosition,
          publisher,
          generalId,
          undefined,
          now,
          receivedAfter,
          firstLiveReceiptCounter
        ),
        undefined
      );
    }
  });

  it('keeps the original source and expiration semantics', () => {
    const original = message(1, {
      expireTimer: DurationInSeconds.fromSeconds(5),
      expirationStartTimestamp: now,
    });
    const first = getNewPublishedGroupHubReference(
      original,
      publisher,
      generalId,
      undefined,
      now,
      receivedAfter,
      now
    );
    ok(first);
    ok(
      readPublishedGroupHubDirectory(
        original,
        publisher,
        generalId,
        first,
        now + 4999,
        receivedAfter
      )
    );
    strictEqual(
      readPublishedGroupHubDirectory(
        original,
        publisher,
        generalId,
        first,
        now + 5000,
        receivedAfter
      ),
      undefined
    );
    for (const changed of [
      { ...original, deletedForEveryone: true },
      { ...original, isErased: true },
      { ...original, editMessageTimestamp: now + 1 },
      { ...original, id: 'different-message' },
      { ...original, body: original.body?.replace('Planning', 'Changed') },
    ]) {
      strictEqual(
        readPublishedGroupHubDirectory(
          changed,
          publisher,
          generalId,
          first,
          now,
          receivedAfter
        ),
        undefined
      );
    }
  });
});
