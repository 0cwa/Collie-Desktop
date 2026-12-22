// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Adapted from Wren (Cole Munz, AGPL-3.0-only), commit ccedc99259ae5142.

import { useId, useEffect, useState } from 'react';
import type { JSX } from 'react';

import type { LocalizerType } from '../../types/Util.std.ts';
import type {
  PassphraseLockErrorType,
  PassphraseLockResultType,
  PassphraseLockStatusType,
} from '../../passphraseLock/types.std.ts';
import {
  MAX_PASSPHRASE_BYTES,
  MAX_PASSPHRASE_GRAPHEMES,
} from '../../passphraseLock/types.std.ts';
import {
  DEFAULT_RUNNING_LOCK_SETTINGS,
  IDLE_MINUTES,
  type RunningLockSettingsType,
} from '../../passphraseLock/runningLockPolicy.std.ts';
import { AxoCheckbox } from '../../axo/AxoCheckbox.dom.tsx';
import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { AxoPasswordField } from '../../axo/fields/AxoPasswordField.dom.tsx';
import { AxoItem } from '../../axo/items/AxoItem.dom.tsx';
import { AxoSelectItem } from '../../axo/items/AxoSelectItem.dom.tsx';
import { AxoSwitchItem } from '../../axo/items/AxoSwitchItem.dom.tsx';
import { drop } from '../../util/drop.std.ts';
import { tw } from '../../axo/tw.dom.tsx';

type ModeType = 'enable' | 'change' | 'disable' | 'fingerprint';

type PropsType = Readonly<{
  i18n: LocalizerType;
}>;

const EMPTY_STATUS: PassphraseLockStatusType = {
  available: false,
  enabled: false,
  pending: false,
  running: DEFAULT_RUNNING_LOCK_SETTINGS,
  noticesScreenLock: false,
  hasFingerprint: false,
};

const ERROR_MESSAGES: Record<
  PassphraseLockErrorType,
  (i18n: LocalizerType) => string
> = {
  'wrong-passphrase': i18n =>
    i18n('icu:Preferences__passphrase-lock__wrong-passphrase'),
  'too-short': i18n => i18n('icu:Preferences__passphrase-lock__too-short'),
  busy: i18n => i18n('icu:Preferences__passphrase-lock__busy'),
  unsupported: i18n => i18n('icu:Preferences__passphrase-lock__unsupported'),
  'recovery-pending': i18n =>
    i18n('icu:Preferences__passphrase-lock__recovery-pending'),
  'durability-uncertain': i18n =>
    i18n('icu:Preferences__passphrase-lock__durability-uncertain'),
  failed: i18n => i18n('icu:Preferences__passphrase-lock__failed'),
};

