// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable signal-desktop/enforce-license-comments -- Collie owns this file.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import {
  compareCriteriaItems,
  explainCriteria,
  isValidCondition,
  matchesCondition,
  matchesCriteria,
  type CollieCriteriaSpec,
  type CriteriaItem,
  type CriteriaReason,
  type SortSpec,
} from '../../util/criteria/CollieCriteria.std.ts';

const fixtures = readFileSync(
  new URL('../fixtures/criteria/criteria-parity-fixtures.json', import.meta.url)
);
type FixtureDatasets = {
  chatDataset: ReadonlyArray<
    Record<string, unknown> & { id: string; lastActivityMs: number }
  >;
  storyDataset: ReadonlyArray<
    Record<string, unknown> & {
      id: string;
      tags?: CriteriaItem['tags'];
      createdAtMs: number;
      expiresAtMs?: number;
    } & (
        | {
            hasLocation: true;
            locationPrecision: 'exact' | 'approximate';
            locationLat: number;
            locationLng: number;
            locationRadiusMeters: number;
          }
        | { hasLocation: false }
      )
  >;
};

const input = JSON.parse(fixtures.toString()) as FixtureDatasets & {
  schemaVersion: number;
  cases: ReadonlyArray<{
    name: string;
    spec: CollieCriteriaSpec;
    expectedMatchedIdsInOrder: ReadonlyArray<string>;
  }>;
};

