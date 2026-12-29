// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useId, useState, type JSX, type ReactNode } from 'react';
import { AxoButton } from '@signalapp/axo/AxoButton';
import { AxoIconButton } from '@signalapp/axo/AxoIconButton';
import { ExperimentalAxoSegmentedControl } from '@signalapp/axo/AxoSegmentedControl';
import { AxoSymbol } from '@signalapp/axo/AxoSymbol';
import { AxoTextField } from '@signalapp/axo/AxoTextField';
import { AxoItem } from '@signalapp/axo/AxoItem';
import { AxoList } from '@signalapp/axo/AxoList';
import { AxoSwitchItem } from '@signalapp/axo/AxoSwitchItem';
import { AxoSelect } from '@signalapp/axo/AxoSelect';
import { tw } from '@signalapp/axo/tw';
import type { LocalizerType } from '../../types/I18N.std.ts';
import { CollieSettingTitle } from '../CollieSettingTitle.dom.tsx';
import { UserText } from '../UserText.dom.tsx';
import {
  FIELDS,
  OPERATORS,
  SORT_FIELDS,
  TAG_SCOPES,
  compareCriteriaItems,
  explainCriteria,
  isGeoPoint,
  isValidCondition,
  matchesCriteria,
  type Area,
  type GeoPoint,
  type CollieCriteriaSpec,
  type Condition,
  type CriteriaField,
  type CriteriaItem,
} from '../../util/criteria/CollieCriteria.std.ts';
import {
  fields,
  operators,
  sorts,
  scopes,
  enumLabels,
} from './criteriaLabels.std.ts';

type Choice = Readonly<{ id: string; label: string }>;
export type RuleBuilderChoices = Partial<
  Record<CriteriaField, ReadonlyArray<Choice>>
>;
export type RulePreviewEntry = Readonly<{
  item: CriteriaItem;
  label: string;
  visible?: boolean;
  avatar?: ReactNode;
}>;

const fieldValues = {
  'chat.type': ['direct', 'group', 'note_to_self'],
  'story.sourceContextType': ['direct_friend', 'group'],
  'story.originType': ['original', 'repost'],
  'story.sharingPreference': ['allow', 'unspecified', 'request_not_to'],
  'story.locationPrecision': ['exact', 'approximate'],
  'story.format': ['photo', 'video', 'text'],
} as const satisfies Partial<
  Record<CriteriaField, ReadonlyArray<keyof typeof enumLabels>>
>;

const emptyAnchor: GeoPoint = { lat: NaN, lng: NaN };
const emptyArea: Area = {
  ...emptyAnchor,
  radiusMeters: NaN,
  approximateMode: 'intersects',
};

const INITIAL_PREVIEW_LIMIT = 6;
const MAX_CHIP_CHOICES = 4;

function getChoices(
  field: CriteriaField,
  i18n: LocalizerType,
  choices: RuleBuilderChoices
): ReadonlyArray<Choice> | undefined {
  if (Object.hasOwn(fieldValues, field)) {
    return fieldValues[field as keyof typeof fieldValues].map(id => ({
      id,
      label: i18n(enumLabels[id]),
    }));
  }
  return choices[field];
}

function list(
  i18n: LocalizerType,
  values: ReadonlyArray<string>,
  type: 'conjunction' | 'disjunction'
): string {
  return new Intl.ListFormat(i18n.getLocale(), { type }).format(values);
}

function isStringList(value: unknown): value is ReadonlyArray<string> {
  return Array.isArray(value);
}

function describeCondition(
  i18n: LocalizerType,
  condition: Condition,
  choices: RuleBuilderChoices
): string {
  const { field, op, value, scope } = condition;
  const labels = getChoices(field, i18n, choices);
  function label(input: string): string {
    return labels == null
      ? input
      : (labels.find(choice => choice.id === input)?.label ??
          i18n('icu:CollieCriteria__Unknown'));
  }
  const parameters = {
    field: i18n(fields[field]),
    operator: i18n(operators[op]),
  };
  let argument: string;
  if (value === undefined) {
    return i18n('icu:CollieCriteria__ClauseWithoutValue', parameters);
  }
  if (typeof value === 'string') {
    argument = label(value);
  } else if (typeof value === 'number') {
    argument = i18n.getIntl().formatNumber(value);
  } else if (isStringList(value)) {
    argument = list(
      i18n,
      value.map(label),
      op === 'has_all' ? 'conjunction' : 'disjunction'
    );
  } else if ('lat' in value) {
    argument = i18n('icu:CollieCriteria__Area', {
      lat: value.lat,
      lng: value.lng,
      radius: value.radiusMeters,
    });
  } else if (
    (value.min != null && !Number.isFinite(value.min)) ||
    (value.max != null && !Number.isFinite(value.max))
  ) {
    argument = i18n('icu:CollieCriteria__Unknown');
  } else if (value.min != null && value.max != null) {
    argument = i18n('icu:CollieCriteria__Range', {
      min: value.min,
      max: value.max,
    });
  } else if (value.min != null) {
    return i18n('icu:CollieCriteria__Clause', {
      ...parameters,
      operator: i18n(operators.gte),
      value: i18n.getIntl().formatNumber(value.min),
    });
  } else if (value.max != null) {
    return i18n('icu:CollieCriteria__Clause', {
      ...parameters,
      operator: i18n(operators.lte),
      value: i18n.getIntl().formatNumber(value.max),
    });
  } else {
    argument = i18n('icu:CollieCriteria__Unknown');
  }
  if (scope != null && field === 'story.tags') {
    argument = `${argument} (${i18n(scopes[scope])})`;
  }
  return i18n('icu:CollieCriteria__Clause', { ...parameters, value: argument });
}

