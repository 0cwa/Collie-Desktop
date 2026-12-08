// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import { useSelector } from 'react-redux';
import { AxoSelectItem } from '../../axo/items/AxoSelectItem.dom.tsx';
import { CollieSettingTitle } from '../../components/CollieSettingTitle.dom.tsx';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { ToastType } from '../../types/Toast.std.ts';
import {
  getIncomingCallOverride,
  isDeviceCallingAllowed,
  type IncomingCallPermissionTarget,
} from '../../util/callPermissions.std.ts';
import { useToastActions } from '../ducks/toast.dom.ts';
import { getItems } from '../selectors/items.dom.ts';
import { getIntl, getUserACI } from '../selectors/user.std.ts';

export function SmartIncomingCallPermissionItem({
  target,
}: Readonly<{ target: IncomingCallPermissionTarget }>): JSX.Element | null {
  const i18n = useSelector(getIntl);
  const ownerAci = useSelector(getUserACI);
  const items = useSelector(getItems);
  const { showToast } = useToastActions();
  const [saving, setSaving] = useState(false);

  if (!ownerAci) {
    return null;
  }

  const deviceCallingAllowed = isDeviceCallingAllowed(
    items.deviceCallingPermission
  );
  let description: string;
  if (!deviceCallingAllowed) {
    description = i18n('icu:IncomingCallPermission__disabled-device');
  } else if (target.kind === 'group') {
    description = i18n('icu:IncomingCallPermission__group-description');
  } else {
    description = i18n('icu:IncomingCallPermission__direct-description');
  }

  return (
    <AxoSelectItem.Root
      symbol={deviceCallingAllowed ? 'phone' : 'phone-slash'}
      label={
        <CollieSettingTitle>
          {i18n('icu:IncomingCallPermission__title')}
        </CollieSettingTitle>
      }
      description={description}
      placeholder=""
      value={getIncomingCallOverride(
        items.conversationCallPermissions,
        ownerAci,
        target
      )}
      disabled={saving || !deviceCallingAllowed}
      options={[
        {
          value: 'inherit',
          label: i18n('icu:IncomingCallPermission__inherit'),
        },
        { value: 'allow', label: i18n('icu:IncomingCallPermission__allow') },
        { value: 'block', label: i18n('icu:IncomingCallPermission__block') },
      ]}
      onValueChange={async value => {
        if (value !== 'inherit' && value !== 'allow' && value !== 'block') {
          return;
        }
        setSaving(true);
        try {
          await itemStorage.setIncomingCallOverride(ownerAci, target, value);
        } catch {
          showToast({ toastType: ToastType.Error });
        }
        setSaving(false);
      }}
    />
  );
}
