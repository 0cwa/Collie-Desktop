// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ContentHint } from '@signalapp/libsignal-client';

import { handleMessageSend } from '../../util/handleMessageSend.preload.ts';
import { getSendOptions } from '../../util/getSendOptions.preload.ts';
import {
  isDirectConversation,
  isGroup,
} from '../../util/whatTypeOfConversation.dom.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import {
  handleMultipleSendErrors,
  maybeExpandErrors,
} from './handleMultipleSendErrors.std.ts';

import type { ConversationModel } from '../../models/conversations.preload.ts';
import type {
  ConversationQueueJobBundle,
  CallingMessageJobData,
} from '../conversationJobQueue.preload.ts';
import { isConversationUnregistered } from '../../util/isConversationUnregistered.std.ts';
import {
  isGroupAdmissionSendError,
  OutgoingIdentityKeyError,
  UnregisteredUserError,
} from '../../textsecure/Errors.std.ts';
import type { ServiceIdString } from '../../types/ServiceId.std.ts';
import { getUntrustedConversationServiceIds } from './getUntrustedConversationServiceIds.dom.ts';
import { sendContentMessageToGroup } from '../../util/sendToGroup.preload.ts';
import * as Bytes from '../../Bytes.std.ts';
import { getValidRecipients } from './getValidRecipients.dom.ts';
import { isGroupAdmissionEnabled } from '../../util/groupAdmission.preload.ts';
import {
  canRunCallWork,
  DeviceCallingPermissionError,
  requireDeviceCalling,
} from '../../util/callPermissions.preload.ts';
import {
  canSendGroupCall,
  getGroupIdFromOpaqueCall,
  isKnownCallLink,
  requireGroupCallAdmission,
} from '../../util/groupCallAdmission.preload.ts';

export async function sendCallingMessage(
  conversation: ConversationModel,
  {
    isFinalAttempt,
    messaging,
    shouldContinue,
    timestamp,
    timeRemaining,
    log,
  }: ConversationQueueJobBundle,
  data: CallingMessageJobData
): Promise<void> {
  const logId = `sendCallingMessage(${conversation.idForLogging()}.${timestamp})`;
  if (!shouldContinue) {
    log.info(`${logId}: Ran out of time. Giving up.`);
    return;
  }
  const canSendCallWork = () => canRunCallWork(data.deviceCallingRevision);
  if (!canSendCallWork()) {
    return;
  }

  log.info(`${logId}: Starting send`);

  if (
    isDirectConversation(conversation.attributes) &&
    isConversationUnregistered(conversation.attributes)
  ) {
    log.warn(`${logId}: Direct conversation is unregistered; refusing to send`);
    return;
  }

  const {
    protoBase64,
    urgent,
    recipients: jobRecipients,
    isPartialSend,
    groupId,
    admissionGroupId,
    groupApprovalId,
    isCallLink,
  } = data;

  const callMessage = Proto.CallMessage.decode(Bytes.fromBase64(protoBase64));
  const opaque = callMessage.opaque?.data;
  const opaqueId = opaque && getGroupIdFromOpaqueCall(opaque);
  const nativeGroupId = opaqueId && Bytes.toBase64(opaqueId);
  const targetGroupId =
    admissionGroupId ?? groupId ?? conversation.get('groupId');
  const canSend = (recipients?: ReadonlyArray<ServiceIdString>) => {
    if (!canSendCallWork()) {
      return false;
    }
    if (!isGroupAdmissionEnabled()) {
      return groupApprovalId == null;
    }
    if (targetGroupId) {
      return (
        (nativeGroupId == null || nativeGroupId === targetGroupId) &&
        canSendGroupCall(targetGroupId, groupApprovalId, recipients)
      );
    }
    if (!opaque) {
      return true;
    }
    return Boolean(
      opaqueId &&
      !window.ConversationController.get(nativeGroupId) &&
      (isCallLink || isKnownCallLink(opaqueId))
    );
  };
  if (!canSend()) {
    return;
  }

  const recipients = getValidRecipients(
    jobRecipients || conversation.getRecipients(),
    { log, logId }
  );

  const untrustedServiceIds = getUntrustedConversationServiceIds(recipients);
  if (untrustedServiceIds.length) {
    window.reduxActions.conversations.conversationStoppedByMissingVerification({
      conversationId: conversation.id,
      untrustedServiceIds,
    });
    throw new Error(
      `${logId}: Blocked because ${untrustedServiceIds.length} conversation(s) were untrusted. Failing this attempt.`
    );
  }

  if (recipients.length === 0) {
    log.warn(`${logId}: Giving up because there are no valid recipients.`);
    return;
  }

  await conversation.queueJob('sendCallingMessage', async () => {
    const canSendToRecipients = () => canSend(recipients);
    if (!canSendToRecipients()) {
      return;
    }
    const sendType = 'callingMessage';
    const metadata = await getSendOptions(conversation.attributes, {
      groupId,
    });
    if (!canSendToRecipients()) {
      return;
    }
    const sendOptions = {
      ...metadata,
      beforeSend: () => {
        requireDeviceCalling(canSendCallWork);
        if (targetGroupId || opaque) {
          requireGroupCallAdmission(canSendToRecipients);
        }
      },
    };

    try {
      if (isGroup(conversation.attributes)) {
        await handleMessageSend(
          sendContentMessageToGroup({
            contentHint: ContentHint.Default,
            contentMessage: {
              content: { callMessage },
              senderKeyDistributionMessage: null,
              pniSignatureMessage: null,
            },
            isPartialSend,
            messageId: undefined,
            recipients,
            sendOptions,
            sendTarget: conversation.toSenderKeyTarget(),
            sendType,
            timestamp,
            urgent,
          }),
          { messageIds: [], sendType }
        );
      } else {
        const sendTarget = conversation.getSendTarget();
        if (!sendTarget) {
          log.error(`${logId}: Direct conversation send target is falsy`);
          return;
        }
        await handleMessageSend(
          messaging.sendCallingMessage(
            sendTarget,
            callMessage,
            timestamp,
            urgent,
            sendOptions
          ),
          { messageIds: [], sendType }
        );
      }
    } catch (error: unknown) {
      if (
        error instanceof DeviceCallingPermissionError ||
        isGroupAdmissionSendError(error)
      ) {
        return;
      }
      if (
        error instanceof OutgoingIdentityKeyError ||
        error instanceof UnregisteredUserError
      ) {
        log.info(
          `${logId}: Send failure was OutgoingIdentityKeyError or UnregisteredUserError. Canceling job.`
        );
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
  });
}
