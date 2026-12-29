// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import {
  generateAci,
  generatePni,
} from '../../test-helpers/serviceIdUtils.std.ts';
import {
  canInviterSkipReview,
  evaluateGroupAdmission,
  getEligibleInviterAci,
  getGroupAdmissionPolicy,
  getGroupAdmissionSettings,
  getKnownJoinRevision,
  hasVerifiedCurrentMembership,
  withGroupAdmissionAllowedPeople,
  withGroupAdmissionMode,
  withGroupAdmissionRecord,
  type GroupAdmissionDocument,
  type GroupAdmissionEvidence,
  type GroupAdmissionMode,
} from '../../util/groupAdmission.std.ts';
import type { AciString } from '../../types/ServiceId.std.ts';

const contact = generateAci();
const stranger = generateAci();

function evaluate(
  options: Partial<Parameters<typeof evaluateGroupAdmission>[0]>
) {
  return evaluateGroupAdmission({
    previous: {
      kind: 'admitted',
      approval: { revision: 5, joinedAtRevision: 3, approvedAt: 123 },
    },
    previousRevision: 5,
    previousJoin: 3,
    finalRevision: 6,
    finalJoin: 3,
    evidence: [change(6)],
    settings: { mode: 'DEVICE_CONTACTS', allowedPeople: [] },
    getInviter: aci => ({ aci, isDeviceContact: aci === contact }),
    now: 456,
    ...options,
  });
}

function change(
  revision: number,
  extra?: Partial<Extract<GroupAdmissionEvidence, { kind: 'change' }>>
): GroupAdmissionEvidence {
  return {
    kind: 'change',
    source: 'service-log',
    revision,
    membershipChanged: false,
    incomplete: false,
    addedBy: undefined,
    ...extra,
  };
}

function snapshot(
  revision: number,
  joinedAtRevision?: number
): Extract<GroupAdmissionEvidence, { kind: 'snapshot' }> {
  return { kind: 'snapshot', revision, joinedAtRevision };
}

