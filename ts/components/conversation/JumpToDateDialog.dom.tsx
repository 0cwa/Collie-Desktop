// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type KeyboardEvent,
} from 'react';
import type { CalendarDate, DateValue } from '@internationalized/date';
import {
  fromDate,
  getLocalTimeZone,
  startOfMonth,
  Time,
  toCalendarDate,
  toCalendarDateTime,
  today,
} from '@internationalized/date';
import {
  Button,
  Calendar,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  Heading,
} from 'react-aria-components';

import type { LocalizerType } from '../../types/Util.std.ts';
import type { JumpToDateActivity } from '../../util/jumpToDateActivity.std.ts';
import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { AxoSymbol } from '../../axo/AxoSymbol.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';

export type PropsType = Readonly<{
  open: boolean;
  i18n: LocalizerType;
  onJumpToDate: (
    start: number,
    end: number,
    signal: AbortSignal
  ) => Promise<boolean>;
  /**
   * Loads which days in [start, end) have messages, and the oldest message.
   * Without it every day up to today stays selectable.
   */
  getActivity?: (start: number, end: number) => Promise<JumpToDateActivity>;
  onClose: () => void;
  /** For tests and stories; defaults to the system time zone. */
  timeZone?: string;
}>;

type MonthActivity = Readonly<{
  month: string;
  days: ReadonlySet<string>;
}>;

function getDayRange(
  date: CalendarDate,
  timeZone: string
): { start: number; end: number } {
  return {
    start: toCalendarDateTime(date, new Time(0, 0)).toDate(timeZone).valueOf(),
    end: toCalendarDateTime(date.add({ days: 1 }), new Time(0, 0))
      .toDate(timeZone)
      .valueOf(),
  };
}

export function getActiveCalendarDays(
  activeBuckets: ReadonlyArray<number>,
  timeZone: string
): Set<string> {
  const days = new Set<string>();
  for (const bucket of activeBuckets) {
    days.add(toCalendarDate(fromDate(new Date(bucket), timeZone)).toString());
  }
  return days;
}

/**
 * A single-step calendar sheet: pick a day (days without messages are dimmed,
 * as on mobile) and jump. Enter on a day, or double-clicking it, jumps at once.
 */
