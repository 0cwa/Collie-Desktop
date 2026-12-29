// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

export const OPERATORS = {
  set: ['has_any', 'has_all', 'has_none', 'is_empty', 'is_not_empty'],
  enum: ['is', 'is_not', 'is_any_of'],
  number: ['gte', 'lte', 'between', 'eq'],
  boolean: ['is_true', 'is_false'],
  geo: ['within_area', 'outside_area'],
  text: ['contains', 'not_contains'],
} as const;

export const FIELDS = {
  'chat.type': 'enum',
  'chat.title': 'text',
  'chat.groupMemberCount': 'number',
  'chat.isUnread': 'boolean',
  'chat.hasUnreadMention': 'boolean',
  'chat.isMuted': 'boolean',
  'chat.isPinned': 'boolean',
  'chat.isInContacts': 'boolean',
  'chat.hasDisappearingTimer': 'boolean',
  'chat.inFolder': 'set',
  'story.sourceContextType': 'enum',
  'story.immediateSender': 'enum',
  'story.sourceGroup': 'enum',
  'story.senderInDistributionList': 'set',
  'story.originType': 'enum',
  'story.hopCount': 'number',
  'story.corroboratingFriendCount': 'number',
  'story.tags': 'set',
  'story.sharingPreference': 'enum',
  'story.hasCollieMetadata': 'boolean',
  'story.hasLocation': 'boolean',
  'story.locationPrecision': 'enum',
  'story.hasDirectionArrow': 'boolean',
  'story.geoArea': 'geo',
  'story.format': 'enum',
  'story.text': 'text',
  'story.remainingHours': 'number',
} as const;

export const SORT_FIELDS = {
  chat: ['default', 'lastActivity', 'unreadFirst', 'alphabetical', 'groupSize'],
  story: [
    'default',
    'newest',
    'soonestExpiring',
    'mostFriendsShared',
    'nearestToArea',
  ],
} as const;

export const TAG_SCOPES = [
  'original_only',
  'original_and_sender',
  'all_shared',
  'private_only',
] as const;

export type CriteriaDomain = keyof typeof SORT_FIELDS;
export type CriteriaField = keyof typeof FIELDS;
export type CriteriaOperator =
  (typeof OPERATORS)[keyof typeof OPERATORS][number];
export type TagScope = (typeof TAG_SCOPES)[number];
export type SortField = (typeof SORT_FIELDS)[CriteriaDomain][number];

export type GeoPoint = Readonly<{ lat: number; lng: number }>;
export type Area = GeoPoint &
  Readonly<{
    radiusMeters: number;
    approximateMode: 'intersects' | 'fully_inside';
  }>;
type Location = GeoPoint &
  Readonly<{
    precision: 'exact' | 'approximate';
    radiusMeters: number;
  }>;

type Bounds = Readonly<{ min?: number | null; max?: number | null }>;
export type ConditionValue =
  | string
  | ReadonlyArray<string>
  | number
  | Area
  | Bounds;
export type Condition = Readonly<{
  field: CriteriaField;
  op: CriteriaOperator;
  value?: ConditionValue;
  scope?: TagScope;
}>;
export type SortSpec = Readonly<{
  primary: SortField;
  direction: 'asc' | 'desc';
  pinnedFirst: boolean;
  anchor?: GeoPoint;
}>;
export type CollieCriteriaSpec = Readonly<{
  schemaVersion: 1;
  domain: CriteriaDomain;
  matchGroups: ReadonlyArray<
    Readonly<{
      id: string;
      conditions: ReadonlyArray<Condition>;
    }>
  >;
  except: ReadonlyArray<Condition>;
  alwaysIncludeIds: ReadonlyArray<string>;
  alwaysExcludeIds: ReadonlyArray<string>;
  sort: SortSpec;
}>;

export type CriteriaEvaluationOptions = Readonly<{
  folderId?: string;
  visiting?: ReadonlySet<string>;
}>;

type ActualValue = string | boolean | number | ReadonlyArray<string> | null;
export type CriteriaItem = Readonly<{
  id: string;
  domain: CriteriaDomain;
  timestamp?: number;
  expiresAtMs?: number;
  values: Partial<Record<CriteriaField, ActualValue>>;
  resolveFolderMembership?: (
    ids: ReadonlyArray<string> | undefined,
    visiting?: ReadonlySet<string>
  ) => ReadonlyArray<string> | undefined;
  tags?: Readonly<{
    original: ReadonlyArray<string>;
    sender: ReadonlyArray<string>;
    inherited: ReadonlyArray<string>;
    private: ReadonlyArray<string>;
  }>;
  location?: Location;
}>;

