#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

validator="$(dirname "$0")/validate-reproducible-release.sh"

assert_selection() {
  local package="$1" tag="$2" version="$3"
  local actual expected
  actual=$(PACKAGE_INPUT="$package" VERSION_TAG_INPUT="$tag" bash "$validator")
  expected=$(printf 'package=%s\ngit_ref=refs/tags/%s\npackage_version=%s\ngit_branch=8.39.x\n' \
    "$package" "$tag" "$version")
  if [[ "$actual" != "$expected" ]]; then
    printf 'Unexpected metadata for %s %s\n%s\n' "$package" "$tag" "$actual" >&2
    exit 1
  fi
}

reject_selection() {
  local package="$1" tag="$2" output
  if output=$(PACKAGE_INPUT="$package" VERSION_TAG_INPUT="$tag" bash "$validator" 2>/dev/null) || [[ -n "$output" ]]; then
    printf 'Expected rejection without metadata for %q %q\n' "$package" "$tag" >&2
    exit 1
  fi
}

assert_selection signal-desktop v8.39.0 8.39.0
assert_selection signal-desktop-beta v8.39.0-beta.12 '8.39.0~beta.12'
reject_selection signal-desktop v8.39.0-beta.12
reject_selection signal-desktop-beta v8.39.0
reject_selection signal-desktop-beta v8.39.0-alpha.1
reject_selection signal-desktop refs/heads/v8.39.0
reject_selection signal-desktop refs/tags/v8.39.0
reject_selection signal-desktop 8.39.0
reject_selection signal-desktop 'v8.39.0;'
reject_selection signal-desktop $'v8.39.0\n'
reject_selection signal-desktop ''
reject_selection another-package v8.39.0
printf 'Release selector fixtures passed (2 accepted, 10 rejected).\n'
