<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Working on Collie Desktop

See [CONTRIBUTING.md](CONTRIBUTING.md) for upstream development setup. Use
[`.nvmrc`](.nvmrc) and [`package.json`](package.json) for the checkout’s Node and
pnpm versions. `pnpm run` lists the available scripts.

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
  [SQL client](ts/sql/Client.preload.ts) to the
  [SQL server](ts/sql/Server.node.ts). The
  [migration registry](ts/sql/migrations/index.node.ts) shows the current order.
  Find upgrade and query fixtures in [SQL tests](ts/test-node/sql).
- For generated assets, follow `generate` in [`package.json`](package.json).
  Edit [English strings](_locales/en/messages.json), [protocol schemas](protos),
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

## Find landed fork changes

Use `git log --first-parent --oneline origin/main` for landed changes and
`git log --oneline origin/main -- path/to/file` for a file’s history. Inspect
the change with `git show`. For a prospective Signal update, see the
[upstream preview command](tooling/upstream/README.md). Its Git fixtures run
with `node --test tooling/upstream/preview_test.node.mjs`.
