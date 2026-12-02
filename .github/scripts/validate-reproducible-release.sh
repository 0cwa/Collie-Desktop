#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

package="${PACKAGE_INPUT:?}"
tag="${VERSION_TAG_INPUT:?}"

# The public APT channels use vX.Y.Z and vX.Y.Z-beta.N tags respectively.
if [[ ! "$tag" =~ ^v([0-9]+)\.([0-9]+)\.[0-9]+(-beta\.[0-9]+)?$ ]]; then
  echo 'Expected a public release tag (vX.Y.Z or vX.Y.Z-beta.N).' >&2
  exit 1
fi
branch="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.x"

expected_package=signal-desktop
if [[ -n "${BASH_REMATCH[3]}" ]]; then
  expected_package=signal-desktop-beta
fi
if [[ "$package" != "$expected_package" ]]; then
  echo 'The release tag does not match the selected APT package.' >&2
  exit 1
fi

version="${tag#v}"
printf 'package=%s\ngit_ref=refs/tags/%s\npackage_version=%s\ngit_branch=%s\n' \
  "$package" "$tag" "${version/-/\~}" "$branch"
