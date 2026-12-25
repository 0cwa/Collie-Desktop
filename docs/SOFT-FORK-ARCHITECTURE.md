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

## Shadow rebase burden grade

The advisory **Fork footprint (advisory)** workflow and its sticky PR comment
(`<!-- collie-desktop-fork-footprint -->`) report an advisory **S–F** rebase
burden grade alongside upstream hotspot measurements. The grade is not a
correctness, security, or release approval; an F can be the best overall
implementation if the benefits justify the extra merge work.

Upstream merge commits are recognized by either merge trailer:

- `Signal-Upstream: <ref>` (used by existing history such as `16405062f`, which
  merged Signal Desktop `8.40.0-alpha.1` at
  `c1bd1e308ca5339577d55b7380f183ab3040bdcc`)
- `Upstream: signalapp/Signal-Desktop <ref>` (aligned with Collie Android)

The versioned `shadow-v1` rubric runs the canonical fork-grader engine vendored
from `0cwa/collie-release-engineering` and configured in
`tooling/ci/fork_grader.toml` (hashes checked by `tooling/ci/verify_vendored.py`
in CI and tests). It operates on Git trees and histories, not PR
body text. It locates the Signal Desktop baseline at the PR merge base (or the
verified historical fork base pin in `tooling/ci/fork_grader.toml`,
`v8.39.0-alpha.1` / `01e59719454fec204b3f7902fb663d68419848c9`, when grading
commits prior to `16405062f`), counts non-restoring modifications to upstream
paths, checks Signal Desktop churn in the preceding 180 days, and inspects
recorded conflict sections in up to six recent upgrades.

Generated files (`pnpm-lock.yaml`, `DATABASE_SCHEMA.md`, `ACKNOWLEDGMENTS.md`,
`packages/*/dist/acknowledgments.md`, `build/dns-fallback.json`, and
`ts/protobuf/compiled.std.{js,d.ts}`) are excluded from handwritten edit
budgets. Upstream localization files match `^_locales/[^/]+/messages\.json$`;
Collie locale shards under `_locales/<lang>/collie/` are fork-owned and never
counted as upstream edits or runtime coupling.

Removing fork edits is credited per path:

- **Exact:** the file now matches the upstream Signal Desktop snapshot.
- **Partial:** some fork edits are gone and every remaining edit is unchanged.
  A shorter rewrite does not qualify and still incurs review cost.

| Grade | Example interpretation                                                                                                      |
| ----- | --------------------------------------------------------------------------------------------------------------------------- |
| S     | No measured added upstream edits or credited removals only; no detected new runtime or generated-file surface               |
| A+    | One tiny insertion on a low-churn path, or Collie-owned runtime work with no measured upstream delta                        |
| A     | A few small hooks or minor replacement                                                                                      |
| B     | Busy or previously conflicted path, or moderate spread                                                                      |
| C     | Multiple integration points, repeat-conflict path, or exact detected upstream copy                                          |
| D     | Broad spread, file deletion/relocation, opaque changes, or substantial rewrite                                              |
| F     | Extensive handwritten upstream implementation changes                                                                       |
| ?     | Shallow history, unrecoverable or unverified reachable upstream baseline, or an upstream merge PR needing resolution review |

Confidence is `low` when the branch is behind its target, when using a
verified exact fork-base pin (`fork_base`) or an unverified reachable release
pin (`recovered`) instead of a recorded merge commit, or when fewer than three
recorded Signal Desktop upgrades exist; the report names which apply.

### Local checks and historical backtests

Check a branch against `origin/main`:

```sh
python3 tooling/ci/rebase_grade.py --base origin/main --head HEAD --json
python3 tooling/ci/check_upstream_hotspots.py --base origin/main --head HEAD
python3 tooling/ci/fork_footprint.py pr-report --base origin/main --head HEAD
```

Inspect recorded upstream merge conflict resolutions (including for an upgrade
PR range):

```sh
python3 tooling/ci/backtest_rebase_grade.py --integrations --history <base>..<head>
```

Replay accepted PRs against the first subsequent Signal Desktop upgrade in a
trusted full-history checkout:

```sh
python3 tooling/ci/backtest_rebase_grade.py --history origin/main \
  --per-window 500 --windows 10 --magnitude > replay.jsonl
python3 tooling/ci/backtest_rebase_grade.py --history origin/main \
  --outcomes-from replay.jsonl > tooling/ci/rebase_outcomes.json
```

The replay uses `git merge-tree` without executing candidate code or altering
refs. It distinguishes newly conflicted, removed, and shared conflicting paths
and measures textual conflict regions; clean textual replays do not prove
semantic correctness. The initial `tooling/ci/rebase_outcomes.json` replays the
81 pre-`16405062f` Collie PRs (graded against the verified `v8.39.0-alpha.1`
fork-base pin) against `16405062f`; `track_record()` quotes counts from it only
for grades with at least 10 measured PRs under the current rubric.