export type CriteriaReason =
  | { decision: 'exclude_id' | 'include_id' }
  | { decision: 'except'; exceptIndex: number }
  | {
      decision: 'group';
      groupId: string;
      conditionResults: ReadonlyArray<ReadonlyArray<boolean>>;
    }
  | {
      decision: 'no_group';
      conditionResults: ReadonlyArray<ReadonlyArray<boolean>>;
    };

function hasNumbers<K extends string>(
  value: unknown,
  ...keys: ReadonlyArray<K>
): value is Record<K, number> {
  return (
    typeof value === 'object' &&
    value != null &&
    keys.every(
      key =>
        typeof Reflect.get(value, key) === 'number' &&
        Number.isFinite(Reflect.get(value, key))
    )
  );
}

export function isGeoPoint(point: unknown): point is GeoPoint {
  return (
    hasNumbers(point, 'lat', 'lng') &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180
  );
}

export function isArea(value: unknown): value is Area {
  return (
    isGeoPoint(value) &&
    hasNumbers(value, 'radiusMeters') &&
    value.radiusMeters >= 0 &&
    (Reflect.get(value, 'approximateMode') === 'intersects' ||
      Reflect.get(value, 'approximateMode') === 'fully_inside')
  );
}

function getLocation(item: CriteriaItem): Location | undefined {
  const { location } = item;
  if (
    location == null ||
    !isGeoPoint(location) ||
    !['exact', 'approximate'].includes(location.precision) ||
    !Number.isFinite(location.radiusMeters) ||
    location.radiusMeters < 0
  ) {
    return undefined;
  }
  return location;
}

function distanceInMeters(left: GeoPoint, right: GeoPoint): number {
  const rad = Math.PI / 180;
  const latitude = (right.lat - left.lat) * rad;
  const longitude = (right.lng - left.lng) * rad;
  const haversine =
    Math.sin(latitude / 2) ** 2 +
    Math.cos(left.lat * rad) *
      Math.cos(right.lat * rad) *
      Math.sin(longitude / 2) ** 2;
  return (
    2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, haversine))))
  );
}

function stringArray(value: unknown): value is ReadonlyArray<string> {
  return Array.isArray(value) && value.every(text => typeof text === 'string');
}

function isOptionalFiniteNumber(
  value: unknown
): value is number | null | undefined {
  return value == null || (typeof value === 'number' && Number.isFinite(value));
}

function readBound(value: object, key: 'min' | 'max'): unknown {
  return Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
}

function isBounds(value: unknown): value is Bounds {
  if (typeof value !== 'object' || value == null || Array.isArray(value)) {
    return false;
  }
  const min = readBound(value, 'min');
  const max = readBound(value, 'max');
  if (!isOptionalFiniteNumber(min) || !isOptionalFiniteNumber(max)) {
    return false;
  }
  if (min == null && max == null) {
    return false;
  }
  return min == null || max == null || min <= max;
}

function initialVisiting(
  options?: CriteriaEvaluationOptions
): ReadonlySet<string> | undefined {
  if (options?.folderId == null) {
    return options?.visiting;
  }
  const visiting = new Set(options.visiting);
  visiting.add(options.folderId);
  return visiting;
}

export function isValidCondition(condition: Condition): boolean {
  const { field, op, value, scope } = condition;
  const kind = FIELDS[field];
  if (
    !Object.hasOwn(FIELDS, field) ||
    !(OPERATORS[kind] as ReadonlyArray<CriteriaOperator>).includes(op) ||
    (scope != null && (field !== 'story.tags' || !TAG_SCOPES.includes(scope)))
  ) {
    return false;
  }
  switch (op) {
    case 'within_area':
    case 'outside_area':
      return isArea(value);
    case 'gte':
    case 'lte':
    case 'eq':
      return typeof value === 'number' && Number.isFinite(value);
    case 'between':
      return isBounds(value);
    case 'has_any':
    case 'has_all':
    case 'has_none':
    case 'is_any_of':
      return (
        stringArray(value) &&
        value.length > 0 &&
        value.every(text => text.length > 0)
      );
    case 'is':
    case 'is_not':
    case 'contains':
    case 'not_contains':
      return typeof value === 'string' && value.length > 0;
    case 'is_empty':
    case 'is_not_empty':
    case 'is_true':
    case 'is_false':
      return value === undefined;
    default:
      return false;
  }
}

