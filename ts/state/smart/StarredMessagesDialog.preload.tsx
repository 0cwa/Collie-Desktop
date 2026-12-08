// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, type JSX } from 'react';
import { useSelector } from 'react-redux';
import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { getIntl } from '../selectors/user.std.ts';
import { SmartStarredMessagesPanel } from './StarredMessagesPanel.preload.tsx';

export type SmartStarredMessagesDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
}>;

export const SmartStarredMessagesDialog = memo(
  function SmartStarredMessagesDialog({
    open,
    onOpenChange,
  }: SmartStarredMessagesDialogProps): JSX.Element | null {
    const i18n = useSelector(getIntl);

    if (!open) {
      return null;
    }

    return (
      <AxoDialog.Root open={open} onOpenChange={onOpenChange}>
        <AxoDialog.Content
          size="fit"
          escape="cancel-is-noop"
          disableMissingAriaDescriptionWarning
        >
          <div
            className={tw(
              'flex h-[min(640px,calc(100vh-48px))] w-[min(560px,calc(100vw-24px))] flex-col overflow-hidden'
            )}
          >
            <AxoDialog.Header>
              <AxoDialog.Title>
                {i18n('icu:StarredMessagesPanel__Title')}
              </AxoDialog.Title>
              <AxoDialog.Close />
            </AxoDialog.Header>
            <div className={tw('flex min-h-0 flex-1 flex-col')}>
              <SmartStarredMessagesPanel
                hideHeader
                onJumpComplete={() => onOpenChange(false)}
              />
            </div>
          </div>
        </AxoDialog.Content>
      </AxoDialog.Root>
    );
  }
);
