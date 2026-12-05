#!/usr/bin/env bash
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

shard_dir=_locales/en/collie
if [[ ! -d "$shard_dir" || -L "$shard_dir" ]] ||
  [[ $(git ls-tree --format='%(objectmode)' HEAD -- "$shard_dir") != 040000 ]]; then
  echo "Missing or invalid tracked translation shard directory: $shard_dir" >&2
  exit 1
fi
while IFS= read -r -d '' shard; do
  if [[ ! -f "$shard" || -L "$shard" ]]; then
    echo "Missing or invalid tracked translation shard: $shard" >&2
    exit 1
  fi
done < <(git ls-files -z -- "$shard_dir/")
