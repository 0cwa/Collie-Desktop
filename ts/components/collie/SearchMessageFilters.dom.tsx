// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useId, useMemo, useState, type JSX } from 'react';
import {
  getLocalTimeZone,
  parseDate,
  today,
  type CalendarDate,
} from '@internationalized/date';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { AxoIconButton } from '../../axo/AxoIconButton.dom.tsx';
import { AxoDialog } from '../../axo/dialogs/AxoDialog.dom.tsx';
import { AxoDropdownMenu } from '../../axo/menus/AxoDropdownMenu.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import { DatePicker } from '../DatePicker.dom.tsx';
import { UserText } from '../UserText.dom.tsx';

export type SearchAuthorOption = Readonly<{
  id: string;
  title: string;
}>;

export type SearchMessageFiltersProps = Readonly<{
  i18n: LocalizerType;
  dateFrom?: string;
  dateThrough?: string;
  authorConversationId?: string;
  authorOptions: ReadonlyArray<SearchAuthorOption>;
  onUpdateFilters: (filters: {
    dateFrom?: string;
    dateThrough?: string;
    authorConversationId?: string;
  }) => void;
}>;

const ANY_AUTHOR_VALUE = '__any__';

function safeParseDate(value: string | undefined): CalendarDate | null {
  if (!value) {
    return null;
  }
  try {
    return parseDate(value);
  } catch {
    return null;
  }
}

function formatShortDate(value: string, locale: string): string {
  const parsed = safeParseDate(value);
  if (parsed == null) {
    return value;
  }
  const date = parsed.toDate(getLocalTimeZone());
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}