describe('group admission evidence', () => {
  it('only offers review for an authenticated current membership', () => {
    const snapshotAt6 = { ...snapshot(6), confirmedOwnMembership: true };
    const evaluateReview = (evidence: ReadonlyArray<GroupAdmissionEvidence>) =>
      hasVerifiedCurrentMembership({
        previousRevision: 5,
        previouslyVerified: false,
        evidence,
        finalRevision: 6,
      });

    assert.isFalse(evaluateReview([change(6)]));
    assert.isFalse(evaluateReview([snapshot(6)]));
    assert.isTrue(evaluateReview([snapshotAt6]));
    assert.isFalse(evaluateReview([snapshotAt6, snapshot(5)]));
    assert.isTrue(
      evaluateReview([change(6, { confirmedOwnMembership: true })])
    );
    assert.isFalse(
      evaluateReview([
        change(6, { confirmedOwnMembership: true, incomplete: true }),
      ])
    );
  });

  it('extends an approval across complete changes and a matching snapshot', () => {
    assert.deepEqual(evaluate({ evidence: [change(6), snapshot(6, 3)] }), {
      kind: 'admitted',
      approval: { revision: 6, joinedAtRevision: 3, approvedAt: 123 },
    });
  });

  it('does not use an absent or zero join revision as an anchor', () => {
    assert.isUndefined(getKnownJoinRevision(0, 0));
    assert.isUndefined(getKnownJoinRevision(undefined, 0));
    assert.strictEqual(getKnownJoinRevision(3, 5), 3);
    assert.deepEqual(
      evaluate({
        previousJoin: getKnownJoinRevision(0, 5),
        finalJoin: getKnownJoinRevision(0, 6),
      }),
      { kind: 'held' }
    );
  });

  it('extends authenticated local creation only through gapless membership history', () => {
    const approval = {
      revision: 0,
      approvedAt: 123,
      createdLocally: true as const,
    };
    const input = {
      previous: { kind: 'admitted' as const, approval },
      previousRevision: 0,
      previousJoin: undefined,
      finalRevision: 1,
      finalJoin: undefined,
    };
    assert.deepEqual(evaluate({ ...input, evidence: [change(1)] }), {
      kind: 'admitted',
      approval: { ...approval, revision: 1 },
    });
    assert.deepEqual(
      evaluate({
        ...input,
        evidence: [{ ...snapshot(1), confirmedFullMember: true }],
      }),
      { kind: 'held' }
    );
    assert.deepEqual(
      evaluate({
        ...input,
        evidence: [change(1, { membershipChanged: true })],
      }),
      { kind: 'held' }
    );
    assert.deepEqual(
      evaluate({
        ...input,
        previous: { kind: 'updating', approval },
        finalRevision: 0,
        evidence: [],
      }),
      { kind: 'held' }
    );
  });

  it('keeps explicit approval of an ambiguous join only at the confirmed revision', () => {
    const approval = { revision: 5, approvedAt: 123 };
    const previous = { kind: 'admitted' as const, approval };
    const currentSnapshot = { ...snapshot(5), confirmedFullMember: true };
    const options = { previous, previousJoin: undefined, finalJoin: undefined };
    assert.deepEqual(
      evaluate({ ...options, evidence: [currentSnapshot], finalRevision: 5 }),
      previous
    );
    assert.deepEqual(evaluate({ ...options, evidence: [change(6)] }), {
      kind: 'held',
    });
    assert.deepEqual(
      evaluate({
        ...options,
        previous: { kind: 'updating', approval },
        finalRevision: 5,
        evidence: [],
      }),
      { kind: 'held' }
    );
  });

  it('requires the full account membership when a snapshot corroborates an action', () => {
    assert.deepEqual(evaluate({ evidence: [change(6), snapshot(6)] }), {
      kind: 'held',
    });
  });

  it('does not let a snapshot advance past missing changes', () => {
    for (const join of [undefined, 3]) {
      assert.deepEqual(
        evaluate({
          evidence: [snapshot(6, join), change(7)],
          finalRevision: 7,
        }),
        { kind: 'held' }
      );
    }
  });

  it('does not reuse stock acceptance when no local grant exists', () => {
    assert.deepEqual(evaluate({ previous: undefined }), { kind: 'held' });
  });

  it('does not resurrect a held approval on an ordinary action', () => {
    assert.deepEqual(evaluate({ previous: { kind: 'held' } }), {
      kind: 'held',
    });
  });

  it('does not carry an earlier episode through remove and re-add in one catch-up', () => {
    assert.deepEqual(
      evaluate({
        evidence: [
          change(6, { membershipChanged: true }),
          change(7, { membershipChanged: true }),
        ],
        finalRevision: 7,
        finalJoin: 7,
      }),
      { kind: 'held' }
    );
  });

  it('does not use a partial or out-of-sequence action', () => {
    for (const invalid of [
      change(4),
      change(7),
      change(6, { incomplete: true }),
    ]) {
      assert.deepEqual(evaluate({ evidence: [invalid, snapshot(6, 3)] }), {
        kind: 'held',
      });
    }
  });

  it('cannot reset the verified cursor using an applied older snapshot', () => {
    assert.deepEqual(
      evaluate({
        evidence: [
          snapshot(4, 3),
          change(5, { addedBy: contact, membershipChanged: true }),
          change(6),
        ],
        finalJoin: 5,
      }),
      { kind: 'held' }
    );
  });

  it('requires the final membership and revision to match the evaluated result', () => {
    assert.deepEqual(evaluate({ finalRevision: 7 }), { kind: 'held' });
    assert.deepEqual(evaluate({ finalJoin: undefined }), { kind: 'held' });
  });

  it('admits a new authenticated full-member addition by a synced contact', () => {
    assert.deepEqual(
      evaluate({
        previous: { kind: 'held' },
        previousJoin: undefined,
        evidence: [
          change(6, { membershipChanged: true, addedBy: contact }),
          snapshot(6, 6),
        ],
        finalJoin: 6,
      }),
      {
        kind: 'admitted',
        approval: { revision: 6, joinedAtRevision: 6, approvedAt: 456 },
      }
    );
  });

  it('holds a new addition by a stranger or an incomplete contact action', () => {
    for (const details of [
      { addedBy: stranger },
      { addedBy: contact, incomplete: true },
    ]) {
      assert.deepEqual(
        evaluate({
          previous: { kind: 'held' },
          previousJoin: undefined,
          evidence: [
            change(6, { membershipChanged: true, ...details }),
            snapshot(6, 6),
          ],
          finalJoin: 6,
        }),
        { kind: 'held' }
      );
    }
  });
});

