#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

[[ $# == 2 && -n ${DISPLAY:-} && -n ${XDG_RUNTIME_DIR:-} ]] || {
  echo 'Usage in a private X11 session: tooling/flatpak/smoke.sh <artifact-directory> <scratch-parent>' >&2
  exit 2
}
artifact=$(realpath -- "$1")
scratch=$(mktemp -d "$(realpath -- "$2")/collie-smoke.XXXXXXXX")
launcher_pid=
cleanup() {
  if [[ -s $scratch/instance ]]; then
    flatpak kill "$(cat "$scratch/instance")" 2>/dev/null || true
  fi
  if [[ -n $launcher_pid ]]; then
    kill "$launcher_pid" 2>/dev/null || true
    wait "$launcher_pid" 2>/dev/null || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

export HOME="$scratch/home"
export XDG_CONFIG_HOME="$scratch/config" XDG_DATA_HOME="$scratch/data"
export XDG_CACHE_HOME="$scratch/cache" XDG_STATE_HOME="$scratch/state"
export FLATPAK_USER_DIR="$scratch/installation"
mkdir -p -- "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME"

app_id=io.github._0cwa.CollieDesktop
branch=preview
(
  cd -- "$artifact"
  sha256sum --check SHA256SUMS
)
expected_commit=$(jq -er '.ostree_commit' "$artifact/build.json")
flatpak install --user --noninteractive --bundle "$artifact/collie-desktop.flatpak"
installed_commit=$(flatpak info --user --show-commit "$app_id//$branch")
[[ "$installed_commit" == "$expected_commit" ]]
printf 'Installed app/%s/x86_64/%s at %s\n' "$app_id" "$branch" "$installed_commit"

flatpak run --user --arch=x86_64 --branch="$branch" --instance-id-fd=3 \
  --unshare=network --nosocket=wayland --socket=x11 "$app_id" \
  --ozone-platform=x11 --disable-gpu 3>"$scratch/instance" >"$scratch/launch.log" 2>&1 &
launcher_pid=$!

window_ids() {
  if command -v xwininfo >/dev/null 2>&1; then
    xwininfo -root -tree | awk '$1 ~ /^0x[0-9a-f]+$/ { print $1 }'
  else
    xprop -root _NET_CLIENT_LIST | grep -oE '0x[0-9a-f]+' || true
  fi
}

show_collie_window() {
  local id properties
  while IFS= read -r id; do
    properties=$(xprop -id "$id" WM_CLASS _NET_WM_NAME 2>/dev/null) || continue
    if grep -Fq "$app_id" <<<"$properties" &&
      grep -Fxq '_NET_WM_NAME(UTF8_STRING) = "Collie Desktop"' <<<"$properties"; then
      printf '%s\n' "$properties"
      return 0
    fi
  done < <(window_ids)
  return 1
}

for ((i = 0; i < 75; i++)); do
  if [[ -s "$HOME/.var/app/$app_id/config/Collie Desktop/sql/db.sqlite" ]] &&
    show_collie_window; then
    printf 'Collie Desktop opened its own window and initialized an isolated SQL profile.\n'
    exit 0
  fi
  kill -0 "$launcher_pid" 2>/dev/null || break
  sleep 1
done
cat "$scratch/launch.log" >&2
echo 'Expected the Collie Desktop window and private database' >&2
exit 1
