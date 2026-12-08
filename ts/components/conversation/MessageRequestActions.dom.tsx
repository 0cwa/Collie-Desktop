// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import { ContactName } from './ContactName.dom.tsx';
import type { MessageRequestActionsConfirmationProps } from './MessageRequestActionsConfirmation.dom.tsx';
import {
  MessageRequestActionsConfirmation,
  MessageRequestState,
} from './MessageRequestActionsConfirmation.dom.tsx';
import { I18n } from '../I18n.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import {
  useSharedGroupNamesOnMount,
  type GetSharedGroupNamesType,
} from '../../util/sharedGroupNames.dom.ts';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { AxoSymbol } from '../../axo/AxoSymbol.dom.tsx';
import { AxoConfirmDialog } from '../../axo/dialogs/AxoConfirmDialog.dom.tsx';

export type Props = {
  i18n: LocalizerType;
  isHidden: boolean | null;
  getSharedGroupNames: GetSharedGroupNamesType;
  groupAdmissionReviewId?: string | false;
  leaveGroup?: (conversationId: string, displayedReviewId: string) => void;
  refreshGroupAdmission?: (conversationId: string) => void;
} & Omit<
  MessageRequestActionsConfirmationProps,
  'i18n' | 'state' | 'onChangeState'
>;

