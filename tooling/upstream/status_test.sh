#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only

set -euo pipefail

helper=$(dirname -- "${BASH_SOURCE[0]}")/status.sh
fixture=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/collie-upstream-test.XXXXXX")
trap 'rm -rf -- "$fixture"' EXIT

for repo in collie signal; do
  git init --quiet --bare --template= "$fixture/$repo"
  git -C "$fixture/$repo" config uploadpack.allowFilter true
done

make_commit() {
  local repo=$1 tree
  shift
  tree=$(git -C "$repo" mktree </dev/null)
  GIT_AUTHOR_NAME=Fixture GIT_AUTHOR_EMAIL=fixture@example.invalid \
    GIT_COMMITTER_NAME=Fixture GIT_COMMITTER_EMAIL=fixture@example.invalid \
    git -C "$repo" -c commit.gpgsign=false commit-tree "$tree" "$@"
}

base=$(make_commit "$fixture/collie" -m Base)
git -C "$fixture/collie" update-ref refs/heads/main "$base"
git -C "$fixture/signal" fetch --quiet \
  "file://$fixture/collie" refs/heads/main:refs/heads/main
collie_change=$(make_commit "$fixture/collie" -p "$base" -m Collie)
signal_change=$(make_commit "$fixture/signal" -p "$base" -m Signal)

check() {
  local name=$1 expected_status=$2 collie=$3 signal=$4
  shift 4
  local actual_status=0 output
  output=$(bash "$helper" "file://$fixture/$collie" "file://$fixture/$signal" \
    2>&1) || actual_status=$?
  if [[ $actual_status != "$expected_status" ]]; then
    printf '%s: expected exit %s, got %s\n%s\n' \
      "$name" "$expected_status" "$actual_status" "$output" >&2
    exit 1
  fi
  local expected
  for expected in "$@"; do
    if ! grep -Fxq -- "$expected" <<< "$output"; then
      printf '%s: missing line %s\n%s\n' "$name" "$expected" "$output" >&2
      exit 1
    fi
  done
  printf 'PASS %s\n' "$name"
}

check 'same tip' 0 collie signal \
  "- Collie main: \`$base\`" "- Signal main: \`$base\`" \
  '- Collie-only commits: 0' '- Signal-only commits: 0'

git -C "$fixture/collie" update-ref refs/heads/main "$collie_change"
check 'fork ahead' 0 collie signal \
  "- Collie main: \`$collie_change\`" "- Signal main: \`$base\`" \
  '- Collie-only commits: 1' '- Signal-only commits: 0'

git -C "$fixture/collie" update-ref refs/heads/main "$base"
git -C "$fixture/signal" update-ref refs/heads/main "$signal_change"
check 'upstream ahead' 1 collie signal \
  "- Collie main: \`$base\`" "- Signal main: \`$signal_change\`" \
  '- Collie-only commits: 0' '- Signal-only commits: 1'

git -C "$fixture/collie" update-ref refs/heads/main "$collie_change"
check 'diverged' 1 collie signal \
  '- Collie-only commits: 1' '- Signal-only commits: 1'

check 'fork fetch error' 2 missing signal \
  'Upstream check failed: could not fetch Collie main'
check 'upstream fetch error' 2 collie missing \
  'Upstream check failed: could not fetch Signal main'

unrelated=$(make_commit "$fixture/signal" -m Unrelated)
git -C "$fixture/signal" update-ref refs/heads/main "$unrelated"
check 'unrelated histories' 2 collie signal \
  'Upstream check failed: could not establish shared Git ancestry'
