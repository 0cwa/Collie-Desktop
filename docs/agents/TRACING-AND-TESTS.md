<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Tracing changes and running tests

Reference map moved out of `AGENTS.md` so the top-level instructions stay concise.

## Trace a change

- **Preferences & Redux settings:** start at [Preferences](../../ts/components/Preferences.dom.tsx) and its [connected component](../../ts/state/smart/Preferences.preload.tsx), then follow [item selectors](../../ts/state/selectors/items.dom.ts) and [items reducer and actions](../../ts/state/ducks/items.preload.ts).
- **Main-process preferences:** follow [preload events](../../ts/util/createIPCEvents.preload.ts) and [settings channel](../../ts/main/settingsChannel.main.ts). Startup preferences read [user config](../../app/user_config.main.ts).
- **Database & migrations:** follow [SQL client](../../ts/sql/Client.dom.ts) to [SQL server](../../ts/sql/Server.node.ts). Order lives in [migration registry](../../ts/sql/migrations/index.node.ts); fixtures live in [SQL tests](../../ts/test-node/sql).
- **Generated assets:** run `generate` from [`package.json`](../../package.json) after editing [English strings](../../_locales/en/messages.json), Collie shards in `_locales/en/collie/`, [protocol schemas](../../protos), [emoji source data](../../scripts/emoji-datasource/emoji-datasource.json), or [stylesheets](../../stylesheets).

## Find the test at the layer you changed

- **Helpers, selectors, SQL:** [Node tests](../../ts/test-node) (`pnpm run test-node`).
- **Components & Axo primitives:** colocated `*.test.*` files (`pnpm run test:axo`; see [Vitest projects](../../vitest.config.mts)).
- **App integration:** [Electron tests](../../ts/test-electron) (`pnpm run test-electron`).
- **Running app flows & screenshots:** fixtures under [mock-linked tests](../../ts/test-mock) driven by [Bootstrap](../../ts/test-mock/bootstrap.node.ts) and the [focused runner](../../tooling/ci/README.md):

```sh
xvfb-run --auto-servernum pnpm run test-mock:focused \
  --suite ts/test-mock/settings/settings_test.node.ts
```

Or run Mocha directly after `pnpm run generate` with disposable `HOME`, `TMPDIR`, and XDG dirs:

```sh
NODE_ENV=production pnpm exec mocha --fail-zero \
  --require ts/test-mock/setup-ci.node.ts \
  ts/test-mock/settings/settings_test.node.ts
```

- **Lints before pushing:** `pnpm run lint-prettier`, `pnpm run lint-css`, `pnpm run check:types`, `pnpm run oxlint`, and `pnpm run test-oxlint` (when changing `.oxlint/`).
- **Landed fork history:** `git log --first-parent --oneline origin/main` and [upstream preview](../../tooling/upstream/README.md) (`node --test tooling/upstream/preview_test.node.mjs`).
