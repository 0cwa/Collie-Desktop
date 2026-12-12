<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Working on Collie Desktop

See [CONTRIBUTING.md](CONTRIBUTING.md) for upstream development setup. Use
[`.nvmrc`](.nvmrc) and [`package.json`](package.json) for the checkout’s Node and
pnpm versions. `pnpm run` lists the available scripts.

## Workflow, PR hygiene, and repo discipline

- Release and development process follows `0cwa/collie-release-engineering`
  `docs/DEVELOPMENT-CYCLE.md`. Change app code directly in ordinary feature
  PRs.
- Slice work by feature: one feature or cohesive design fix per PR, with its
  tests and docs in the same PR. A second unrelated feature goes in a second PR.
- Register each feature in [`tooling/layers.toml`](tooling/layers.toml) with its
  files, using the same name as `tooling/layers.toml` in `collieim-android` when
  Android has the feature. Update the entry when files move. Check it with
  `python3 tooling/ci/check_layers.py --base origin/main`. To see what is missing
  on either app, run `tools/parity/report.py` in `0cwa/collie-release-engineering`.
- Use a dedicated worktree per feature lane (based on `origin/main` unless
  explicitly stacked on a local prerequisite branch). Avoid `.patch` or
  `GIT_INDEX_FILE` staging across a dirty checkout.
- Sign commits when signing is configured in the environment. Keep ported
  upstream or cross-platform changes attributed to their original author
  (`git am` or a `Co-authored-by:` trailer).
- Add nothing new to the repository root; place new documentation under `docs/`,
  automation scripts under `tooling/`, and CI workflows under `.github/`.
- Keep upstream Signal Desktop changes mergeable: prefer small 1–3 line hooks in
  recurring upstream monoliths, isolate Collie-only strings under
  `_locales/en/collie/<feature>.json` and main-process modules under
  `app/collie/`, and track deliberate removals. See
  [soft-fork architecture](docs/SOFT-FORK-ARCHITECTURE.md).
- For security-sensitive changes and reviews, record provenance, trust domains,
  seams, and falsification criteria; see
  [security review methodology](docs/security/REVIEW-METHODOLOGY.md).
- CodeRabbit rate-limit and "review in progress" comments are not findings.
- **Public repository confidentiality:** This repository is public. Name only
  projects with a public repository (or Collie Pack), and describe anything else
  generically (for example, "the push provider" or "the distributor").

## Design invariants and UI standards

Read [docs/DESIGN-INVARIANTS.md](docs/DESIGN-INVARIANTS.md) before changing any
user-facing UI. The non-negotiable rules are:

1. **Shared cross-platform design language (mobile-first parity):** Match
   `collieim-android` wherever possible, reusing tokens, interaction patterns,
   and logic where practical. Do **not** invent a separate "desktop-only" UI
   language.
2. **Works on a mobile phone (`360–420px` width):** Every screen, panel, dialog,
   toolbar, composer, and settings view must function cleanly at phone widths
   (`360–420px`) without horizontal overflow, clipped text, or unreachable
   hover-only controls. Provide accessible touch targets (≥40–44px on narrow or
   touch viewports) and collapse multi-pane layouts cleanly to single-pane
   navigation on narrow widths.
3. **Collie Settings & italicization rule:** Custom Collie settings generally
   belong in the dedicated **Collie** settings section, and top-level Settings
   navigation matches the ordering in `collieim-android`. Whenever a
   Collie-added setting is displayed **outside** the Collie settings screen (for
   example in Appearance, Chats, Data Usage, Notifications, or Conversation
   Details), italicize its visible title using a shared `CollieSettingTitle`
   helper (matching mobile’s `asCollieSettingTitle()`). Keep descriptions,
   values, and all controls inside the Collie settings screen in normal style.
4. **Complete theming, Pure Black contrast, and automatic chat colors:**
   - The default `collie` theme must use Collie’s warm Redwood / Cream /
     Espresso brand palette (matching mobile), not stock Signal cool gray and
     ultramarine.
   - All appearance palettes (`collie`, `blue`, `teal`, `plum`, `slate`,
     `custom`, `system`) and **Pure Black** must propagate through every
     surface, navigation rail, dialog, legacy SCSS widget, secondary window, and
     automatic/system chat color.
   - Pure Black must make base and primary chrome surfaces true `#000000` while
     preserving crisp, legible dividers, card borders, and surface elevation
     between settings rows and list items.
