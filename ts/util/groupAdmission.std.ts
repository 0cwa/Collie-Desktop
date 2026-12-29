// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AciString, ServiceIdString } from '../types/ServiceId.std.ts';
import { isAciString } from './isAciString.std.ts';
import { missingCaseError } from './missingCaseError.std.ts';

// A valid UUID, but Signal uses it for an unknown identity.
const UNKNOWN_ACI = '00000000-0000-0000-0000-000000000000';

// Names shared with Collie for Android. Never rename them.
export const GROUP_ADMISSION_MODES = [
  'SIGNAL_DEFAULT',
  'DEVICE_CONTACTS',
  'SELECTED_PEOPLE',
  'ASK_EVERY_TIME',
] as const;
export type GroupAdmissionMode = (typeof GROUP_ADMISSION_MODES)[number];

export type GroupAdmissionSettings = Readonly<{
  mode: GroupAdmissionMode;
  allowedPeople: ReadonlyArray<AciString>;
}>;

export type GroupAdmissionDocument = Readonly<{
  ownerAci: AciString;
  // Builds from before there were four modes only review groups when this is
  // 'contacts', so DEVICE_CONTACTS is always stored under that name.
  mode: Exclude<GroupAdmissionMode, 'DEVICE_CONTACTS'> | 'contacts';
  // Kept while another mode is active, so choosing it again restores the list.
  allowedPeople?: ReadonlyArray<AciString>;
  generation?: string;
  groups: Readonly<Record<string, GroupAdmissionRecord>>;
}>;

/** A stored document whose mode holds groups for review. */
export type GroupAdmissionPolicy = Omit<
  GroupAdmissionDocument,
  'mode' | 'allowedPeople'
> &
  Readonly<{
    mode: Exclude<GroupAdmissionMode, 'SIGNAL_DEFAULT'>;
    allowedPeople: ReadonlyArray<AciString>;
  }>;

function toStoredMode(
  mode: GroupAdmissionMode
): GroupAdmissionDocument['mode'] {
  return mode === 'DEVICE_CONTACTS' ? 'contacts' : mode;
}

export function getGroupAdmissionSettings(
  document: GroupAdmissionDocument | undefined
): GroupAdmissionSettings {
  if (document == null) {
    return { mode: 'SIGNAL_DEFAULT', allowedPeople: [] };
  }
  const allowedPeople = document.allowedPeople ?? [];
  if (document.mode === 'contacts') {
    return { mode: 'DEVICE_CONTACTS', allowedPeople };
  }
  if (!GROUP_ADMISSION_MODES.includes(document.mode)) {
    // Someone asked for review in a way this version can't read.
    return { mode: 'ASK_EVERY_TIME', allowedPeople };
  }
  return { mode: document.mode, allowedPeople };
}

export function getGroupAdmissionPolicy(
  document: GroupAdmissionDocument | undefined
): GroupAdmissionPolicy | undefined {
  const { mode, allowedPeople } = getGroupAdmissionSettings(document);
  if (document == null || mode === 'SIGNAL_DEFAULT') {
    return undefined;
  }
  return { ...document, mode, allowedPeople };
}

export function withGroupAdmissionRecord(
  policy: GroupAdmissionPolicy,
  groupId: string,
  record: GroupAdmissionRecord
): GroupAdmissionDocument {
  return {
    ...policy,
    mode: toStoredMode(policy.mode),
    groups: { ...policy.groups, [groupId]: record },
  };
}

/**
 * Turning review on starts with no approvals and turning it off clears them.
 * Moving between review modes keeps every approval and hold already recorded.
 */
export function withGroupAdmissionMode(
  document: GroupAdmissionDocument | undefined,
  {
    mode,
    ownerAci,
    generation,
  }: Readonly<{
    mode: GroupAdmissionMode;
    ownerAci: AciString;
    generation: string;
  }>
): GroupAdmissionDocument | undefined {
  const { allowedPeople } = getGroupAdmissionSettings(document);
  if (mode === 'SIGNAL_DEFAULT') {
    return allowedPeople.length > 0
      ? { ownerAci, mode, allowedPeople, groups: {} }
      : undefined;
  }
  const policy = getGroupAdmissionPolicy(document);
  const storedMode = toStoredMode(mode);
  return policy
    ? { ...policy, mode: storedMode }
    : {
        ownerAci,
        mode: storedMode,
        allowedPeople,
        generation,
        groups: {},
      };
}

export function withGroupAdmissionAllowedPeople(
  document: GroupAdmissionDocument | undefined,
  {
    allowedPeople,
    ownerAci,
  }: Readonly<{
    allowedPeople: ReadonlyArray<AciString>;
    ownerAci: AciString;
  }>
): GroupAdmissionDocument | undefined {
  const { mode } = getGroupAdmissionSettings(document);
  if (mode === 'SIGNAL_DEFAULT' && allowedPeople.length === 0) {
    return undefined;
  }
  return {
    ...(document ?? { ownerAci, groups: {} }),
    mode: toStoredMode(mode),
    allowedPeople: [...new Set(allowedPeople)],
  };
}

/**
 * Shared by the picker, the stored list, and the decision itself. Returns the
 * identity that may add us without review, if this person can have one.
 */
export function getEligibleInviterAci(
  person: Readonly<{
    isIndividual: boolean;
    isMe: boolean;
    isBlocked: boolean;
    isHidden: boolean;
    isUnregistered: boolean;
    isReserved: boolean;
    serviceId: ServiceIdString | undefined;
  }>
): AciString | undefined {
  if (
    !person.isIndividual ||
    person.isMe ||
    person.isBlocked ||
    person.isHidden ||
    person.isUnregistered ||
    person.isReserved ||
    !isAciString(person.serviceId) ||
    person.serviceId === UNKNOWN_ACI
  ) {
    return undefined;
  }
  return person.serviceId;
}

export type GroupAdmissionInviter = Readonly<{
  aci: AciString;
  isDeviceContact: boolean;
}>;

/** An undefined inviter is someone unknown or ineligible. */
export function canInviterSkipReview(
  { mode, allowedPeople }: GroupAdmissionSettings,
  inviter: GroupAdmissionInviter | undefined
): boolean {
  if (inviter == null) {
    return false;
  }
  switch (mode) {
    case 'DEVICE_CONTACTS':
      return inviter.isDeviceContact;
    case 'SELECTED_PEOPLE':
      return allowedPeople.includes(inviter.aci);
    case 'ASK_EVERY_TIME':
    case 'SIGNAL_DEFAULT':
      return false;
    default:
      throw missingCaseError(mode);
  }
}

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
  settings,
  getInviter,
  now,
  newApprovalId,
}: {
  previous: GroupAdmissionRecord | undefined;
  previousRevision: number | undefined;
  previousJoin: number | undefined;
  evidence: ReadonlyArray<GroupAdmissionEvidence>;
  finalRevision: number | undefined;
  finalJoin: number | undefined;
  settings: GroupAdmissionSettings;
  getInviter: (aci: AciString) => GroupAdmissionInviter | undefined;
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
        canInviterSkipReview(settings, getInviter(observation.addedBy))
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