export function summarizeCriteria(
  i18n: LocalizerType,
  spec: CollieCriteriaSpec,
  choices: RuleBuilderChoices = {}
): string {
  if (spec.matchGroups.length === 0) {
    return i18n('icu:CollieCriteria__NoRule');
  }
  const groups = list(
    i18n,
    spec.matchGroups.map(group =>
      group.conditions.length === 0
        ? i18n('icu:CollieCriteria__MatchEverything')
        : list(
            i18n,
            group.conditions.map(condition =>
              describeCondition(i18n, condition, choices)
            ),
            'conjunction'
          )
    ),
    'disjunction'
  );
  if (spec.except.length === 0) {
    return i18n('icu:CollieCriteria__Sentence', { groups });
  }
  return i18n('icu:CollieCriteria__WithExceptions', {
    groups,
    exceptions: list(
      i18n,
      spec.except.map(condition => describeCondition(i18n, condition, choices)),
      'disjunction'
    ),
  });
}

export function isReadyCriteria(spec: CollieCriteriaSpec): boolean {
  const { matchGroups, except, alwaysIncludeIds, sort } = spec;
  return (
    (matchGroups.length > 0 || alwaysIncludeIds.length > 0) &&
    matchGroups.every(group => group.conditions.length > 0) &&
    [...matchGroups.flatMap(group => group.conditions), ...except].every(
      isValidCondition
    ) &&
    (sort.primary !== 'nearestToArea' || isGeoPoint(sort.anchor))
  );
}

function initialCondition(
  field: CriteriaField,
  op: Condition['op'],
  choices: RuleBuilderChoices,
  i18n: LocalizerType
): Condition {
  let value: Condition['value'];
  switch (op) {
    case 'is':
    case 'is_not':
      value = getChoices(field, i18n, choices)?.[0]?.id ?? '';
      break;
    case 'is_any_of':
    case 'has_any':
    case 'has_all':
    case 'has_none':
      value = [];
      break;
    case 'gte':
    case 'lte':
    case 'eq':
      value = NaN;
      break;
    case 'between':
      value = {};
      break;
    case 'contains':
    case 'not_contains':
      value = '';
      break;
    case 'within_area':
    case 'outside_area':
      value = emptyArea;
      break;
    default:
      break;
  }
  return {
    field,
    op,
    value,
    scope: field === 'story.tags' ? 'original_only' : undefined,
  };
}

function formatNumberDraft(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : '';
}

function updateBounds(
  bounds: Readonly<{ min?: number | null; max?: number | null }>,
  key: 'min' | 'max',
  nextValue: number | undefined
): Readonly<{ min?: number | null; max?: number | null }> {
  const otherKey = key === 'min' ? 'max' : 'min';
  const other = bounds[otherKey];
  const next: { min?: number | null; max?: number | null } = {};
  if (other != null) {
    next[otherKey] = other;
  }
  if (nextValue !== undefined) {
    next[key] = nextValue;
  }
  return next;
}

function NumberControl(
  props: Readonly<{
    i18n: LocalizerType;
    label: string;
    value: number | null | undefined;
    onChange: (value: number) => void;
    onClear?: () => void;
    inline?: boolean;
  }>
): JSX.Element {
  const id = useId();
  const canonical = formatNumberDraft(props.value);
  const [draft, setDraft] = useState({ canonical, text: canonical });
  if (draft.canonical !== canonical) {
    setDraft({ canonical, text: canonical });
  }

  function handleChange(text: string): void {
    const trimmed = text.trim();
    if (trimmed === '' && props.onClear != null) {
      setDraft({ text, canonical: '' });
      props.onClear();
      return;
    }
    const parsed = trimmed === '' ? NaN : Number(trimmed);
    setDraft({
      text,
      canonical: formatNumberDraft(parsed),
    });
    props.onChange(parsed);
  }

  const field = (
    <div className={tw('w-28 min-w-0')}>
      <AxoTextField.Root
        id={id}
        value={draft.text}
        onValueChange={handleChange}
        maxGraphemes={20}
        maxBytes={40}
      >
        <AxoTextField.Input
          placeholder={props.i18n('icu:CollieCriteria__NumberPlaceholder')}
          inputMode="decimal"
          tabularNums
        />
      </AxoTextField.Root>
    </div>
  );

  if (props.inline) {
    return (
      <div className={tw('inline-flex items-center')}>
        <label htmlFor={id} className={tw('sr-only')}>
          {props.label}
        </label>
        {field}
      </div>
    );
  }

  return (
    <div className={tw('flex flex-col gap-1')}>
      <label htmlFor={id} className={tw('type-body-small text-secondary')}>
        {props.label}
      </label>
      {field}
    </div>
  );
}

