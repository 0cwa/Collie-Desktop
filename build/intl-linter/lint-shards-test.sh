#!/usr/bin/env bash
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

linter=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$linter/../.." && pwd)
deps=$linter/node_modules
if [[ ! -d "$deps" ]]; then deps=$repo/node_modules; fi
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/collie-lint-test.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/build/intl-linter" "$scratch/_locales/en/collie"
cp -R "$linter/linter.node.ts" "$linter/package.json" "$linter/rules" "$linter/utils" "$scratch/build/intl-linter/"
ln -s "$deps" "$scratch/build/intl-linter/node_modules"
printf '{}\n' > "$scratch/_locales/en/messages.json"
printf '{"icu:CollieCriteria__SortAnchor":{"messageformat":"Sort reference point"}}\n' > "$scratch/_locales/en/collie/criteria.json"
"$deps/.bin/tsx" "$scratch/build/intl-linter/linter.node.ts"
printf '{"icu:CollieCriteria__SortAnchor":{"messageformat":"{invalid"}}\n' > "$scratch/_locales/en/collie/criteria.json"
if "$deps/.bin/tsx" "$scratch/build/intl-linter/linter.node.ts" > "$scratch/result" 2>&1; then
  echo 'Invalid shard was not linted' >&2
  exit 1
fi
grep -q EXPECT_ARGUMENT_CLOSING_BRACE "$scratch/result"
printf 'Translation shard lint fixtures passed\n'