export function JumpToDateDialog({
  open,
  i18n,
  onJumpToDate,
  getActivity,
  onClose,
  timeZone: timeZoneOverride,
}: PropsType): JSX.Element {
  const timeZone = timeZoneOverride ?? getLocalTimeZone();
  const todayDate = useMemo(() => today(timeZone), [timeZone]);
  const [date, setDate] = useState<CalendarDate | null>(todayDate);
  const [focusedDate, setFocusedDate] = useState<CalendarDate>(todayDate);
  const [oldestDate, setOldestDate] = useState<CalendarDate>();
  const [activity, setActivity] = useState<MonthActivity>();
  const [hasNoMessages, setHasNoMessages] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const requestId = useRef(0);
  const isSubmittingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dateRef = useRef(date);
  const formRef = useRef<HTMLFormElement>(null);
  const errorId = useId();

  const visibleMonth = startOfMonth(focusedDate).toString();

  useEffect(() => {
    return () => {
      requestId.current += 1;
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!open || !getActivity) {
      return;
    }
    let isCurrent = true;
    const monthStart = startOfMonth(focusedDate);
    const { start } = getDayRange(monthStart, timeZone);
    const { start: end } = getDayRange(monthStart.add({ months: 1 }), timeZone);
    async function loadActivity() {
      try {
        const result = await getActivity?.(start, end);
        if (!isCurrent || !result) {
          return;
        }
        const days = getActiveCalendarDays(result.activeBuckets, timeZone);
        setActivity({ month: monthStart.toString(), days });
        if (result.oldestTimestamp != null) {
          setOldestDate(
            toCalendarDate(fromDate(new Date(result.oldestTimestamp), timeZone))
          );
        }
        // Mirror mobile: start on a day that actually has messages.
        const selected = dateRef.current;
        if (
          selected != null &&
          startOfMonth(selected).compare(monthStart) === 0 &&
          !days.has(selected.toString())
        ) {
          const latest = [...days].sort().at(-1);
          const next = latest
            ? monthStart.set({ day: Number(latest.slice(-2)) })
            : null;
          dateRef.current = next;
          setDate(next);
        }
      } catch {
        // Without activity every day stays selectable; jumping still reports
        // empty days.
      }
    }
    void loadActivity();
    return () => {
      isCurrent = false;
    };
    // Reload only when the visible month changes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [open, getActivity, visibleMonth, timeZone]);

  const isDateUnavailable = useCallback(
    (value: DateValue): boolean => {
      if (!activity) {
        return false;
      }
      const day = toCalendarDate(value);
      if (startOfMonth(day).toString() !== activity.month) {
        return false;
      }
      return !activity.days.has(day.toString());
    },
    [activity]
  );

  function resetStatus() {
    setHasNoMessages(false);
    setHasError(false);
  }

  function handleClose() {
    requestId.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    isSubmittingRef.current = false;
    setIsSubmitting(false);
    resetStatus();
    onClose();
  }

  async function submit() {
    const selected = dateRef.current;
    if (isSubmittingRef.current || selected == null) {
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    resetStatus();
    requestId.current += 1;
    const activeRequestId = requestId.current;
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const { start, end } = getDayRange(selected, timeZone);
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

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  // react-aria selects a day on Enter keyup; submit once that has landed.
  function handleGridKeyUp(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Enter' && dateRef.current != null) {
      formRef.current?.requestSubmit();
    }
  }

  let status: string | undefined;
  if (hasNoMessages) {
    status = i18n('icu:JumpToDate__noMessages');
  } else if (hasError) {
    status = i18n('icu:JumpToDate__error');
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
        <form ref={formRef} onSubmit={handleSubmit} noValidate>
          <AxoDialog.Body padding="md">
            <AxoDialog.Description>
              <span className={tw('sr-only')}>
                {i18n('icu:JumpToDate__description')}
              </span>
            </AxoDialog.Description>
            <Calendar
              aria-label={i18n('icu:JumpToDate__title')}
              aria-describedby={status ? errorId : undefined}
              className={tw('flex flex-col gap-2')}
              focusedValue={focusedDate}
              isDateUnavailable={isDateUnavailable}
              isDisabled={isSubmitting}
              maxValue={todayDate}
              minValue={oldestDate}
              onChange={value => {
                const next = toCalendarDate(value);
                dateRef.current = next;
                setDate(next);
                resetStatus();
              }}
              onFocusChange={value => setFocusedDate(toCalendarDate(value))}
              value={date}
            >
              <header className={tw('flex items-center gap-1')}>
                <CalendarArrowButton slot="previous" />
                <Heading
                  className={tw(
                    'min-w-0 flex-1 truncate text-center type-title-small text-primary'
                  )}
                />
                <CalendarArrowButton slot="next" />
              </header>
              {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- CalendarGrid handles focus and key interaction; wrapper catches Enter keyup and double-click to submit. */}
              <div
                onKeyUp={handleGridKeyUp}
                onDoubleClick={() => formRef.current?.requestSubmit()}
              >
                <CalendarGrid
                  className={tw('w-full border-separate border-spacing-0')}
                  weekdayStyle="narrow"
                >
                  <CalendarGridHeader>
                    {day => (
                      <CalendarHeaderCell
                        className={tw(
                          'h-8 type-caption font-medium text-secondary'
                        )}
                      >
                        {day}
                      </CalendarHeaderCell>
                    )}
                  </CalendarGridHeader>
                  <CalendarGridBody>
                    {cellDate => (
                      <CalendarCell
                        date={cellDate}
                        className={tw(
                          'mx-auto flex size-10 items-center justify-center',
                          'cursor-pointer rounded-full type-body-medium',
                          'text-primary tabular-nums',
                          'data-outside-month:invisible',
                          'data-hovered:bg-primary',
                          'data-pressed:bg-primary-pressed',
                          'data-today:font-semibold data-today:text-accent',
                          'data-disabled:cursor-default data-disabled:text-disabled',
                          'data-unavailable:cursor-default data-unavailable:text-disabled',
                          'data-unavailable:data-hovered:bg-transparent',
                          'data-selected:bg-accent data-selected:font-semibold data-selected:text-primary-oncolor',
                          'outline-none data-focus-visible:axo-focus-ring'
                        )}
                      />
                    )}
                  </CalendarGridBody>
                </CalendarGrid>
              </div>
            </Calendar>
            {status ? (
              <p
                id={errorId}
                role="alert"
                className={tw(
                  'mt-3 flex items-start gap-1.5 type-body-small text-destructive'
                )}
              >
                <AxoSymbol.InlineGlyph symbol="error-circle" label={null} />
                <span>{status}</span>
              </p>
            ) : null}
          </AxoDialog.Body>
          <AxoDialog.Footer>
            <AxoDialog.Actions>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={handleClose}
              >
                {i18n('icu:cancel')}
              </AxoDialog.Action>
              <AxoDialog.Action
                variant="strong-primary"
                disabled={isSubmitting || date == null}
                onClick={() => formRef.current?.requestSubmit()}
              >
                {i18n('icu:JumpToDate__action')}
              </AxoDialog.Action>
            </AxoDialog.Actions>
          </AxoDialog.Footer>
        </form>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function CalendarArrowButton({
  slot,
}: Readonly<{ slot: 'previous' | 'next' }>): JSX.Element {
  return (
    <Button
      slot={slot}
      className={tw(
        'flex size-10 shrink-0 items-center justify-center rounded-full',
        'text-primary',
        'data-hovered:bg-primary data-pressed:bg-primary-pressed',
        'data-disabled:bg-transparent data-disabled:text-disabled',
        'outline-none data-focus-visible:axo-focus-ring'
      )}
    >
      <AxoSymbol.Icon
        size={20}
        symbol={slot === 'previous' ? 'chevron-[start]' : 'chevron-[end]'}
        label={null}
      />
    </Button>
  );
}