describe('group admission modes', () => {
  const ownerAci = generateAci();
  const chosen = generateAci();
  const admitted = {
    kind: 'admitted' as const,
    approval: { revision: 5, joinedAtRevision: 3, approvedAt: 123 },
  };
  const legacy: GroupAdmissionDocument = {
    ownerAci,
    mode: 'contacts',
    generation: 'legacy-generation',
    groups: { group: admitted },
  };
  const allModes: ReadonlyArray<GroupAdmissionMode> = [
    'SIGNAL_DEFAULT',
    'DEVICE_CONTACTS',
    'SELECTED_PEOPLE',
    'ASK_EVERY_TIME',
  ];

  // Builds from before there were four modes only review groups for 'contacts'.
  const storedMode = (mode: GroupAdmissionMode) =>
    mode === 'DEVICE_CONTACTS' ? 'contacts' : mode;

  function reAdd(
    mode: GroupAdmissionMode,
    addedBy: typeof contact,
    previous: Parameters<typeof evaluateGroupAdmission>[0]['previous']
  ) {
    return evaluate({
      previous,
      settings: { mode, allowedPeople: [chosen] },
      evidence: [
        change(6, { membershipChanged: true, addedBy }),
        snapshot(6, 6),
      ],
      finalJoin: 6,
    }).kind;
  }

  it('reads both names for device contacts', () => {
    for (const mode of ['contacts', 'DEVICE_CONTACTS']) {
      const document = { ...legacy, mode } as GroupAdmissionDocument;
      assert.deepEqual(getGroupAdmissionSettings(document), {
        mode: 'DEVICE_CONTACTS',
        allowedPeople: [],
      });
      assert.deepEqual(getGroupAdmissionPolicy(document), {
        ...legacy,
        mode: 'DEVICE_CONTACTS',
        allowedPeople: [],
      });
    }
  });

  it('keeps the stored mode readable by earlier builds when a group changes', () => {
    const policy = getGroupAdmissionPolicy(legacy);
    if (!policy) {
      throw new Error('Expected review to be on');
    }
    assert.deepEqual(
      withGroupAdmissionRecord(policy, 'other', { kind: 'held' }),
      {
        ...legacy,
        allowedPeople: [],
        groups: { group: admitted, other: { kind: 'held' } },
      }
    );
  });

  it('is off without a document and asks every time for an unreadable mode', () => {
    assert.isUndefined(getGroupAdmissionPolicy(undefined));
    assert.strictEqual(
      getGroupAdmissionSettings(undefined).mode,
      'SIGNAL_DEFAULT'
    );
    const unreadable = {
      ...legacy,
      mode: 'FROM_A_LATER_VERSION',
    } as unknown as GroupAdmissionDocument;
    assert.strictEqual(
      getGroupAdmissionPolicy(unreadable)?.mode,
      'ASK_EVERY_TIME'
    );
  });

  it('only lets the people each mode names skip review', () => {
    const expected: Record<GroupAdmissionMode, ReadonlyArray<boolean>> = {
      // contact, chosen, stranger
      SIGNAL_DEFAULT: [false, false, false],
      DEVICE_CONTACTS: [true, false, false],
      SELECTED_PEOPLE: [false, true, false],
      ASK_EVERY_TIME: [false, false, false],
    };
    for (const mode of allModes) {
      const settings = { mode, allowedPeople: [chosen] };
      assert.deepEqual(
        [contact, chosen, stranger].map(aci =>
          canInviterSkipReview(settings, {
            aci,
            isDeviceContact: aci === contact,
          })
        ),
        expected[mode],
        mode
      );
      assert.isFalse(canInviterSkipReview(settings, undefined), mode);
    }
  });

  it('holds every new add and re-add when asking every time, even by a contact', () => {
    for (const previous of [undefined, { kind: 'held' as const }, admitted]) {
      for (const addedBy of [contact, chosen, stranger]) {
        assert.strictEqual(reAdd('ASK_EVERY_TIME', addedBy, previous), 'held');
      }
    }
    // An approval already given still follows ordinary group changes.
    assert.strictEqual(
      evaluate({ settings: { mode: 'ASK_EVERY_TIME', allowedPeople: [] } })
        .kind,
      'admitted'
    );
  });

  it('admits an add by a chosen person and holds one by an unchosen contact', () => {
    assert.strictEqual(
      reAdd('SELECTED_PEOPLE', chosen, { kind: 'held' }),
      'admitted'
    );
    assert.strictEqual(
      reAdd('SELECTED_PEOPLE', contact, { kind: 'held' }),
      'held'
    );
  });

  it('only accepts the ACI of another reachable person', () => {
    const person = {
      isIndividual: true,
      isMe: false,
      isBlocked: false,
      isHidden: false,
      isUnregistered: false,
      isReserved: false,
      serviceId: chosen,
    };
    assert.strictEqual(getEligibleInviterAci(person), chosen);
    for (const ineligible of [
      { isIndividual: false },
      { isMe: true },
      { isBlocked: true },
      { isHidden: true },
      { isUnregistered: true },
      { isReserved: true },
      { serviceId: undefined },
      { serviceId: generatePni() },
      { serviceId: '00000000-0000-0000-0000-000000000000' as AciString },
    ]) {
      assert.isUndefined(
        getEligibleInviterAci({ ...person, ...ineligible }),
        JSON.stringify(ineligible)
      );
    }
  });

  it('starts empty when review turns on', () => {
    for (const mode of allModes.slice(1)) {
      assert.deepEqual(
        withGroupAdmissionMode(undefined, {
          mode,
          ownerAci,
          generation: 'new',
        }),
        {
          ownerAci,
          mode: storedMode(mode),
          allowedPeople: [],
          generation: 'new',
          groups: {},
        }
      );
    }
  });

  it('keeps approvals and in-flight updates when moving between review modes', () => {
    for (const mode of allModes.slice(1)) {
      assert.deepEqual(
        withGroupAdmissionMode(legacy, { mode, ownerAci, generation: 'new' }),
        { ...legacy, mode: storedMode(mode), allowedPeople: [] }
      );
    }
  });

  it('clears approvals when review turns off, but keeps chosen people', () => {
    const off = { mode: 'SIGNAL_DEFAULT' as const, ownerAci, generation: 'x' };
    assert.isUndefined(withGroupAdmissionMode(legacy, off));

    const stored = withGroupAdmissionMode(
      { ...legacy, mode: 'SELECTED_PEOPLE', allowedPeople: [chosen] },
      off
    );
    assert.deepEqual(stored, {
      ownerAci,
      mode: 'SIGNAL_DEFAULT',
      allowedPeople: [chosen],
      groups: {},
    });
    assert.isUndefined(getGroupAdmissionPolicy(stored));
    assert.deepEqual(
      withGroupAdmissionMode(stored, {
        mode: 'SELECTED_PEOPLE',
        ownerAci,
        generation: 'new',
      }),
      {
        ownerAci,
        mode: 'SELECTED_PEOPLE',
        allowedPeople: [chosen],
        generation: 'new',
        groups: {},
      }
    );
  });

  it('changes the chosen people without touching approvals', () => {
    assert.deepEqual(
      withGroupAdmissionAllowedPeople(legacy, {
        ownerAci,
        allowedPeople: [chosen, chosen],
      }),
      { ...legacy, allowedPeople: [chosen] }
    );
    assert.isUndefined(
      withGroupAdmissionAllowedPeople(undefined, {
        ownerAci,
        allowedPeople: [],
      })
    );
  });
});
