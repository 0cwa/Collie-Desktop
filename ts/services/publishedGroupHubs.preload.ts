// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReadonlyMessageAttributesType } from '../model-types.std.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import { DataReader } from '../sql/Client.dom.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import type { AciString } from '../types/ServiceId.std.ts';
import type { StorageAccessType } from '../types/StorageKeys.std.ts';
import { calculateExpirationTimestamp } from '../util/expirationTimer.std.ts';
import { getGroupHubDirectoryOptions } from '../util/getGroupHubDirectoryOptions.std.ts';
import type { DirectorySelection } from '../util/groupHubDirectory.std.ts';
import { isJoinedGroupV2 } from '../util/groupHubs.dom.ts';
import {
  flushMessageCounter,
  incrementMessageCounter,
} from '../util/incrementMessageCounter.dom.ts';
import { isAciString } from '../util/isAciString.std.ts';
import { isConversationAccepted } from '../util/isConversationAccepted.dom.ts';
import {
  formatPublishedGroupHubDirectory,
  getNewPublishedGroupHubReference,
  readPublishedGroupHubDirectory,
  type PublishedGroupHubDirectory,
  type PublishedGroupHubPublisher,
} from '../util/publishedGroupHubDirectory.node.ts';
import { isDone as isRegistrationDone } from '../util/registration.dom.ts';
import { isGroupV2 } from '../util/whatTypeOfConversation.dom.ts';

type Settings = StorageAccessType['publishedGroupHubs'];
export type PublishedGroupHubFollow = Settings['following'][string];
export type PublishedGroupHubOrganizer = Readonly<{
  sourceMessageId: string;
  publisher: PublishedGroupHubPublisher;
}>;
export type PublishedGroupHubPreview = Readonly<{
  revision: number;
  body: string;
}>;
export type PublishedGroupHubSource = Readonly<{
  ownerAci: AciString;
  conversationId: string;
  messageId: string;
}>;

export function getPublishedGroupHubSettings(
  value: Settings | undefined,
  ownerAci: AciString
): Settings {
  return value?.ownerAci === ownerAci
    ? value
    : { ownerAci, following: {}, lastPublishedRevision: {} };
}

export function canUsePublishedGroupHub(
  ownerAci: AciString,
  general: ConversationModel
): boolean {
  return (
    isRegistrationDone() &&
    ownerAci === itemStorage.user.getAci() &&
    window.ConversationController.get(general.id) === general &&
    isGroupV2(general.attributes) &&
    general.hasMember(ownerAci) &&
    !general.get('left') &&
    !general.get('terminated') &&
    !general.get('removalStage') &&
    !general.isBlocked() &&
    isConversationAccepted(general.attributes)
  );
}

export function getPublishedGroupHubPreview(
  ownerAci: AciString,
  general: ConversationModel,
  selection: ReadonlyArray<DirectorySelection>,
  revision: number = Math.max(
    Math.floor(Date.now() / 1000),
    (getPublishedGroupHubSettings(
      itemStorage.get('publishedGroupHubs'),
      ownerAci
    ).lastPublishedRevision[general.id] ?? 0) + 1
  ),
  lockedRevision = false
): PublishedGroupHubPreview | undefined {
  const previous =
    getPublishedGroupHubSettings(
      itemStorage.get('publishedGroupHubs'),
      ownerAci
    ).lastPublishedRevision[general.id] ?? 0;
  if (
    !canUsePublishedGroupHub(ownerAci, general) ||
    !general.isAdmin(ownerAci) ||
    (lockedRevision ? revision !== previous : revision <= previous)
  ) {
    return undefined;
  }
  const rooms = [];
  for (const { groupId, includeInviteLink } of selection) {
    const model = window.ConversationController.get(groupId);
    const room = model?.format();
    if (
      groupId === general.get('groupId') ||
      !model ||
      !room ||
      !isJoinedGroupV2(room) ||
      room.groupId !== groupId ||
      !canUsePublishedGroupHub(ownerAci, model)
    ) {
      return undefined;
    }
    const link = getGroupHubDirectoryOptions([room]).get(
      groupId
    )?.enabledInviteLink;
    if (includeInviteLink && (!link || !model.isAdmin(ownerAci))) {
      return undefined;
    }
    rooms.push({
      title: room.title,
      link: includeInviteLink ? link : undefined,
    });
  }
  const body = formatPublishedGroupHubDirectory(revision, rooms);
  return body ? { body, revision } : undefined;
}