export function PassphraseLockSettings({ i18n }: PropsType): JSX.Element {
  const [status, setStatus] = useState<PassphraseLockStatusType>();
  const [mode, setMode] = useState<ModeType>();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const currentId = useId();
  const nextId = useId();
  const confirmationId = useId();
  const understoodId = useId();
  const formId = useId();

  useEffect(() => {
    let active = true;
    const loadStatus = async () => {
      try {
        const nextStatus = await window.IPC.passphraseLock.getStatus();
        if (active) {
          setStatus(nextStatus);
        }
      } catch {
        if (active) {
          setStatus(EMPTY_STATUS);
        }
      }
    };
    void loadStatus();
    return () => {
      active = false;
    };
  }, []);

  const close = () => {
    setMode(undefined);
    setCurrent('');
    setNext('');
    setConfirmation('');
    setUnderstood(false);
    setError(undefined);
  };

  const open = (nextMode: ModeType) => {
    setError(undefined);
    setMode(nextMode);
  };

  const showError = (result: PassphraseLockResultType) => {
    if (result.ok) {
      return;
    }
    if (result.status) {
      setStatus(result.status);
    }
    setError(ERROR_MESSAGES[result.error](i18n));
  };

  let canSubmit = false;
  if (mode === 'enable') {
    canSubmit = next.length > 0 && confirmation.length > 0 && understood;
  } else if (mode === 'change') {
    canSubmit =
      current.length > 0 && next.length > 0 && confirmation.length > 0;
  } else if (mode === 'disable' || mode === 'fingerprint') {
    canSubmit = current.length > 0;
  }

  const submit = async () => {
    if (mode == null || pending) {
      return;
    }
    if (!canSubmit) {
      return;
    }
    if ((mode === 'enable' || mode === 'change') && next !== confirmation) {
      setError(i18n('icu:Preferences__passphrase-lock__mismatch'));
      return;
    }

    setPending(true);
    setError(undefined);
    try {
      let result: PassphraseLockResultType;
      if (mode === 'enable') {
        result = await window.IPC.passphraseLock.enable(next);
      } else if (mode === 'change') {
        result = await window.IPC.passphraseLock.change(current, next);
      } else if (mode === 'fingerprint') {
        result = await window.IPC.passphraseLock.turnOnFingerprint(current);
      } else {
        result = await window.IPC.passphraseLock.disable(current);
      }
      if (result.ok) {
        setStatus(result.status);
        close();
      } else {
        showError(result);
      }
    } catch {
      setError(i18n('icu:Preferences__passphrase-lock__failed'));
    }
    setPending(false);
  };

  let title = i18n('icu:Preferences__passphrase-lock__disable-title');
  if (mode === 'enable') {
    title = i18n('icu:Preferences__passphrase-lock__enable-title');
  } else if (mode === 'change') {
    title = i18n('icu:Preferences__passphrase-lock__change-title');
  } else if (mode === 'fingerprint') {
    title = i18n('icu:PassphraseLock__fingerprint-label');
  }

  const renderPassword = (
    id: string,
    label: string,
    value: string,
    onValueChange: (value: string) => void,
    autoComplete: 'current-password' | 'new-password',
    autoFocus = false
  ) => (
    <div className={tw('flex flex-col gap-1')}>
      <label htmlFor={id} className={tw('type-body-small')}>
        {label}
      </label>
      <AxoPasswordField.Root
        id={id}
        value={value}
        onValueChange={onValueChange}
        maxBytes={MAX_PASSPHRASE_BYTES}
        maxGraphemes={MAX_PASSPHRASE_GRAPHEMES}
        disabled={pending}
      >
        <AxoPasswordField.Input
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          placeholder={label}
        />
        <AxoPasswordField.Reveal />
      </AxoPasswordField.Root>
    </div>
  );

  const description = status?.enabled
    ? i18n('icu:Preferences__passphrase-lock__description-on')
    : i18n('icu:Preferences__passphrase-lock__description-off');

  let rowDescription = i18n('icu:Preferences__passphrase-lock__loading');
  if (status != null) {
    if (status.pending) {
      rowDescription = i18n('icu:Preferences__passphrase-lock__restart-needed');
    } else if (!status.available) {
      rowDescription = status.enabled
        ? i18n('icu:Preferences__passphrase-lock__wallet-needed')
        : i18n('icu:Preferences__passphrase-lock__unavailable');
    } else {
      rowDescription = description;
    }
  }

  let actions: JSX.Element | null = null;
  if (status?.pending) {
    actions = (
      <AxoItem.Action
        variant="subtle-secondary"
        onClick={() => window.SignalContext.restartApp()}
      >
        {i18n('icu:Preferences__passphrase-lock__restart-button')}
      </AxoItem.Action>
    );
  } else if (status?.enabled) {
    actions = (
      <>
        <AxoItem.Action
          variant="subtle-secondary"
          onClick={() => open('change')}
        >
          {i18n('icu:Preferences__passphrase-lock__change-button')}
        </AxoItem.Action>
        {status.available && (
          <AxoItem.Action
            variant="subtle-destructive"
            onClick={() => open('disable')}
          >
            {i18n('icu:Preferences__passphrase-lock__disable-button')}
          </AxoItem.Action>
        )}
      </>
    );
  } else if (status?.available) {
    actions = (
      <AxoItem.Action variant="subtle-secondary" onClick={() => open('enable')}>
        {i18n('icu:Preferences__passphrase-lock__enable-button')}
      </AxoItem.Action>
    );
  }

  let submitLabel = i18n('icu:Preferences__passphrase-lock__disable-button');
  if (mode === 'enable' || mode === 'fingerprint') {
    submitLabel = i18n('icu:Preferences__passphrase-lock__enable-button');
  } else if (mode === 'change') {
    submitLabel = i18n('icu:Preferences__passphrase-lock__save-button');
  }

  return (
    <>
      <AxoItem.Root
        disabled={status == null || (!status.available && !status.enabled)}
      >
        <AxoItem.Content>
          <AxoItem.Label>
            {i18n('icu:Preferences__passphrase-lock__label')}
          </AxoItem.Label>
          <AxoItem.Description>{rowDescription}</AxoItem.Description>
          <AxoItem.Accessory>{actions}</AxoItem.Accessory>
        </AxoItem.Content>
      </AxoItem.Root>

      {status?.enabled && (
        <RunningLockSettings
          i18n={i18n}
          status={status}
          onStatusChange={setStatus}
          onTurnOnFingerprint={() => open('fingerprint')}
        />
      )}

      {mode != null && (
        <AxoDialog.Root
          open
          onOpenChange={openState => {
            if (!openState && !pending) {
              close();
            }
          }}
        >
          <AxoDialog.Content
            size="sm"
            escape={pending ? 'cancel-is-destructive' : 'cancel-is-noop'}
          >
            <AxoDialog.Header>
              <AxoDialog.Title>{title}</AxoDialog.Title>
              {!pending && <AxoDialog.Close />}
            </AxoDialog.Header>
            <AxoDialog.Body padding="md">
              <form
                id={formId}
                className={tw('flex flex-col gap-4')}
                onSubmit={event => {
                  event.preventDefault();
                  void submit();
                }}
              >
                {mode === 'enable' && (
                  <>
                    <AxoDialog.Description>
                      {i18n(
                        'icu:Preferences__passphrase-lock__enable-disclaimer'
                      )}
                    </AxoDialog.Description>
                    <div className={tw('flex items-start gap-3')}>
                      <div className={tw('flex h-5 shrink-0 items-center')}>
                        <AxoCheckbox.Root
                          id={understoodId}
                          variant="square"
                          checked={understood}
                          disabled={pending}
                          onCheckedChange={setUnderstood}
                        />
                      </div>
                      <label
                        htmlFor={understoodId}
                        className={tw('type-body-medium text-primary')}
                      >
                        {i18n('icu:Preferences__passphrase-lock__understand')}
                      </label>
                    </div>
                  </>
                )}
                {mode === 'change' && (
                  <AxoDialog.Description>
                    {i18n(
                      'icu:Preferences__passphrase-lock__change-description'
                    )}
                  </AxoDialog.Description>
                )}
                {mode === 'disable' && (
                  <AxoDialog.Description>
                    {i18n(
                      'icu:Preferences__passphrase-lock__disable-description'
                    )}
                  </AxoDialog.Description>
                )}
                {mode === 'fingerprint' && (
                  <AxoDialog.Description>
                    {i18n('icu:PassphraseLock__fingerprint-confirm')}
                  </AxoDialog.Description>
                )}
                {mode !== 'enable' &&
                  renderPassword(
                    currentId,
                    i18n('icu:Preferences__passphrase-lock__current-label'),
                    current,
                    setCurrent,
                    'current-password',
                    true
                  )}
                {(mode === 'enable' || mode === 'change') && (
                  <>
                    {renderPassword(
                      nextId,
                      i18n('icu:Preferences__passphrase-lock__new-label'),
                      next,
                      setNext,
                      'new-password',
                      mode === 'enable'
                    )}
                    {renderPassword(
                      confirmationId,
                      i18n('icu:Preferences__passphrase-lock__confirm-label'),
                      confirmation,
                      setConfirmation,
                      'new-password'
                    )}
                  </>
                )}
                {error != null && (
                  <div
                    role="alert"
                    className={tw('type-body-small text-destructive')}
                  >
                    {error}
                  </div>
                )}
              </form>
            </AxoDialog.Body>
            <AxoDialog.Footer>
              <AxoDialog.Actions>
                <AxoDialog.Action
                  variant="subtle-secondary"
                  disabled={pending}
                  onClick={close}
                >
                  {i18n('icu:cancel')}
                </AxoDialog.Action>
                <AxoDialog.Action
                  variant={
                    mode === 'disable' ? 'strong-destructive' : 'strong-primary'
                  }
                  type="submit"
                  form={formId}
                  pending={pending}
                  disabled={!canSubmit}
                >
                  {submitLabel}
                </AxoDialog.Action>
              </AxoDialog.Actions>
            </AxoDialog.Footer>
          </AxoDialog.Content>
        </AxoDialog.Root>
      )}
    </>
  );
}

