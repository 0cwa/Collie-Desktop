// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import { useSelector } from 'react-redux';
import { AxoConfirmDialog } from '../../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { AxoSelectItem } from '../../axo/items/AxoSelectItem.dom.tsx';
import { AxoSwitchItem } from '../../axo/items/AxoSwitchItem.dom.tsx';
import { CollieSettingTitle } from '../../components/CollieSettingTitle.dom.tsx';
import { setChatReadReceiptPolicy } from '../../util/chatReadReceipts.dom.ts';
import { setChatTypingPolicy } from '../../util/chatTypingIndicators.preload.ts';
import {
  getChatPrivacyOverride,
  resolveChatPrivacyPolicy,
} from '../../util/chatPrivacyPolicy.std.ts';
import { drop } from '../../util/drop.std.ts';
import { getItems } from '../selectors/items.dom.ts';
import { getIntl } from '../selectors/user.std.ts';
import type { StateType } from '../reducer.preload.ts';

const labels = {
  readReceipts: {
    symbol: 'check-circle-on-check-circle',
    title: 'icu:ChatReadReceipts__title',
    send: 'icu:ChatReadReceipts__send',
    show: 'icu:ChatReadReceipts__show',
    confirmTitle: 'icu:ChatReadReceipts__confirm-title',
    confirmDescription: 'icu:ChatReadReceipts__confirm-description',
  },
  typingIndicators: {
    symbol: 'typing',
    title: 'icu:ChatTypingIndicators__title',
    send: 'icu:ChatTypingIndicators__send',
    show: 'icu:ChatTypingIndicators__show',
    confirmTitle: 'icu:ChatTypingIndicators__confirm-title',
    confirmDescription: 'icu:ChatTypingIndicators__confirm-description',
  },
} as const;

export function SmartChatPrivacySettings({
  conversationId,
  signal,
}: Readonly<{
  conversationId: string;
  signal: keyof typeof labels;
}>): JSX.Element {
  const isReadReceipts = signal === 'readReceipts';
  const strings = labels[signal];
  const setPolicy = isReadReceipts
    ? setChatReadReceiptPolicy
    : setChatTypingPolicy;
  const i18n = useSelector(getIntl);
  const override = useSelector((state: StateType) =>
    getChatPrivacyOverride(
      isReadReceipts
        ? getItems(state).chatReadReceiptPolicies
        : getItems(state).chatTypingPolicies,
      conversationId
    )
  );
  const globalEnabled = useSelector(
    (state: StateType) =>
      getItems(state)[
        isReadReceipts ? 'read-receipt-setting' : 'typingIndicators'
      ] ?? false
  );
  const [confirmInherit, setConfirmInherit] = useState(false);
  const policy = resolveChatPrivacyPolicy(override, globalEnabled);

  return (
    <>
      <AxoSelectItem.Root
        symbol={strings.symbol}
        label={<CollieSettingTitle>{i18n(strings.title)}</CollieSettingTitle>}
        placeholder=""
        value={override?.custom ? 'custom' : 'inherit'}
        options={[
          { value: 'inherit', label: i18n('icu:ChatPrivacy__inherit') },
          { value: 'custom', label: i18n('icu:ChatPrivacy__custom') },
        ]}
        onValueChange={value => {
          if (value === 'custom') {
            drop(setPolicy(conversationId, policy, false));
          } else if (globalEnabled && !policy.send) {
            setConfirmInherit(true);
          } else {
            drop(setPolicy(conversationId, undefined, false));
          }
        }}
      />
      {override?.custom && (
        <>
          <AxoSwitchItem.Root
            label={i18n(strings.send)}
            checked={policy.send}
            onCheckedChange={send => {
              drop(setPolicy(conversationId, { ...policy, send }, true));
            }}
          />
          <AxoSwitchItem.Root
            label={i18n(strings.show)}
            checked={policy.show}
            onCheckedChange={show => {
              drop(setPolicy(conversationId, { ...policy, show }, false));
            }}
          />
        </>
      )}
      <AxoConfirmDialog.Root
        open={confirmInherit}
        onOpenChange={setConfirmInherit}
        title={i18n(strings.confirmTitle)}
        description={i18n(strings.confirmDescription)}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-primary"
          onClick={() => {
            drop(setPolicy(conversationId, undefined, true));
          }}
        >
          {i18n('icu:ChatPrivacy__confirm-action')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    </>
  );
}
