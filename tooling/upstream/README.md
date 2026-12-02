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
