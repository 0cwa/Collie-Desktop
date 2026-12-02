// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AciString, ServiceIdString } from '../types/ServiceId.std.ts';

export type GroupAdmissionDocument = Readonly<{
  ownerAci: AciString;
  mode: 'contacts';
  generation?: string;
  groups: Readonly<Record<string, GroupAdmissionRecord>>;
}>;

export type GroupApproval = Readonly<{
  id?: string;
  revision: number;
  joinedAtRevision?: number;
  approvedAt: number;
  createdLocally?: true;
}>;

export function getGroupApprovalId(approval: GroupApproval): string {
  return approval.id ?? String(approval.approvedAt);
}

export type GroupAdmissionMembership =
  | Readonly<{ kind: 'full'; joinedAtRevision?: number }>
  | Readonly<{
      kind: 'pending';
      serviceId: ServiceIdString;
      addedBy: AciString;
      invitedAt: number;
    }>;

export type GroupAdmissionReview = Readonly<{
  id: string;
  revision: number;
  membership: GroupAdmissionMembership;
}>;

// A held record applies immediately and survives an interrupted group update.
export type GroupAdmissionRecord =
  | Readonly<{ kind: 'held'; review?: GroupAdmissionReview }>
  | Readonly<{
      kind: 'updating';
      approval?: GroupApproval;
      review?: GroupAdmissionReview;
    }>
  | Readonly<{ kind: 'admitted'; approval: GroupApproval }>;

export type GroupAdmissionEvidence =
  | Readonly<{
      kind: 'change';
      source: 'notary' | 'service-log' | 'service-mutation';
      revision: number | undefined;
      membershipChanged: boolean;
      incomplete: boolean;
      addedBy: AciString | undefined;
      confirmedOwnMembership?: boolean;
      promotedInvitee?: ServiceIdString;
    }>
  | Readonly<{
      kind: 'snapshot';
      revision: number | undefined;
      joinedAtRevision: number | undefined;
      confirmedOwnMembership?: boolean;
      confirmedFullMember?: boolean;
    }>;

export function hasVerifiedCurrentMembership({
  previousRevision,
  previouslyVerified,
  evidence,
  finalRevision,
}: {
  previousRevision: number | undefined;
  previouslyVerified: boolean;
  evidence: ReadonlyArray<GroupAdmissionEvidence>;
  finalRevision: number;
}): boolean {
  let revision = previousRevision;
  let verified = previouslyVerified;
  for (const observation of evidence) {
    if (
      observation.revision == null ||
      (revision != null && observation.revision < revision)
    ) {
      return false;
    }

    if (observation.kind === 'snapshot') {
      verified = observation.confirmedOwnMembership === true;
    } else {
      verified =
        !observation.incomplete &&
        revision != null &&
        observation.revision === revision + 1 &&
        (observation.confirmedOwnMembership === true ||
          (verified && !observation.membershipChanged));
    }
    revision = observation.revision;
  }
  return verified && revision === finalRevision;
}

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
  newApprovalId,
}: {
  previous: GroupAdmissionRecord | undefined;
  previousRevision: number | undefined;
  previousJoin: number | undefined;
  evidence: ReadonlyArray<GroupAdmissionEvidence>;
  finalRevision: number | undefined;
  finalJoin: number | undefined;
  isAddressBookContact: (aci: AciString) => boolean;
  now: number;
  newApprovalId?: string;
}): GroupAdmissionRecord {
  let approval = previous?.kind === 'held' ? undefined : previous?.approval;
  // Explicit approval can cover the displayed revision even if the snapshot
  // omitted joinedAtVersion. It cannot cover a later revision.
  if (
    approval &&
    approval.joinedAtRevision == null &&
    previousJoin == null &&
    finalJoin == null &&
    approval.revision === previousRevision &&
    approval.revision === finalRevision &&
    (previous?.kind === 'admitted' || evidence.length > 0) &&
    evidence.every(
      observation =>
        observation.kind === 'snapshot' &&
        observation.revision === approval?.revision &&
        observation.confirmedFullMember
    )
  ) {
    return { kind: 'admitted', approval };
  }
  if (
    (previousJoin == null &&
      (!approval?.createdLocally ||
        (previous?.kind === 'updating' && evidence.length === 0))) ||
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
        observation.joinedAtRevision !== approval?.joinedAtRevision ||
        (approval?.createdLocally && !observation.confirmedFullMember)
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
          ...(newApprovalId && { id: newApprovalId }),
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
