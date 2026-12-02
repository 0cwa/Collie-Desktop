// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef, useState, type JSX } from 'react';
import type { CalendarDate } from '@internationalized/date';
import {
  getLocalTimeZone,
  Time,
  toCalendarDateTime,
  today,
} from '@internationalized/date';

import type { LocalizerType } from '../../types/Util.std.ts';
import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { DatePicker } from '../DatePicker.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';

export type PropsType = Readonly<{
  open: boolean;
  i18n: LocalizerType;
  onJumpToDate: (
    start: number,
    end: number,
    signal: AbortSignal
  ) => Promise<boolean>;
  onClose: () => void;
}>;

export function JumpToDateDialog({
  open,
  i18n,
  onJumpToDate,
  onClose,
}: PropsType): JSX.Element {
  const [date, setDate] = useState<CalendarDate>(() =>
    today(getLocalTimeZone())
  );
  const [hasNoMessages, setHasNoMessages] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const requestId = useRef(0);
  const isSubmittingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      requestId.current += 1;
      abortControllerRef.current?.abort();
    };
  }, []);

  function handleClose() {
    requestId.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    isSubmittingRef.current = false;
    setIsSubmitting(false);
    setHasNoMessages(false);
    setHasError(false);
    onClose();
  }

  async function handleSubmit() {
    if (isSubmittingRef.current) {
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setHasError(false);
    requestId.current += 1;
    const activeRequestId = requestId.current;
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const timeZone = getLocalTimeZone();
    const start = toCalendarDateTime(date, new Time(0, 0))
      .toDate(timeZone)
      .valueOf();
    const end = toCalendarDateTime(date.add({ days: 1 }), new Time(0, 0))
      .toDate(timeZone)
      .valueOf();
    try {
      const didJump = await onJumpToDate(start, end, abortController.signal);
      if (requestId.current !== activeRequestId) {
        return;
      }
      isSubmittingRef.current = false;
      abortControllerRef.current = null;
      setIsSubmitting(false);
      if (didJump) {
        handleClose();
      } else {
        setHasNoMessages(true);
      }
    } catch {
      if (requestId.current !== activeRequestId) {
        return;
      }
      isSubmittingRef.current = false;
      abortControllerRef.current = null;
      setIsSubmitting(false);
      setHasError(true);
    }
  }

  return (
    <AxoDialog.Root
      open={open}
      onOpenChange={isOpen => {
        if (!isOpen) {
          handleClose();
        }
      }}
    >
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>{i18n('icu:JumpToDate__title')}</AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <DatePicker
            i18n={i18n}
            aria-label={i18n('icu:JumpToDate__title')}
            maxValue={today(getLocalTimeZone())}
            isDisabled={isSubmitting}
            value={date}
            onUpdateDate={value => {
              if (value) {
                setDate(value);
                setHasNoMessages(false);
                setHasError(false);
              }
            }}
          />
          {hasNoMessages ? (
            <p className={tw('mt-2 text-secondary')}>
              {i18n('icu:JumpToDate__noMessages')}
            </p>
          ) : null}
          {hasError ? (
            <p className={tw('mt-2 text-secondary')}>
              {i18n('icu:JumpToDate__error')}
            </p>
          ) : null}
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action variant="subtle-secondary" onClick={handleClose}>
              {i18n('icu:cancel')}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              disabled={isSubmitting}
              onClick={handleSubmit}
            >
              {i18n('icu:JumpToDate__action')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
