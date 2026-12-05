#!/usr/bin/env bash
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
extract=$script_dir/extract-translations.sh
verify=$script_dir/verify-shards.sh
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/collie-extract-test.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
export RUNNER_TEMP=$scratch
cd "$scratch"
mkdir repo
cd repo
git init -q
git config user.name 'Translation test'
git config user.email 'translation-test@example.invalid'
mkdir -p _locales/en
printf '{"base":{}}\n' > _locales/en/messages.json
git add _locales
git -c commit.gpgsign=false commit -qm base
old=$(git rev-parse HEAD)
mkdir _locales/en/collie
printf '{"shard":{}}\n' > _locales/en/collie/example.json
git add _locales
git -c commit.gpgsign=false commit -qm shard
with_shard=$(git rev-parse HEAD)
bash "$verify"
rm _locales/en/collie/example.json
if bash "$verify"; then
  echo 'A missing tracked shard must be rejected' >&2
  exit 1
fi
git checkout -- _locales/en/collie/example.json
rm _locales/en/collie/example.json
ln -s ../messages.json _locales/en/collie/invalid.json
git add -A
git -c commit.gpgsign=false commit -qm symlink
invalid=$(git rev-parse HEAD)
rm _locales/en/collie/invalid.json
printf '{"wrong":{}}\n' > _locales/en/collie/wrong.json
bash "$extract" "$with_shard"
test -f _locales/en/collie/example.json
test ! -e _locales/en/collie/wrong.json
bash "$extract" "$old"
test -d _locales/en/collie
test -z "$(ls -A _locales/en/collie)"
if bash "$extract" "$invalid"; then
  echo 'A symlink shard must be rejected' >&2
  exit 1
fi
printf 'Translation extraction fixtures passed\n'
