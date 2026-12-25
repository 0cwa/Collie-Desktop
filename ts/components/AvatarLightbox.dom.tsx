// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef, useState, type JSX } from 'react';

import lodash from 'lodash';

import type { AvatarColorType } from '../types/Avatar.std.ts';
import { AvatarPreview } from './AvatarPreview.dom.tsx';
import { Lightbox } from './Lightbox.dom.tsx';
import type { LocalizerType } from '../types/Util.std.ts';
import { AxoIconButton } from '@signalapp/axo/AxoIconButton';

const { noop } = lodash;

export type PropsType = {
  avatarPlaceholderGradient?: Readonly<[string, string]>;
  avatarColor?: AvatarColorType;
  avatarUrl?: string;
  avatarExportIdentity?: string;
  conversationTitle?: string;
  hasAvatar?: boolean;
  i18n: LocalizerType;
  isGroup?: boolean;
  noteToSelf?: boolean;
  onSavePhoto?: () => unknown;
  onClose: () => unknown;
};

export function AvatarLightbox(props: PropsType): JSX.Element {
  // A replacement must load its own image before it can be exported.
  return (
    <AvatarLightboxContent
      key={JSON.stringify([
        props.avatarUrl,
        props.avatarExportIdentity,
        props.noteToSelf,
      ])}
      {...props}
    />
  );
}

function AvatarLightboxContent({
  avatarPlaceholderGradient,
  avatarColor,
  avatarUrl,
  avatarExportIdentity,
  conversationTitle,
  hasAvatar,
  i18n,
  isGroup,
  noteToSelf,
  onSavePhoto,
  onClose,
}: PropsType): JSX.Element {
  const [loaded, setLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const canSavePhoto = Boolean(
    loaded &&
    !noteToSelf &&
    hasAvatar &&
    avatarUrl &&
    avatarExportIdentity &&
    onSavePhoto
  );

  return (
    <Lightbox
      closeLightbox={onClose}
      i18n={i18n}
      isViewOnce
      savePhotoAction={
        canSavePhoto ? (
          <AxoIconButton.Root
            label={i18n('icu:AvatarLightbox__savePhoto')}
            variant="implied-secondary"
            size="md"
            symbol="download"
            pending={isSaving}
            disabled={isSaving}
            onClick={() => {
              if (isSavingRef.current) {
                return;
              }
              isSavingRef.current = true;
              setIsSaving(true);
              const savePhoto = async () => {
                try {
                  await onSavePhoto?.();
                } catch {
                  // Keep the action available so a failed export can be retried.
                }
                isSavingRef.current = false;
                setIsSaving(false);
              };
              void savePhoto();
            }}
          />
        ) : undefined
      }
      media={[]}
      playbackDisabled={false}
      saveAttachment={noop}
      toggleForwardMessagesModal={noop}
      onMediaPlaybackStart={noop}
      onNextAttachment={noop}
      onPrevAttachment={noop}
      onSelectAttachment={noop}
      selectedIndex={0}
    >
      <AvatarPreview
        avatarPlaceholderGradient={avatarPlaceholderGradient}
        avatarColor={avatarColor}
        avatarUrl={avatarUrl}
        conversationTitle={conversationTitle}
        hasAvatar={hasAvatar}
        i18n={i18n}
        isGroup={isGroup}
        noteToSelf={noteToSelf}
        onImageLoad={() => setLoaded(true)}
        style={{
          fontSize: '16em',
          width: 'auto',
          minHeight: '64px',
          height: '100%',
          maxHeight: `min(512px, 100%, 100vw)`,
          aspectRatio: '1 / 1',
        }}
      />
    </Lightbox>
  );
}
