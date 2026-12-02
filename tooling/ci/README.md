# Focused linked-app tests

Install the project's pinned Node and pnpm versions, frozen pnpm dependencies,
and Electron (`pnpm exec install-electron`). On headless Linux install Xvfb,
xauth, and libpulse0. From a clean checkout, run one or more tracked mock suites:

```sh
xvfb-run --auto-servernum pnpm run test-mock:focused \
  --suite ts/test-mock/storage/archive_test.node.ts
```

Repeat `--suite` to share one generation across several files. Use `--grep`
with a Mocha title pattern to narrow a run. Every selected suite must execute
at least one test. Generation and individual test durations appear in the
output alongside the tested commit, tree, Electron version, and test counts.
The linked profiles and raw reports live in a private temporary directory and
are removed when the command exits. Use a short `TMPDIR` on Linux if Electron
reports a socket path length error.

On GitHub Actions, dispatch **Focused linked-app tests** and select the ref
and tracked suite path. The workflow tests the exact commit from the dispatch
event on standard Ubuntu. GitHub makes manual dispatch available after the
workflow is registered on the default branch. The fork's broad quality workflow
remains the place for full-suite evidence.
