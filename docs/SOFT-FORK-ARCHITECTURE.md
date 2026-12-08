<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Soft-fork architecture

Collie Desktop tracks upstream Signal Desktop while maintaining a focused set
of product, privacy, theming, and cross-platform differences aligned with
`collieim-android`. Keep those differences legible at every upstream merge. A
short hook at a stable boundary is far easier to review and rebase than a
rewritten copy of a recurring upstream file.

## Keep recurring upstream edits small

When changing a recurring upstream monolith, aim for a one-to-three-line hook: a
narrow call, guard, or component mount at an existing boundary. Keep new logic,
state selectors, and UI components in Collie-owned modules and have the upstream
call site delegate to them. Avoid copy-and-paste forks, broad rewrites, and
unrelated formatting changes in the same PR. When a larger seam is unavoidable
(for example, Settings navigation restructuring or theming tokens), isolate
Collie definitions in dedicated modules and document the seam clearly.

Recurring upstream hotspots in Signal Desktop include:

- `app/main.main.ts` and `app/user_config.main.ts`
- `ts/components/Preferences.dom.tsx` and `ts/state/smart/Preferences.preload.tsx`
- `ts/components/LeftPane.dom.tsx` and `ts/state/smart/LeftPane.preload.tsx`
- `ts/components/conversation/Message.dom.tsx` and `Timeline.dom.tsx`
- `ts/components/conversation/ConversationHeader.dom.tsx` and `ConversationDetails.dom.tsx`
- `ts/components/CompositionArea.dom.tsx` and `CompositionInput.dom.tsx`
- `ts/sql/Server.node.ts` and `ts/sql/migrations/index.node.ts`
- `ts/axo/_tailwind-theme/colors.css` and `stylesheets/_modules.scss`

Multi-hunk changes in these files deserve explicit review of each hunk against
its upstream context.

## Isolate product data and modules

- **Locale strings:** Put Collie-only English strings in dedicated shards under
  `_locales/en/collie/<feature>.json` rather than editing upstream
  `_locales/en/messages.json` in place, unless an upstream string itself must be
  replaced.
- **Main-process and IPC modules:** Place Collie-specific main-process logic and
  IPC registration in dedicated modules under `app/collie/` and call into them
  from narrow hooks in `app/main.main.ts`.
- **Theming and styling:** Keep Collie palette overrides and Pure Black token
  mappings in dedicated stylesheet modules (such as
  `ts/axo/_tailwind-theme/appearance-palettes.css`) rather than scattering
  ad-hoc overrides across upstream component stylesheets.
- **UI helpers:** Keep Collie-owned screens, panels, dialogs, and shared helpers
  (such as `CollieSettings`, `CollieSettingTitle`, `GroupHubs`, `RuleBuilder`)
  in dedicated files imported cleanly at upstream boundaries.

## Keep SQL migrations mergeable

Follow `ts/sql/migrations/index.node.ts` carefully whenever touching persistence.
Do not silently alter historical upstream migrations or break upgrade paths from
upstream Signal Desktop databases. Keep Collie-specific schema additions
idempotent and well-covered by upgrade and query fixtures under
`ts/test-node/sql/`.

## Preview and verify upstream upgrades

Use the upstream preview tooling documented in
[`tooling/upstream/README.md`](../tooling/upstream/README.md) to inspect
prospective Signal Desktop releases before merging. Verify preview tooling
changes with:

```sh
node --test tooling/upstream/preview_test.node.mjs
```

When porting changes from upstream Signal Desktop or from `collieim-android`,
preserve original author attribution (`git am` or a `Co-authored-by:` trailer).

## Review and verify meaning

Review semantic behavior, not just clean merges or matching text. Trace callers,
persisted data, IPC boundaries, CSP/preload privileges, and user-facing intent
affected by a hook. When removing or replacing an upstream surface (such as
remote debug-log uploading or donation prompts), check that no dead callers,
orphaned modals, or silent blank error boundaries remain. See
[docs/security/REVIEW-METHODOLOGY.md](security/REVIEW-METHODOLOGY.md) for
provenance, trust-domain, and falsification prompts.
