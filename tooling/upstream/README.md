<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Preview a Signal Desktop update

From the Collie checkout, run the preview with the last common Signal commit,
the Collie head and the proposed Signal head. Verify the proposed commit against
the upstream source before using it. Use full commit IDs available locally in a
complete Git history. The script uses the project's Node version and a Git
version that supports `--no-lazy-fetch`.

```sh
node tooling/upstream/preview.node.mjs "$signal_base" "$collie_head" "$signal_head"
```

The JSON records all three pins and the net changed paths from the baseline to
each head. Paths are sorted by byte order. A rename appears as its old and new
paths. Non-UTF-8 paths appear as objects with a `bytesHex` value. The preview
leaves Git objects, the index, refs and working files untouched.

An exact path match or a file/directory collision sets `conflictReviewNeeded`
to `true`. Use those paths to decide how to preserve the Collie behavior during
the update. Validate textual merge conflicts and feature behavior separately,
even when there are zero overlapping paths. Exit code 0 means the preview ran
successfully. Invalid inputs and histories cause a nonzero exit.

Run the Git fixture tests with `node --test tooling/upstream/preview_test.node.mjs`.

## Check the live branches

**Collie upstream status** runs daily at 06:43 UTC. Dispatch it manually on
`main` to check immediately. The job summary records the fetched Collie and
Signal main SHAs and counts commits unique to each. Any Signal-only commit
adds a lag message to the summary and a warning to the run, and the job still
passes. Fetch and ancestry errors fail the job and report which operation
failed. The check fetches commit history into a temporary repository
and never builds Desktop.

Run the same check locally with `bash tooling/upstream/status.sh`. Exit status
0 means the observed Signal main is included in Collie main, 1 means lag, and
2 means the measurement failed. Run the synthetic checks with
`bash tooling/upstream/status_test.sh`.

## Rehearse the merge and run the affected tests

For each path the preview flags, look up the Collie merge that touched it.
For example, the System chat color feature changes the chat bubble renderer:

```sh
path=ts/util/getCustomColorStyle.std.ts
git log --first-parent --oneline "$signal_base..$collie_head" -- "$path"
```

Inspect the feature merge against its first parent to find its behavior and
tests. For System chat color, run both the rendering and accent tests below.

```sh
git diff --stat 641a71614^1 641a71614
```

When the Signal head contains new commits, use a temporary integration branch
and worktree. Set `integration_dir` to an unused path and choose an unused
branch name.

```sh
git worktree add -b check-signal-update "$integration_dir" "$collie_head"
cd "$integration_dir"
git merge --no-ff "$signal_head"
```

If Git reports conflicts, list them with `git diff --name-only --diff-filter=U`.
Combine the upstream change with the Collie behavior, stage the resolved files,
and finish with `git merge --continue`. For example, a rewrite of the bubble
renderer still needs to return the live variable for the System preset.
Install dependencies with `pnpm install --frozen-lockfile` if needed and run
the feature regression from the integration worktree:

```sh
NODE_ENV=test NODE_OPTIONS=--import=tsx ./node_modules/.bin/mocha --no-config --fail-zero \
  ts/test-node/util/getCustomColorStyle_test.std.ts \
  ts/test-node/util/systemChatColor_test.std.ts
```

Check that the result has the original Collie and Signal commits as its first
and second parent, and inspect the source author of the Signal commit:

```sh
merge_head=$(git --no-replace-objects --no-lazy-fetch rev-parse --verify HEAD) &&
  commit_and_parents=$(git --no-replace-objects --no-lazy-fetch rev-list --parents -n 1 "$merge_head") &&
  test "$commit_and_parents" = "$merge_head $collie_head $signal_head" &&
  git --no-replace-objects --no-lazy-fetch show -s --format='%H %an <%ae>' "$signal_head"
```

For an update with zero overlapping paths, do the same integration and run the
regressions for behavior the incoming change could affect.
