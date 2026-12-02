// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { useSelector } from 'react-redux';
import { MessageTextFiltersRow } from '../../components/MessageTextFiltersRow.dom.tsx';
import { itemStorage } from '../../textsecure/Storage.preload.ts';
import { drop } from '../../util/drop.std.ts';
import { getItems } from '../selectors/items.dom.ts';
import type { StateType } from '../reducer.preload.ts';
import { getIntl } from '../selectors/user.std.ts';

export function SmartMessageTextFiltersRow({
  conversationId,
}: Readonly<{ conversationId?: string }>): JSX.Element {
  const i18n = useSelector(getIntl);
  const value = useSelector((state: StateType) => {
    const filters = getItems(state).messageTextFilters;
    return conversationId == null
      ? filters?.global
      : filters?.conversations?.[conversationId];
  });

  function onSave(nextValue: string): void {
    const filters = itemStorage.get('messageTextFilters') ?? {};
    if (conversationId == null) {
      drop(
        itemStorage.put('messageTextFilters', { ...filters, global: nextValue })
      );
      return;
    }

    const conversations = { ...filters.conversations };
    if (nextValue) {
      conversations[conversationId] = nextValue;
    } else {
      delete conversations[conversationId];
    }
    drop(itemStorage.put('messageTextFilters', { ...filters, conversations }));
  }

  return (
    <MessageTextFiltersRow
      key={conversationId}
      i18n={i18n}
      isGlobal={conversationId == null}
      value={value ?? ''}
      onSave={onSave}
    />
  );
}