export function isValidCriteriaSpec(spec: CollieCriteriaSpec): boolean {
  if (
    spec.schemaVersion !== 1 ||
    !Object.hasOwn(SORT_FIELDS, spec.domain) ||
    !Array.isArray(spec.matchGroups) ||
    !Array.isArray(spec.except) ||
    !stringArray(spec.alwaysIncludeIds) ||
    !stringArray(spec.alwaysExcludeIds) ||
    spec.sort == null ||
    typeof spec.sort.pinnedFirst !== 'boolean' ||
    !['asc', 'desc'].includes(spec.sort.direction) ||
    !(SORT_FIELDS[spec.domain] as ReadonlyArray<SortField>).includes(
      spec.sort.primary
    )
  ) {
    return false;
  }
  const validCondition = (condition: Condition): boolean =>
    condition != null &&
    typeof condition.field === 'string' &&
    condition.field.startsWith(`${spec.domain}.`) &&
    isValidCondition(condition);
  return (
    spec.matchGroups.every(
      group =>
        group != null &&
        typeof group.id === 'string' &&
        Array.isArray(group.conditions) &&
        group.conditions.every(validCondition)
    ) &&
    new Set(spec.matchGroups.map(group => group.id)).size ===
      spec.matchGroups.length &&
    spec.except.every(validCondition) &&
    (spec.sort.primary !== 'nearestToArea' || isGeoPoint(spec.sort.anchor))
  );
}

