// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { handleMessageSend } from '../../util/handleMessageSend.preload.ts';
import { getSendOptions } from '../../util/getSendOptions.preload.ts';
import { isDirectConversation } from '../../util/whatTypeOfConversation.dom.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import {
  handleMultipleSendErrors,
  maybeExpandErrors,
} from './handleMultipleSendErrors.std.ts';

import type { ConversationModel } from '../../models/conversations.preload.ts';
import type {
  ConversationQueueJobBundle,
  SavedProtoJobData,
} from '../conversationJobQueue.preload.ts';
import { isConversationUnregistered } from '../../util/isConversationUnregistered.std.ts';
import {
  GroupAdmissionSendError,
  OutgoingIdentityKeyError,
  UnregisteredUserError,
  isGroupAdmissionSendError,
} from '../../textsecure/Errors.std.ts';
import * as Bytes from '../../Bytes.std.ts';
import {
  canReplaySavedGroupMessage,
  getSavedGroupId,
  isGroupAdmissionEnabled,
} from '../../util/groupAdmission.preload.ts';
import { isGroupSendApprovalCurrent } from '../../util/groupSendAdmission.preload.ts';
import { DataReader, DataWriter } from '../../sql/Client.preload.ts';
import type { ServiceIdString } from '../../types/ServiceId.std.ts';

async function isSavedDirectReceipt({
  bytes,
  recipient,
  timestamp,
}: {
  bytes: Uint8Array<ArrayBuffer>;
  recipient: ServiceIdString;
  timestamp: number;
}): Promise<boolean> {
  const sent = await DataWriter.getSentProtoByRecipient({
    now: Date.now(),
    recipientServiceId: recipient,
    timestamp,
  });
  if (!sent?.messageIds.length || !Bytes.areEqual(sent.proto, bytes)) {
    return false;
  }
  const messages = await Promise.all(
    sent.messageIds.map(id => DataReader.getMessageById(id))
  );
  const conversationId = messages[0]?.conversationId;
  if (
    !conversationId ||
    !messages.every(message => message?.conversationId === conversationId)
  ) {
    return false;
  }
  const origin = window.ConversationController.get(conversationId);
  return Boolean(
    origin &&
    isDirectConversation(origin.attributes) &&
    origin.getServiceId() === recipient
  );
}

export async function sendSavedProto(
  conversation: ConversationModel,
  {
    groupSendApproval,
    isFinalAttempt,
    messaging,
    shouldContinue,
    timestamp,
    timeRemaining,
    log,
  }: ConversationQueueJobBundle,
  data: SavedProtoJobData
): Promise<void> {
  if (!shouldContinue) {
    log.info('Ran out of time. Giving up on sending null message');
    return;
  }

  log.info(
    `starting saved proto send to ${conversation.idForLogging()} with timestamp ${timestamp}`
  );

  if (!isDirectConversation(conversation.attributes)) {
    log.info('Failing attempt to send null message to group');
    return;
  }

  // Note: we will send to blocked users, to those still in message request state, etc.
  //   Any needed blocking should still apply once the decryption error is fixed.

  if (isConversationUnregistered(conversation.attributes)) {
    log.info(
      `conversation ${conversation.idForLogging()} is unregistered; refusing to send null message`
    );
    return;
  }

  const serviceId = conversation.getServiceId();
  if (!serviceId) {
    log.info(
      `conversation ${conversation.idForLogging()} was missing serviceId, canceling job.`
    );
    return;
  }

  const {
    protoBase64,
    groupId,
    contentHint,
    story,
    timestamp: originalTimestamp,
    urgent,
  } = data;
  const sendType = 'resendFromLog';

  try {
    await conversation.queueJob('sendSavedProto', async () => {
      const bytes = Bytes.fromBase64(protoBase64);
      const proto = Proto.Content.decode(bytes);
      const savedGroupId = groupId ?? getSavedGroupId(proto);
      const replay = {
        groupId,
        proto,
        recipient: serviceId,
        timestamp: originalTimestamp,
      };
      const isReceipt = proto.content?.receiptMessage != null;
      const isDirectReceipt =
        isReceipt &&
        isGroupAdmissionEnabled() &&
        (await isSavedDirectReceipt({
          bytes,
          recipient: serviceId,
          timestamp: originalTimestamp,
        }));
      const canReplay = () =>
        (!isReceipt || !isGroupAdmissionEnabled() || isDirectReceipt) &&
        (!savedGroupId ||
          isGroupSendApprovalCurrent(savedGroupId, groupSendApproval)) &&
        canReplaySavedGroupMessage(replay);
      if (!canReplay()) {
        return;
      }
      const sendOptions = await getSendOptions(conversation.attributes, {
        groupId,
        story,
      });
      if (!canReplay()) {
        return;
      }
      await handleMessageSend(
        messaging.sendMessageProtoAndWait({
          contentHint,
          groupId,
          options: {
            ...sendOptions,
            beforeSend() {
              if (!canReplay()) {
                throw new GroupAdmissionSendError();
              }
            },
          },
          proto,
          recipients: [serviceId],
          timestamp: originalTimestamp,
          urgent,
          story,
        }),
        {
          messageIds: [],
          sendType,
        }
      );
    });
  } catch (error: unknown) {
    if (isGroupAdmissionSendError(error)) {
      return;
    }
    if (
      error instanceof OutgoingIdentityKeyError ||
      error instanceof UnregisteredUserError
    ) {
      log.info(
        'Send failure was OutgoingIdentityKeyError or UnregisteredUserError. Canceling job.'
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
}