5. **Holistic information architecture & Axo primitives only:** Design covers
   placement, screens vs. popups, removing redundant buttons, list vs. grid
   presentation, and compact chrome density—not only colors. Never ship raw
   unstyled HTML `<button>`, `<input>`, `<select>`, or bare `<ul>/<li>` lists in
   app UI; use Axo primitives (`AxoButton`, `AxoCheckbox`, `AxoSelect`,
   `AxoDialog`, `AxoList`, `AxoPanel`, `AxoScrollArea`). Put new UI only where
   requested or where the design spec places it; if unclear, ask.

## UI screenshots and verification evidence

- For any change to screens, panels, dialogs, navigation, theming, or
  user-facing UI flows, capture real screenshots from the actual running app
  before handoff or merge.
- Show before and after and affected states when useful to explain the change
  (including **Light**, **Dark**, and **Pure Black** themes, plus both desktop
  width and narrow mobile width `390×844` when layout or chrome changes). Choose
  evidence appropriate to the change without requiring an unnecessary fixed
  matrix.
- Prefer a deterministic mock-linked test (`ts/test-mock/bootstrap.node.ts`
  using `window.setViewportSize(...)` and `window.screenshot(...)` /
  `bootstrap.screenshotWindow(...)`) or an automated Chromium/Axo harness over
  manual clicking.
- Embed or link the retained screenshots in the PR description so reviewers can
  inspect them directly. Use relevant unit or integration test evidence for
  changes with no UI effect.
- A test run that collected 0 tests is a failure, not a pass.

## Trace a change

- Start at [Preferences](ts/components/Preferences.dom.tsx) and its
  [connected component](ts/state/smart/Preferences.preload.tsx). Follow the
  setting’s callback and getter. For Redux-backed settings, look in
  [item selectors](ts/state/selectors/items.dom.ts) and the
  [items reducer and actions](ts/state/ducks/items.preload.ts).
- For main-process preferences, follow the
  [preload events](ts/util/createIPCEvents.preload.ts) and
  [settings channel](ts/main/settingsChannel.main.ts). Startup preferences
  such as saving debug logs read [user config](app/user_config.main.ts).
- For database behavior, follow the caller through the
  [SQL client](ts/sql/Client.dom.ts) to the
  [SQL server](ts/sql/Server.node.ts). The
  [migration registry](ts/sql/migrations/index.node.ts) shows the current order.
  Find upgrade and query fixtures in [SQL tests](ts/test-node/sql).
- For generated assets, follow `generate` in [`package.json`](package.json).
  Edit [English strings](_locales/en/messages.json) (or Collie-specific shards
  in `_locales/en/collie/`), [protocol schemas](protos),
  [emoji source data](scripts/emoji-datasource/emoji-datasource.json), or
  [stylesheet sources](stylesheets), then run the corresponding build script.

## Find the test at the layer you changed

- [Node tests](ts/test-node) cover helpers, selectors and SQL. See `test-node`
  in `package.json` for the Electron-Mocha setup and required flags.
- Colocated `*.test.*` files can exercise components. See `test:axo` and the
  [Vitest projects](vitest.config.mts) for their runtime. Use
  [Electron tests](ts/test-electron) and `test-electron` for app integration.
- Use a fixture under [mock-linked tests](ts/test-mock) for behavior through
  the running app. [Bootstrap](ts/test-mock/bootstrap.node.ts) links Electron to
  a local synthetic server. The [focused runner](tooling/ci/README.md) handles
  generation and disposable profiles. For example, on headless Linux:

  ```sh
  xvfb-run --auto-servernum pnpm run test-mock:focused \
    --suite ts/test-mock/settings/settings_test.node.ts
  ```

  To run Mocha directly, run `pnpm run generate` first. Use a headless display
  session with disposable `HOME`, `TMPDIR` and XDG directories:

  ```sh
  NODE_ENV=production pnpm exec mocha --fail-zero \
    --require ts/test-mock/setup-ci.node.ts \
    ts/test-mock/settings/settings_test.node.ts
  ```

- Run `pnpm run lint-prettier`, `pnpm run lint-css`, `pnpm run check:types`, and
  `pnpm run oxlint` on touched files before pushing. Leave full multi-platform
  packaging builds to CI unless directly verifying packaging changes.

## Find landed fork changes

Use `git log --first-parent --oneline origin/main` for landed changes and
`git log --oneline origin/main -- path/to/file` for a file’s history. Inspect
the change with `git show`. For a prospective Signal update, see the
[upstream preview command](tooling/upstream/README.md). Its Git fixtures run
with `node --test tooling/upstream/preview_test.node.mjs`.
