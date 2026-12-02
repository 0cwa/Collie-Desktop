// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ContentHint } from '@signalapp/libsignal-client';

import { getSendOptionsForRecipients } from '../../util/getSendOptions.preload.ts';
import { isGroupV2 } from '../../util/whatTypeOfConversation.dom.ts';
import {
  handleMultipleSendErrors,
  maybeExpandErrors,
} from './handleMultipleSendErrors.std.ts';
import { wrapWithSyncMessageSend } from '../../util/wrapWithSyncMessageSend.preload.ts';
import * as Bytes from '../../Bytes.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { ourProfileKeyService } from '../../services/ourProfileKey.std.ts';

import type { ConversationModel } from '../../models/conversations.preload.ts';
import type { GroupV2InfoType } from '../../textsecure/SendMessage.preload.ts';
import type {
  GroupUpdateJobData,
  ConversationQueueJobBundle,
} from '../conversationJobQueue.preload.ts';
import { getUntrustedConversationServiceIds } from './getUntrustedConversationServiceIds.dom.ts';
import { sendToGroup } from '../../util/sendToGroup.preload.ts';
import { getValidRecipients } from './getValidRecipients.dom.ts';
import {
  GroupAdmissionSendError,
  isGroupAdmissionSendError,
} from '../../textsecure/Errors.std.ts';
import {
  isCurrentSelfRemovalTarget,
  isVerifiedSelfRemoval,
} from '../../util/groupSelfRemoval.preload.ts';

// Note: because we don't have a recipient map, if some sends fail, we will resend this
//   message to folks that got it on the first go-round. This is okay, because receivers
//   will drop this as an empty message if they already know about its revision.
export async function sendGroupUpdate(
  conversation: ConversationModel,
  {
    beforeGroupSend,
    isFinalAttempt,
    shouldContinue,
    timeRemaining,
    timestamp,
    log,
  }: ConversationQueueJobBundle,
  data: GroupUpdateJobData
): Promise<void> {
  const logId = `sendGroupUpdate/${conversation.idForLogging()}`;

  if (!shouldContinue) {
    log.info(`${logId}: Ran out of time. Giving up on sending group update`);
    return;
  }

  if (!isGroupV2(conversation.attributes)) {
    log.error(
      `${logId}: Conversation is not GroupV2, cannot send group update!`
    );
    return;
  }

  log.info(`${logId}: starting with timestamp ${timestamp}`);

  const {
    groupChangeBase64,
    recipients: jobRecipients,
    revision,
    selfRemoval,
  } = data;
  const groupChange = groupChangeBase64
    ? Bytes.fromBase64(groupChangeBase64)
    : undefined;

  const validRecipients = getValidRecipients(jobRecipients, { log, logId });
  const recipients = selfRemoval
    ? validRecipients.filter(serviceId => conversation.isMember(serviceId))
    : validRecipients;
  const beforeSend = selfRemoval
    ? () => {
        if (
          conversation.get('revision') !== revision ||
          conversation.get('terminated') ||
          isCurrentSelfRemovalTarget(conversation, selfRemoval) ||
          !groupChange ||
          !isVerifiedSelfRemoval(
            conversation,
            selfRemoval,
            groupChange,
            revision
          ) ||
          recipients.some(
            serviceId =>
              !conversation.isMember(serviceId) ||
              window.ConversationController.get(serviceId)?.isBlocked()
          )
        ) {
          throw new GroupAdmissionSendError();
        }
      }
    : beforeGroupSend;
  try {
    beforeSend?.();
  } catch (error) {
    if (isGroupAdmissionSendError(error)) {
      return;
    }
    throw error;
  }

  const untrustedServiceIds = getUntrustedConversationServiceIds(recipients);
  if (untrustedServiceIds.length) {
    window.reduxActions.conversations.conversationStoppedByMissingVerification({
      conversationId: conversation.id,
      untrustedServiceIds,
    });
    throw new Error(
      `Group update blocked because ${untrustedServiceIds.length} conversation(s) were untrusted. Failing this attempt.`
    );
  }

  const metadata = await getSendOptionsForRecipients(recipients);
  const sendOptions = beforeSend ? { ...metadata, beforeSend } : metadata;

  const contentHint = ContentHint.Resendable;
  const sendType = 'groupChange';

  let profileKey: Uint8Array<ArrayBuffer> | undefined;
  if (!selfRemoval && conversation.get('profileSharing')) {
    profileKey = await ourProfileKeyService.get();
  }

  const groupV2Info = conversation.getGroupV2Info();
  strictAssert(groupV2Info, 'groupV2Info missing');
  const groupV2: GroupV2InfoType = {
    ...groupV2Info,
    revision,
    members: recipients,
    groupChange,
  };

  // Note: in the lonely group scenario, we 'send' to zero recipients, then
  // wrapWithSyncMessageSend sends to our other devices.
  try {
    await conversation.queueJob(
      'conversationQueue/sendGroupUpdate',
      async abortSignal => {
        beforeSend?.();
        await wrapWithSyncMessageSend({
          beforeSend,
          conversation,
          logId,
          messageIds: [],
          send: async messaging => {
            if (selfRemoval) {
              const proto = await messaging.getContentMessage({
                groupV2,
                recipients,
                timestamp,
                expireTimerVersion: undefined,
              });
              return messaging.sendGroupProto({
                contentHint,
                groupId: conversation.get('groupId'),
                options: sendOptions,
                proto,
                recipients,
                timestamp,
                urgent: false,
              });
            }
            return sendToGroup({
              abortSignal,
              groupSendOptions: {
                groupV2,
                timestamp,
                profileKey,
              },
              contentHint,
              messageId: undefined,
              sendOptions,
              sendTarget: conversation.toSenderKeyTarget(),
              sendType,
              urgent: false,
            });
          },
          sendType,
          timestamp,
          expirationStartTimestamp: null,
        });
      }
    );
  } catch (error: unknown) {
    if (isGroupAdmissionSendError(error)) {
      return;
    }
    await handleMultipleSendErrors({
      errors: maybeExpandErrors(error),
      isFinalAttempt,
      log,
      timeRemaining,
      toThrow: error,
    });
  }
}
