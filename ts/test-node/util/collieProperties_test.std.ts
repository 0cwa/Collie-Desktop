// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import {
  APPEARANCE_PALETTES,
  getAppearancePalette,
  getSystemAppearanceColor,
  parseCustomAppearanceColor,
} from '../../util/appearancePalette.std.ts';
import {
  compareCriteriaItems,
  explainCriteria,
  matchesCriteria,
  SORT_FIELDS,
  type CollieCriteriaSpec,
  type Condition,
  type CriteriaItem,
  type SortSpec,
} from '../../util/criteria/CollieCriteria.std.ts';

class SeededRng {
  private state: bigint;

  constructor(seed: bigint) {
    this.state = BigInt.asUintN(64, seed);
  }

  nextU48(): bigint {
    this.state = BigInt.asUintN(
      64,
      this.state * 6364136223846793005n + 1442695040888963407n
    );
    return this.state / 65536n;
  }

  nextInt(bound: number): number {
    return Number(this.nextU48() % BigInt(bound));
  }

  nextBool(): boolean {
    return this.nextInt(2) === 1;
  }

  pick<T>(items: ReadonlyArray<T>): T {
    const item = items[this.nextInt(items.length)];
    if (item === undefined) {
      throw new Error('Cannot pick from an empty array');
    }
    return item;
  }
}

function propertyConfig(): { seed: bigint; runs: number } {
  const rawSeed = process.env.COLLIE_PROPERTY_SEED?.trim();
  const rawRuns = process.env.COLLIE_PROPERTY_RUNS?.trim();
  const seed = rawSeed ? BigInt(rawSeed) : 20261216n;
  const parsedRuns = rawRuns ? Number.parseInt(rawRuns, 10) : 300;
  const runs = Number.isFinite(parsedRuns) && parsedRuns > 0 ? parsedRuns : 300;
  return { seed, runs };
}

const HEX_LOWER = '0123456789abcdef';
const HEX_MIXED = '0123456789abcdefABCDEF';

function randomHex(
  rng: SeededRng,
  length: number,
  alphabet = HEX_MIXED
): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet.charAt(rng.nextInt(alphabet.length));
  }
  return out;
}

function genChatItem(rng: SeededRng, id: string): CriteriaItem {
  const titles = ['Alice', 'Bob', 'Collie Team', 'Design', 'Ops', 'Zed'];
  const folders = ['work', 'family', 'news', 'muted'];
  const inFolder = folders.filter(() => rng.nextBool());
  return {
    id,
    domain: 'chat',
    timestamp: rng.nextInt(1_000_000),
    values: {
      'chat.type': rng.pick(['direct', 'group']),
      'chat.title': rng.pick(titles),
      'chat.groupMemberCount': rng.nextInt(50),
      'chat.isUnread': rng.nextBool(),
      'chat.hasUnreadMention': rng.nextBool(),
      'chat.isMuted': rng.nextBool(),
      'chat.isPinned': rng.nextBool(),
      'chat.isInContacts': rng.nextBool(),
      'chat.hasDisappearingTimer': rng.nextBool(),
      'chat.inFolder': inFolder,
    },
  };
}

function genChatCondition(rng: SeededRng): Condition {
  switch (rng.nextInt(5)) {
    case 0:
      return {
        field: 'chat.type',
        op: rng.pick(['is', 'is_not']),
        value: rng.pick(['direct', 'group']),
      };
    case 1:
      return {
        field: rng.pick(['chat.isUnread', 'chat.isMuted', 'chat.isPinned']),
        op: rng.pick(['is_true', 'is_false']),
      };
    case 2:
      return {
        field: 'chat.groupMemberCount',
        op: rng.pick(['gte', 'lte', 'eq']),
        value: rng.nextInt(30),
      };
    case 3:
      return {
        field: 'chat.title',
        op: rng.pick(['contains', 'not_contains']),
        value: rng.pick(['a', 'o', 'team', 'z']),
      };
    default:
      return {
        field: 'chat.inFolder',
        op: rng.pick(['has_any', 'has_none']),
        value: [rng.pick(['work', 'family', 'news'])],
      };
  }
}