export async function reservePublishedGroupHubRevision(
  ownerAci: AciString,
  general: ConversationModel,
  revision: number
): Promise<boolean> {
  return itemStorage.updatePublishedGroupHubs(current => {
    const settings = getPublishedGroupHubSettings(current, ownerAci);
    if (
      !canUsePublishedGroupHub(ownerAci, general) ||
      !general.isAdmin(ownerAci) ||
      revision <= (settings.lastPublishedRevision[general.id] ?? 0)
    ) {
      return undefined;
    }
    return {
      ...settings,
      lastPublishedRevision: {
        ...settings.lastPublishedRevision,
        [general.id]: revision,
      },
    };
  });
}

function isCurrentOrganizer(
  ownerAci: AciString,
  general: ConversationModel,
  publisherAci: AciString
): boolean {
  return (
    ownerAci !== publisherAci &&
    canUsePublishedGroupHub(ownerAci, general) &&
    general.isAdmin(publisherAci) &&
    !window.ConversationController.get(publisherAci)?.isBlocked()
  );
}

function getPublisher(
  message: ReadonlyMessageAttributesType,
  ownerAci: AciString,
  general: ConversationModel
): PublishedGroupHubPublisher | undefined {
  const {
    sourceServiceId,
    verifiedSourceDevice,
    deletedForEveryone,
    isErased,
  } = message;
  const expiresAt = calculateExpirationTimestamp(message);
  if (
    message.type !== 'incoming' ||
    message.conversationId !== general.id ||
    deletedForEveryone ||
    isErased ||
    (expiresAt != null && expiresAt <= Date.now()) ||
    verifiedSourceDevice == null ||
    !Number.isSafeInteger(verifiedSourceDevice) ||
    verifiedSourceDevice < 1 ||
    !isAciString(sourceServiceId) ||
    !isCurrentOrganizer(ownerAci, general, sourceServiceId)
  ) {
    return undefined;
  }
  return { aci: sourceServiceId, device: verifiedSourceDevice };
}

export async function listPublishedGroupHubOrganizers(
  ownerAci: AciString,
  general: ConversationModel
): Promise<ReadonlyArray<PublishedGroupHubOrganizer>> {
  if (!canUsePublishedGroupHub(ownerAci, general)) {
    return [];
  }
  const messages = await DataReader.getOlderMessagesByConversation({
    conversationId: general.id,
    storyId: undefined,
    includeStoryReplies: false,
    limit: 100,
  });
  const result = new Map<string, PublishedGroupHubOrganizer>();
  for (const message of messages) {
    const publisher = getPublisher(message, ownerAci, general);
    if (!publisher) {
      continue;
    }
    const key = `${publisher.aci}:${publisher.device}`;
    result.set(key, { publisher, sourceMessageId: message.id });
  }
  return Array.from(result.values());
}

export async function followPublishedGroupHub(
  ownerAci: AciString,
  general: ConversationModel,
  selection: PublishedGroupHubOrganizer
): Promise<boolean> {
  if (!canUsePublishedGroupHub(ownerAci, general)) {
    return false;
  }
  // The receiving job can finish long after the envelope was received.
  const receivedAfter = incrementMessageCounter();
  flushMessageCounter();
  const message = await DataReader.getMessageById(selection.sourceMessageId);
  return itemStorage.updatePublishedGroupHubs(current => {
    const publisher = message && getPublisher(message, ownerAci, general);
    if (
      !publisher ||
      publisher.aci !== selection.publisher.aci ||
      publisher.device !== selection.publisher.device
    ) {
      return undefined;
    }
    const settings = getPublishedGroupHubSettings(current, ownerAci);
    const previous = settings.following[general.id];
    const samePublisher =
      previous?.publisherAci === publisher.aci &&
      previous.publisherDevice === publisher.device;
    return {
      ...settings,
      following: {
        ...settings.following,
        [general.id]: samePublisher
          ? previous
          : {
              publisherAci: publisher.aci,
              publisherDevice: publisher.device,
              receivedAfter,
            },
      },
    };
  });
}

export async function stopFollowingPublishedGroupHub(
  ownerAci: AciString,
  conversationId: string
): Promise<void> {
  await itemStorage.updatePublishedGroupHubs(current => {
    if (
      !isRegistrationDone() ||
      ownerAci !== itemStorage.user.getAci() ||
      current?.ownerAci !== ownerAci ||
      !current.following[conversationId]
    ) {
      return undefined;
    }
    const following = { ...current.following };
    delete following[conversationId];
    return { ...current, following };
  });
}

