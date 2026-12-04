// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from 'node:crypto';
import type { ReadonlyMessageAttributesType } from '../model-types.std.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import type { AciString } from '../types/ServiceId.std.ts';
import { calculateExpirationTimestamp } from './expirationTimer.std.ts';
import { isBodyTooLong } from './longAttachment.std.ts';
import { groupInvitesRoute } from './signalRoutes.std.ts';
import { deriveGroupID, deriveGroupSecretParams } from './zkgroup.node.ts';

const Header = /^Collie directory v1 \(revision ([1-9][0-9]{0,9})\)$/u;
const InviteCode = /^[A-Za-z0-9_-]+$/u;
const InvalidTitle = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const MaxRooms = 20;
const MaxTitleLength = 80;
const MaxRevision = 9_999_999_999;

export type PublishedGroupHubRoom = Readonly<{
  title: string;
  link?: string;
  groupId?: string;
}>;

export type PublishedGroupHubDirectory = Readonly<{
  revision: number;
  rooms: ReadonlyArray<PublishedGroupHubRoom>;
}>;

export type PublishedGroupHubPublisher = Readonly<{
  aci: AciString;
  device: number;
}>;

export type PublishedGroupHubReference = Readonly<{
  messageId: string;
  revision: number;
  digest: string;
}>;

export function getPublishedGroupInviteId(link: string): string | undefined {
  const match = groupInvitesRoute.fromUrl(link);
  if (!match || groupInvitesRoute.toWebUrl(match.args).href !== link) {
    return undefined;
  }
  const { inviteCode } = match.args;
  if (!InviteCode.test(inviteCode)) {
    return undefined;
  }
  const bytes = Buffer.from(inviteCode, 'base64url');
  if (bytes.toString('base64url') !== inviteCode) {
    return undefined;
  }
  try {
    const { contents } = Proto.GroupInviteLink.decode(bytes);
    const v1 = contents?.contentsV1;
    if (
      v1?.groupMasterKey?.length !== 32 ||
      v1.inviteLinkPassword?.length !== 16
    ) {
      return undefined;
    }
    const groupId = deriveGroupID(deriveGroupSecretParams(v1.groupMasterKey));
    return Buffer.from(groupId).toString('base64');
  } catch {
    return undefined;
  }
}

export function parsePublishedGroupHubDirectory(
  body: string
): PublishedGroupHubDirectory | undefined {
  if (
    !body.startsWith('Collie directory v1 (revision ') ||
    isBodyTooLong(body)
  ) {
    return undefined;
  }
  const [header, ...paragraphs] = body.split('\n\n');
  const match = header && Header.exec(header);
  if (!match || paragraphs.length === 0 || paragraphs.length > MaxRooms) {
    return undefined;
  }
  const rooms: Array<PublishedGroupHubRoom> = [];
  const names = new Set<string>();
  const groupIds = new Set<string>();
  for (const paragraph of paragraphs) {
    const [title, link, ...extra] = paragraph.split('\n');
    if (
      !title ||
      title !== title.trim() ||
      InvalidTitle.test(title) ||
      Array.from(title).length > MaxTitleLength ||
      extra.length > 0
    ) {
      return undefined;
    }
    const name = title.normalize('NFC').toLowerCase();
    const groupId = link == null ? undefined : getPublishedGroupInviteId(link);
    if (
      names.has(name) ||
      (link != null && !groupId) ||
      (groupId && groupIds.has(groupId))
    ) {
      return undefined;
    }
    names.add(name);
    if (groupId) {
      groupIds.add(groupId);
    }
    rooms.push({ title, link, groupId });
  }
  return { revision: Number(match[1]), rooms };
}

export function formatPublishedGroupHubDirectory(
  revision: number,
  rooms: ReadonlyArray<Pick<PublishedGroupHubRoom, 'title' | 'link'>>
): string | undefined {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    revision > MaxRevision
  ) {
    return undefined;
  }
  const paragraphs = rooms.map(({ title, link }) => {
    const name = title.trim().replaceAll(/\s+/gu, ' ');
    return link ? `${name}\n${link}` : name;
  });
  const body = `Collie directory v1 (revision ${revision})\n\n${paragraphs.join('\n\n')}`;
  return parsePublishedGroupHubDirectory(body) ? body : undefined;
}

function readOriginalPublication(
  message: ReadonlyMessageAttributesType,
  publisher: PublishedGroupHubPublisher,
  conversationId: string,
  now: number,
  receivedAfter: number
):
  | Readonly<{
      directory: PublishedGroupHubDirectory;
      reference: PublishedGroupHubReference;
    }>
  | undefined {
  const expiresAt = calculateExpirationTimestamp(message);
  if (
    message.type !== 'incoming' ||
    message.conversationId !== conversationId ||
    !Number.isSafeInteger(receivedAfter) ||
    !Number.isSafeInteger(message.received_at) ||
    message.received_at <= receivedAfter ||
    message.sourceServiceId !== publisher.aci ||
    message.verifiedSourceDevice !== publisher.device ||
    !Number.isSafeInteger(publisher.device) ||
    publisher.device < 1 ||
    !message.body ||
    message.bodyAttachment != null ||
    Boolean(message.attachments?.length) ||
    Boolean(message.bodyRanges?.length) ||
    Boolean(message.preview?.length) ||
    Boolean(message.contact?.length) ||
    Boolean(message.flags) ||
    message.isViewOnce ||
    message.giftBadge != null ||
    message.payment != null ||
    message.poll != null ||
    message.quote != null ||
    message.sticker != null ||
    message.storyId != null ||
    message.storyReplyContext != null ||
    message.deletedForEveryone ||
    message.isErased ||
    message.editMessageTimestamp != null ||
    Boolean(message.editHistory?.length) ||
    (expiresAt != null && expiresAt <= now)
  ) {
    return undefined;
  }
  const directory = parsePublishedGroupHubDirectory(message.body);
  if (!directory) {
    return undefined;
  }
  return {
    directory,
    reference: {
      messageId: message.id,
      revision: directory.revision,
      digest: createHash('sha256').update(message.body).digest('hex'),
    },
  };
}

export function getNewPublishedGroupHubReference(
  message: ReadonlyMessageAttributesType,
  publisher: PublishedGroupHubPublisher,
  conversationId: string,
  previous: PublishedGroupHubReference | undefined,
  now: number,
  receivedAfter: number,
  firstLiveReceiptCounter: number | undefined
): PublishedGroupHubReference | undefined {
  if (
    firstLiveReceiptCounter === undefined ||
    !Number.isSafeInteger(firstLiveReceiptCounter) ||
    firstLiveReceiptCounter <= receivedAfter
  ) {
    return undefined;
  }
  const next = readOriginalPublication(
    message,
    publisher,
    conversationId,
    now,
    receivedAfter
  );
  if (!next || (previous && next.reference.revision <= previous.revision)) {
    return undefined;
  }
  return next.reference;
}

export function readPublishedGroupHubDirectory(
  message: ReadonlyMessageAttributesType,
  publisher: PublishedGroupHubPublisher,
  conversationId: string,
  saved: PublishedGroupHubReference,
  now: number,
  receivedAfter: number
): PublishedGroupHubDirectory | undefined {
  const source = readOriginalPublication(
    message,
    publisher,
    conversationId,
    now,
    receivedAfter
  );
  if (
    source?.reference.messageId !== saved.messageId ||
    source.reference.revision !== saved.revision ||
    source.reference.digest !== saved.digest
  ) {
    return undefined;
  }
  return source.directory;
}
