<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Phone-to-Desktop history transfer

Status: design and first read-only policy checkpoint; no transfer UI or live
import is enabled by this change.

## User flow

1. Desktop **Settings → Backups → Transfer all messages/media from phone to desktop**.
2. The already-linked Desktop sends a request over the existing encrypted
   same-account Signal sync transport. Ordinary push/WebSocket wakes the
   primary phone; no QR, new device registration, Pack or CollieSocket dependency.
3. A generic notification opens the unlocked primary phone to a warning:
   **"Transfer your message history and media to <linked computer name>?"**
   Include that the phone will send retained messages and files, and that older
   messages deleted only on Desktop may reappear if still on the phone. Only
   **Approve transfer** in that screen starts the transfer. Decline and dismiss
   leave the phone unchanged. Never allow approval from a lock-screen notification.
4. Show transfer progress in Backups. On success, show messages added, existing
   messages kept, media recovered and entries skipped; cancel remains visible.

## Implementation boundaries

- **Control:** Follow Signal's existing `AttachmentBackfillRequest` pattern in
  `SendMessage.preload.ts` and `SyncMessageProcessor.kt`. Add one versioned,
  Collie-owned sync control record (request/approve/decline/cancel; no exported
  messages in push payload). Allocate a non-conflicting fork field only after
  checking both current upstream schemas, and test ordinary Signal/Molly clients
  ignoring it. Bind the request to the authenticated envelope's sender ACI and
  linked-device ID, the primary target, a fresh random request ID and expiry.
  Read the displayed computer name from the linked-device list, not arbitrary
  request strings. Duplicate/stale/declined requests cannot create approval.
  Recheck registration, lock/account state and device enrollment before export;
  abort on changes, cancellation or unlink. Notification/UI receives only request
  ID. Reuse the approval-screen pattern from Android #616; do not use its
  CollieSocket-dependent transport or permanent Barkup enrollment.
- **Data:** Reuse encrypted Android V2 local backup export with all eligible
  media (`BackupRepository.exportForLocalBackup` and `LocalArchiver`), not the
  45-day link-and-sync media policy. One private, short-lived receiving session
  on Desktop is enough. The authenticated request conveys an ephemeral, pinned
  HTTPS receiver and one-use session capability; the phone opens no socket until
  approval. Initial same-LAN/private-VPN case; no additional relay, permanent
  server, accounts, or scheduled sync. Reuse existing certificate-pinning and
  encrypted-backup primitives; do not invent crypto. The approved session stages
  the snapshot's `main`, `metadata`, `files` manifest, and referenced sibling
  `files/` encrypted media. Bounded validated paths; no arbitrary file access.
  Export only retained, eligible data. Explicitly report missing media and normal
  backup exclusions (view-once, expired, short-lived). Verify account/backup ID,
  MAC and all referenced media integrity before offering import; cancellation or
  interruption discards the incomplete transfer rather than modifying live data.
- **Additive merge:** Never call `backupsService.importLocalBackup()` against an
  already-linked active profile. The current importer generates fresh IDs,
  restarts backup download state and writes account settings and conversations.
  Decode into a private encrypted staging store, without account/identity/group
  mutation or messaging side effects. Use existing stable conversation/author
  identity and original sent/edit timestamps (`syncIdentifiers.dom.ts` and
  `getMessageSentTimestampSet`); do not use `findMatchingMessage`'s first-match
  behavior for a bulk transfer. Query all exact matches under the database write
  transaction. Initial conservative policy in `historyTransferPolicy.std.ts`
  returns only insert, preserve-existing, or skip. Do not overwrite Desktop
  message bodies, settings, device state, group admission, identity trust, read
  state or expiration deadlines. Restore missing media only for exactly matching
  message and attachment version/identity (including verified plaintext hash or
  equivalent known attachment identity), not intentionally removed or erased
  media. Skip ambiguous matches/unsupported identities and avoid reviving known
  deletion records. Stage new media before DB commit, and atomically promote
  only the referenced validated data. Account/expiry/retention/deletion changes
  must be rechecked under the write fence. No sends, read receipts, group changes
  or notifications for historical rows. Retrying the same snapshot should be a
  no-op on already-present rows; don't use a new ID as deduplication evidence.

## Source anchors and acceptance gates

Desktop `9c5e99aca9ba043c1030709852e85c1f3c8041a2`; Android
`505103a6761b199c10cbd97c42e38fb9b7b6894a`:

- Desktop `app/menu.std.ts:231–242` and `backups/index.preload.ts:988–1143`
  show Nightly staging is part of linking, not an already-linked merge;
  `backups/import.preload.ts:322–329,709–767,1787–1799` and `915–930` show
  current setup-oriented side effects. The importer is not an additive API.
- Desktop `MessageReceiver.preload.ts:3074–3088` checks same-account and
  different source device; `SendMessage.preload.ts:2135–2165` constructs the
  encrypted urgent backfill sync. Android `SyncMessageProcessor.kt:178–205`
  is the receive seam; **this feature must enforce primary role and authenticated
  same-account sender explicitly**, rather than assume every sync payload is safe.
- Android `backup/v2/BackupRepository.kt:763–809` creates local archives with
  no message date cutoff and all eligible locally held media. `LocalArchiver.kt`
  writes metadata/media; `ArchiveFileSystem.kt` defines snapshot files.

First validate a disposable overlapping Desktop/phone fixture: one existing
message, one phone-only old message, one desktop-only recent message, older
image/document/audio, repeated transfer, two accounts, ambiguous sent timestamps,
edited originals, known deletes, expired/view-once content, locally removed
media, held groups and different retention policies. Inject disk-full, cancel,
network interruption, corrupt archive and media, account switch/lock/unlink,
replay and forged request from an unrelated account. No live database is used;
verify actual SQL/attachment references unchanged after failed transfer, and
verify no outbound chat traffic. Then execute paired Android + Electron tests
and real user-facing screenshots in Light/Dark/Pure Black at narrow width before
exposing the feature. No broad changes to existing restore or linking methods.

The policy checkpoint tests decisions against synthetic facts only. It does
not prove correct identity resolution, atomic DB writes, media transfer or
runtime consent; these are the next implementation gates.
