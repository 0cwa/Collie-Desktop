// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { useId, useState, type JSX, type ReactNode } from 'react';
import { AxoButton } from '../../axo/AxoButton.dom.tsx';
import { tw } from '../../axo/tw.dom.tsx';
import type { LocalizerType } from '../../types/I18N.std.ts';
import { SettingsRow } from '../PreferencesUtil.dom.tsx';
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
type Preview = Readonly<{
  item: CriteriaItem;
  label: string;
  visible?: boolean;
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
  } else if ('min' in value) {
    argument = i18n('icu:CollieCriteria__Range', value);
  } else if ('lat' in value) {
    argument = i18n('icu:CollieCriteria__Area', {
      lat: value.lat,
      lng: value.lng,
      radius: value.radiusMeters,
    });
  } else {
    argument = list(
      i18n,
      value.map(label),
      op === 'has_all' ? 'conjunction' : 'disjunction'
    );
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
      value = { min: NaN, max: NaN };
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

const inputClass = tw(
  'min-w-0 rounded-md border border-secondary bg-primary p-1.5 text-primary focus-visible:axo-focus-ring'
);

function NumberControl(
  props: Readonly<{
    label: string;
    value: number;
    onChange: (value: number) => void;
    inline?: boolean;
  }>
): JSX.Element {
  const input = (
    <input
      className={tw(inputClass, 'w-24')}
      type="number"
      step="any"
      aria-label={props.label}
      value={Number.isFinite(props.value) ? props.value : ''}
      onChange={event => props.onChange(event.currentTarget.valueAsNumber)}
    />
  );
  return props.inline ? (
    input
  ) : (
    <label className={tw('grid gap-1')}>
      {props.label}
      {input}
    </label>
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
        label={i18n('icu:CollieCriteria__Lat')}
        value={point.lat}
        onChange={lat => onChange({ ...point, lat })}
      />
      <NumberControl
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
  return (
    <div className={tw('flex flex-wrap gap-2')}>
      <PointControls
        i18n={i18n}
        point={area}
        onChange={point => onChange({ ...area, ...point })}
      />
      <NumberControl
        label={i18n('icu:CollieCriteria__Radius')}
        value={area.radiusMeters}
        onChange={radiusMeters => onChange({ ...area, radiusMeters })}
      />
      <label className={tw('grid gap-1')}>
        {i18n('icu:CollieCriteria__PrecisionMode')}
        <select
          className={inputClass}
          value={area.approximateMode}
          onChange={event =>
            onChange({
              ...area,
              approximateMode:
                event.currentTarget.value === 'intersects'
                  ? 'intersects'
                  : 'fully_inside',
            })
          }
        >
          <option value="intersects">
            {i18n('icu:CollieCriteria__Intersects')}
          </option>
          <option value="fully_inside">
            {i18n('icu:CollieCriteria__FullyInside')}
          </option>
        </select>
      </label>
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
      value != null && typeof value === 'object' && 'min' in value
        ? value
        : { min: NaN, max: NaN };
    return (
      <div className={tw('flex flex-wrap gap-2')}>
        <NumberControl
          label={i18n('icu:CollieCriteria__Min')}
          value={bounds.min}
          onChange={min => onChange({ ...bounds, min })}
        />
        <NumberControl
          label={i18n('icu:CollieCriteria__Max')}
          value={bounds.max}
          onChange={max => onChange({ ...bounds, max })}
        />
      </div>
    );
  }
  if (typeof value === 'number') {
    return (
      <NumberControl inline label={label} value={value} onChange={onChange} />
    );
  }
  if (value === undefined) {
    return null;
  }
  if (typeof value === 'string' && options != null) {
    return (
      <select
        className={inputClass}
        aria-label={label}
        value={value}
        onChange={event => onChange(event.currentTarget.value)}
      >
        {!options.some(option => option.id === value) && (
          <option value={value}>
            {i18n('icu:CollieCriteria__SelectValue')}
          </option>
        )}
        {options.map(choice => (
          <option key={choice.id} value={choice.id}>
            {choice.label}
          </option>
        ))}
      </select>
    );
  }
  if (Array.isArray(value) && options != null) {
    return (
      <select
        className={inputClass}
        multiple
        aria-label={label}
        value={value}
        onChange={event =>
          onChange(
            Array.from(
              event.currentTarget.selectedOptions,
              option => option.value
            )
          )
        }
      >
        {options.map(choice => (
          <option key={choice.id} value={choice.id}>
            {choice.label}
          </option>
        ))}
      </select>
    );
  }
  if (Array.isArray(value)) {
    return <ListValueControl values={value} i18n={i18n} onChange={onChange} />;
  }
  return (
    <input
      className={inputClass}
      aria-label={label}
      value={typeof value === 'string' ? value : ''}
      onChange={event => onChange(event.currentTarget.value)}
    />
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
  const canonical = values.join(', ');
  const [draft, setDraft] = useState({ canonical, text: canonical });
  if (draft.canonical !== canonical) {
    setDraft({ canonical, text: canonical });
  }
  return (
    <input
      className={inputClass}
      aria-label={i18n('icu:CollieCriteria__Values')}
      value={draft.text}
      onChange={event => {
        const { value: text } = event.currentTarget;
        const nextValues = text
          .split(',')
          .map(value => value.trim())
          .filter(Boolean);
        setDraft({ text, canonical: nextValues.join(', ') });
        onChange(nextValues);
      }}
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
    <div className={tw('flex flex-wrap items-end gap-2')}>
      <select
        className={inputClass}
        aria-label={i18n('icu:CollieCriteria__Field')}
        value={condition.field}
        onChange={event => {
          const field = event.currentTarget.value as CriteriaField;
          onChange(
            initialCondition(field, OPERATORS[FIELDS[field]][0], choices, i18n)
          );
        }}
      >
        {availableFields.map(field => (
          <option value={field} key={field}>
            {i18n(fields[field])}
          </option>
        ))}
      </select>
      <select
        className={inputClass}
        aria-label={i18n('icu:CollieCriteria__Operator')}
        value={condition.op}
        onChange={event =>
          onChange(
            initialCondition(
              condition.field,
              event.currentTarget.value as Condition['op'],
              choices,
              i18n
            )
          )
        }
      >
        {validOps.map(op => (
          <option value={op} key={op}>
            {i18n(operators[op])}
          </option>
        ))}
      </select>
      <ConditionValueControl
        key={`${condition.field}:${condition.op}`}
        condition={condition}
        choices={choices}
        i18n={i18n}
        onChange={value => onChange({ ...condition, value })}
      />
      {condition.field === 'story.tags' && (
        <select
          className={inputClass}
          aria-label={i18n('icu:CollieCriteria__TagScope')}
          value={condition.scope ?? 'original_only'}
          onChange={event =>
            onChange({
              ...condition,
              scope: event.currentTarget.value as Condition['scope'],
            })
          }
        >
          {TAG_SCOPES.map(scope => (
            <option key={scope} value={scope}>
              {i18n(scopes[scope])}
            </option>
          ))}
        </select>
      )}
      <AxoButton.Root variant="subtle-secondary" size="sm" onClick={onRemove}>
        {i18n('icu:CollieCriteria__RemoveCondition')}
      </AxoButton.Root>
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
  preview: ReadonlyArray<Preview>;
}>): JSX.Element {
  const [selectedId, setSelectedId] = useState('');
  const evaluated = preview
    .map(entry => ({
      ...entry,
      matched: entry.visible !== false && matchesCriteria(entry.item, spec),
    }))
    .toSorted((left, right) =>
      compareCriteriaItems(left.item, right.item, spec.sort)
    );
  const selected = evaluated.find(entry => entry.item.id === selectedId);
  let explanation: ReactNode;
  if (selected != null) {
    const reason = explainCriteria(selected.item, spec);
    switch (reason.decision) {
      case 'include_id':
        explanation = i18n('icu:CollieCriteria__IncludeId');
        break;
      case 'exclude_id':
        explanation = i18n('icu:CollieCriteria__ExcludeId');
        break;
      case 'except': {
        const condition = spec.except[reason.exceptIndex];
        explanation =
          condition == null
            ? null
            : describeCondition(i18n, condition, choices);
        break;
      }
      case 'group':
      case 'no_group':
        explanation = (
          <>
            <p>
              {i18n(
                reason.decision === 'group'
                  ? 'icu:CollieCriteria__MatchedGroup'
                  : 'icu:CollieCriteria__MissingGroup'
              )}
            </p>
            {spec.matchGroups.map((group, groupIndex) => (
              <ul key={group.id} className={tw('mb-2 list-disc ps-4')}>
                {group.conditions.map((condition, conditionIndex) => (
                  <li
                    // Explanation rows follow the order of the reevaluated clauses.
                    // oxlint-disable-next-line react/no-array-index-key
                    key={conditionIndex}
                  >
                    {describeCondition(i18n, condition, choices)}
                    {' — '}
                    {i18n(
                      reason.conditionResults[groupIndex]?.[conditionIndex]
                        ? 'icu:CollieCriteria__Yes'
                        : 'icu:CollieCriteria__No'
                    )}
                  </li>
                ))}
              </ul>
            ))}
          </>
        );
        break;
      default:
        break;
    }
  }
  return (
    <SettingsRow title={i18n('icu:CollieCriteria__Preview')}>
      <div className="Preferences__padding">
        <p role="status">
          {i18n('icu:CollieCriteria__Matches', {
            count: evaluated.filter(entry => entry.matched).length,
            total: evaluated.length,
          })}
        </p>
        <select
          className={inputClass}
          aria-label={i18n('icu:CollieCriteria__PreviewItem')}
          value={selected?.item.id ?? ''}
          onChange={event => setSelectedId(event.currentTarget.value)}
        >
          <option value="">{i18n('icu:CollieCriteria__PreviewItem')}</option>
          {evaluated.map(entry => (
            <option value={entry.item.id} key={entry.item.id}>
              {i18n(
                entry.matched
                  ? 'icu:CollieCriteria__MatchedPreview'
                  : 'icu:CollieCriteria__SkippedPreview',
                { name: entry.label }
              )}
            </option>
          ))}
        </select>
        {selected != null && (
          <div className={tw('mt-2 text-secondary')} aria-live="polite">
            {explanation}
            {selected.visible === false && (
              <p>{i18n('icu:CollieCriteria__HiddenByFilter')}</p>
            )}
          </div>
        )}
      </div>
    </SettingsRow>
  );
}

export function RuleBuilder({
  i18n,
  spec,
  choices = {},
  preview,
  onChange,
}: Readonly<{
  i18n: LocalizerType;
  spec: CollieCriteriaSpec;
  choices?: RuleBuilderChoices;
  preview: ReadonlyArray<Preview>;
  onChange: (spec: CollieCriteriaSpec) => void;
}>): JSX.Element {
  const modeId = useId();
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
      <div className={tw('grid justify-items-start gap-2')}>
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
        <AxoButton.Root
          variant="subtle-secondary"
          size="sm"
          onClick={() => onConditions([...conditions, makeCondition()])}
        >
          {i18n('icu:CollieCriteria__AddCondition')}
        </AxoButton.Root>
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

  return (
    <>
      <SettingsRow title={i18n('icu:CollieCriteria__BuilderTitle')}>
        <div className={tw('grid justify-items-start gap-3 px-6 pb-3')}>
          {canChangeMode &&
            spec.matchGroups.flatMap(group => group.conditions).length > 1 && (
              <div className={tw('flex flex-wrap items-center gap-2')}>
                <label htmlFor={modeId}>
                  {i18n('icu:CollieCriteria__MatchMode')}
                </label>
                <select
                  className={inputClass}
                  id={modeId}
                  value={any ? 'any' : 'all'}
                  onChange={event =>
                    changeMatchMode(
                      event.currentTarget.value === 'all' ? 'all' : 'any'
                    )
                  }
                >
                  <option value="all">
                    {i18n('icu:CollieCriteria__MatchAll')}
                  </option>
                  <option value="any">
                    {i18n('icu:CollieCriteria__MatchAny')}
                  </option>
                </select>
              </div>
            )}
          {spec.matchGroups.map((group, index) => (
            <div
              key={group.id}
              className={tw('grid justify-items-start gap-2')}
            >
              {index > 0 && (
                <span
                  className={tw(
                    'w-fit rounded-full border border-secondary px-2 py-0.5 text-secondary'
                  )}
                >
                  {i18n('icu:CollieCriteria__Or')}
                </span>
              )}
              <fieldset
                className={tw(
                  'grid min-w-0 gap-2 rounded-lg border border-secondary p-3'
                )}
              >
                <legend>{i18n('icu:CollieCriteria__MatchAll')}</legend>
                {showConditions(group.conditions, conditions =>
                  setGroup(index, conditions)
                )}
                <AxoButton.Root
                  variant="subtle-secondary"
                  size="sm"
                  onClick={() =>
                    onChange({
                      ...spec,
                      matchGroups: spec.matchGroups.toSpliced(index, 1),
                    })
                  }
                >
                  {i18n('icu:CollieCriteria__RemoveGroup')}
                </AxoButton.Root>
              </fieldset>
            </div>
          ))}
          <AxoButton.Root
            variant="subtle-secondary"
            size="sm"
            onClick={addGroup}
          >
            {i18n(
              spec.matchGroups.length === 0
                ? 'icu:CollieCriteria__AddCondition'
                : 'icu:CollieCriteria__AddGroup'
            )}
          </AxoButton.Root>
          {spec.except.length === 0 ? (
            <AxoButton.Root
              variant="subtle-secondary"
              size="sm"
              onClick={() => onChange({ ...spec, except: [makeCondition()] })}
            >
              {i18n('icu:CollieCriteria__AddException')}
            </AxoButton.Root>
          ) : (
            <fieldset
              className={tw('min-w-0 rounded-lg border border-secondary p-3')}
            >
              <legend>{i18n('icu:CollieCriteria__Except')}</legend>
              {showConditions(spec.except, except =>
                onChange({ ...spec, except })
              )}
            </fieldset>
          )}
          {isReadyCriteria(spec) ? (
            <p className="Preferences__description">
              <UserText text={summarizeCriteria(i18n, spec, choices)} />
            </p>
          ) : (
            <p role="status" className="Preferences__description">
              {i18n('icu:CollieCriteria__ReadyError')}
            </p>
          )}
        </div>
      </SettingsRow>
      <SettingsRow title={i18n('icu:CollieCriteria__SortBy')}>
        <div className={tw('flex flex-wrap items-center gap-2 px-6 pb-3')}>
          <select
            className={inputClass}
            aria-label={i18n('icu:CollieCriteria__SortBy')}
            value={spec.sort.primary}
            onChange={event => {
              const primary = event.currentTarget
                .value as CollieCriteriaSpec['sort']['primary'];
              const direction =
                primary === 'alphabetical' ||
                primary === 'soonestExpiring' ||
                primary === 'nearestToArea'
                  ? 'asc'
                  : 'desc';
              onChange({ ...spec, sort: { ...spec.sort, primary, direction } });
            }}
          >
            {SORT_FIELDS[spec.domain].map(primary => (
              <option value={primary} key={primary}>
                {i18n(sorts[primary])}
              </option>
            ))}
          </select>
          {spec.sort.primary !== 'default' &&
            spec.sort.primary !== 'unreadFirst' && (
              <select
                className={inputClass}
                aria-label={i18n('icu:CollieCriteria__Direction')}
                value={spec.sort.direction}
                onChange={event =>
                  onChange({
                    ...spec,
                    sort: {
                      ...spec.sort,
                      direction:
                        event.currentTarget.value === 'asc' ? 'asc' : 'desc',
                    },
                  })
                }
              >
                <option value="asc">
                  {i18n('icu:CollieCriteria__Ascending')}
                </option>
                <option value="desc">
                  {i18n('icu:CollieCriteria__Descending')}
                </option>
              </select>
            )}
          {spec.domain === 'chat' && (
            <label className={tw('flex items-center gap-1')}>
              <input
                type="checkbox"
                checked={spec.sort.pinnedFirst}
                onChange={event =>
                  onChange({
                    ...spec,
                    sort: {
                      ...spec.sort,
                      pinnedFirst: event.currentTarget.checked,
                    },
                  })
                }
              />
              {i18n('icu:CollieCriteria__PinnedFirst')}
            </label>
          )}
          {spec.sort.primary === 'nearestToArea' && (
            <fieldset className={tw('min-w-0')}>
              <legend>{i18n('icu:CollieCriteria__SortAnchor')}</legend>
              <PointControls
                i18n={i18n}
                point={spec.sort.anchor ?? emptyAnchor}
                onChange={anchor =>
                  onChange({ ...spec, sort: { ...spec.sort, anchor } })
                }
              />
            </fieldset>
          )}
        </div>
      </SettingsRow>
      <RulePreview
        i18n={i18n}
        spec={spec}
        choices={choices}
        preview={preview}
      />
    </>
  );
}
