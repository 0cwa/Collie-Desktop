#!/usr/bin/env bash
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

app=io.github._0cwa.CollieDesktop
arch=x86_64
branch=preview
ref="app/$app/$arch/$branch"
home_url=https://github.com/0cwa/Collie-Desktop
site_url=https://0cwa.github.io/Collie-Desktop

die() {
  printf 'Flatpak repository: %s\n' "$*" >&2
  exit 1
}

check_commit() {
  [[ $1 =~ ^[0-9a-f]{64}$ ]] || die 'invalid OSTree commit'
}

import_candidate() {
  local repo=$1 bundle=$2 commit=$3
  check_commit "$commit"
  flatpak build-import-bundle --no-update-summary "$repo" "$bundle"
  [[ $(ostree refs --repo="$repo") == "$ref" ]] || die 'unexpected application ref'
  [[ $(ostree rev-parse --repo="$repo" "$ref") == "$commit" ]] || die 'unexpected imported commit'
  ostree fsck --repo="$repo" --all
}

check_served() {
  local repo=$1 url=$2 key=$3 commit=$4
  check_commit "$commit"
  ostree init --repo="$repo" --mode=archive-z2
  ostree remote add --repo="$repo" --gpg-import="$key" \
    --set=gpg-verify=true --set=gpg-verify-summary=true served "$url"
  ostree pull --repo="$repo" --mirror --depth=0 served "$ref"
  [[ $(ostree rev-parse --repo="$repo" "$ref") == "$commit" ]] || die 'served commit differs from approved commit'
  ostree show --repo="$repo" --gpg-verify-remote=served "$commit"
}

require_fingerprint() {
  [[ $1 =~ ^[0-9A-F]{40}$ ]] || die 'expected a full signing fingerprint'
}

check_key() {
  local key=$1 expected=$2 actual
  require_fingerprint "$expected"
  actual=$(gpg --batch --with-colons --show-keys "$key" |
    awk -F: '$1=="pub"{public+=1; next} $1=="fpr" && !primary{primary=$10} END{if(public!=1)exit 1; print primary}')
  [[ $actual == "$expected" ]] || die 'unexpected repository key'
}

commit_timestamp() {
  local date_line
  date_line=$(LC_ALL=C TZ=UTC ostree show --repo="$1" "$2" |
    awk '/^Date:[[:space:]]+/ && !found {sub(/^Date:[[:space:]]+/, ""); print; found=1}')
  [[ -n $date_line ]] || die 'missing immutable commit timestamp'
  LC_ALL=C date --utc --date="$date_line" +%s
}

stage_site() {
  local candidate=$1 commit=$2 previous=$3 work=$4 site="$4/site"
  check_commit "$commit"

  mkdir -- "$site"
  ostree init --repo="$site/repo" --mode=archive-z2
  if [[ $previous == none ]]; then
    local url status
    for url in "$site_url/collie-desktop.flatpakrepo" "$site_url/repo/summary"; do
      status=$(curl --silent --show-error --proto '=https' --max-time 30 \
        --output /dev/null --write-out '%{http_code}' "$url")
      [[ $status == 404 ]] || die 'bootstrap requires an absent public feed'
    done
  else
    check_commit "$previous"
    [[ $previous != "$commit" ]] || die 'candidate already published'
    local key="$work/previous.gpg"
    curl --fail --silent --show-error --proto '=https' --max-time 30 \
      "$site_url/collie-flatpak.gpg" -o "$key"
    check_key "$key" "${COLLIE_FLATPAK_GPG_FINGERPRINT:-}"
    check_served "$work/previous" "$site_url/repo/" "$key" "$previous"
    local candidate_date previous_date
    candidate_date=$(commit_timestamp "$candidate" "$commit")
    previous_date=$(commit_timestamp "$work/previous" "$previous")
    [[ $candidate_date =~ ^[0-9]+$ && $previous_date =~ ^[0-9]+$ ]] || die 'invalid commit timestamp'
    ((candidate_date >= previous_date)) || die 'candidate is older than the currently served commit'
    ostree pull-local --repo="$site/repo" --untrusted --depth=0 "$work/previous" "$ref"
  fi

  ostree pull-local --repo="$site/repo" --untrusted --depth=0 "$candidate" "$ref"
  [[ $(ostree rev-parse --repo="$site/repo" "$ref") == "$commit" ]]
}

