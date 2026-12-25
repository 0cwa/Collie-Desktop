<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Working on Collie Desktop

Use [`.nvmrc`](.nvmrc) and [`package.json`](package.json) for Node and pnpm versions (`CONTRIBUTING.md` has upstream setup). Subsystem maps and test commands live in [docs/agents/TRACING-AND-TESTS.md](docs/agents/TRACING-AND-TESTS.md).

## Workflow and repo discipline

- Follow `0cwa/collie-release-engineering` `docs/DEVELOPMENT-CYCLE.md`. Change app code directly in one-feature PRs from dedicated `origin/main` worktrees.
- Register new Collie source files in [`tooling/layers.toml`](tooling/layers.toml) using the same feature name as `collieim-android` (checked by `python3 tooling/ci/check_layers.py --base origin/main`, which also blocks new files at the repo root).
- Keep upstream Signal Desktop changes mergeable: small hooks in upstream monoliths, Collie strings under `_locales/en/collie/`, main-process modules under `app/collie/` (see [docs/SOFT-FORK-ARCHITECTURE.md](docs/SOFT-FORK-ARCHITECTURE.md)).
- Before pushing, fetch `origin main` and run `python3 tooling/ci/rebase_grade.py --base origin/main --head HEAD` (`?` means not graded, not passed). If upstream burden is high, try one structural reduction; if the hook must stay, explain why in the PR rather than chasing a target grade.
- Sign commits when configured and preserve original authorship (`git am` or `Co-authored-by:`) on ported changes.
- For security-sensitive work, follow [docs/security/REVIEW-METHODOLOGY.md](docs/security/REVIEW-METHODOLOGY.md). CodeRabbit rate-limit / in-progress notices are not findings.
- **Public repo:** name only projects with a public repo (or Collie Pack); describe anything else generically ("the push provider", "the distributor").

## Design invariants (read [docs/DESIGN-INVARIANTS.md](docs/DESIGN-INVARIANTS.md) before UI changes)

- **Mobile-first parity (`360–420px`):** match `collieim-android` tokens, IA, and Settings ordering; every view must work at phone widths without horizontal overflow, clipped text, or hover-only controls (≥40–44px touch targets).
- **Collie Settings italicization:** italicize the visible title of every Collie-added setting outside the Collie settings screen via `CollieSettingTitle` (keep descriptions, values, and controls inside Collie settings normal).
- **Complete theming & Pure Black:** default `collie` palette (Redwood/Cream/Espresso), all 7 palettes, and Pure Black (`#000000` chrome with crisp borders/elevation) must propagate to every surface, dialog, and automatic chat color.
- **Axo primitives only:** enforced mechanically in Collie UI by `.oxlint/rules/collieNoRawHtmlControls.mjs` (`no-restricted-paths` enforces main/renderer boundaries). Put new UI only where requested or specified; if unclear, ask.

## Verification evidence

- For any screen, dialog, navigation, or theming change, capture real app screenshots (Light, Dark, Pure Black, plus `390×844` mobile width when layout changes) using deterministic mock-linked tests (`ts/test-mock/bootstrap.node.ts`) and link/embed them in the PR description.
- A test run that collected 0 tests is a failure (`--fail-zero`). Leave full multi-platform packaging to CI unless changing packaging.