export async function recordPublishedGroupHubResendRequest(
  senderAci: AciString,
  senderDevice: number,
  sentAt: number
): Promise<void> {
  const ownerAci = itemStorage.user.getAci();
  if (
    !ownerAci ||
    !Number.isSafeInteger(senderDevice) ||
    senderDevice < 1 ||
    !Number.isSafeInteger(sentAt)
  ) {
    return;
  }

  // The timeline placeholder can expire or lack a matching Group ID on resend.
  // Match exact timestamps so clock skew cannot exclude a fresh publication.
  await itemStorage.updatePublishedGroupHubs(current => {
    if (!isRegistrationDone() || itemStorage.user.getAci() !== ownerAci) {
      return undefined;
    }
    const settings = getPublishedGroupHubSettings(current, ownerAci);
    const requestedResends = settings.requestedResends ?? {};
    const key = `${senderAci}:${senderDevice}`;
    const previous = requestedResends[key] ?? [];
    if (previous.includes(sentAt)) {
      return undefined;
    }
    return {
      ...settings,
      requestedResends: { ...requestedResends, [key]: [...previous, sentAt] },
    };
  });
}

export async function receivePublishedGroupHubDirectory(
  message: ReadonlyMessageAttributesType,
  general: ConversationModel,
  firstLiveReceiptCounter: number
): Promise<void> {
  // The message receiver only supplies a first receipt for live delivery.
  // Replaying the local cache or importing a backup can't arm a directory.
  if (!message.body?.startsWith('Collie directory v1 (revision ')) {
    return;
  }
  const ownerAci = itemStorage.user.getAci();
  if (!ownerAci) {
    return;
  }
  await itemStorage.updatePublishedGroupHubs(settings => {
    const current = settings?.following[general.id];
    if (!settings || settings.ownerAci !== ownerAci || !current) {
      return undefined;
    }
    const publisher = getPublisher(message, ownerAci, general);
    if (
      !publisher ||
      publisher.aci !== current.publisherAci ||
      publisher.device !== current.publisherDevice
    ) {
      return undefined;
    }
    const resends =
      settings.requestedResends?.[`${publisher.aci}:${publisher.device}`];
    if (resends?.includes(message.sent_at)) {
      return undefined;
    }
    const reference = getNewPublishedGroupHubReference(
      message,
      publisher,
      general.id,
      current.reference,
      Date.now(),
      current.receivedAfter,
      firstLiveReceiptCounter
    );
    if (!reference) {
      return undefined;
    }
    return {
      ...settings,
      following: {
        ...settings.following,
        [general.id]: { ...current, reference },
      },
    };
  });
}

export async function loadPublishedGroupHubDirectory(
  ownerAci: AciString,
  general: ConversationModel,
  follow: PublishedGroupHubFollow
): Promise<
  | Readonly<{ directory: PublishedGroupHubDirectory; expiresAt?: number }>
  | undefined
> {
  const { reference, publisherAci, publisherDevice, receivedAfter } = follow;
  if (!reference || !isCurrentOrganizer(ownerAci, general, publisherAci)) {
    return undefined;
  }
  const message = await DataReader.getMessageById(reference.messageId);
  const current = itemStorage.get('publishedGroupHubs');
  if (
    !message ||
    current?.ownerAci !== ownerAci ||
    current.following[general.id]?.publisherAci !== publisherAci ||
    current.following[general.id]?.publisherDevice !== publisherDevice ||
    current.following[general.id]?.receivedAfter !== receivedAfter ||
    current.following[general.id]?.reference?.messageId !==
      reference.messageId ||
    !isCurrentOrganizer(ownerAci, general, publisherAci)
  ) {
    return undefined;
  }
  const actual = window.MessageCache.getById(message.id)?.attributes ?? message;
  const directory = readPublishedGroupHubDirectory(
    actual,
    { aci: publisherAci, device: publisherDevice },
    general.id,
    reference,
    Date.now(),
    receivedAfter
  );
  if (!directory) {
    return undefined;
  }
  return { directory, expiresAt: calculateExpirationTimestamp(actual) };
}

export async function canUsePublishedGroupHubInvite(
  source: PublishedGroupHubSource,
  groupId: string
): Promise<boolean> {
  const { ownerAci, conversationId, messageId } = source;
  const settings = itemStorage.get('publishedGroupHubs');
  const follow = settings?.following[conversationId];
  const general = window.ConversationController.get(conversationId);
  if (
    settings?.ownerAci !== ownerAci ||
    !general ||
    follow?.reference?.messageId !== messageId
  ) {
    return false;
  }
  const result = await loadPublishedGroupHubDirectory(
    ownerAci,
    general,
    follow
  );
  return result?.directory.rooms.some(row => row.groupId === groupId) ?? false;
}