function PointControls({
  i18n,
  point,
  onChange,
}: Readonly<{
  i18n: LocalizerType;
  point: GeoPoint;
  onChange: (point: GeoPoint) => void;
}>): JSX.Element {
  return (
    <div className={tw('flex flex-wrap gap-2')}>
      <NumberControl
        i18n={i18n}
        label={i18n('icu:CollieCriteria__Lat')}
        value={point.lat}
        onChange={lat => onChange({ ...point, lat })}
      />
      <NumberControl
        i18n={i18n}
        label={i18n('icu:CollieCriteria__Lng')}
        value={point.lng}
        onChange={lng => onChange({ ...point, lng })}
      />
    </div>
  );
}

function AreaControls(
  props: Readonly<{
    i18n: LocalizerType;
    area: Area;
    onChange: (area: Area) => void;
  }>
): JSX.Element {
  const { i18n, area, onChange } = props;
  const modeLabelId = useId();
  return (
    <div className={tw('flex flex-wrap items-end gap-2')}>
      <PointControls
        i18n={i18n}
        point={area}
        onChange={point => onChange({ ...area, ...point })}
      />
      <NumberControl
        i18n={i18n}
        label={i18n('icu:CollieCriteria__Radius')}
        value={area.radiusMeters}
        onChange={radiusMeters => onChange({ ...area, radiusMeters })}
      />
      <div className={tw('flex flex-col gap-1')}>
        <span id={modeLabelId} className={tw('type-body-small text-secondary')}>
          {i18n('icu:CollieCriteria__PrecisionMode')}
        </span>
        <AxoSelect.Root
          labelledby={modeLabelId}
          value={area.approximateMode}
          onValueChange={value =>
            onChange({
              ...area,
              approximateMode:
                value === 'intersects' ? 'intersects' : 'fully_inside',
            })
          }
        >
          <AxoSelect.Trigger placeholder={null} />
          <AxoSelect.Content position="dropdown">
            <AxoSelect.Item value="intersects">
              <AxoSelect.ItemText>
                {i18n('icu:CollieCriteria__Intersects')}
              </AxoSelect.ItemText>
            </AxoSelect.Item>
            <AxoSelect.Item value="fully_inside">
              <AxoSelect.ItemText>
                {i18n('icu:CollieCriteria__FullyInside')}
              </AxoSelect.ItemText>
            </AxoSelect.Item>
          </AxoSelect.Content>
        </AxoSelect.Root>
      </div>
    </div>
  );
}

function TextValueControl({
  value,
  label,
  placeholder,
  onChange,
}: Readonly<{
  value: string;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
}>): JSX.Element {
  const id = useId();
  return (
    <div className={tw('min-w-0 flex-1')}>
      <label htmlFor={id} className={tw('sr-only')}>
        {label}
      </label>
      <AxoTextField.Root
        id={id}
        value={value}
        onValueChange={onChange}
        maxGraphemes={120}
        maxBytes={480}
      >
        <AxoTextField.Input placeholder={placeholder} />
      </AxoTextField.Root>
    </div>
  );
}

function ListValueControl({
  values,
  i18n,
  onChange,
}: Readonly<{
  values: ReadonlyArray<string>;
  i18n: LocalizerType;
  onChange: (values: ReadonlyArray<string>) => void;
}>): JSX.Element {
  const id = useId();
  const canonical = values.join(', ');
  const [draft, setDraft] = useState({ canonical, text: canonical });
  if (draft.canonical !== canonical) {
    setDraft({ canonical, text: canonical });
  }
  return (
    <div className={tw('min-w-0 flex-1')}>
      <label htmlFor={id} className={tw('sr-only')}>
        {i18n('icu:CollieCriteria__Values')}
      </label>
      <AxoTextField.Root
        id={id}
        value={draft.text}
        onValueChange={text => {
          const nextValues = text
            .split(',')
            .map(entry => entry.trim())
            .filter(Boolean);
          setDraft({ text, canonical: nextValues.join(', ') });
          onChange(nextValues);
        }}
        maxGraphemes={240}
        maxBytes={960}
      >
        <AxoTextField.Input
          placeholder={i18n('icu:CollieCriteria__ListPlaceholder')}
        />
      </AxoTextField.Root>
    </div>
  );
}