describe('collieProperties', () => {
  it('normalizes valid hex appearance colors and fails closed on malformed inputs', () => {
    const { seed, runs } = propertyConfig();
    const rng = new SeededRng(seed);

    for (let i = 0; i < runs; i += 1) {
      const hex6 = randomHex(rng, 6);
      const withHash = rng.nextBool() ? `#${hex6}` : hex6;
      const expected = `#${hex6.toLowerCase()}`;
      assert.strictEqual(
        parseCustomAppearanceColor(withHash),
        expected,
        `seed=${seed} case=${i} input=${withHash}`
      );
      assert.strictEqual(
        getAppearancePalette(expected),
        expected,
        `seed=${seed} case=${i}`
      );

      // Native 8-digit RGBA accent: alpha == 00 rejected; non-zero alpha accepted.
      assert.isUndefined(
        getSystemAppearanceColor(`${hex6}00`),
        `seed=${seed} case=${i}`
      );
      const nonZeroAlpha = (1 + rng.nextInt(255)).toString(16).padStart(2, '0');
      assert.strictEqual(
        getSystemAppearanceColor(`${hex6}${nonZeroAlpha}`),
        expected,
        `seed=${seed} case=${i}`
      );

      // Malformed strings (wrong length, non-hex char, or leading/trailing whitespace) rejected.
      const badLen = rng.pick([0, 1, 3, 5, 7, 8, 9]);
      let bad: string;
      if (i % 3 === 0) {
        bad = `#${randomHex(rng, badLen, HEX_LOWER)}`;
      } else if (i % 3 === 1) {
        bad = ` #${hex6} `;
      } else {
        bad = `#${hex6.slice(0, 5)}z`;
      }
      assert.isUndefined(
        parseCustomAppearanceColor(bad),
        `seed=${seed} case=${i} bad=${bad}`
      );
      if (
        !APPEARANCE_PALETTES.includes(
          bad as (typeof APPEARANCE_PALETTES)[number]
        )
      ) {
        assert.strictEqual(
          getAppearancePalette(bad),
          'collie',
          `seed=${seed} case=${i} bad=${bad}`
        );
      }
    }
  });

  it('keeps matchesCriteria consistent with explainCriteria and compareCriteriaItems strictly ordered', () => {
    const { seed, runs } = propertyConfig();
    const rng = new SeededRng(seed + 1n);

    for (let i = 0; i < runs; i += 1) {
      const ids = ['c1', 'c2', 'c3'] as const;
      const a = genChatItem(rng, 'c1');
      const b = genChatItem(rng, 'c2');
      const c = genChatItem(rng, 'c3');
      const items: ReadonlyArray<CriteriaItem> = [a, b, c];
      const sort: SortSpec = {
        primary: rng.pick(SORT_FIELDS.chat),
        direction: rng.pick(['asc', 'desc']),
        pinnedFirst: rng.nextBool(),
      };
      const spec: CollieCriteriaSpec = {
        schemaVersion: 1,
        domain: 'chat',
        matchGroups: Array.from({ length: 1 + rng.nextInt(3) }, (_, g) => ({
          id: `g${g}`,
          conditions: Array.from({ length: 1 + rng.nextInt(3) }, () =>
            genChatCondition(rng)
          ),
        })),
        except: rng.nextBool() ? [genChatCondition(rng)] : [],
        alwaysIncludeIds: rng.nextBool() ? [rng.pick(ids)] : [],
        alwaysExcludeIds: rng.nextBool() ? [rng.pick(ids)] : [],
        sort,
      };

      for (const item of items) {
        const matched = matchesCriteria(item, spec);
        const reason = explainCriteria(item, spec);
        const explainedMatch =
          reason.decision === 'include_id' || reason.decision === 'group';
        assert.strictEqual(
          matched,
          explainedMatch,
          `seed=${seed + 1n} case=${i} id=${item.id} decision=${reason.decision}`
        );
      }

      // Verify strict weak ordering (irreflexive, antisymmetric, transitive) across triple.
      assert.strictEqual(compareCriteriaItems(a, a, sort), 0);
      const ab = Math.sign(compareCriteriaItems(a, b, sort));
      const ba = Math.sign(compareCriteriaItems(b, a, sort));
      assert.strictEqual(
        ab,
        -ba,
        `seed=${seed + 1n} case=${i}: antisymmetry violated`
      );
      const bc = Math.sign(compareCriteriaItems(b, c, sort));
      const ac = Math.sign(compareCriteriaItems(a, c, sort));
      if (ab <= 0 && bc <= 0) {
        assert.isAtMost(
          ac,
          0,
          `seed=${seed + 1n} case=${i}: transitivity violated`
        );
      }
      if (ab >= 0 && bc >= 0) {
        assert.isAtLeast(
          ac,
          0,
          `seed=${seed + 1n} case=${i}: transitivity violated`
        );
      }
    }
  });
});
