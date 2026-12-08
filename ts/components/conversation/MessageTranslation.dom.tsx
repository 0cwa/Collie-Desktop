// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useEffect, useRef, useState, type JSX, type MouseEvent } from 'react';

import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoSymbol } from '../../axo/AxoSymbol.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import {
  LOCAL_TRANSLATION_TARGET_LANGUAGE,
  type LocalTranslationResult,
} from '../../util/localTranslation.std.ts';
import { missingCaseError } from '../../util/missingCaseError.std.ts';

export type Props = Readonly<{
  i18n: LocalizerType;
  result: LocalTranslationResult;
  onRetry?: () => void;
  onHide?: () => void;
}>;

function getAnnouncement(
  i18n: LocalizerType,
  result: LocalTranslationResult
): string {
  switch (result.type) {
    case 'pending':
      return i18n('icu:LocalTranslation__pending');
    case 'translated':
      return i18n('icu:LocalTranslation__ready');
    case 'unavailable':
      return i18n('icu:LocalTranslation__unavailable');
    default:
      throw missingCaseError(result);
  }
}

function stopBubbleInteraction(event: MouseEvent): void {
  event.stopPropagation();
}

export function MessageTranslation({
  i18n,
  result,
  onRetry,
  onHide,
}: Props): JSX.Element {
  const previousTypeRef = useRef<LocalTranslationResult['type']>(result.type);
  const [announcement, setAnnouncement] = useState<string>(() =>
    getAnnouncement(i18n, result)
  );

  // Announce translation state transitions once instead of turning the entire
  // translated message into a persistent live region.
  useEffect(() => {
    if (previousTypeRef.current === result.type) {
      return;
    }
    previousTypeRef.current = result.type;
    setAnnouncement(getAnnouncement(i18n, result));
  }, [i18n, result]);

  const targetLang =
    result.type === 'translated'
      ? (result.language ?? LOCAL_TRANSLATION_TARGET_LANGUAGE)
      : undefined;

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events,jsx-a11y/no-static-element-interactions -- prevents bubble click/double-click actions while interacting with translation text or controls
    <div
      className="module-message__translation"
      onClick={stopBubbleInteraction}
      onDoubleClick={stopBubbleInteraction}
    >
      <span className={tw('sr-only')} role="status" aria-live="polite">
        {announcement}
      </span>

      {result.type === 'translated' ? (
        <>
          <div className="module-message__translation-header">
            <span className="module-message__translation-label">
              <AxoSymbol.InlineGlyph symbol="globe" label={null} />
              <span>{i18n('icu:LocalTranslation__result-label')}</span>
            </span>
            {onHide ? (
              <AxoButton.Root
                variant="implied-secondary"
                size="sm"
                onClick={event => {
                  event.stopPropagation();
                  onHide();
                }}
              >
                {i18n('icu:LocalTranslation__hide')}
              </AxoButton.Root>
            ) : null}
          </div>
          <div
            className="module-message__translation-body"
            lang={targetLang}
            dir="auto"
          >
            {result.text}
          </div>
        </>
      ) : null}

      {result.type === 'pending' ? (
        <div className="module-message__translation-header">
          <span className="module-message__translation-label">
            <AxoSymbol.InlineGlyph symbol="globe" label={null} />
            <span>{i18n('icu:LocalTranslation__pending')}</span>
          </span>
          {onHide ? (
            <AxoButton.Root
              variant="implied-secondary"
              size="sm"
              onClick={event => {
                event.stopPropagation();
                onHide();
              }}
            >
              {i18n('icu:cancel')}
            </AxoButton.Root>
          ) : null}
        </div>
      ) : null}

      {result.type === 'unavailable' ? (
        <div className="module-message__translation-error">
          <span className="module-message__translation-label module-message__translation-label--error">
            <AxoSymbol.InlineGlyph symbol="error-circle" label={null} />
            <span>{i18n('icu:LocalTranslation__unavailable')}</span>
          </span>
          {onRetry || onHide ? (
            <div className="module-message__translation-actions">
              {onRetry ? (
                <AxoButton.Root
                  variant="subtle-secondary"
                  size="sm"
                  onClick={event => {
                    event.stopPropagation();
                    onRetry();
                  }}
                >
                  {i18n('icu:LocalTranslation__retry')}
                </AxoButton.Root>
              ) : null}
              {onHide ? (
                <AxoButton.Root
                  variant="implied-secondary"
                  size="sm"
                  onClick={event => {
                    event.stopPropagation();
                    onHide();
                  }}
                >
                  {i18n('icu:LocalTranslation__dismiss')}
                </AxoButton.Root>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
