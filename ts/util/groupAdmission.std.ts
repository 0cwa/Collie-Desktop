// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AciString } from '../types/ServiceId.std.ts';

export type GroupAdmissionDocument = Readonly<{
  ownerAci: AciString;
  mode: 'contacts';
  groups: Readonly<Record<string, GroupAdmissionRecord>>;
}>;

export type GroupApproval = Readonly<{
  revision: number;
  joinedAtRevision: number;
  approvedAt: number;
}>;

// A held record applies immediately and survives an interrupted group update.
export type GroupAdmissionRecord =
  | Readonly<{ kind: 'held' }>
  | Readonly<{ kind: 'updating'; approval?: GroupApproval }>
  | Readonly<{ kind: 'admitted'; approval: GroupApproval }>;

export type GroupAdmissionEvidence =
  | Readonly<{
      kind: 'change';
      source: 'notary' | 'service-log' | 'service-mutation';
      revision: number | undefined;
      membershipChanged: boolean;
      incomplete: boolean;
      addedBy: AciString | undefined;
    }>
  | Readonly<{
      kind: 'snapshot';
      revision: number | undefined;
      joinedAtRevision: number | undefined;
    }>;

export function getKnownJoinRevision(
  joinedAtRevision: number | undefined,
  groupRevision: number | undefined
): number | undefined {
  // Proto3 encodes absent and zero identically for this field.
  if (
    joinedAtRevision != null &&
    groupRevision != null &&
    Number.isSafeInteger(joinedAtRevision) &&
    Number.isSafeInteger(groupRevision) &&
    joinedAtRevision > 0 &&
    joinedAtRevision <= groupRevision
  ) {
    return joinedAtRevision;
  }
  return undefined;
}

export function evaluateGroupAdmission({
  previous,
  previousRevision,
  previousJoin,
  evidence,
  finalRevision,
  finalJoin,
  isAddressBookContact,
  now,
}: {
  previous: GroupAdmissionRecord | undefined;
  previousRevision: number | undefined;
  previousJoin: number | undefined;
  evidence: ReadonlyArray<GroupAdmissionEvidence>;
  finalRevision: number | undefined;
  finalJoin: number | undefined;
  isAddressBookContact: (aci: AciString) => boolean;
  now: number;
}): GroupAdmissionRecord {
  let approval = previous?.kind === 'held' ? undefined : previous?.approval;
  if (
    previousJoin == null ||
    approval?.revision !== previousRevision ||
    approval?.joinedAtRevision !== previousJoin
  ) {
    approval = undefined;
  }

  let revision = previousRevision;
  for (const observation of evidence) {
    if (
      observation.revision == null ||
      (revision != null && observation.revision < revision)
    ) {
      return { kind: 'held' };
    }
    if (observation.kind === 'snapshot') {
      if (
        observation.revision !== revision ||
        observation.joinedAtRevision !== approval?.joinedAtRevision
      ) {
        approval = undefined;
      }
    } else {
      const isNext = revision != null && observation.revision === revision + 1;
      if (observation.incomplete || !isNext || observation.membershipChanged) {
        approval = undefined;
      }

      if (
        !observation.incomplete &&
        isNext &&
        observation.revision != null &&
        observation.revision > 0 &&
        observation.addedBy &&
        isAddressBookContact(observation.addedBy)
      ) {
        approval = {
          revision: observation.revision,
          joinedAtRevision: observation.revision,
          approvedAt: now,
        };
      }
    }
    revision = observation.revision;
  }

  if (
    approval &&
    finalRevision != null &&
    revision === finalRevision &&
    approval.joinedAtRevision === finalJoin
  ) {
    return {
      kind: 'admitted',
      approval: { ...approval, revision: finalRevision },
    };
  }
  return { kind: 'held' };
}