function ConditionValueControl({
  condition,
  i18n,
  choices,
  onChange,
}: Readonly<{
  condition: Condition;
  i18n: LocalizerType;
  choices: RuleBuilderChoices;
  onChange: (value: Condition['value']) => void;
}>): JSX.Element | null {
  const { value, op, field } = condition;
  const options = getChoices(field, i18n, choices);
  const label = i18n('icu:CollieCriteria__Value');

  if (op === 'within_area' || op === 'outside_area') {
    const area =
      value != null && typeof value === 'object' && 'lat' in value
        ? value
        : emptyArea;
    return <AreaControls i18n={i18n} area={area} onChange={onChange} />;
  }

  if (op === 'between') {
    const bounds =
      value != null &&
      typeof value === 'object' &&
      !isStringList(value) &&
      !('lat' in value)
        ? value
        : {};
    return (
      <div className={tw('flex flex-wrap gap-2')}>
        <NumberControl
          i18n={i18n}
          label={i18n('icu:CollieCriteria__Min')}
          value={bounds.min}
          onChange={min => onChange(updateBounds(bounds, 'min', min))}
          onClear={() => onChange(updateBounds(bounds, 'min', undefined))}
        />
        <NumberControl
          i18n={i18n}
          label={i18n('icu:CollieCriteria__Max')}
          value={bounds.max}
          onChange={max => onChange(updateBounds(bounds, 'max', max))}
          onClear={() => onChange(updateBounds(bounds, 'max', undefined))}
        />
      </div>
    );
  }

  if (typeof value === 'number') {
    return (
      <NumberControl
        i18n={i18n}
        inline
        label={label}
        value={value}
        onChange={onChange}
      />
    );
  }

  if (value === undefined) {
    return null;
  }

  if (typeof value === 'string' && options != null) {
    if (options.length > 0 && options.length <= MAX_CHIP_CHOICES) {
      return (
        <div
          role="group"
          aria-label={label}
          className={tw('flex flex-wrap gap-1.5')}
        >
          {options.map(choice => {
            const active = choice.id === value;
            return (
              <AxoButton.Root
                key={choice.id}
                variant={active ? 'subtle-primary' : 'subtle-secondary'}
                size="sm"
                pressed={active}
                onClick={() => onChange(choice.id)}
              >
                {choice.label}
              </AxoButton.Root>
            );
          })}
        </div>
      );
    }

    const hasCurrent = options.some(option => option.id === value);
    return (
      <AxoSelect.Root
        label={label}
        value={hasCurrent ? value : null}
        onValueChange={onChange}
      >
        <AxoSelect.Trigger
          placeholder={i18n('icu:CollieCriteria__SelectValue')}
        />
        <AxoSelect.Content position="dropdown">
          {options.map(choice => (
            <AxoSelect.Item key={choice.id} value={choice.id}>
              <AxoSelect.ItemText>{choice.label}</AxoSelect.ItemText>
            </AxoSelect.Item>
          ))}
        </AxoSelect.Content>
      </AxoSelect.Root>
    );
  }

  if (Array.isArray(value) && options != null) {
    return (
      <div
        role="group"
        aria-label={label}
        className={tw('flex flex-wrap gap-1.5')}
      >
        {options.map(choice => {
          const selected = value.includes(choice.id);
          return (
            <AxoButton.Root
              key={choice.id}
              variant={selected ? 'subtle-primary' : 'subtle-secondary'}
              size="sm"
              pressed={selected}
              onClick={() =>
                onChange(
                  selected
                    ? value.filter(entry => entry !== choice.id)
                    : [...value, choice.id]
                )
              }
            >
              {choice.label}
            </AxoButton.Root>
          );
        })}
      </div>
    );
  }

  if (Array.isArray(value)) {
    return <ListValueControl values={value} i18n={i18n} onChange={onChange} />;
  }

  return (
    <TextValueControl
      value={typeof value === 'string' ? value : ''}
      label={label}
      placeholder={i18n('icu:CollieCriteria__TextPlaceholder')}
      onChange={onChange}
    />
  );
}

function ConditionEditor({
  condition,
  availableFields,
  choices,
  onChange,
  onRemove,
  i18n,
}: Readonly<{
  condition: Condition;
  availableFields: ReadonlyArray<CriteriaField>;
  choices: RuleBuilderChoices;
  onChange: (condition: Condition) => void;
  onRemove: () => void;
  i18n: LocalizerType;
}>): JSX.Element {
  const validOps: ReadonlyArray<Condition['op']> =
    OPERATORS[FIELDS[condition.field]];

  return (
    <div
      className={tw(
        'flex min-w-0 flex-col gap-2 not-first:border-t not-first:border-primary not-first:pt-2.5'
      )}
    >
      <div className={tw('flex flex-wrap items-center gap-2')}>
        <AxoSelect.Root
          label={i18n('icu:CollieCriteria__Field')}
          value={condition.field}
          onValueChange={nextField => {
            const field = nextField as CriteriaField;
            onChange(
              initialCondition(
                field,
                OPERATORS[FIELDS[field]][0],
                choices,
                i18n
              )
            );
          }}
        >
          <AxoSelect.Trigger placeholder={i18n('icu:CollieCriteria__Field')} />
          <AxoSelect.Content position="dropdown">
            {availableFields.map(field => (
              <AxoSelect.Item key={field} value={field}>
                <AxoSelect.ItemText>{i18n(fields[field])}</AxoSelect.ItemText>
              </AxoSelect.Item>
            ))}
          </AxoSelect.Content>
        </AxoSelect.Root>

        <AxoSelect.Root
          label={i18n('icu:CollieCriteria__Operator')}
          value={condition.op}
          onValueChange={nextOp =>
            onChange(
              initialCondition(
                condition.field,
                nextOp as Condition['op'],
                choices,
                i18n
              )
            )
          }
        >
          <AxoSelect.Trigger
            placeholder={i18n('icu:CollieCriteria__Operator')}
          />
          <AxoSelect.Content position="dropdown">
            {validOps.map(op => (
              <AxoSelect.Item key={op} value={op}>
                <AxoSelect.ItemText>{i18n(operators[op])}</AxoSelect.ItemText>
              </AxoSelect.Item>
            ))}
          </AxoSelect.Content>
        </AxoSelect.Root>

        <div className={tw('ms-auto shrink-0')}>
          <AxoIconButton.Root
            variant="implied-secondary"
            size="sm"
            symbol="x"
            label={i18n('icu:CollieCriteria__RemoveCondition')}
            onClick={onRemove}
          />
        </div>
      </div>

      {condition.value !== undefined && (
        <div className={tw('flex min-w-0 flex-wrap items-center gap-2')}>
          <ConditionValueControl
            key={`${condition.field}:${condition.op}`}
            condition={condition}
            choices={choices}
            i18n={i18n}
            onChange={value => onChange({ ...condition, value })}
          />
          {condition.field === 'story.tags' && (
            <AxoSelect.Root
              label={i18n('icu:CollieCriteria__TagScope')}
              value={condition.scope ?? 'original_only'}
              onValueChange={scope =>
                onChange({
                  ...condition,
                  scope: scope as Condition['scope'],
                })
              }
            >
              <AxoSelect.Trigger
                placeholder={i18n('icu:CollieCriteria__TagScope')}
              />
              <AxoSelect.Content position="dropdown">
                {TAG_SCOPES.map(scope => (
                  <AxoSelect.Item key={scope} value={scope}>
                    <AxoSelect.ItemText>
                      {i18n(scopes[scope])}
                    </AxoSelect.ItemText>
                  </AxoSelect.Item>
                ))}
              </AxoSelect.Content>
            </AxoSelect.Root>
          )}
        </div>
      )}
    </div>
  );
}

