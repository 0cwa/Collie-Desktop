// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createRoot } from 'react-dom/client';
import { ClearingData } from '../components/ClearingData.dom.tsx';
import { strictAssert } from '../util/assert.std.ts';
import { deleteAllData } from './deleteAllData.preload.ts';
import { AppProvider } from '../windows/AppProvider.dom.tsx';
import { accountManager } from '../textsecure/AccountManager.preload.ts';
import type { AccountDataDeletionTarget } from '../textsecure/AccountManager.preload.ts';

export function prepareClearingDataView(): (() => void) | undefined {
  const target = accountManager.captureAccountDataDeletionTarget();
  return target ? () => renderForTarget(target) : undefined;
}

function renderForTarget(target: AccountDataDeletionTarget): void {
  if (!accountManager.beginAccountDataDeletion(target)) {
    return;
  }

  const appContainer = document.getElementById('app-container');
  strictAssert(appContainer != null, 'No #app-container');

  let deletion: Promise<void> | undefined;
  createRoot(appContainer).render(
    <AppProvider>
      <ClearingData
        deleteAllData={callback => {
          deletion ??= deleteAllData(target, callback);
          return deletion;
        }}
        i18n={window.SignalContext.i18n}
      />
    </AppProvider>
  );
}
