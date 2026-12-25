// Copyright 2015 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import type { LocalizerType } from '../types/Util.std.ts';
import { AxoButton } from '@signalapp/axo/AxoButton';
import { AxoSymbol } from '@signalapp/axo/AxoSymbol';
import { tw } from '@signalapp/axo/tw';
import { Spinner } from './Spinner.dom.tsx';
import { useEscapeHandling } from '../hooks/useEscapeHandling.dom.ts';

type ActionError =
  | 'icu:debugLogSaveFailed'
  | 'icu:debugLogFileAccessLost'
  | 'icu:debugLogRevealFailed'
  | 'icu:debugLogSupportFailed';

export type SaveLogResult = boolean | 'file-access-lost';

export type PropsType = {
  closeWindow: () => unknown;
  i18n: LocalizerType;
  fetchLogs: () => Promise<string>;
  saveLog: () => Promise<SaveLogResult>;
  getSavedPath?: () => Promise<string | undefined>;
  revealSavedFile: () => Promise<void>;
  openSupport: () => Promise<void>;
};

export function DebugLogWindow({
  closeWindow,
  i18n,
  fetchLogs,
  saveLog,
  getSavedPath,
  revealSavedFile,
  openSupport,
}: PropsType): JSX.Element {
  const [preview, setPreview] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [savedPath, setSavedPath] = useState<string>();
  const [copiedPath, setCopiedPath] = useState(false);
  const [actionError, setActionError] = useState<ActionError>();

  useEscapeHandling(closeWindow);

  useEffect(() => {
    let canceled = false;

    async function loadPreview(): Promise<void> {
      try {
        const text = await fetchLogs();
        if (!canceled) {
          const linesToShow = Math.ceil(Math.min(window.innerHeight, 2000) / 5);
          const lines = text.split(/\n/g, linesToShow + 1);
          setPreview(
            lines.length > linesToShow
              ? `${lines.slice(0, linesToShow).join('\n')}\n\n${i18n('icu:debugLogPreviewFooter')}`
              : text
          );
        }
      } catch {
        if (!canceled) {
          setLoadFailed(true);
        }
      }
    }

    void loadPreview();
    return () => {
      canceled = true;
    };
  }, [fetchLogs, i18n]);

  useEffect(() => {
    if (!copiedPath) {
      return undefined;
    }
    const timer = setTimeout(() => setCopiedPath(false), 2500);
    return () => clearTimeout(timer);
  }, [copiedPath]);

  async function handleSave(): Promise<void> {
    setSaving(true);
    setActionError(undefined);
    setCopiedPath(false);
    try {
      const result = await saveLog();
      if (result === 'file-access-lost') {
        setActionError('icu:debugLogFileAccessLost');
      } else if (result) {
        setSaved(true);
        const path = await getSavedPath?.().catch(() => undefined);
        setSavedPath(path);
      }
    } catch {
      setActionError('icu:debugLogSaveFailed');
    }
    setSaving(false);
  }

  async function handleCopyPath(): Promise<void> {
    if (!savedPath) {
      return;
    }
    try {
      await navigator.clipboard.writeText(savedPath);
      setCopiedPath(true);
    } catch {
      setCopiedPath(false);
    }
  }

  return (
    <div className="DebugLogWindow">
      <div className="DebugLogWindow__header">
        <h1 className="DebugLogWindow__title">{i18n('icu:debugLog')}</h1>
        <p className="DebugLogWindow__subtitle">
          {i18n('icu:debugLogLocalExplanation')}
        </p>
      </div>
      {loadFailed && (
        <p className="DebugLogWindow__error" role="alert">
          {i18n('icu:debugLogLoadFailed')}
        </p>
      )}
      {preview === undefined && !loadFailed && (
        <div className="DebugLogWindow__container" role="status">
          <Spinner svgSize="normal" ariaLabel={i18n('icu:loading')} />
        </div>
      )}
      {preview !== undefined && (
        <div className="DebugLogWindow__scroll_area">
          <pre className="DebugLogWindow__scroll_area__text">{preview}</pre>
        </div>
      )}
      {saved && (
        <div className="DebugLogWindow__saved_banner" role="status">
          <div className={tw('flex min-w-0 flex-1 items-start gap-2')}>
            <span
              aria-hidden
              className={tw('mt-0.5 shrink-0 text-affirmative')}
            >
              <AxoSymbol.Icon symbol="check" size={16} label={null} />
            </span>
            <span
              className={tw(
                'min-w-0 flex-1 type-body-small break-all text-primary'
              )}
            >
              {savedPath
                ? i18n('icu:debugLogSavedBanner', { path: savedPath })
                : i18n('icu:debugLogRevealSavedFile')}
            </span>
          </div>
          <div className={tw('flex shrink-0 flex-wrap items-center gap-2')}>
            {savedPath && (
              <AxoButton.Root
                variant="subtle-secondary"
                size="sm"
                symbol={copiedPath ? 'check' : 'copy'}
                disabled={saving}
                onClick={handleCopyPath}
              >
                {copiedPath
                  ? i18n('icu:debugLogPathCopied')
                  : i18n('icu:debugLogCopyPath')}
              </AxoButton.Root>
            )}
            <AxoButton.Root
              variant="subtle-secondary"
              size="sm"
              symbol="folder"
              disabled={saving}
              onClick={async () => {
                setActionError(undefined);
                try {
                  await revealSavedFile();
                } catch {
                  setActionError('icu:debugLogRevealFailed');
                }
              }}
            >
              {i18n('icu:debugLogRevealSavedFile')}
            </AxoButton.Root>
          </div>
        </div>
      )}
      {actionError && (
        <p className="DebugLogWindow__error" role="alert">
          {i18n(actionError)}
        </p>
      )}
      <div className="DebugLogWindow__footer">
        <div className="DebugLogWindow__footer__external">
          <AxoButton.Root
            variant="implied-secondary"
            size="md"
            arrow="external-link"
            onClick={async () => {
              setActionError(undefined);
              try {
                await openSupport();
              } catch {
                setActionError('icu:debugLogSupportFailed');
              }
            }}
          >
            {i18n('icu:debugLogCollieSupport')}
          </AxoButton.Root>
        </div>
        <div className="DebugLogWindow__footer__actions">
          <AxoButton.Root
            variant="subtle-secondary"
            size="md"
            onClick={closeWindow}
          >
            {i18n('icu:close')}
          </AxoButton.Root>
          <AxoButton.Root
            variant="strong-primary"
            size="md"
            disabled={preview === undefined}
            pending={saving}
            onClick={handleSave}
          >
            {i18n('icu:debugLogSaveLocal')}
          </AxoButton.Root>
        </div>
      </div>
    </div>
  );
}
