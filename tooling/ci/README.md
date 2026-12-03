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

## Measure GitHub Actions queue time

`python3 tooling/ci/ci_queue_report.py snapshot.json` reads saved GitHub
Actions metadata. It makes no API calls and starts no builds. List each PR
with its latest head SHA and the specific attempts to measure:

```json
{
  "pull_requests": [
    {
      "number": 87,
      "latest_sha": "b63c82c25401c0af8898ac32f8156ba25b5e5344",
      "attempts": [{ "run": {}, "jobs": {} }]
    }
  ]
}
```

Replace `run` and `jobs` with the saved responses for each selected run ID and
attempt. Confirm that each attempt belongs to the PR, for example from its
check details URL. GitHub sometimes returns an empty `pull_requests` field.

```sh
repo=0cwa/Collie-Desktop
run=47042153120
attempt=1
endpoint="repos/$repo/actions/runs/$run/attempts/$attempt"
gh api "$endpoint" > run.json
gh api --paginate --slurp "$endpoint/jobs?per_page=100" |
  jq '{total_count: .[0].total_count, jobs: [.[].jobs[]]}' > jobs.json
```

An attempt may include `pushed_at` if a separate event record gives the actual
push time. Leave it absent instead of using commit time. Job creation to
runner start and assigned job duration are separate measures. Reruns only
use job creation for queue delay because the run creation time belongs to
the first attempt. Completed-run turnaround uses the API's final update time.
Missing or unassigned jobs are reported separately. Superseded runner time
counts only completed assigned jobs in the supplied sample. It cannot
establish what cancellation would have saved.

Run the fixtures with
`python3 -B -m unittest discover -s tooling/ci -p 'test_ci_queue_report.py'`.

## Focused Chromium regressions

From a checkout with the pinned Node, pnpm and frozen dependencies installed,
install the Playwright Chromium headless shell for the locked version and run:

```sh
pnpm exec playwright install --only-shell chromium
pnpm run test:axo:focused
```

Use `pnpm exec playwright install --with-deps --only-shell chromium` if your
Linux machine also needs the browser's system libraries. The test command runs
the composer and phone number privacy suites and fails when no tests are
collected. It builds the required `@signalapp/types` workspace package and
generates the protobuf modules and emoji data. It uses repository fonts and a
local stand-in for the optional large emoji font, so the tests can run offline
after setup.
**Collie Desktop Chromium** runs the same command on relevant pull requests.
