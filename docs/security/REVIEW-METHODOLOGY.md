<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Security review methodology for a soft fork

Use this model-agnostic method for human, automated, and assisted reviews. It
structures evidence; it does not certify that a change is safe. State what was
inspected, what was not inspected, and what observation would disprove each
important conclusion. Do not include secrets, private infrastructure details, or
unpublished personal data in public review notes.

## Provenance buckets

Assign each changed behavior or relevant code path one primary provenance
bucket. A file may contain multiple buckets; classify the behavior, not only the
filename.

| Bucket            | Meaning                                                                                       | Review question                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `collie-original` | Introduced by Collie without a direct upstream counterpart.                                   | What is the intended contract, and which callers and data does it control?                               |
| `collie-modified` | An upstream Signal Desktop behavior changed by Collie.                                        | Which upstream invariant changed, and what compatibility or security property depends on the difference? |
| `mobile-ported`   | Behavior carried or adapted from `collieim-android` (including Molly-inherited features).     | Is it still intended on desktop, and do its assumptions hold against Electron/Signal Desktop?            |
| `upgrade-seam`    | Adaptation, conflict resolution, or deliberate omission at a Signal Desktop upgrade boundary. | Which exact upstream revision was reconciled, and what did the merge resolution choose?                  |

Record commit or file evidence for the assignment. Do not infer provenance from
naming alone.

## Trust domains

Trace data and control across these six domains. Mark domains not touched as not
applicable with a reason.

1. **Identity and authentication:** registration, standalone primary vs. linked
   device identity, account state, linking, passphrase lock credentials, and key
   ownership.
2. **Cryptography and protocol:** key derivation, SQLCipher encryption,
   signatures, serialization, protocol versions, local backups, and
   cryptographic inputs.
3. **Network and remote services:** endpoints, request construction, response
   validation, retries, link previews, calling, published directory fetches, and
   remote configuration.
4. **Local storage and lifecycle:** SQLite/SQLCipher databases, attachments,
   custom protocol serving (`asset://`, attachment reads), migrations,
   retention, restore, and worker/process lifecycle.
5. **UI and user intent:** consent, settings, warnings, security labels,
   navigation, debug-log privacy, and whether controls accurately describe
   effects.
6. **Build, packaging, and platform boundary:** Electron main/preload/renderer
   isolation, IPC channels, CSP, sandbox settings, native workers (e.g., local
   translation worker), Flatpak permissions, signing, and release artifacts.

For each relevant domain, identify inputs, authority, validation, side effects,
and failure behavior. Follow cross-domain seams explicitly: for example, a UI
setting that changes a network request and persists locally; an IPC handler that
trusts renderer-supplied paths or account identifiers; or a migration that
changes what cryptographic or storage code reads.

## Entanglement tags

Use these tags when the evidence shows the named review risk. A tag is a prompt
for investigation, not a finding by itself.

- `SECURITY-COUPLED-ENTANGLEMENT`: a product or convenience change also changes
  a security property, policy, or boundary.
- `CROSS-PLATFORM-DIVERGENCE`: desktop behavior overlaps with `collieim-android`
  but diverges in security semantics, defaults, or user expectations.
- `MONOLITH-SCATTER`: one behavior is spread across multiple edits in a
  recurring upstream monolith or related files.
- `UNTRACKED-REMOVAL`: a deliberate deletion affecting the merge base or upgrade
  behavior leaves orphaned callers or lacks history-backed rationale.

Describe the specific code paths behind each tag and the verification that
resolves or narrows the concern.

## Semantic verification

For each conclusion, list the exact evidence used: relevant source, callers,
tests, IPC/preload declarations, commit range, and observed runtime behavior
where available. Check both expected behavior and failure paths. For an upgrade
seam, compare the target upstream revision with the merge base and inspect the
resolved result; a conflict-free merge is not proof of equivalence. Check
removals for references, generated assets, IPC channels, and alternate paths.

Prefer a focused test or reproducible runtime check tied to the claimed
property. State limitations plainly: a unit test does not establish Electron
runtime behavior, and static inspection does not establish runtime behavior. If
evidence is unavailable, mark the claim unverified.

## Falsification criteria

Before accepting a security-relevant conclusion, state what would make it false.
Examples:

- A caller or alternate IPC/renderer path bypasses the validation being
  reviewed.
- A changed default, migration, or error branch produces a different security
  outcome than the claimed one.
- A preload/DOM surface or secondary window (e.g., `passphrase_lock.html`,
  `DebugLogWindow`) leaks state, ignores account boundaries, or locks out the
  user on failure.

If an observation that could falsify the conclusion can be checked, check it. If
it cannot be checked, keep the conclusion qualified rather than treating absence
of evidence as proof.
