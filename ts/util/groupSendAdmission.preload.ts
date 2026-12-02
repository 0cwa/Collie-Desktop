// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ConversationModel } from '../models/conversations.preload.ts';
import { GroupAdmissionSendError } from '../textsecure/Errors.std.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';
import {
  getGroupAdmissionPermission,
  getGroupAdmissionPermissionForConversation,
  isGroupAdmissionEnabled,
} from './groupAdmission.preload.ts';
import { getGroupApprovalId } from './groupAdmission.std.ts';

export type GroupSendApproval = string | false | undefined;
export type GroupSendGuard = (
  recipients?: ReadonlyArray<ServiceIdString>
) => void;

export function getGroupSendApproval(
  conversationId: string
): GroupSendApproval {
  const approval = getGroupAdmissionPermissionForConversation(conversationId);
  return approval ? getGroupApprovalId(approval) : approval;
}

export function isGroupSendApprovalCurrent(
  groupId: string,
  capturedApproval: GroupSendApproval
): boolean {
  return (
    capturedApproval !== false &&
    capturedApproval === getGroupSendApproval(groupId)
  );
}

export function getGroupBackfillGuard(
  groupId: string | undefined,
  capturedApproval: GroupSendApproval
): (() => void) | undefined {
  if (groupId === undefined) {
    return undefined;
  }
  return () => {
    if (capturedApproval === undefined && !isGroupAdmissionEnabled()) {
      return;
    }
    if (
      typeof capturedApproval !== 'string' ||
      !isGroupSendApprovalCurrent(groupId, capturedApproval) ||
      window.ConversationController.get(groupId)?.isBlocked()
    ) {
      throw new GroupAdmissionSendError();
    }
  };
}

export function getGroupSendGuard(
  conversation: ConversationModel,
  capturedApproval: GroupSendApproval,
  { allowPendingInvitees = false } = {}
): GroupSendGuard | undefined {
  if (conversation.get('groupVersion') !== 2) {
    return undefined;
  }
  const groupId = conversation.get('groupId');
  return (recipients = []) => {
    if (capturedApproval === undefined && !isGroupAdmissionEnabled()) {
      return;
    }
    const liveConversation = window.ConversationController.get(conversation.id);
    const approval = getGroupAdmissionPermission(liveConversation?.attributes);
    const currentApproval = approval ? getGroupApprovalId(approval) : approval;
    if (
      !liveConversation ||
      liveConversation.get('groupId') !== groupId ||
      capturedApproval === false ||
      currentApproval !== capturedApproval ||
      (typeof currentApproval === 'string' &&
        (liveConversation.isBlocked() ||
          recipients.some(
            recipient =>
              (!liveConversation.isMember(recipient) &&
                !(
                  allowPendingInvitees &&
                  liveConversation.isMemberPending(recipient)
                )) ||
              window.ConversationController.get(recipient)?.isBlocked()
          )))
    ) {
      throw new GroupAdmissionSendError();
    }
  };
}
