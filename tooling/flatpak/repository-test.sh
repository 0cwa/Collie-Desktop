#!/usr/bin/env bash
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

source "$(dirname -- "${BASH_SOURCE[0]}")/repository.sh"

scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:?Set a private TMPDIR}}/collie-flatpak-test.XXXXXX")
trap 'gpgconf --homedir "$scratch/key" --kill gpg-agent; rm -rf -- "$scratch"' EXIT
export HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/config" XDG_DATA_HOME="$scratch/data"
export XDG_CACHE_HOME="$scratch/cache" FLATPAK_USER_DIR="$scratch/install"
mkdir -m 700 -- "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$scratch/key"
gpg --batch --homedir "$scratch/key" --passphrase '' --quick-generate-key \
  'Collie Flatpak synthetic fixture <flatpak-test@example.invalid>' ed25519 sign 1d
COLLIE_FLATPAK_GPG_FINGERPRINT=$(gpg --homedir "$scratch/key" --batch --with-colons --list-secret-keys \
  | awk -F: '$1=="fpr"{print $10}')
COLLIE_FLATPAK_GPG_PRIVATE_KEY=$(gpg --batch --homedir "$scratch/key" --armor --export-secret-keys \
  "$COLLIE_FLATPAK_GPG_FINGERPRINT")
export COLLIE_FLATPAK_GPG_FINGERPRINT COLLIE_FLATPAK_GPG_PRIVATE_KEY

# An empty fixture origin answers the fixed bootstrap probes with 404.
curl() {
  if [[ ${*: -1} == "$site_url/collie-desktop.flatpakrepo" || ${*: -1} == "$site_url/repo/summary" ]]; then
    printf '404'
  else
    [[ ${*: -3:1} == "$site_url/collie-flatpak.gpg" && ${*: -2:1} == -o ]]
    cp -- "${site_url#file://}/collie-flatpak.gpg" "${*: -1}"
  fi
}

mkdir -p "$scratch/app/files/bin" "$scratch/app/export" "$scratch/build"
cat > "$scratch/app/metadata" <<EOF
[Application]
name=$app
runtime=org.freedesktop.Platform/$arch/26.08
sdk=org.freedesktop.Sdk/$arch/26.08
command=fixture
EOF

for revision in 1 2; do
  printf '#!/bin/sh\necho fixture-%s\n' "$revision" > "$scratch/app/files/bin/fixture"
  chmod +x "$scratch/app/files/bin/fixture"
  flatpak build-export --arch="$arch" --timestamp="2026-01-0${revision}T00:00:00Z" \
    "$scratch/build" "$scratch/app" "$branch"
  flatpak build-bundle --arch="$arch" "$scratch/build" "$scratch/$revision.flatpak" "$app" "$branch"
  commit=$(ostree rev-parse --repo="$scratch/build" "$ref")
  mkdir "$scratch/publish-$revision"
  candidate="$scratch/candidate-$revision"
  ostree init --repo="$candidate" --mode=archive-z2
  import_candidate "$candidate" "$scratch/$revision.flatpak" "$commit"
  if [[ $revision == 1 ]]; then
    stage_site "$candidate" "$commit" none "$scratch/publish-1"
    signed_site "$commit" "$scratch/publish-1"
    previous=$commit
    site_url="file://$scratch/publish-1/site"
    sed "s|^Url=.*|Url=$site_url/repo/|" "$scratch/publish-1/site/collie-desktop.flatpakrepo" \
      > "$scratch/collie-desktop.flatpakrepo"
    flatpak remote-add --user collie-test "$scratch/collie-desktop.flatpakrepo"
    flatpak install --noninteractive --user --no-deps --no-related collie-test "$app//$branch"
    [[ $(flatpak info --user --show-commit "$app//$branch") == "$previous" ]]
    [[ $(flatpak info --user --show-location "$app//$branch") != "" ]]
  else
    [[ $previous != "$commit" ]]
    stage_site "$candidate" "$commit" "$previous" "$scratch/publish-2"
    signed_site "$commit" "$scratch/publish-2"
    gpg_key="$scratch/publish-2/site/collie-flatpak.gpg"
    check_served "$scratch/second-client" "file://$scratch/publish-2/site/repo/" "$gpg_key" "$commit"
    ostree show --repo="$scratch/publish-2/site/repo" "$previous" >/dev/null
    flatpak remote-modify --user --url="file://$scratch/publish-2/site/repo/" collie-test
    flatpak update --noninteractive --user --no-deps --no-related "$app//$branch"
    [[ $(flatpak info --user --show-commit "$app//$branch") == "$commit" ]]
    location=$(flatpak info --user --show-location "$app//$branch")
    grep -qx 'echo fixture-2' "$location/files/bin/fixture"
    [[ $(bash "$location/files/bin/fixture") == fixture-2 ]]

    if (check_served "$scratch/wrong-commit" "file://$scratch/publish-2/site/repo/" \
      "$gpg_key" "$previous"); then
      die 'client accepted a different commit'
    fi
    site_url="file://$scratch/publish-2/site"
    mkdir "$scratch/publish-old"
    if (stage_site "$scratch/candidate-1" "$previous" "$commit" "$scratch/publish-old"); then
      die 'publisher accepted an older commit'
    fi
    mv -- "$scratch/publish-2/site/repo/summary.sig" "$scratch/saved-summary.sig"
    if (check_served "$scratch/no-summary-signature" "file://$scratch/publish-2/site/repo/" \
      "$gpg_key" "$commit"); then
      die 'client accepted an unsigned summary'
    fi
  fi
done

printf 'Verified two signed publications, clean install, and update to the second commit.\n'