export function MessageRequestActions({
  addedByName,
  conversationId,
  conversationType,
  conversationName,
  getSharedGroupNames,
  groupAdmissionReviewId,
  i18n,
  isBlocked,
  isHidden,
  isReported,
  isSignalConversation,
  leaveGroup,
  refreshGroupAdmission,
  acceptConversation,
  blockAndReportSpam,
  blockConversation,
  reportSpam,
  deleteConversation,
}: Props): JSX.Element {
  const [mrState, setMrState] = useState(MessageRequestState.default);
  const [displayedReviewId, setDisplayedReviewId] = useState<
    string | undefined
  >();
  const [leavingReviewId, setLeavingReviewId] = useState<string>();
  const sharedGroupNames = useSharedGroupNamesOnMount(
    conversationId,
    getSharedGroupNames
  );

  const nameValue =
    conversationType === 'direct' ? conversationName : addedByName;

  let message: JSX.Element | undefined;
  if (conversationType === 'direct') {
    strictAssert(nameValue != null, 'nameValue is null');
    const name = (
      <strong key="name" className={tw('font-semibold')}>
        <ContactName {...nameValue} preferFirstName />
      </strong>
    );

    if (isBlocked) {
      message = (
        <I18n
          i18n={i18n}
          id="icu:MessageRequests--message-direct-blocked"
          components={{ name }}
        />
      );
    } else if (isHidden) {
      message = (
        <I18n
          i18n={i18n}
          id="icu:MessageRequests--message-direct-hidden"
          components={{ name }}
        />
      );
    } else {
      message = (
        <I18n
          i18n={i18n}
          id="icu:MessageRequests--message-direct"
          components={{ name }}
        />
      );
    }
  } else if (conversationType === 'group') {
    if (isBlocked) {
      message = (
        <I18n i18n={i18n} id="icu:MessageRequests--message-group-blocked" />
      );
    } else if (groupAdmissionReviewId === false) {
      message = (
        <I18n
          i18n={i18n}
          id="icu:MessageRequests--message-group-admission-checking"
        />
      );
    } else if (typeof groupAdmissionReviewId === 'string') {
      message = (
        <I18n
          i18n={i18n}
          id="icu:MessageRequests--message-group-admission-review"
        />
      );
    } else {
      message = <I18n i18n={i18n} id="icu:MessageRequests--message-group" />;
    }
  }

  return (
    <>
      {mrState !== MessageRequestState.default ? (
        <MessageRequestActionsConfirmation
          addedByName={addedByName}
          conversationId={conversationId}
          conversationType={conversationType}
          conversationName={conversationName}
          i18n={i18n}
          isBlocked={isBlocked}
          isReported={isReported}
          isSignalConversation={isSignalConversation}
          state={mrState}
          acceptConversation={(id, intent) =>
            acceptConversation(
              id,
              mrState === MessageRequestState.accepting && displayedReviewId
                ? { groupAdmissionReviewId: displayedReviewId }
                : intent
            )
          }
          blockAndReportSpam={blockAndReportSpam}
          blockConversation={blockConversation}
          reportSpam={reportSpam}
          deleteConversation={deleteConversation}
          onChangeState={setMrState}
        />
      ) : null}
      <AxoConfirmDialog.Root
        open={leavingReviewId != null}
        onCancel={() => setLeavingReviewId(undefined)}
        title={i18n('icu:ConversationDetailsActions--leave-group-modal-title')}
        description={i18n(
          'icu:ConversationDetailsActions--leave-group-modal-content'
        )}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => {
            if (leavingReviewId) {
              leaveGroup?.(conversationId, leavingReviewId);
            }
            setLeavingReviewId(undefined);
          }}
        >
          {i18n('icu:ConversationDetailsActions--leave-group-modal-confirm')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
      <div
        data-testid="message-request-actions"
        className={tw(
          '@container border-t border-primary bg-surface-primary px-4 pt-3 pb-4'
        )}
      >
        <div className={tw('mb-2 text-center type-body-medium text-safety')}>
          <AxoSymbol.InlineGlyph symbol="error-triangle" label={null} />
          &nbsp;
          {i18n('icu:MessageRequestWarning__review-carefully')}
        </div>
        <p className={tw('mb-3 text-center type-body-medium text-secondary')}>
          {message}
        </p>
        <div
          className={tw(
            'mx-auto flex max-w-2xl flex-col gap-3',
            '@min-[520px]:flex-row-reverse @min-[520px]:flex-wrap @min-[520px]:items-center @min-[520px]:justify-center @min-[520px]:gap-x-6 @min-[520px]:gap-y-2'
          )}
        >
          {(!isBlocked &&
            groupAdmissionReviewId === false &&
            refreshGroupAdmission) ||
          isBlocked ||
          (!isBlocked && groupAdmissionReviewId !== false) ? (
            <div
              className={tw(
                'flex flex-col gap-2 @min-[520px]:w-auto @min-[520px]:flex-row'
              )}
            >
              {!isBlocked &&
              groupAdmissionReviewId === false &&
              refreshGroupAdmission ? (
                <AxoButton.Root
                  onClick={() => refreshGroupAdmission(conversationId)}
                  size="md"
                  width="grow"
                  variant="strong-primary"
                >
                  {i18n('icu:GroupAdmission--refresh-membership')}
                </AxoButton.Root>
              ) : null}
              {isBlocked && (
                <AxoButton.Root
                  onClick={() => {
                    setMrState(MessageRequestState.unblocking);
                  }}
                  size="md"
                  width="grow"
                  variant="strong-secondary"
                >
                  {i18n('icu:MessageRequests--unblock')}
                </AxoButton.Root>
              )}
              {!isBlocked && groupAdmissionReviewId !== false ? (
                <AxoButton.Root
                  onClick={() => {
                    if (
                      conversationType === 'direct' &&
                      sharedGroupNames.length > 1
                    ) {
                      acceptConversation(conversationId);
                    } else {
                      setDisplayedReviewId(groupAdmissionReviewId);
                      setMrState(MessageRequestState.accepting);
                    }
                  }}
                  size="md"
                  width="grow"
                  variant="strong-primary"
                >
                  {i18n('icu:MessageRequests--accept')}
                </AxoButton.Root>
              ) : null}
            </div>
          ) : null}
          <div
            className={tw(
              'grid grid-cols-2 gap-2 [&>*:last-child:nth-child(odd)]:col-span-2',
              '@min-[520px]:flex @min-[520px]:flex-wrap @min-[520px]:items-center @min-[520px]:justify-center'
            )}
          >
            {groupAdmissionReviewId && leaveGroup ? (
              <AxoButton.Root
                onClick={() => setLeavingReviewId(groupAdmissionReviewId)}
                size="md"
                width="grow"
                variant="subtle-destructive"
              >
                {i18n('icu:ConversationDetailsActions--leave-group')}
              </AxoButton.Root>
            ) : null}
            {!isBlocked && (
              <AxoButton.Root
                onClick={() => {
                  setMrState(MessageRequestState.blocking);
                }}
                size="md"
                width="grow"
                variant="subtle-destructive"
              >
                {i18n('icu:MessageRequests--block')}
              </AxoButton.Root>
            )}
            {(isReported || isBlocked) && (
              <AxoButton.Root
                onClick={() => {
                  setMrState(MessageRequestState.deleting);
                }}
                size="md"
                width="grow"
                variant="subtle-destructive"
              >
                {i18n('icu:MessageRequests--delete')}
              </AxoButton.Root>
            )}
            {!isReported && (
              <AxoButton.Root
                onClick={() => {
                  setMrState(MessageRequestState.reportingAndMaybeBlocking);
                }}
                size="md"
                width="grow"
                variant="subtle-destructive"
              >
                {i18n('icu:MessageRequests--reportAndMaybeBlock')}
              </AxoButton.Root>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
