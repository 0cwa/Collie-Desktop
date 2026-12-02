// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import { useSelector } from 'react-redux';
import { AxoConfirmDialog } from '../../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { AxoSelectItem } from '../../axo/items/AxoSelectItem.dom.tsx';
import { AxoSwitchItem } from '../../axo/items/AxoSwitchItem.dom.tsx';
import { setChatReadReceiptPolicy } from '../../util/chatReadReceipts.preload.ts';
import {
  getChatPrivacyOverride,
  resolveChatPrivacyPolicy,
} from '../../util/chatPrivacyPolicy.std.ts';
import { drop } from '../../util/drop.std.ts';
import { getItems } from '../selectors/items.dom.ts';
import { getIntl } from '../selectors/user.std.ts';
import type { StateType } from '../reducer.preload.ts';

export function SmartChatReadReceiptSettings({
  conversationId,
}: Readonly<{ conversationId: string }>): JSX.Element {
  const i18n = useSelector(getIntl);
  const override = useSelector((state: StateType) =>
    getChatPrivacyOverride(
      getItems(state).chatReadReceiptPolicies,
      conversationId
    )
  );
  const globalEnabled = useSelector(
    (state: StateType) => getItems(state)['read-receipt-setting'] ?? false
  );
  const [confirmInherit, setConfirmInherit] = useState(false);
  const policy = resolveChatPrivacyPolicy(override, globalEnabled);

  return (
    <>
      <AxoSelectItem.Root
        label={i18n('icu:ChatReadReceipts__title')}
        description={i18n('icu:ChatReadReceipts__description')}
        placeholder=""
        value={override?.custom ? 'custom' : 'inherit'}
        options={[
          { value: 'inherit', label: i18n('icu:ChatReadReceipts__inherit') },
          { value: 'custom', label: i18n('icu:ChatReadReceipts__custom') },
        ]}
        onValueChange={value => {
          if (value === 'custom') {
            drop(setChatReadReceiptPolicy(conversationId, policy, false));
          } else if (globalEnabled && !policy.send) {
            setConfirmInherit(true);
          } else {
            drop(setChatReadReceiptPolicy(conversationId, undefined, false));
          }
        }}
      />
      {override?.custom && (
        <>
          <AxoSwitchItem.Root
            label={i18n('icu:ChatReadReceipts__send')}
            checked={policy.send}
            onCheckedChange={send => {
              drop(
                setChatReadReceiptPolicy(
                  conversationId,
                  { ...policy, send },
                  true
                )
              );
            }}
          />
          <AxoSwitchItem.Root
            label={i18n('icu:ChatReadReceipts__show')}
            checked={policy.show}
            onCheckedChange={show => {
              drop(
                setChatReadReceiptPolicy(
                  conversationId,
                  { ...policy, show },
                  false
                )
              );
            }}
          />
        </>
      )}
      <AxoConfirmDialog.Root
        open={confirmInherit}
        onOpenChange={setConfirmInherit}
        title={i18n('icu:ChatReadReceipts__confirm-title')}
        description={i18n('icu:ChatReadReceipts__confirm-description')}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-primary"
          onClick={() => {
            drop(setChatReadReceiptPolicy(conversationId, undefined, true));
          }}
        >
          {i18n('icu:ChatReadReceipts__confirm-action')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    </>
  );
}
