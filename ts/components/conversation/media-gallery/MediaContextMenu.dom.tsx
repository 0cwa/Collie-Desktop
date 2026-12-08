// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import type { ReactNode, JSX } from 'react';

import type { LocalizerType } from '../../../types/Util.std.ts';
import { AxoContextMenu } from '../../../axo/menus/AxoContextMenu.dom.tsx';
import { DeleteAttachmentConfirmationDialog } from '../../DeleteAttachmentConfirmationDialog.dom.tsx';

export type PropsType = Readonly<{
  i18n: LocalizerType;
  children: ReactNode;

  showMessage: () => void;

  removeAttachment?: () => void;
  removeAttachmentFromDevice?: () => void;
  saveAttachment?: () => void;
  forwardAttachment?: () => void;
  copyLink?: () => void;
  messageContact?: () => void;
}>;

export function MediaContextMenu(props: PropsType): JSX.Element {
  const {
    i18n,
    children,

    showMessage,
    saveAttachment,
    forwardAttachment,
    removeAttachment,
    removeAttachmentFromDevice,
    copyLink,
    messageContact,
  } = props;

  const [confirmation, setConfirmation] = useState<'device' | 'delete' | null>(
    null
  );
  const confirmAction =
    confirmation === 'device' ? removeAttachmentFromDevice : removeAttachment;

  return (
    <>
      {confirmAction && (
        <DeleteAttachmentConfirmationDialog
          i18n={i18n}
          deviceOnly={confirmation === 'device'}
          onDestroyAttachment={confirmAction}
          open={confirmation != null}
          onOpenChange={open => {
            if (!open) {
              setConfirmation(null);
            }
          }}
        />
      )}
      <AxoContextMenu.Root>
        <AxoContextMenu.Trigger>{children}</AxoContextMenu.Trigger>
        <AxoContextMenu.Content>
          <AxoContextMenu.Item
            symbol="message-arrow-forward"
            onSelect={showMessage}
          >
            {i18n('icu:MediaGallery__ContextMenu__ViewInChat')}
          </AxoContextMenu.Item>
          {forwardAttachment && (
            <AxoContextMenu.Item symbol="forward" onSelect={forwardAttachment}>
              {i18n('icu:MediaGallery__ContextMenu__Forward')}
            </AxoContextMenu.Item>
          )}
          {saveAttachment && (
            <AxoContextMenu.Item symbol="download" onSelect={saveAttachment}>
              {i18n('icu:MediaGallery__ContextMenu__Save')}
            </AxoContextMenu.Item>
          )}
          {messageContact && (
            <AxoContextMenu.Item symbol="message" onSelect={messageContact}>
              {i18n('icu:MediaGallery__ContextMenu__Send')}
            </AxoContextMenu.Item>
          )}
          {copyLink && (
            <AxoContextMenu.Item symbol="copy" onSelect={copyLink}>
              {i18n('icu:MediaGallery__ContextMenu__Copy')}
            </AxoContextMenu.Item>
          )}

          {(removeAttachmentFromDevice || removeAttachment) && (
            <>
              <AxoContextMenu.Separator />

              {removeAttachmentFromDevice && (
                <AxoContextMenu.Item
                  symbol="file-slash"
                  onSelect={() => setConfirmation('device')}
                >
                  {i18n('icu:MediaGallery__ContextMenu__RemoveFromDevice')}
                </AxoContextMenu.Item>
              )}
              {removeAttachment && (
                <AxoContextMenu.Item
                  symbol="trash"
                  variant="destructive"
                  onSelect={() => setConfirmation('delete')}
                >
                  {i18n('icu:MediaGallery__ContextMenu__Delete')}
                </AxoContextMenu.Item>
              )}
            </>
          )}
        </AxoContextMenu.Content>
      </AxoContextMenu.Root>
    </>
  );
}
