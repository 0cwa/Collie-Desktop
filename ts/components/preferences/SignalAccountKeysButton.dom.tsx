// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import type { ReactNode } from 'react';

import { tw } from '@signalapp/axo/tw';
import { createLogger } from '../../logging/log.std.ts';
import type { LocalizerType } from '../../types/Util.std.ts';
import type {
  PromptOSAuthReasonType,
  PromptOSAuthResultType,
} from '../../util/os/promptOSAuthMain.main.ts';
import { AxoItem } from '@signalapp/axo/AxoItem';
import { useBackupAuthGate } from '../collie/BackupAuthGate.dom.tsx';
import { OSAuthErrorDialog } from './OSAuthErrorDialog.dom.tsx';

type SignalAccountKeysButtonPropsType = Readonly<{
  i18n: LocalizerType;
  promptOSAuth: (
    reason: PromptOSAuthReasonType
  ) => Promise<PromptOSAuthResultType>;
  onClick: () => void;
}>;

const log = createLogger('SignalAccountKeysButton');

export function SignalAccountKeysButton({
  i18n,
  promptOSAuth,
  onClick: showAccountKeys,
}: SignalAccountKeysButtonPropsType): ReactNode {
  const id = useId();

  const {
    isAuthPending,
    authError,
    clearAuthError,
    requestAuth: onClick,
    passphraseDialog,
  } = useBackupAuthGate({
    i18n,
    reason: 'view-aep',
    promptOSAuth,
    onAuthorized: showAccountKeys,
    logger: log,
    errorThrownMessage: 'Error thrown when requesting OS auth for viewing AEP',
    reportUnauthorizedAsError: true,
  });

  return (
    <>
      <AxoItem.Root disabled={isAuthPending}>
        <AxoItem.Leading>
          <img
            className={tw('min-w-17.5')}
            alt={i18n('icu:Preferences__SignalAccount__label')}
            src="images/signal-login.svg"
            width="70"
            height="40"
          />
        </AxoItem.Leading>
        <AxoItem.Content>
          <AxoItem.Label id={id}>
            {i18n('icu:Preferences__SignalAccount__label')}
          </AxoItem.Label>
          <AxoItem.Description>
            {i18n('icu:Preferences__SignalAccount__description')}
          </AxoItem.Description>
          <AxoItem.HiddenTrigger labelledby={id} onClick={onClick} />
          <AxoItem.Trailing>
            <AxoItem.Arrow />
          </AxoItem.Trailing>
        </AxoItem.Content>
      </AxoItem.Root>
      {passphraseDialog}
      <OSAuthErrorDialog
        i18n={i18n}
        open={authError != null}
        onOpenChange={newOpen => {
          if (!newOpen) {
            clearAuthError();
          }
        }}
      />
    </>
  );
}
