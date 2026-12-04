#!/usr/bin/env bash
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

# Run only in the disposable workflow checkout. Treat the selected commit as
# data: never execute its scripts, and accept only regular JSON shard files.
source_sha=$1
messages=_locales/en/messages.json
shard_dir=_locales/en/collie
scratch=$(mktemp -d "${RUNNER_TEMP:?}/collie-translations.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
mkdir "$scratch/collie"
mode=$(git ls-tree --format='%(objectmode)' "$source_sha" -- "$messages")
test "$mode" = 100644
test -f "$messages" && test ! -L "$messages"
git cat-file blob "$source_sha:$messages" > "$scratch/messages.json"
dir_mode=$(git ls-tree --format='%(objectmode)' "$source_sha" -- "$shard_dir")
if [[ -n "$dir_mode" && "$dir_mode" != 040000 ]]; then
  echo "Invalid translation shard directory in $source_sha" >&2
  exit 1
fi
git ls-tree -rz --full-tree "$source_sha" -- "$shard_dir/" > "$scratch/tree"
while IFS= read -r -d '' entry; do
  metadata=${entry%%$'\t'*}
  path=${entry#*$'\t'}
  if [[ "$metadata" != '100644 blob '* || ! "$path" =~ ^_locales/en/collie/[^/]+\.json$ ]]; then
    echo "Invalid translation shard: $path" >&2
    exit 1
  fi
  git cat-file blob "$source_sha:$path" > "$scratch/collie/${path##*/}"
done < "$scratch/tree"
rm -rf -- "$shard_dir"
mv "$scratch/collie" "$shard_dir"
cat "$scratch/messages.json" > "$messages"
