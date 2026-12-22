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
stop_collie() {
  if [[ -s $scratch/instance ]]; then
    flatpak kill "$(cat "$scratch/instance")" 2>/dev/null || true
  fi
  if [[ -n $launcher_pid ]]; then
    kill "$launcher_pid" 2>/dev/null || true
    wait "$launcher_pid" 2>/dev/null || true
  fi
  launcher_pid=
}
cleanup() {
  stop_collie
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

# Chromium only uses a portal that the bus can start itself.
services="$XDG_RUNTIME_DIR/dbus-1/services"
mkdir -p -- "$services"
cp -- "$(dirname -- "$0")/fake-secret-portal.py" "$scratch/"
printf '[D-BUS Service]\nName=org.freedesktop.portal.Desktop\nExec=/usr/bin/python3 %s\n' \
  "$scratch/fake-secret-portal.py" >"$services/org.freedesktop.portal.Desktop.service"
dbus-send --session --print-reply --dest=org.freedesktop.DBus / \
  org.freedesktop.DBus.ReloadConfig >/dev/null

profile="$HOME/.var/app/$app_id/config/Collie Desktop"

window_ids() {
  if command -v xwininfo >/dev/null 2>&1; then
    xwininfo -root -tree | awk '$1 ~ /^0x[0-9a-f]+$/ { print $1 }'
  else
    xprop -root _NET_CLIENT_LIST | grep -oE '0x[0-9a-f]+' || true
  fi
}

# show_window <title>: prints its properties, and sets window_id
show_window() {
  local id properties
  while IFS= read -r id; do
    properties=$(xprop -id "$id" WM_CLASS _NET_WM_NAME 2>/dev/null) || continue
    if grep -Fq "$app_id" <<<"$properties" &&
      grep -Fxq "_NET_WM_NAME(UTF8_STRING) = \"$1\"" <<<"$properties"; then
      window_id=$id
      printf '%s\n' "$properties"
      return 0
    fi
  done < <(window_ids)
  return 1
}

config_is() {
  jq -e "$1" "$profile/config.json" >/dev/null 2>&1
}

opened_databases() {
  cat "$profile"/logs/main.log* 2>/dev/null | grep -c 'MainSQL: updateSchema' || true
}

# The renderer logs this only after it has read the database.
started_renderers() {
  cat "$profile"/logs/app.log* 2>/dev/null | grep -cF '[background] environment:' || true
}

start_collie() {
  : >"$scratch/instance"
  flatpak run --user --arch=x86_64 --branch="$branch" --instance-id-fd=3 \
    --unshare=network --nosocket=wayland --socket=x11 "$app_id" \
    --ozone-platform=x11 --disable-gpu 3>"$scratch/instance" >"$scratch/launch.log" 2>&1 &
  launcher_pid=$!
}

# launch <what this start proves> <jq test for config.json>
launch() {
  local before renderers i
  before=$(opened_databases)
  renderers=$(started_renderers)
  start_collie
  for ((i = 0; i < 75; i++)); do
    if (($(opened_databases) > before)) && (($(started_renderers) > renderers)) && config_is "$2" && show_window 'Collie Desktop'; then
      printf '%s\n' "$1"
      stop_collie
      return 0
    fi
    kill -0 "$launcher_pid" 2>/dev/null || break
    sleep 1
  done
  cat "$scratch/launch.log" >&2
  jq 'map_values(type)' "$profile/config.json" >&2 || true
  echo "Failed: $1" >&2
  exit 1
}

portal_key='.safeStorageBackend == "secret_portal" and (.encryptedKey | startswith("763132"))'
launch 'Collie Desktop opened its own window and an isolated database, and encrypted the key with the portal.' \
  "$portal_key and (.key | type) == \"string\""

database_key=$(jq -er .key "$profile/config.json")

jq '.portalKeyBootId = "an earlier boot"' "$profile/config.json" >"$scratch/config.json"
cp -- "$scratch/config.json" "$profile/config.json"
launch 'After a reboot, Collie Desktop removed the plain key.' "$portal_key and has(\"key\") == false"
launch 'Collie Desktop opened the database with only the portal key.' "$portal_key and has(\"key\") == false"

# Lock a running app. Closing the chats restarts Collie inside the sandbox.
wait_for_window() {
  local i
  for ((i = 0; i < 75; i++)); do
    if show_window "$1" >/dev/null; then
      return 0
    fi
    sleep 1
  done
  cat "$scratch/launch.log" >&2
  tail -n 40 "$profile"/logs/main.log >&2 || true
  echo "Failed: no window named $1" >&2
  exit 1
}

press() {
  xdotool windowfocus --sync "$window_id"
  sleep 1
  xdotool "$@"
}

unlock() {
  wait_for_window 'Unlock Collie'
  sleep 2
  press type --delay 60 'synthetic smoke phrase'
  xdotool key Return
  wait_for_window 'Collie Desktop'
}

KEY="$database_key" node --input-type=module -e "
  import { wrapKey } from '$(dirname -- "$(realpath -- "$0")")/../../ts/passphraseLock/keyWrap.node.ts';
  console.log(JSON.stringify(await wrapKey(process.env.KEY, 'synthetic smoke phrase')));
" >"$scratch/wrapped.json"
jq --slurpfile wrapped "$scratch/wrapped.json" '
  del(.key, .encryptedKey, .safeStorageBackend, .portalKeyBootId)
  | .passphraseLock = ({version: 1} + $wrapped[0])
  | .passphraseLockWhileRunning = {mode: "close", idleMinutes: 0, withComputer: false}
' "$profile/config.json" >"$scratch/config.json"
cp -- "$scratch/config.json" "$profile/config.json"

start_collie
unlock
sleep 5
before=$(opened_databases)
press key ctrl+shift+n
unlock
(($(opened_databases) > before))
sleep 3
press key ctrl+q
echo 'Collie Desktop closed its chats, restarted at the lock, and opened again with the passphrase.'
