// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { JSX } from 'react';
import type { LocalizerType } from '../types/I18N.std.ts';
import { AxoButton } from '../axo/AxoButton.dom.tsx';
import { AxoDialog } from '../axo/dialogs/AxoDialog.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';

export type KeyTransparencyErrorDialogProps = Readonly<{
  i18n: LocalizerType;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onContactSupport: () => void;
  onViewDebugLog: () => void;
}>;

export function KeyTransparencyErrorDialog(
  props: KeyTransparencyErrorDialogProps
): JSX.Element {
  const { i18n, open, onOpenChange, onViewDebugLog, onContactSupport } = props;

  return (
    <AxoDialog.Root open={open} onOpenChange={onOpenChange}>
      <AxoDialog.Content escape="cancel-is-noop" size="md">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:KeyTransparencyErrorDialog__Unavailable')}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            {i18n('icu:KeyTransparencyErrorDialog__DescriptionLocal')}
          </AxoDialog.Description>
          <div className={tw('mt-4')}>
            <AxoButton.Root
              variant="subtle-secondary"
              size="md"
              onClick={onViewDebugLog}
            >
              {i18n('icu:debugLogOpen')}
            </AxoButton.Root>
          </div>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action
              variant="subtle-secondary"
              onClick={() => onOpenChange(false)}
            >
              {i18n('icu:KeyTransparencyErrorDialog__Cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              arrow="external-link"
              onClick={onContactSupport}
            >
              {i18n('icu:debugLogCollieSupport')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