write_descriptor() {
  cat <<EOF
[Flatpak Repo]
Title=Collie Desktop Flatpak
Url=$site_url/repo/
Homepage=$home_url
DefaultBranch=$branch
GPGKey=$(base64 --wrap=0 "$1")
EOF
}

signed_site() (
  local commit=$1 work=$2 site="$2/site" key="$2/collie-flatpak.gpg" key_home="$2/gnupg"
  check_commit "$commit"
  local fingerprint=${COLLIE_FLATPAK_GPG_FINGERPRINT:-}
  require_fingerprint "$fingerprint"
  [[ -n ${COLLIE_FLATPAK_GPG_PRIVATE_KEY:-} ]] || die 'the Collie signing environment requires a dedicated key'
  [[ $(ostree rev-parse --repo="$site/repo" "$ref") == "$commit" ]] || die 'staged candidate changed'

  mkdir -m 700 -- "$key_home"
  trap 'gpgconf --homedir "$key_home" --kill gpg-agent; rm -rf -- "$key_home"' EXIT
  printf '%s\n' "$COLLIE_FLATPAK_GPG_PRIVATE_KEY" |
    env -u COLLIE_FLATPAK_GPG_PRIVATE_KEY gpg --batch --homedir "$key_home" --import
  unset COLLIE_FLATPAK_GPG_PRIVATE_KEY
  gpg --batch --homedir "$key_home" --list-secret-keys "$fingerprint" >/dev/null
  gpg --batch --homedir "$key_home" --export "$fingerprint" > "$key"
  [[ -s $key ]]

  flatpak build-sign --gpg-sign="$fingerprint" --gpg-homedir="$key_home" \
    --arch="$arch" "$site/repo" "$app" "$branch"
  flatpak build-update-repo --gpg-sign="$fingerprint" --gpg-homedir="$key_home" \
    --gpg-import="$key" --title='Collie Desktop Flatpak' \
    --homepage="$home_url" --default-branch="$branch" "$site/repo"
  ostree fsck --repo="$site/repo" --all
  [[ -s $site/repo/summary && -s $site/repo/summary.sig ]]
  check_served "$work/verified" "file://$site/repo/" "$key" "$commit"
  cp -- "$key" "$site/collie-flatpak.gpg"

  write_descriptor "$key" > "$site/collie-desktop.flatpakrepo"
  cat > "$site/index.html" <<EOF
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Collie Desktop Flatpak</title>
<h1>Collie Desktop Flatpak preview</h1>
<p><a href="collie-desktop.flatpakrepo">Add the signed Flatpak remote</a></p>
<p>The preview needs Freedesktop Platform 26.08 from Flathub.</p>
<pre>flatpak remote-add --user --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak remote-add --user collie-desktop $site_url/collie-desktop.flatpakrepo
flatpak install --user collie-desktop $app//$branch
flatpak update --user $app//$branch</pre>
EOF
  [[ -z $(find "$site" ! -type d ! -type f -print -quit) ]] || die 'Pages payload contains a special file'
  [[ $(du --apparent-size --bytes --summarize "$site" | cut -f1) -lt 1000000000 ]] \
    || die 'Pages payload exceeds 1 GB'
)

if [[ ${BASH_SOURCE[0]} != "$0" ]]; then
  return
fi

case ${1:-} in
  import)
    [[ $# == 4 ]] || die 'usage: repository.sh import REPO BUNDLE OSTREE_COMMIT'
    import_candidate "${@:2}"
    ;;
  stage)
    [[ $# == 5 ]] || die 'usage: repository.sh stage CANDIDATE OSTREE_COMMIT PREVIOUS_OR_NONE WORK'
    stage_site "${@:2}"
    ;;
  sign)
    [[ $# == 3 ]] || die 'usage: repository.sh sign OSTREE_COMMIT WORK'
    signed_site "${@:2}"
    ;;
  verify)
    [[ $# == 5 ]] || die 'usage: repository.sh verify REPO URL PUBLIC_KEY OSTREE_COMMIT'
    check_served "${@:2}"
    ;;
  *) die 'expected import, stage, sign or verify' ;;
esac
