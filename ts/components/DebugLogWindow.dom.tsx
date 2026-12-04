// Copyright 2015 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import type { LocalizerType } from '../types/Util.std.ts';
import { Button, ButtonVariant } from './Button.dom.tsx';
import { Spinner } from './Spinner.dom.tsx';
import { useEscapeHandling } from '../hooks/useEscapeHandling.dom.ts';

type ActionError =
  | 'icu:debugLogSaveFailed'
  | 'icu:debugLogRevealFailed'
  | 'icu:debugLogSupportFailed';

export type PropsType = {
  closeWindow: () => unknown;
  i18n: LocalizerType;
  fetchLogs: () => Promise<string>;
  saveLog: () => Promise<boolean>;
  revealSavedFile: () => Promise<void>;
  openSupport: () => Promise<void>;
};

export function DebugLogWindow({
  closeWindow,
  i18n,
  fetchLogs,
  saveLog,
  revealSavedFile,
  openSupport,
}: PropsType): JSX.Element {
  const [preview, setPreview] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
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

  async function handleSave(): Promise<void> {
    setSaving(true);
    setActionError(undefined);
    try {
      if (await saveLog()) {
        setSaved(true);
      }
    } catch {
      setActionError('icu:debugLogSaveFailed');
    }
    setSaving(false);
  }

  return (
    <div className="DebugLogWindow">
      <div>
        <h1 className="DebugLogWindow__title">{i18n('icu:debugLog')}</h1>
        <p className="DebugLogWindow__subtitle">
          {i18n('icu:debugLogLocalExplanation')}
        </p>
      </div>
      {loadFailed && <p role="alert">{i18n('icu:debugLogLoadFailed')}</p>}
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
      {actionError && <p role="alert">{i18n(actionError)}</p>}
      <div className="DebugLogWindow__footer">
        <Button onClick={closeWindow} variant={ButtonVariant.Secondary}>
          {i18n('icu:close')}
        </Button>
        <Button
          onClick={async () => {
            setActionError(undefined);
            try {
              await openSupport();
            } catch {
              setActionError('icu:debugLogSupportFailed');
            }
          }}
          variant={ButtonVariant.Secondary}
        >
          {i18n('icu:debugLogCollieSupport')}
        </Button>
        {saved && (
          <Button
            disabled={saving}
            onClick={async () => {
              setActionError(undefined);
              try {
                await revealSavedFile();
              } catch {
                setActionError('icu:debugLogRevealFailed');
              }
            }}
            variant={ButtonVariant.Secondary}
          >
            {i18n('icu:debugLogRevealSavedFile')}
          </Button>
        )}
        <Button disabled={preview === undefined || saving} onClick={handleSave}>
          {i18n('icu:debugLogSaveLocal')}
        </Button>
      </div>
    </div>
  );
}