export function SearchMessageFilters({
  i18n,
  dateFrom,
  dateThrough,
  authorConversationId,
  authorOptions,
  onUpdateFilters,
}: SearchMessageFiltersProps): JSX.Element {
  const [dateDialogOpen, setDateDialogOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState<CalendarDate | null>(null);
  const [draftThrough, setDraftThrough] = useState<CalendarDate | null>(null);
  const fromLabelId = useId();
  const throughLabelId = useId();
  const locale = i18n.getLocale();

  const selectedAuthor = useMemo(
    () => authorOptions.find(author => author.id === authorConversationId),
    [authorOptions, authorConversationId]
  );

  const hasAuthorFilter = Boolean(authorConversationId);
  const hasDateFilter = Boolean(dateFrom || dateThrough);
  const hasAnyFilter = hasAuthorFilter || hasDateFilter;

  const fromChipLabel = selectedAuthor
    ? i18n('icu:CollieSearch__FromChipActive', { name: selectedAuthor.title })
    : i18n('icu:CollieSearch__FromChip');

  const dateChipLabel = useMemo(() => {
    if (dateFrom && dateThrough) {
      return i18n('icu:CollieSearch__DateRangeActive', {
        from: formatShortDate(dateFrom, locale),
        through: formatShortDate(dateThrough, locale),
      });
    }
    if (dateFrom) {
      return i18n('icu:CollieSearch__DateFromActive', {
        date: formatShortDate(dateFrom, locale),
      });
    }
    if (dateThrough) {
      return i18n('icu:CollieSearch__DateThroughActive', {
        date: formatShortDate(dateThrough, locale),
      });
    }
    return i18n('icu:CollieSearch__DateChip');
  }, [dateFrom, dateThrough, i18n, locale]);

  const invalidRange =
    draftFrom != null &&
    draftThrough != null &&
    draftFrom.compare(draftThrough) > 0;

  function openDateDialog(): void {
    setDraftFrom(safeParseDate(dateFrom));
    setDraftThrough(safeParseDate(dateThrough));
    setDateDialogOpen(true);
  }

  function applyQuickDays(days: number): void {
    const end = today(getLocalTimeZone());
    const start = end.subtract({ days: days - 1 });
    setDraftFrom(start);
    setDraftThrough(end);
  }

  function handleApplyDate(): void {
    if (invalidRange) {
      return;
    }
    onUpdateFilters({
      dateFrom: draftFrom ? draftFrom.toString() : '',
      dateThrough: draftThrough ? draftThrough.toString() : '',
    });
    setDateDialogOpen(false);
  }

  function handleClearDate(): void {
    setDraftFrom(null);
    setDraftThrough(null);
    onUpdateFilters({
      dateFrom: '',
      dateThrough: '',
    });
    setDateDialogOpen(false);
  }

  function handleClearAll(): void {
    onUpdateFilters({
      dateFrom: '',
      dateThrough: '',
      authorConversationId: '',
    });
  }

  return (
    <div
      className="LeftPaneSearchInput__messageFilters"
      role="group"
      aria-label={i18n('icu:CollieSearch__FiltersLabel')}
    >
      <div className={tw('flex min-w-0 items-center gap-1.5 py-0.5')}>
        <AxoDropdownMenu.Root>
          <AxoDropdownMenu.Trigger>
            <AxoButton.Root
              variant={hasAuthorFilter ? 'subtle-primary' : 'subtle-secondary'}
              size="sm"
              symbol="person"
              arrow="expand"
              pressed={hasAuthorFilter}
            >
              <span
                className={tw('inline-block max-w-36 truncate align-bottom')}
              >
                {fromChipLabel}
              </span>
            </AxoButton.Root>
          </AxoDropdownMenu.Trigger>
          <AxoDropdownMenu.Content align="start">
            <AxoDropdownMenu.Header label={i18n('icu:searchAuthor')} />
            <AxoDropdownMenu.RadioGroup
              value={authorConversationId || ANY_AUTHOR_VALUE}
              onValueChange={value =>
                onUpdateFilters({
                  authorConversationId: value === ANY_AUTHOR_VALUE ? '' : value,
                })
              }
            >
              <AxoDropdownMenu.RadioItem value={ANY_AUTHOR_VALUE}>
                {i18n('icu:searchAnyAuthor')}
              </AxoDropdownMenu.RadioItem>
              {authorOptions.map(author => (
                <AxoDropdownMenu.RadioItem
                  key={author.id}
                  value={author.id}
                  textValue={author.title}
                >
                  <UserText text={author.title} />
                </AxoDropdownMenu.RadioItem>
              ))}
            </AxoDropdownMenu.RadioGroup>
          </AxoDropdownMenu.Content>
        </AxoDropdownMenu.Root>

        <AxoButton.Root
          variant={hasDateFilter ? 'subtle-primary' : 'subtle-secondary'}
          size="sm"
          symbol="calendar"
          arrow="expand"
          pressed={hasDateFilter}
          onClick={openDateDialog}
        >
          <span className={tw('inline-block max-w-44 truncate align-bottom')}>
            {dateChipLabel}
          </span>
        </AxoButton.Root>

        {hasAnyFilter && (
          <AxoButton.Root
            variant="implied-secondary"
            size="sm"
            symbol="x"
            onClick={handleClearAll}
          >
            {i18n('icu:CollieSearch__ClearChip')}
          </AxoButton.Root>
        )}
      </div>

      <AxoDialog.Root open={dateDialogOpen} onOpenChange={setDateDialogOpen}>
        <AxoDialog.Content
          size="sm"
          escape="cancel-is-noop"
          disableMissingAriaDescriptionWarning
        >
          <AxoDialog.Header>
            <AxoDialog.Title>
              {i18n('icu:CollieSearch__DateRangeTitle')}
            </AxoDialog.Title>
            <AxoDialog.Close />
          </AxoDialog.Header>
          <AxoDialog.Body padding="md">
            <div className={tw('flex flex-col gap-3')}>
              <div className={tw('flex flex-wrap gap-1.5')}>
                <AxoButton.Root
                  variant="subtle-secondary"
                  size="sm"
                  onClick={() => applyQuickDays(7)}
                >
                  {i18n('icu:CollieSearch__DateLast7Days')}
                </AxoButton.Root>
                <AxoButton.Root
                  variant="subtle-secondary"
                  size="sm"
                  onClick={() => applyQuickDays(30)}
                >
                  {i18n('icu:CollieSearch__DateLast30Days')}
                </AxoButton.Root>
              </div>

              <div className={tw('flex flex-col gap-1')}>
                <span
                  id={fromLabelId}
                  className={tw('type-body-small font-medium text-secondary')}
                >
                  {i18n('icu:searchDateFrom')}
                </span>
                <div
                  className={tw(
                    'flex items-center gap-1 rounded-xl border border-secondary bg-surface-card p-1'
                  )}
                >
                  <DatePicker
                    i18n={i18n}
                    aria-labelledby={fromLabelId}
                    maxValue={draftThrough ?? undefined}
                    value={draftFrom}
                    onUpdateDate={setDraftFrom}
                  />
                  {draftFrom != null && (
                    <AxoIconButton.Root
                      variant="implied-secondary"
                      size="sm"
                      symbol="x"
                      label={i18n('icu:CollieSearch__ClearDate')}
                      tooltip={false}
                      onClick={() => setDraftFrom(null)}
                    />
                  )}
                </div>
              </div>

              <div className={tw('flex flex-col gap-1')}>
                <span
                  id={throughLabelId}
                  className={tw('type-body-small font-medium text-secondary')}
                >
                  {i18n('icu:searchDateThrough')}
                </span>
                <div
                  className={tw(
                    'flex items-center gap-1 rounded-xl border border-secondary bg-surface-card p-1'
                  )}
                >
                  <DatePicker
                    i18n={i18n}
                    aria-labelledby={throughLabelId}
                    minValue={draftFrom ?? undefined}
                    value={draftThrough}
                    onUpdateDate={setDraftThrough}
                  />
                  {draftThrough != null && (
                    <AxoIconButton.Root
                      variant="implied-secondary"
                      size="sm"
                      symbol="x"
                      label={i18n('icu:CollieSearch__ClearDate')}
                      tooltip={false}
                      onClick={() => setDraftThrough(null)}
                    />
                  )}
                </div>
              </div>

              {invalidRange && (
                <p
                  role="alert"
                  className={tw('type-body-small text-destructive')}
                >
                  {i18n('icu:CollieSearch__DateRangeInvalid')}
                </p>
              )}
            </div>
          </AxoDialog.Body>
          <AxoDialog.Footer>
            <AxoDialog.Actions>
              {(draftFrom != null || draftThrough != null || hasDateFilter) && (
                <AxoDialog.Action
                  variant="subtle-secondary"
                  onClick={handleClearDate}
                >
                  {i18n('icu:CollieSearch__ClearDate')}
                </AxoDialog.Action>
              )}
              <AxoDialog.Action
                variant="strong-primary"
                disabled={invalidRange}
                onClick={handleApplyDate}
              >
                {i18n('icu:CollieSearch__Apply')}
              </AxoDialog.Action>
            </AxoDialog.Actions>
          </AxoDialog.Footer>
        </AxoDialog.Content>
      </AxoDialog.Root>
    </div>
  );
}
