// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { useEffect, useId, useState } from 'react';
import { useSelector } from 'react-redux';

import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { AxoTextField } from '../../axo/fields/AxoTextField.dom.tsx';
import { AxoClickableItem } from '../../axo/items/AxoClickableItem.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import { createLogger } from '../../logging/log.std.ts';
import { update } from '../../services/expiringMessagesDeletion.preload.ts';
import { drop } from '../../util/drop.std.ts';
import { isMessageAgeLimitDays } from '../../util/messageAgeLimit.std.ts';
import { getIntl } from '../selectors/user.std.ts';

const log = createLogger('MessageAgeLimitSettings');

export function SmartMessageAgeLimitSettings(): JSX.Element {
  const i18n = useSelector(getIntl);
  const inputId = useId();
  const [limit, setLimit] = useState<{ days: number | undefined }>();
  const [input, setInput] = useState<string>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadLimit() {
      const days = await window.IPC.getMessageAgeLimitDays();
      if (active) {
        setLimit({ days });
      }
    }
    drop(loadLimit());
    return () => {
      active = false;
    };
  }, []);

  const enteredDays = input && /^[0-9]+$/u.test(input) ? Number(input) : NaN;
  const canSave = input === '' || isMessageAgeLimitDays(enteredDays);

  async function saveLimit() {
    if (!canSave || pending) {
      return;
    }
    const days = input === '' ? undefined : enteredDays;
    setPending(true);
    setFailed(false);
    try {
      await window.IPC.setMessageAgeLimitDays(days);
      setLimit({ days });
      setInput(undefined);
      update();
    } catch (error) {
      log.error('Could not save local message age limit', error);
      setFailed(true);
    }
    setPending(false);
  }

  return (
    <>
      <AxoClickableItem.Root
        label={i18n('icu:Preferences__message-age-limit')}
        value={
          limit?.days === undefined
            ? i18n('icu:off')
            : i18n('icu:MessageAgeLimit__days', { count: limit.days })
        }
        arrow="next"
        disabled={limit === undefined}
        onClick={() => {
          setFailed(false);
          setInput(limit?.days?.toString() ?? '');
        }}
      />
      {input !== undefined && (
        <AxoDialog.Root
          open
          onOpenChange={open => {
            if (!open && !pending) {
              setInput(undefined);
            }
          }}
        >
          <AxoDialog.Content
            size="sm"
            escape={pending ? 'cancel-is-destructive' : 'cancel-is-noop'}
          >
            <AxoDialog.Header>
              <AxoDialog.Title>
                {i18n('icu:Preferences__message-age-limit')}
              </AxoDialog.Title>
            </AxoDialog.Header>
            <AxoDialog.Body>
              <AxoDialog.Description>
                {i18n('icu:Preferences__message-age-limit-description')}
              </AxoDialog.Description>
              <label htmlFor={inputId} className={tw('mt-3 block')}>
                {i18n('icu:MessageAgeLimit__field-days')}
              </label>
              <AxoTextField.Root
                id={inputId}
                value={input}
                onValueChange={setInput}
                maxGraphemes={9}
                maxBytes={9}
                disabled={pending}
              >
                <AxoTextField.Input inputMode="numeric" placeholder="" />
              </AxoTextField.Root>
              {failed && (
                <div role="alert">
                  {i18n('icu:Preferences__message-age-limit-save-error')}
                </div>
              )}
            </AxoDialog.Body>
            <AxoDialog.Footer>
              <AxoDialog.Actions>
                <AxoDialog.Action
                  variant="subtle-secondary"
                  disabled={pending}
                  onClick={() => setInput(undefined)}
                >
                  {i18n('icu:cancel')}
                </AxoDialog.Action>
                <AxoDialog.Action
                  variant={
                    input === '' ? 'strong-primary' : 'strong-destructive'
                  }
                  pending={pending}
                  disabled={!canSave}
                  onClick={() => drop(saveLimit())}
                >
                  {i18n('icu:save')}
                </AxoDialog.Action>
              </AxoDialog.Actions>
            </AxoDialog.Footer>
          </AxoDialog.Content>
        </AxoDialog.Root>
      )}
    </>
  );
}
