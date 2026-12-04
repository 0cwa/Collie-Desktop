// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import {
  compareCriteriaItems,
  explainCriteria,
  matchesCondition,
  matchesCriteria,
  type CollieCriteriaSpec,
  type CriteriaItem,
  type CriteriaReason,
} from '../../util/criteria/CollieCriteria.std.ts';

const fixtures = readFileSync(
  new URL('../fixtures/criteria/criteria-parity-fixtures.json', import.meta.url)
);
const input = JSON.parse(fixtures.toString()) as {
  schemaVersion: number;
  chatDataset: ReadonlyArray<
    Record<string, unknown> & { id: string; lastActivityMs: number }
  >;
  storyDataset: ReadonlyArray<
    Record<string, unknown> & {
      id: string;
      tags: CriteriaItem['tags'];
      createdAtMs: number;
      expiresAtMs: number;
      hasLocation: boolean;
      locationPrecision: 'exact' | 'approximate';
      locationLat: number;
      locationLng: number;
      locationRadiusMeters: number;
    }
  >;
  cases: ReadonlyArray<{
    name: string;
    spec: CollieCriteriaSpec;
    expectedMatchedIdsInOrder: ReadonlyArray<string>;
  }>;
};
const golden = JSON.parse(
  readFileSync(
    new URL(
      '../fixtures/criteria/criteria-parity-reasons-v1.json',
      import.meta.url
    ),
    'utf8'
  )
) as {
  schemaVersion: number;
  fixtureSha256: string;
  cases: ReadonlyArray<{ name: string; byId: Record<string, CriteriaReason> }>;
};

function prefixValues(
  domain: 'chat' | 'story',
  row: Record<string, unknown>
): CriteriaItem['values'] {
  return Object.fromEntries(
    Object.entries(row).map(([field, value]) => [`${domain}.${field}`, value])
  );
}

const datasets: Record<
  CollieCriteriaSpec['domain'],
  ReadonlyArray<CriteriaItem>
> = {
  chat: input.chatDataset.map(row => ({
    id: row.id,
    domain: 'chat',
    timestamp: row.lastActivityMs,
    values: prefixValues('chat', row),
  })),
  story: input.storyDataset.map(row => ({
    id: row.id,
    domain: 'story',
    timestamp: row.createdAtMs,
    expiresAtMs: row.expiresAtMs,
    values: prefixValues('story', row),
    tags: row.tags,
    location: row.hasLocation
      ? {
          lat: row.locationLat,
          lng: row.locationLng,
          precision: row.locationPrecision,
          radiusMeters: row.locationRadiusMeters,
        }
      : undefined,
  })),
} as const;

describe('Collie criteria shared fixtures', () => {
  it('pins the oracle to all fixture cases and IDs', () => {
    assert.equal(golden.schemaVersion, input.schemaVersion);
    assert.equal(
      golden.fixtureSha256,
      createHash('sha256').update(fixtures).digest('hex')
    );
    assert.deepEqual(
      golden.cases.map(item => item.name).sort(),
      input.cases.map(item => item.name).sort()
    );
  });

  for (const { name, spec, expectedMatchedIdsInOrder } of input.cases) {
    it(name, () => {
      const items = datasets[spec.domain];
      const result = items
        .filter(item => matchesCriteria(item, spec))
        .sort((left, right) => compareCriteriaItems(left, right, spec.sort));
      assert.deepEqual(
        result.map(item => item.id),
        expectedMatchedIdsInOrder
      );
      assert.deepEqual(
        Object.fromEntries(
          items.map(item => [item.id, explainCriteria(item, spec)])
        ),
        golden.cases.find(item => item.name === name)?.byId
      );
    });
  }

  it('keeps absent values unavailable and distinguishes an empty rule from an empty conjunction', () => {
    const item: CriteriaItem = { id: 'a', domain: 'story', values: {} };
    const sort = {
      primary: 'newest',
      direction: 'desc',
      pinnedFirst: false,
    } as const;
    const none: CollieCriteriaSpec = {
      schemaVersion: 1,
      domain: 'story',
      matchGroups: [],
      except: [],
      alwaysIncludeIds: [],
      alwaysExcludeIds: [],
      sort,
    };
    assert.equal(matchesCriteria(item, none), false);
    assert.equal(
      matchesCriteria(item, {
        ...none,
        matchGroups: [{ id: 'all', conditions: [] }],
      }),
      true
    );
    assert.equal(
      matchesCondition(item, {
        field: 'story.format',
        op: 'is_not',
        value: 'text',
      }),
      false
    );
    assert.equal(
      matchesCondition(item, {
        field: 'story.text',
        op: 'not_contains',
        value: 'bike',
      }),
      false
    );
    assert.equal(
      matchesCondition(item, {
        field: 'story.geoArea',
        op: 'outside_area',
        value: {
          lat: 0,
          lng: 0,
          radiusMeters: 100,
          approximateMode: 'intersects',
        },
      }),
      false
    );
    const denied: CriteriaItem = {
      ...item,
      values: { 'story.hasLocation': false },
    };
    const except: CollieCriteriaSpec = {
      ...none,
      matchGroups: [{ id: 'all', conditions: [] }],
      except: [{ field: 'story.hasLocation', op: 'is_false' }],
    };
    assert.deepEqual(explainCriteria(denied, except), {
      decision: 'except',
      exceptIndex: 0,
    });
    const included = { ...except, alwaysIncludeIds: ['a'] };
    assert.deepEqual(explainCriteria(denied, included), {
      decision: 'include_id',
    });
    assert.deepEqual(
      explainCriteria(denied, { ...included, alwaysExcludeIds: ['a'] }),
      { decision: 'exclude_id' }
    );
  });

  it('sorts missing values last, then breaks ties by newest timestamp and stable ID', () => {
    const items: ReadonlyArray<CriteriaItem> = [
      { id: 'z', domain: 'chat', timestamp: 2, values: { 'chat.title': 'Ä' } },
      { id: 'c', domain: 'chat', timestamp: 1, values: {} },
      { id: 'b', domain: 'chat', timestamp: 1, values: { 'chat.title': 'ä' } },
      { id: 'a', domain: 'chat', timestamp: 2, values: { 'chat.title': 'ä' } },
    ];
    for (const direction of ['asc', 'desc'] as const) {
      assert.deepEqual(
        items
          .toSorted((left, right) =>
            compareCriteriaItems(left, right, {
              primary: 'alphabetical',
              direction,
              pinnedFirst: false,
            })
          )
          .map(item => item.id),
        ['a', 'z', 'b', 'c']
      );
    }
  });
});
