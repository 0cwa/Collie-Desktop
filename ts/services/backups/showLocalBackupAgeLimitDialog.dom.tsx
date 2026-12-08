// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { useId, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { AxoTextField } from '../../axo/fields/AxoTextField.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { isMessageAgeLimitDays } from '../../util/messageAgeLimit.std.ts';
import { AppProvider } from '../../windows/AppProvider.dom.tsx';

function LocalBackupAgeLimitDialog({
  deviceLimitDays,
  finish,
}: {
  deviceLimitDays: number;
  finish: (ageLimitDays: number | undefined) => void;
}): JSX.Element {
  const { i18n } = window.SignalContext;
  const [input, setInput] = useState(String(deviceLimitDays));
  const inputId = useId();
  const formId = useId();
  const days = /^[0-9]+$/u.test(input) ? Number(input) : NaN;
  const isValid = isMessageAgeLimitDays(days) && days <= deviceLimitDays;

  return (
    <AxoDialog.Root
      open
      onOpenChange={open => {
        if (!open) {
          finish(undefined);
        }
      }}
    >
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:LocalBackupImport__age-limit')}
          </AxoDialog.Title>
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            {i18n('icu:LocalBackupImport__age-limit-description', {
              age: i18n('icu:MessageAgeLimit__days', {
                count: deviceLimitDays,
              }),
            })}
          </AxoDialog.Description>
          <form
            id={formId}
            className={tw('mt-4 flex flex-col gap-1.5')}
            onSubmit={event => {
              event.preventDefault();
              if (isValid) {
                finish(days);
              }
            }}
          >
            <label
              htmlFor={inputId}
              className={tw('type-body-small font-medium text-secondary')}
            >
              {i18n('icu:MessageAgeLimit__field-days')}
            </label>
            <AxoTextField.Root
              id={inputId}
              value={input}
              onValueChange={setInput}
              maxGraphemes={9}
              maxBytes={9}
            >
              <AxoTextField.Input
                inputMode="numeric"
                placeholder=""
                autoFocus
              />
              {!isValid && (
                <AxoTextField.ValidationError>
                  <span role="alert">
                    {i18n('icu:LocalBackupImport__age-limit-invalid', {
                      max: deviceLimitDays,
                    })}
                  </span>
                </AxoTextField.ValidationError>
              )}
            </AxoTextField.Root>
          </form>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action
              variant="subtle-secondary"
              onClick={() => finish(undefined)}
            >
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              type="submit"
              form={formId}
              disabled={!isValid}
            >
              {i18n('icu:LocalBackupImport__age-limit-continue')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

export function showLocalBackupAgeLimitDialog(
  deviceLimitDays: number
): Promise<number | undefined> {
  return new Promise(resolve => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const finish = (days: number | undefined) => {
      if (!container.isConnected) {
        return;
      }
      root.unmount();
      container.remove();
      resolve(days);
    };
    root.render(
      <AppProvider>
        <LocalBackupAgeLimitDialog
          deviceLimitDays={deviceLimitDays}
          finish={finish}
        />
      </AppProvider>
    );
  });
}
