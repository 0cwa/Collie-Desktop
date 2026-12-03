// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import * as Bytes from '../Bytes.std.ts';
import { RingRTCGroupContext } from '../protobuf/index.std.ts';
import { getCallLinksByRoomId } from '../state/selectors/calling.std.ts';
import { GroupAdmissionSendError } from '../textsecure/Errors.std.ts';
import { getDeviceCallingGuard } from './callPermissions.preload.ts';
import {
  getGroupAdmissionPermission,
  getGroupAdmissionPermissionForConversation,
  isGroupAdmissionEnabled,
} from './groupAdmission.preload.ts';
import { getGroupApprovalId } from './groupAdmission.std.ts';
import type { ConversationAttributesType } from '../model-types.std.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';

export function getGroupCallRingRequestId(
  data: Uint8Array<ArrayBuffer>
): string | undefined {
  if (data.byteLength > 64 * 1024) {
    return undefined;
  }
  try {
    const { ringIntention } = RingRTCGroupContext.CallMessage.decode(data);
    if (
      ringIntention?.groupId?.length === 32 &&
      ringIntention.type !==
        RingRTCGroupContext.CallMessage.RingIntention.Type.CANCELLED
    ) {
      return Bytes.toBase64(ringIntention.groupId);
    }
  } catch {
    // Let RingRTC handle unrelated or malformed opaque messages normally.
  }
  return undefined;
}

export function getGroupIdFromOpaqueCall(
  data: Uint8Array<ArrayBuffer>
): Uint8Array<ArrayBuffer> | undefined {
  try {
    const { groupCallMessage, ringIntention, ringResponse } =
      RingRTCGroupContext.CallMessage.decode(data);
    const contexts = [groupCallMessage, ringIntention, ringResponse].filter(
      context => context != null
    );
    const [context] = contexts;
    if (contexts.length === 1 && context?.groupId?.length === 32) {
      return context.groupId;
    }
  } catch {
    // Missing or malformed context cannot authorize group signaling.
  }
  return undefined;
}

export function getGroupCallApprovalId(
  group: ConversationAttributesType
): string | false | null {
  const approval = getGroupAdmissionPermission(group);
  return approval ? getGroupApprovalId(approval) : (approval ?? null);
}

export function canSendGroupCall(
  groupId: string,
  approvalId: string | null | undefined,
  recipients: ReadonlyArray<ServiceIdString> = []
): boolean {
  if (!isGroupAdmissionEnabled()) {
    return approvalId == null;
  }
  const group = window.ConversationController.get(groupId);
  const approval = getGroupAdmissionPermission(group?.attributes);
  return Boolean(
    group &&
    approval &&
    !group.isBlocked() &&
    getGroupApprovalId(approval) === approvalId &&
    recipients.every(
      recipient =>
        group.hasMember(recipient) &&
        !window.ConversationController.get(recipient)?.isBlocked()
    )
  );
}

export function getGroupCallGuard(conversationId: string): () => boolean {
  const canUseCalling = getDeviceCallingGuard();
  const admission = getGroupAdmissionPermissionForConversation(conversationId);
  const approvalId = admission ? getGroupApprovalId(admission) : undefined;
  return () => {
    if (!canUseCalling()) {
      return false;
    }

    const current = getGroupAdmissionPermissionForConversation(conversationId);
    if (
      isGroupAdmissionEnabled() &&
      (!current ||
        window.ConversationController.get(conversationId)?.isBlocked())
    ) {
      return false;
    }
    return (
      current !== false &&
      admission !== false &&
      (current ? getGroupApprovalId(current) : undefined) === approvalId &&
      current?.joinedAtRevision === admission?.joinedAtRevision
    );
  };
}

export function requireGroupCallAdmission(canUse: () => boolean): void {
  if (!canUse()) {
    throw new GroupAdmissionSendError();
  }
}

export function isKnownCallLink(identity: Uint8Array<ArrayBuffer>): boolean {
  const state = window.reduxStore?.getState();
  return Boolean(state && getCallLinksByRoomId(state)[Bytes.toHex(identity)]);
}