function normalize(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

function getTags(
  item: CriteriaItem,
  scope: TagScope = 'original_only'
): ReadonlyArray<string> | undefined {
  const { tags } = item;
  if (tags == null) {
    return undefined;
  }
  switch (scope) {
    case 'private_only':
      return tags.private;
    case 'original_only':
      return tags.original;
    case 'original_and_sender':
      return [...tags.original, ...tags.sender];
    case 'all_shared':
      return [...tags.original, ...tags.sender, ...tags.inherited];
    default:
      return undefined;
  }
}

export function matchesCondition(
  item: CriteriaItem,
  condition: Condition,
  options?: CriteriaEvaluationOptions
): boolean {
  if (
    !isValidCondition(condition) ||
    !condition.field.startsWith(`${item.domain}.`)
  ) {
    return false;
  }
  const visiting = initialVisiting(options);
  const { field, op, value } = condition;
  let actual = item.values[field];
  if (field === 'story.tags') {
    actual = getTags(item, condition.scope);
  } else if (field === 'chat.inFolder') {
    const requestedIds = stringArray(value) ? value : undefined;
    if (
      visiting != null &&
      requestedIds != null &&
      requestedIds.some(id => visiting.has(id))
    ) {
      return false;
    }
    if (item.resolveFolderMembership != null) {
      actual = item.resolveFolderMembership(requestedIds, visiting);
    }
  }
  switch (op) {
    case 'within_area':
    case 'outside_area': {
      const location = getLocation(item);
      if (location == null || !isArea(value)) {
        return false;
      }
      const distance = distanceInMeters(location, value);
      const radius =
        location.precision === 'approximate' ? location.radiusMeters : 0;
      const inside =
        value.approximateMode === 'intersects'
          ? distance <= value.radiusMeters + radius
          : distance + radius <= value.radiusMeters;
      return op === 'within_area' ? inside : !inside;
    }
    case 'is_true':
      return actual === true;
    case 'is_false':
      return actual === false;
    case 'is':
      return typeof actual === 'string' && actual === value;
    case 'is_not':
      return typeof actual === 'string' && actual !== value;
    case 'is_any_of':
      return (
        typeof actual === 'string' &&
        stringArray(value) &&
        value.includes(actual)
      );
    case 'contains':
    case 'not_contains': {
      if (typeof actual !== 'string' || typeof value !== 'string') {
        return false;
      }
      const contains = normalize(actual).includes(normalize(value));
      return op === 'contains' ? contains : !contains;
    }
    case 'is_empty':
      return stringArray(actual) && actual.length === 0;
    case 'is_not_empty':
      return stringArray(actual) && actual.length > 0;
    case 'has_any':
    case 'has_all':
    case 'has_none': {
      if (!stringArray(actual) || !stringArray(value)) {
        return false;
      }
      const available = new Set(
        field === 'story.tags' ? actual.map(normalize) : actual
      );
      const sought = field === 'story.tags' ? value.map(normalize) : value;
      return op === 'has_all'
        ? sought.every(entry => available.has(entry))
        : sought.some(entry => available.has(entry)) === (op === 'has_any');
    }
    case 'gte':
    case 'lte':
    case 'eq':
    case 'between': {
      if (
        typeof actual !== 'number' ||
        !Number.isFinite(actual) ||
        (field === 'chat.groupMemberCount' && actual <= 0)
      ) {
        return false;
      }
      if (op === 'between') {
        return (
          isBounds(value) &&
          (value.min == null || actual >= value.min) &&
          (value.max == null || actual <= value.max)
        );
      }
      if (typeof value !== 'number') {
        return false;
      }
      if (op === 'gte') {
        return actual >= value;
      }
      return op === 'lte' ? actual <= value : actual === value;
    }
    default:
      return false;
  }
}

function overrideDecision(
  item: CriteriaItem,
  spec: CollieCriteriaSpec,
  options?: CriteriaEvaluationOptions
): CriteriaReason | undefined {
  if (item.domain !== spec.domain) {
    return { decision: 'no_group', conditionResults: [] };
  }
  if (spec.alwaysExcludeIds.includes(item.id)) {
    return { decision: 'exclude_id' };
  }
  if (spec.alwaysIncludeIds.includes(item.id)) {
    return { decision: 'include_id' };
  }
  const exceptIndex = spec.except.findIndex(condition =>
    matchesCondition(item, condition, options)
  );
  return exceptIndex >= 0 ? { decision: 'except', exceptIndex } : undefined;
}

export function matchesCriteria(
  item: CriteriaItem,
  spec: CollieCriteriaSpec,
  options?: CriteriaEvaluationOptions
): boolean {
  const visiting = initialVisiting(options);
  const nextOptions = visiting != null ? { visiting } : undefined;
  const reason = overrideDecision(item, spec, nextOptions);
  if (reason != null) {
    return reason.decision === 'include_id';
  }
  return spec.matchGroups.some(group =>
    group.conditions.every(condition =>
      matchesCondition(item, condition, nextOptions)
    )
  );
}

export function explainCriteria(
  item: CriteriaItem,
  spec: CollieCriteriaSpec,
  options?: CriteriaEvaluationOptions
): CriteriaReason {
  const visiting = initialVisiting(options);
  const nextOptions = visiting != null ? { visiting } : undefined;
  const override = overrideDecision(item, spec, nextOptions);
  if (override != null) {
    return override;
  }
  const conditionResults = spec.matchGroups.map(group =>
    group.conditions.map(condition =>
      matchesCondition(item, condition, nextOptions)
    )
  );
  const firstGroup = conditionResults.findIndex(results =>
    results.every(Boolean)
  );
  const group = spec.matchGroups[firstGroup];
  return group == null
    ? { decision: 'no_group', conditionResults }
    : { decision: 'group', groupId: group.id, conditionResults };
}

function compareValue(
  left: string | number | undefined,
  right: string | number | undefined,
  direction: 'asc' | 'desc'
): number {
  if (left === right) {
    return 0;
  }
  if (left === undefined) {
    return 1;
  }
  if (right === undefined) {
    return -1;
  }
  return (left < right ? -1 : 1) * (direction === 'asc' ? 1 : -1);
}

function sortValue(
  item: CriteriaItem,
  sort: SortSpec
): string | number | undefined {
  const { values } = item;
  switch (sort.primary) {
    case 'unreadFirst': {
      const unread = values['chat.isUnread'];
      return typeof unread === 'boolean' ? Number(!unread) : undefined;
    }
    case 'alphabetical': {
      const title = values['chat.title'];
      return typeof title === 'string' ? normalize(title) : undefined;
    }
    case 'groupSize': {
      const count = values['chat.groupMemberCount'];
      return typeof count === 'number' && count > 0 ? count : undefined;
    }
    case 'soonestExpiring':
      return item.expiresAtMs;
    case 'mostFriendsShared': {
      const count = values['story.corroboratingFriendCount'];
      return typeof count === 'number' ? count : undefined;
    }
    case 'nearestToArea': {
      const location = getLocation(item);
      return location != null && isGeoPoint(sort.anchor)
        ? distanceInMeters(location, sort.anchor)
        : undefined;
    }
    case 'default':
    case 'lastActivity':
    case 'newest':
      return item.timestamp;
    default:
      return undefined;
  }
}

export function compareCriteriaItems(
  left: CriteriaItem,
  right: CriteriaItem,
  sort: SortSpec
): number {
  if (sort.pinnedFirst) {
    const pinned =
      Number(right.values['chat.isPinned'] === true) -
      Number(left.values['chat.isPinned'] === true);
    if (pinned !== 0) {
      return pinned;
    }
  }
  const direction = sort.primary === 'unreadFirst' ? 'asc' : sort.direction;
  return (
    compareValue(sortValue(left, sort), sortValue(right, sort), direction) ||
    compareValue(left.timestamp, right.timestamp, 'desc') ||
    compareValue(left.id, right.id, 'asc')
  );
}
