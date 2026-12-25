---
name: verify-desktop
description: Run local verification checks for 0cwa/Collie-Desktop (layer catalog, generate, typecheck, oxlint + rule tests, Node/Electron unit tests, and focused mock-linked UI screenshot tests).
---

# Verify `Collie-Desktop`

## Prerequisites

- Match Node and pnpm versions in `.nvmrc` and `package.json`.
- Headless Linux UI tests require `xvfb-run --auto-servernum` and disposable `HOME`, `TMPDIR`, and XDG directories.

## Fast inner loop

```sh
python3 tooling/ci/check_layers.py --base origin/main
python3 -m unittest discover -s tooling/ci -p 'test_check_layers.py' -v
pnpm run check:types
pnpm run oxlint
pnpm run test-oxlint
```

## Full local verification (matches `collie-quality.yml`)

```sh
pnpm run generate
pnpm run check:types
pnpm run build:db-schema --check
pnpm run oxlint:ci
pnpm run test-oxlint
xvfb-run --auto-servernum pnpm run test-node -- --fail-zero
xvfb-run --auto-servernum pnpm run test-electron
```

## Real-surface UI proof and screenshots (desktop + `390×844` mobile width)

```sh
xvfb-run --auto-servernum pnpm run test-mock:focused \
  --suite ts/test-mock/settings/settings_test.node.ts
```

- Capture before/after and affected states (Light, Dark, Pure Black, plus `390×844` narrow width when layout changes) using `window.setViewportSize(...)` and `bootstrap.screenshotWindow(...)`. Link retained screenshots in the PR description; never commit ad-hoc transcripts.

## Repro-first and incident-to-check discipline

- Reproduce bugs in a failing Node, Vitest (`test:axo`), Electron, or mock-linked test before fixing.
- Never accept a 0-test pass (`--fail-zero` is mandatory).
- Promote recurring UI/boundary bugs into `.oxlint/rules/` rules whenever deterministic.
- Update this skill in the same PR when test scripts or bootstrap commands change.