const sortFixtures = JSON.parse(
  readFileSync(
    new URL(
      '../fixtures/criteria/criteria-sort-parity-v1.json',
      import.meta.url
    ),
    'utf8'
  )
) as FixtureDatasets & {
  schemaVersion: number;
  cases: ReadonlyArray<{
    name: string;
    domain: CriteriaItem['domain'];
    sort: SortSpec;
    expectedSortedIds: ReadonlyArray<string>;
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

function toCriteriaDatasets(
  data: FixtureDatasets
): Record<CriteriaItem['domain'], ReadonlyArray<CriteriaItem>> {
  return {
    chat: data.chatDataset.map(row => ({
      id: row.id,
      domain: 'chat',
      timestamp: row.lastActivityMs,
      values: prefixValues('chat', row),
    })),
    story: data.storyDataset.map(row => ({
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
  };
}

const datasets = toCriteriaDatasets(input);
const sortDatasets = toCriteriaDatasets(sortFixtures);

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

  for (const { name, domain, sort, expectedSortedIds } of sortFixtures.cases) {
    it(name, () => {
      assert.equal(sortFixtures.schemaVersion, input.schemaVersion);
      const sorted = sortDatasets[domain].toSorted((left, right) =>
        compareCriteriaItems(left, right, sort)
      );
      assert.deepEqual(
        sorted.map(item => item.id),
        expectedSortedIds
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

  it('supports open-ended between bounds and rejects empty, non-finite, or inverted bounds', () => {
    const groupOfFour: CriteriaItem = {
      id: 'grp-4',
      domain: 'chat',
      values: { 'chat.groupMemberCount': 4 },
    };
    const absentGroup: CriteriaItem = {
      id: 'grp-none',
      domain: 'chat',
      values: {},
    };
    const zeroGroup: CriteriaItem = {
      id: 'grp-0',
      domain: 'chat',
      values: { 'chat.groupMemberCount': 0 },
    };

    const minOnly = {
      field: 'chat.groupMemberCount',
      op: 'between',
      value: { min: 4 },
    } as const;
    const minOnlyNullMax = {
      field: 'chat.groupMemberCount',
      op: 'between',
      value: { min: 4, max: null },
    } as const;
    const maxOnly = {
      field: 'chat.groupMemberCount',
      op: 'between',
      value: { max: 4 },
    } as const;
    const maxOnlyNullMin = {
      field: 'chat.groupMemberCount',
      op: 'between',
      value: { min: null, max: 4 },
    } as const;

    for (const cond of [minOnly, minOnlyNullMax, maxOnly, maxOnlyNullMin]) {
      assert.equal(isValidCondition(cond), true);
      assert.equal(matchesCondition(groupOfFour, cond), true);
      assert.equal(matchesCondition(absentGroup, cond), false);
      assert.equal(matchesCondition(zeroGroup, cond), false);
    }
    assert.equal(
      matchesCondition(groupOfFour, {
        field: 'chat.groupMemberCount',
        op: 'between',
        value: { min: 5 },
      }),
      false
    );
    assert.equal(
      matchesCondition(groupOfFour, {
        field: 'chat.groupMemberCount',
        op: 'between',
        value: { max: 3 },
      }),
      false
    );

    const invalidBounds = [
      {},
      { min: null, max: null },
      { min: undefined, max: undefined },
      { min: Number.NaN, max: 6 },
      { min: 2, max: Number.NaN },
      { min: Number.NaN, max: Number.NaN },
      { min: Number.POSITIVE_INFINITY },
      { max: Number.NEGATIVE_INFINITY },
      { min: 6, max: 2 },
    ];
    for (const value of invalidBounds) {
      const cond = {
        field: 'chat.groupMemberCount',
        op: 'between',
        value,
      } as const;
      assert.equal(isValidCondition(cond), false);
      assert.equal(matchesCondition(groupOfFour, cond), false);
    }
  });

  it('stops safely and fails closed on cyclic chat.inFolder chains while allowing diamonds', () => {
    const sort: SortSpec = {
      primary: 'default',
      direction: 'desc',
      pinnedFirst: false,
    };
    const makeSpec = (
      id: string,
      op: 'has_any' | 'has_all' | 'has_none',
      targets: ReadonlyArray<string>
    ): CollieCriteriaSpec => ({
      schemaVersion: 1,
      domain: 'chat',
      matchGroups: [
        {
          id: `in-${id}`,
          conditions: [{ field: 'chat.inFolder', op, value: targets }],
        },
      ],
      except: [],
      alwaysIncludeIds: [],
      alwaysExcludeIds: [],
      sort,
    });

    const runGraph = (
      folders: ReadonlyMap<string, CollieCriteriaSpec>,
      rootId: string
    ): { matched: boolean; reason: CriteriaReason } => {
      const item: CriteriaItem = {
        id: 'chat-1',
        domain: 'chat',
        values: { 'chat.type': 'direct' },
        resolveFolderMembership(ids, visiting) {
          if (ids == null) {
            return undefined;
          }
          const matched: Array<string> = [];
          for (const target of ids) {
            const targetSpec = folders.get(target);
            if (targetSpec == null || visiting?.has(target)) {
              return undefined;
            }
            if (
              matchesCriteria(item, targetSpec, { folderId: target, visiting })
            ) {
              matched.push(target);
            }
          }
          return matched;
        },
      };
      const spec = folders.get(rootId);
      assert.ok(spec != null, `missing folder spec for ${rootId}`);
      return {
        matched: matchesCriteria(item, spec, { folderId: rootId }),
        reason: explainCriteria(item, spec, { folderId: rootId }),
      };
    };

    // Self-cycle fails closed even for has_none.
    for (const op of ['has_any', 'has_all', 'has_none'] as const) {
      const selfCycle = new Map([['a', makeSpec('a', op, ['a'])]]);
      const result = runGraph(selfCycle, 'a');
      assert.equal(result.matched, false);
      assert.deepEqual(result.reason, {
        decision: 'no_group',
        conditionResults: [[false]],
      });
    }

    // Multi-hop cycle (a -> b -> c -> a) terminates without stack overflow and fails closed.
    const chainCycle = new Map([
      ['a', makeSpec('a', 'has_any', ['b'])],
      ['b', makeSpec('b', 'has_any', ['c'])],
      ['c', makeSpec('c', 'has_none', ['a'])],
    ]);
    assert.equal(runGraph(chainCycle, 'a').matched, false);

    // Diamond DAG (a -> [b, c], both -> d) is not a cycle and matches.
    const leaf: CollieCriteriaSpec = {
      schemaVersion: 1,
      domain: 'chat',
      matchGroups: [
        {
          id: 'direct',
          conditions: [{ field: 'chat.type', op: 'is', value: 'direct' }],
        },
      ],
      except: [],
      alwaysIncludeIds: [],
      alwaysExcludeIds: [],
      sort,
    };
    const diamond = new Map([
      ['a', makeSpec('a', 'has_all', ['b', 'c'])],
      ['b', makeSpec('b', 'has_any', ['d'])],
      ['c', makeSpec('c', 'has_any', ['d'])],
      ['d', leaf],
    ]);
    assert.equal(runGraph(diamond, 'a').matched, true);
  });

  it('matches text conditions after NFC normalization', () => {
    const story: CriteriaItem = {
      id: 'story-nfc',
      domain: 'story',
      values: { 'story.text': 'Café ' },
    };
    assert.equal(
      matchesCondition(story, {
        field: 'story.text',
        op: 'contains',
        value: 'CAFE\u0301',
      }),
      true
    );
    assert.equal(
      matchesCondition(story, {
        field: 'story.text',
        op: 'not_contains',
        value: 'CAFE\u0301',
      }),
      false
    );
  });
});
