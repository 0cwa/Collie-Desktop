#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

usage() {
  echo 'Usage: tooling/flatpak/build.sh <checked-out-commit> <new-output-directory>' >&2
  exit 2
}

[[ $# == 2 && $1 =~ ^[0-9a-f]{40}$ ]] || usage
source_sha=$1
output=$(realpath -m -- "$2")
cd -- "$(git rev-parse --show-toplevel)"
[[ $(git rev-parse HEAD) == "$source_sha" ]] || { echo 'Build commit does not match HEAD' >&2; exit 1; }
source_status=$(git status --porcelain --untracked-files=all) || exit 1
[[ -z $source_status ]] || {
  echo 'Build requires a clean source checkout' >&2
  exit 1
}
test ! -e "$output" || { echo "Output directory already exists: $output" >&2; exit 1; }

app_id=io.github._0cwa.CollieDesktop
arch=x86_64
branch=preview
runtime_version=26.08
app_ref="app/$app_id/$arch/$branch"
[[ $(flatpak --default-arch) == "$arch" ]] || { echo "Build requires $arch" >&2; exit 1; }
version=$(node -p 'require("./package.json").version')
export SOURCE_DATE_EPOCH
SOURCE_DATE_EPOCH=$(git show -s --format=%ct "$source_sha")

work=$(mktemp -d "$(dirname -- "$output")/collie-build.XXXXXXXX")
cp -- package.json "$work/package.json"
cleanup() {
  cp -- "$work/package.json" package.json
  rm -rf -- "$work"
}
trap cleanup EXIT

APP_ID="$app_id" node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
pkg.name = 'collie-desktop';
pkg.productName = 'Collie Desktop';
pkg.desktopName = `${process.env.APP_ID}.desktop`;
pkg.build.appId = process.env.APP_ID;
pkg.build.linux.executableName = 'collie-desktop';
pkg.build.linux.icon = `tooling/flatpak/${process.env.APP_ID}.png`;
writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
JS

CI=true pnpm run generate
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const path = 'config/local-production.json';
const config = JSON.parse(readFileSync(path, 'utf8'));
config.updatesEnabled = false;
writeFileSync(path, `${JSON.stringify(config)}\n`);
JS

export SIGNAL_ENV=production
pnpm run build:electron --linux dir --x64 --publish never \
  --config.directories.output="$work/electron" --config.npmRebuild=false
cp -- "$work/package.json" package.json
git diff --quiet "$source_sha" --

flatpak build-init --arch="$arch" --base=org.electronjs.Electron2.BaseApp \
  --base-version="$runtime_version" "$work/app" "$app_id" \
  org.freedesktop.Sdk org.freedesktop.Platform "$runtime_version"
files=$work/app/files
mv -- "$work/electron/linux-unpacked" "$files/lib/collie-desktop"
rm -f -- "$files/lib/collie-desktop/chrome-sandbox"
install -Dm755 tooling/flatpak/collie-desktop "$files/bin/collie-desktop"
install -Dm644 "tooling/flatpak/$app_id.desktop" "$files/share/applications/$app_id.desktop"
install -Dm644 "tooling/flatpak/$app_id.metainfo.xml" "$files/share/metainfo/$app_id.metainfo.xml"
install -Dm644 "tooling/flatpak/$app_id.png" "$files/share/icons/hicolor/192x192/apps/$app_id.png"
for size in 64 128; do
  install -Dm644 "tooling/flatpak/$app_id-$size.png" "$files/share/icons/hicolor/${size}x$size/apps/$app_id.png"
done
install -Dm644 LICENSE "$files/share/licenses/collie-desktop/LICENSE"

# App stores read the name, description and icons from share/app-info.
image_format=()
if appstreamcli compose --help | grep -q -- --image-format; then
  image_format=(--image-format=png)
fi
appstreamcli compose --no-net --prefix=/ --origin="$app_id" "${image_format[@]}" \
  --result-root="$files" --data-dir="$files/share/app-info/xmls" \
  --icons-dir="$files/share/app-info/icons/flatpak" --components="$app_id" "$files"
for file in "xmls/$app_id.xml.gz" "icons/flatpak/64x64/$app_id.png" "icons/flatpak/128x128/$app_id.png"; do
  test -s "$files/share/app-info/$file"
done

flatpak build-finish --no-inherit-permissions --command=collie-desktop \
  --share=ipc --share=network --socket=wayland --socket=fallback-x11 \
  --socket=pulseaudio --device=dri \
  --env=ELECTRON_OZONE_PLATFORM_HINT=auto --env=GTK_USE_PORTAL=1 \
  --system-talk-name=net.reactivated.Fprint \
  --talk-name=org.kde.StatusNotifierWatcher \
  "$work/app"
flatpak build-export --arch="$arch" --timestamp="@$SOURCE_DATE_EPOCH" \
  --subject="Collie Desktop $version ($source_sha)" "$work/repo" "$work/app" "$branch"
commit=$(cat -- "$work/repo/refs/heads/$app_ref")
[[ $commit =~ ^[0-9a-f]{64}$ ]]
mkdir -- "$work/artifact"
flatpak build-bundle --arch="$arch" \
  --runtime-repo=https://flathub.org/repo/flathub.flatpakrepo \
  "$work/repo" "$work/artifact/collie-desktop.flatpak" "$app_id" "$branch"
(
  cd -- "$work/artifact"
  sha256sum collie-desktop.flatpak > SHA256SUMS
  BUNDLE_SHA256=$(cut -d' ' -f1 SHA256SUMS) \
    SOURCE_SHA="$source_sha" APP_REF="$app_ref" OSTREE_COMMIT="$commit" VERSION="$version" \
    python3 - <<'PY'
import json
import os
from pathlib import Path

manifest = {
    'schema_version': 1,
    'repository': '0cwa/Collie-Desktop',
    'source_sha': os.environ['SOURCE_SHA'],
    'app_ref': os.environ['APP_REF'],
    'ostree_commit': os.environ['OSTREE_COMMIT'],
    'version': os.environ['VERSION'],
    'run_id': os.environ.get('GITHUB_RUN_ID', 'local'),
    'run_attempt': os.environ.get('GITHUB_RUN_ATTEMPT', '0'),
    'bundle_sha256': os.environ['BUNDLE_SHA256'],
}
Path('build.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
PY
)
mv -T -- "$work/artifact" "$output"
cat -- "$output/build.json"