function RunningLockSettings({
  i18n,
  status,
  onStatusChange,
  onTurnOnFingerprint,
}: Readonly<{
  i18n: LocalizerType;
  status: PassphraseLockStatusType;
  onStatusChange: (status: PassphraseLockStatusType) => void;
  onTurnOnFingerprint: () => void;
}>): JSX.Element {
  const [error, setError] = useState<string>();
  const { running } = status;

  const change = async (settings: Partial<RunningLockSettingsType>) => {
    setError(undefined);
    try {
      const result = await window.IPC.passphraseLock.setRunning({
        ...running,
        ...settings,
      });
      if (result.ok) {
        onStatusChange(result.status);
      } else {
        setError(ERROR_MESSAGES[result.error](i18n));
      }
    } catch {
      setError(i18n('icu:Preferences__passphrase-lock__failed'));
    }
  };

  return (
    <>
      <AxoSelectItem.Root
        label={i18n('icu:PassphraseLock__mode-label')}
        description={
          running.mode === 'cover'
            ? i18n('icu:PassphraseLock__mode-cover-description')
            : i18n('icu:PassphraseLock__mode-close-description')
        }
        placeholder=""
        value={running.mode}
        onValueChange={mode =>
          drop(change({ mode: mode === 'close' ? 'close' : 'cover' }))
        }
        options={[
          { label: i18n('icu:PassphraseLock__mode-cover'), value: 'cover' },
          { label: i18n('icu:PassphraseLock__mode-close'), value: 'close' },
        ]}
      />
      <AxoSelectItem.Root
        label={i18n('icu:PassphraseLock__idle-label')}
        description={i18n('icu:PassphraseLock__idle-description')}
        placeholder=""
        value={String(running.idleMinutes)}
        onValueChange={value => {
          const idleMinutes = IDLE_MINUTES.find(
            minutes => String(minutes) === value
          );
          if (idleMinutes !== undefined) {
            drop(change({ idleMinutes }));
          }
        }}
        options={IDLE_MINUTES.map(minutes => ({
          label:
            minutes === 0
              ? i18n('icu:PassphraseLock__idle-never')
              : i18n('icu:PassphraseLock__idle-minutes', { minutes }),
          value: String(minutes),
        }))}
      />
      <AxoSwitchItem.Root
        label={i18n('icu:PassphraseLock__computer-label')}
        description={
          status.noticesScreenLock
            ? i18n('icu:PassphraseLock__computer-description')
            : i18n('icu:PassphraseLock__computer-sleep-description')
        }
        checked={running.withComputer}
        onCheckedChange={withComputer => drop(change({ withComputer }))}
      />
      {running.mode === 'cover' &&
        (status.hasFingerprint || running.fingerprint) && (
          <AxoSwitchItem.Root
            label={i18n('icu:PassphraseLock__fingerprint-label')}
            description={i18n('icu:PassphraseLock__fingerprint-description')}
            checked={running.fingerprint}
            onCheckedChange={checked => {
              if (checked) {
                onTurnOnFingerprint();
              } else {
                drop(change({ fingerprint: false }));
              }
            }}
          />
        )}
      <AxoItem.Root>
        <AxoItem.Content>
          <AxoItem.Label>{i18n('icu:PassphraseLock__lock-now')}</AxoItem.Label>
          <AxoItem.Description>
            {error ??
              i18n('icu:PassphraseLock__now-description', {
                shortcut: window.platform === 'darwin' ? '⌘⇧N' : 'Ctrl+Shift+N',
              })}
          </AxoItem.Description>
          <AxoItem.Accessory>
            <AxoItem.Action
              variant="subtle-secondary"
              onClick={() => drop(window.IPC.passphraseLock.lockNow())}
            >
              {i18n('icu:PassphraseLock__now-button')}
            </AxoItem.Action>
          </AxoItem.Accessory>
        </AxoItem.Content>
      </AxoItem.Root>
    </>
  );
}