function RulePreview({
  i18n,
  spec,
  choices,
  preview,
}: Readonly<{
  i18n: LocalizerType;
  spec: CollieCriteriaSpec;
  choices: RuleBuilderChoices;
  preview: ReadonlyArray<RulePreviewEntry>;
}>): JSX.Element {
  const [selectedId, setSelectedId] = useState('');
  const [showAll, setShowAll] = useState(false);

  const sorted = preview
    .map(entry => ({
      ...entry,
      matched: entry.visible !== false && matchesCriteria(entry.item, spec),
    }))
    .toSorted((left, right) =>
      compareCriteriaItems(left.item, right.item, spec.sort)
    );

  // Present matched items first while preserving sort order within each group.
  const evaluated = [
    ...sorted.filter(entry => entry.matched),
    ...sorted.filter(entry => !entry.matched),
  ];

  const matchedCount = evaluated.filter(entry => entry.matched).length;
  const visibleEntries = showAll
    ? evaluated
    : evaluated.slice(0, INITIAL_PREVIEW_LIMIT);
  const selected = evaluated.find(entry => entry.item.id === selectedId);

  let explanation: ReactNode = null;
  if (selected != null) {
    const reason = explainCriteria(selected.item, spec);
    const renderGroups = (
      conditionResults: ReadonlyArray<ReadonlyArray<boolean>>
    ) => (
      <div className={tw('flex flex-col gap-2')}>
        {spec.matchGroups.map((group, groupIndex) => (
          <div key={group.id} className={tw('flex flex-col gap-1')}>
            {spec.matchGroups.length > 1 && (
              <span
                className={tw('type-body-small font-semibold text-primary')}
              >
                {i18n('icu:CollieCriteria__SetNumber', {
                  index: groupIndex + 1,
                })}
              </span>
            )}
            <div className={tw('flex flex-col gap-1')}>
              {group.conditions.map((condition, conditionIndex) => {
                const passed = Boolean(
                  conditionResults[groupIndex]?.[conditionIndex]
                );
                return (
                  <div
                    // Explanation rows follow the order of the reevaluated clauses.
                    // oxlint-disable-next-line react/no-array-index-key
                    key={conditionIndex}
                    className={tw(
                      'flex items-baseline justify-between gap-3 type-body-small'
                    )}
                  >
                    <span className={tw('min-w-0 text-secondary')}>
                      {describeCondition(i18n, condition, choices)}
                    </span>
                    <span
                      className={tw(
                        'shrink-0 font-medium',
                        passed ? 'text-accent' : 'text-secondary'
                      )}
                    >
                      {i18n(
                        passed
                          ? 'icu:CollieCriteria__Yes'
                          : 'icu:CollieCriteria__No'
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    );

    switch (reason.decision) {
      case 'include_id':
        explanation = (
          <p className={tw('type-body-small font-medium text-accent')}>
            {i18n('icu:CollieCriteria__IncludeId')}
          </p>
        );
        break;
      case 'exclude_id':
        explanation = (
          <p className={tw('type-body-small font-medium text-secondary')}>
            {i18n('icu:CollieCriteria__ExcludeId')}
          </p>
        );
        break;
      case 'except': {
        const condition = spec.except[reason.exceptIndex];
        explanation =
          condition == null ? null : (
            <p className={tw('type-body-small text-primary')}>
              {i18n('icu:CollieCriteria__ExceptReason', {
                index: reason.exceptIndex + 1,
                clause: describeCondition(i18n, condition, choices),
              })}
            </p>
          );
        break;
      }
      case 'group':
      case 'no_group':
        explanation = (
          <div className={tw('flex flex-col gap-2')}>
            <p
              className={tw(
                'type-body-small font-medium',
                reason.decision === 'group' ? 'text-accent' : 'text-secondary'
              )}
            >
              {i18n(
                reason.decision === 'group'
                  ? 'icu:CollieCriteria__MatchedGroup'
                  : 'icu:CollieCriteria__MissingGroup'
              )}
            </p>
            {renderGroups(reason.conditionResults)}
          </div>
        );
        break;
      default:
        break;
    }
  }

  return (
    <section
      className={tw(
        'flex min-w-0 flex-col gap-3 border-b border-secondary px-6 py-4'
      )}
    >
      <div className={tw('flex flex-wrap items-center justify-between gap-2')}>
        <h3 className={tw('type-body-medium font-semibold text-primary')}>
          <CollieSettingTitle>
            {i18n('icu:CollieCriteria__MatchedChats')}
          </CollieSettingTitle>
        </h3>
        <span
          role="status"
          className={tw(
            'rounded-full px-2.5 py-0.5 type-body-small font-medium tabular-nums',
            matchedCount > 0
              ? 'bg-accent-tint text-accent'
              : 'bg-primary text-secondary'
          )}
        >
          {i18n('icu:CollieCriteria__Matches', {
            count: matchedCount,
            total: evaluated.length,
          })}
        </span>
      </div>

      {evaluated.length === 0 ? (
        <p className={tw('type-body-small text-secondary')}>
          {i18n('icu:CollieCriteria__NoMatchesYet')}
        </p>
      ) : (
        <div
          className={tw(
            'overflow-hidden rounded-2xl border border-secondary bg-surface-card'
          )}
        >
          <div
            role="list"
            aria-label={i18n('icu:CollieCriteria__MatchedChats')}
            className={tw('max-h-72 overflow-y-auto')}
          >
            {visibleEntries.map(entry => {
              const isSelected = selected?.item.id === entry.item.id;
              return (
                <div
                  key={entry.item.id}
                  role="listitem"
                  className={tw('not-first:border-t not-first:border-primary')}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      setSelectedId(current =>
                        current === entry.item.id ? '' : entry.item.id
                      )
                    }
                    className={tw(
                      'flex min-h-11 w-full items-center gap-3 px-3.5 py-2 text-start transition-colors focus-visible:axo-focus-ring',
                      isSelected ? 'bg-accent-tint' : 'hover:bg-primary'
                    )}
                  >
                    <span className={tw('shrink-0')}>
                      {entry.avatar ?? (
                        <span
                          className={tw(
                            'flex size-7 items-center justify-center rounded-full bg-primary text-secondary'
                          )}
                        >
                          <AxoSymbol.Icon
                            size={14}
                            symbol="message"
                            label={null}
                          />
                        </span>
                      )}
                    </span>
                    <span
                      className={tw(
                        'min-w-0 flex-1 truncate type-body-medium text-primary'
                      )}
                    >
                      <UserText text={entry.label} />
                    </span>
                    <span
                      className={tw(
                        'shrink-0 rounded-full px-2 py-0.5 type-body-small font-medium',
                        entry.matched
                          ? 'bg-accent-tint text-accent'
                          : 'bg-primary text-secondary'
                      )}
                    >
                      {i18n(
                        entry.matched
                          ? 'icu:CollieCriteria__Match'
                          : 'icu:CollieCriteria__Skipped'
                      )}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          {evaluated.length > INITIAL_PREVIEW_LIMIT && (
            <div
              className={tw(
                'flex justify-center border-t border-primary px-3 py-1.5'
              )}
            >
              <AxoButton.Root
                variant="implied-primary"
                size="sm"
                onClick={() => setShowAll(current => !current)}
              >
                {showAll
                  ? i18n('icu:CollieCriteria__ShowFewerItems')
                  : i18n('icu:CollieCriteria__ShowAllItems', {
                      count: evaluated.length,
                    })}
              </AxoButton.Root>
            </div>
          )}
        </div>
      )}

      {selected != null && (
        <div
          aria-live="polite"
          className={tw(
            'flex min-w-0 flex-col gap-2.5 rounded-2xl border border-secondary bg-surface-card p-3.5'
          )}
        >
          <div className={tw('flex items-center justify-between gap-2')}>
            <h4 className={tw('type-body-medium font-semibold text-primary')}>
              {i18n('icu:CollieCriteria__WhyTitle')}
            </h4>
            <AxoButton.Root
              variant="implied-primary"
              size="sm"
              onClick={() => setSelectedId('')}
            >
              {i18n('icu:CollieCriteria__CloseInspector')}
            </AxoButton.Root>
          </div>
          <div className={tw('flex items-center gap-2')}>
            <span
              className={tw(
                'min-w-0 truncate type-body-small font-medium text-primary'
              )}
            >
              <UserText text={selected.label} />
            </span>
          </div>
          {explanation}
          {selected.visible === false && (
            <p className={tw('type-body-small text-secondary')}>
              {i18n('icu:CollieCriteria__HiddenByFilter')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function RuleBuilder({
  i18n,
  spec,
  choices = {},
  preview,
  headerAction,
  onChange,
}: Readonly<{
  i18n: LocalizerType;
  spec: CollieCriteriaSpec;
  choices?: RuleBuilderChoices;
  preview: ReadonlyArray<RulePreviewEntry>;
  headerAction?: ReactNode;
  onChange: (spec: CollieCriteriaSpec) => void;
}>): JSX.Element {
  const availableFields = (Object.keys(FIELDS) as Array<CriteriaField>).filter(
    field => field.startsWith(`${spec.domain}.`)
  );
  const makeCondition = (): Condition =>
    spec.domain === 'chat'
      ? initialCondition('chat.type', 'is', choices, i18n)
      : initialCondition('story.originType', 'is', choices, i18n);
  const canChangeMode =
    spec.matchGroups.length <= 1 ||
    spec.matchGroups.every(group => group.conditions.length === 1);
  const any = canChangeMode && spec.matchGroups.length > 1;
  const totalConditions = spec.matchGroups.flatMap(
    group => group.conditions
  ).length;

  function setGroup(index: number, conditions: ReadonlyArray<Condition>): void {
    const group = spec.matchGroups[index];
    if (group != null) {
      onChange({
        ...spec,
        matchGroups: spec.matchGroups.with(index, { ...group, conditions }),
      });
    }
  }

  function showConditions(
    conditions: ReadonlyArray<Condition>,
    onConditions: (next: ReadonlyArray<Condition>) => void
  ): JSX.Element {
    return (
      <div className={tw('flex min-w-0 flex-col gap-2')}>
        {conditions.map((condition, index) => (
          <ConditionEditor
            // Conditions have no persisted identity. Keep focus on the same form position while editing.
            // oxlint-disable-next-line react/no-array-index-key
            key={index}
            i18n={i18n}
            condition={condition}
            choices={choices}
            availableFields={availableFields}
            onChange={next => onConditions(conditions.with(index, next))}
            onRemove={() => onConditions(conditions.toSpliced(index, 1))}
          />
        ))}
        <div className={tw('pt-0.5')}>
          <AxoButton.Root
            variant="implied-primary"
            size="sm"
            symbol="plus"
            onClick={() => onConditions([...conditions, makeCondition()])}
          >
            {i18n('icu:CollieCriteria__AddCondition')}
          </AxoButton.Root>
        </div>
      </div>
    );
  }

  function addGroup(): void {
    onChange({
      ...spec,
      matchGroups: [
        ...spec.matchGroups,
        { id: globalThis.crypto.randomUUID(), conditions: [makeCondition()] },
      ],
    });
  }

  function changeMatchMode(next: 'all' | 'any'): void {
    const conditions = spec.matchGroups.flatMap(group => group.conditions);
    if (next === 'all') {
      const firstGroup = spec.matchGroups[0];
      if (firstGroup != null) {
        onChange({ ...spec, matchGroups: [{ ...firstGroup, conditions }] });
      }
    } else {
      onChange({
        ...spec,
        matchGroups: conditions.map(condition => ({
          id: globalThis.crypto.randomUUID(),
          conditions: [condition],
        })),
      });
    }
  }

  const ready = isReadyCriteria(spec);

  return (
    <>
      <section
        className={tw(
          'flex min-w-0 flex-col gap-3 border-b border-secondary px-6 py-4'
        )}
      >
        <div
          className={tw('flex flex-wrap items-center justify-between gap-2')}
        >
          <h2 className={tw('type-body-medium font-semibold text-primary')}>
            <CollieSettingTitle>
              {i18n('icu:CollieCriteria__BuilderTitle')}
            </CollieSettingTitle>
          </h2>
          {headerAction}
        </div>

        {ready ? (
          <p className={tw('type-body-small text-secondary')}>
            <UserText text={summarizeCriteria(i18n, spec, choices)} />
          </p>
        ) : (
          <p
            role="status"
            className={tw('type-body-small font-medium text-destructive')}
          >
            {i18n('icu:CollieCriteria__ReadyError')}
          </p>
        )}

        {canChangeMode && totalConditions > 1 && (
          <div className={tw('flex flex-wrap items-center gap-2')}>
            <ExperimentalAxoSegmentedControl.Root
              label={i18n('icu:CollieCriteria__MatchMode')}
              variant="track"
              width="fit"
              itemWidth="fit"
              value={any ? 'any' : 'all'}
              onValueChange={next => {
                if (next === 'all' || next === 'any') {
                  changeMatchMode(next);
                }
              }}
            >
              <ExperimentalAxoSegmentedControl.Item value="all">
                <ExperimentalAxoSegmentedControl.ItemText>
                  {i18n('icu:CollieCriteria__MatchAllShort')}
                </ExperimentalAxoSegmentedControl.ItemText>
              </ExperimentalAxoSegmentedControl.Item>
              <ExperimentalAxoSegmentedControl.Item value="any">
                <ExperimentalAxoSegmentedControl.ItemText>
                  {i18n('icu:CollieCriteria__MatchAnyShort')}
                </ExperimentalAxoSegmentedControl.ItemText>
              </ExperimentalAxoSegmentedControl.Item>
            </ExperimentalAxoSegmentedControl.Root>
          </div>
        )}

        {spec.matchGroups.map((group, index) => (
          <div key={group.id} className={tw('flex min-w-0 flex-col gap-2.5')}>
            {index > 0 && (
              <div className={tw('flex items-center gap-2')}>
                <span className={tw('flex-1 border-t border-secondary')} />
                <span
                  className={tw(
                    'rounded-full border border-secondary px-2.5 py-0.5 type-body-small font-medium text-secondary'
                  )}
                >
                  {i18n('icu:CollieCriteria__Or')}
                </span>
                <span className={tw('flex-1 border-t border-secondary')} />
              </div>
            )}
            <div
              className={tw(
                'flex min-w-0 flex-col gap-2.5 rounded-2xl border border-secondary bg-surface-card p-3.5'
              )}
            >
              <div className={tw('flex items-center justify-between gap-2')}>
                <span
                  className={tw('type-body-medium font-medium text-primary')}
                >
                  {i18n('icu:CollieCriteria__MatchAll')}
                </span>
                <AxoIconButton.Root
                  variant="implied-secondary"
                  size="sm"
                  symbol="trash"
                  label={i18n('icu:CollieCriteria__RemoveGroup')}
                  onClick={() =>
                    onChange({
                      ...spec,
                      matchGroups: spec.matchGroups.toSpliced(index, 1),
                    })
                  }
                />
              </div>
              {showConditions(group.conditions, conditions =>
                setGroup(index, conditions)
              )}
            </div>
          </div>
        ))}

        <div className={tw('flex flex-wrap items-center gap-2')}>
          <AxoButton.Root
            variant="subtle-secondary"
            size="sm"
            symbol="plus"
            onClick={addGroup}
          >
            {i18n(
              spec.matchGroups.length === 0
                ? 'icu:CollieCriteria__AddCondition'
                : 'icu:CollieCriteria__AddGroup'
            )}
          </AxoButton.Root>
          {spec.except.length === 0 && (
            <AxoButton.Root
              variant="implied-primary"
              size="sm"
              symbol="plus"
              onClick={() => onChange({ ...spec, except: [makeCondition()] })}
            >
              {i18n('icu:CollieCriteria__AddException')}
            </AxoButton.Root>
          )}
        </div>

        {spec.except.length > 0 && (
          <div
            className={tw(
              'flex min-w-0 flex-col gap-2.5 rounded-2xl border border-secondary bg-surface-card p-3.5'
            )}
          >
            <span className={tw('type-body-medium font-medium text-primary')}>
              {i18n('icu:CollieCriteria__Except')}
            </span>
            {showConditions(spec.except, except =>
              onChange({ ...spec, except })
            )}
          </div>
        )}
      </section>

      <section
        className={tw(
          'flex min-w-0 flex-col gap-3 border-b border-secondary px-6 py-4'
        )}
      >
        <h3 className={tw('type-body-medium font-semibold text-primary')}>
          <CollieSettingTitle>
            {i18n('icu:CollieCriteria__SortBy')}
          </CollieSettingTitle>
        </h3>

        <div className={tw('flex flex-wrap items-center gap-2')}>
          <AxoSelect.Root
            label={i18n('icu:CollieCriteria__SortBy')}
            value={spec.sort.primary}
            onValueChange={nextPrimary => {
              const primary =
                nextPrimary as CollieCriteriaSpec['sort']['primary'];
              const direction =
                primary === 'alphabetical' ||
                primary === 'soonestExpiring' ||
                primary === 'nearestToArea'
                  ? 'asc'
                  : 'desc';
              onChange({ ...spec, sort: { ...spec.sort, primary, direction } });
            }}
          >
            <AxoSelect.Trigger
              placeholder={i18n('icu:CollieCriteria__SortBy')}
            />
            <AxoSelect.Content position="dropdown">
              {SORT_FIELDS[spec.domain].map(primary => (
                <AxoSelect.Item key={primary} value={primary}>
                  <AxoSelect.ItemText>
                    {i18n(sorts[primary])}
                  </AxoSelect.ItemText>
                </AxoSelect.Item>
              ))}
            </AxoSelect.Content>
          </AxoSelect.Root>

          {spec.sort.primary !== 'default' &&
            spec.sort.primary !== 'unreadFirst' && (
              <AxoSelect.Root
                label={i18n('icu:CollieCriteria__Direction')}
                value={spec.sort.direction}
                onValueChange={direction =>
                  onChange({
                    ...spec,
                    sort: {
                      ...spec.sort,
                      direction: direction === 'asc' ? 'asc' : 'desc',
                    },
                  })
                }
              >
                <AxoSelect.Trigger
                  placeholder={i18n('icu:CollieCriteria__Direction')}
                />
                <AxoSelect.Content position="dropdown">
                  <AxoSelect.Item value="asc">
                    <AxoSelect.ItemText>
                      {i18n('icu:CollieCriteria__Ascending')}
                    </AxoSelect.ItemText>
                  </AxoSelect.Item>
                  <AxoSelect.Item value="desc">
                    <AxoSelect.ItemText>
                      {i18n('icu:CollieCriteria__Descending')}
                    </AxoSelect.ItemText>
                  </AxoSelect.Item>
                </AxoSelect.Content>
              </AxoSelect.Root>
            )}
        </div>

        {spec.domain === 'chat' && (
          <AxoList.Root>
            <AxoList.Body>
              <AxoItem.Group>
                <AxoSwitchItem.Root
                  label={i18n('icu:CollieCriteria__PinnedFirst')}
                  checked={spec.sort.pinnedFirst}
                  onCheckedChange={pinnedFirst =>
                    onChange({
                      ...spec,
                      sort: { ...spec.sort, pinnedFirst },
                    })
                  }
                />
              </AxoItem.Group>
            </AxoList.Body>
          </AxoList.Root>
        )}

        {spec.sort.primary === 'nearestToArea' && (
          <div
            className={tw(
              'flex min-w-0 flex-col gap-2 rounded-2xl border border-secondary bg-surface-card p-3.5'
            )}
          >
            <span className={tw('type-body-small font-medium text-primary')}>
              {i18n('icu:CollieCriteria__SortAnchor')}
            </span>
            <PointControls
              i18n={i18n}
              point={spec.sort.anchor ?? emptyAnchor}
              onChange={anchor =>
                onChange({ ...spec, sort: { ...spec.sort, anchor } })
              }
            />
          </div>
        )}
      </section>

      <RulePreview
        i18n={i18n}
        spec={spec}
        choices={choices}
        preview={preview}
      />
    </>
  );
}
