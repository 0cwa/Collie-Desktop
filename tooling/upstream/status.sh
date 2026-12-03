#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only

set -euo pipefail

fail() {
  printf 'Upstream check failed: %s\n' "$1"
  exit 2
}

# Optional URLs let the fixture suite exercise the same fetch path locally.
case $# in
  0)
    collie_url=https://github.com/0cwa/Collie-Desktop.git
    signal_url=https://github.com/signalapp/Signal-Desktop.git
    ;;
  2)
    collie_url=$1
    signal_url=$2
    ;;
  *) fail 'expected zero arguments or two repository URLs' ;;
esac

printf '### Signal Desktop ancestry\n\n'
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/collie-upstream.XXXXXX") ||
  fail 'could not create a temporary repository'
trap 'rm -rf -- "$scratch"' EXIT

git init --quiet --bare --template= "$scratch" ||
  fail 'could not initialize the temporary repository'

fetch_main() {
  git -C "$scratch" -c protocol.version=2 fetch --quiet \
    --no-tags --no-recurse-submodules --filter=tree:0 -- "$1" \
    "refs/heads/main:refs/heads/$2"
}

fetch_main "$collie_url" collie || fail 'could not fetch Collie main'
collie_sha=$(git -C "$scratch" rev-parse --verify 'refs/heads/collie^{commit}') ||
  fail 'could not resolve Collie main to a commit'
printf -- '- Collie main: `%s`\n' "$collie_sha"

fetch_main "$signal_url" signal || fail 'could not fetch Signal main'
signal_sha=$(git -C "$scratch" rev-parse --verify 'refs/heads/signal^{commit}') ||
  fail 'could not resolve Signal main to a commit'
printf -- '- Signal main: `%s`\n' "$signal_sha"

[[ $(git -C "$scratch" rev-parse --is-shallow-repository) == false ]] ||
  fail 'could not verify complete Git history'

git --no-replace-objects --no-lazy-fetch -C "$scratch" merge-base \
  "$collie_sha" "$signal_sha" >/dev/null ||
  fail 'could not establish shared Git ancestry'

counts=$(git --no-replace-objects --no-lazy-fetch -C "$scratch" \
  rev-list --left-right --count "$collie_sha...$signal_sha") ||
  fail 'could not count the commits on each side'
read -r collie_only signal_only <<< "$counts"
printf -- '- Collie-only commits: %s\n- Signal-only commits: %s\n\n' \
  "$collie_only" "$signal_only"

if (( signal_only > 0 )); then
  printf 'Lag detected: Collie main is missing %s Signal commits.\n' "$signal_only"
  exit 1
fi

printf 'Caught up: Collie main contains the observed Signal main.\n'
