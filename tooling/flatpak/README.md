# Collie Desktop Flatpak build

> To install Collie Desktop via Flatpak with automatic updates, use **[Kaia's Flatpaks](https://0cwa.github.io/flatpaks/)** ([`0cwa/flatpaks`](https://github.com/0cwa/flatpaks)) rather than adding the single-app remote directly.

**Build Collie Desktop Flatpak** builds `app/io.github._0cwa.CollieDesktop/x86_64/preview` from the exact Collie commit recorded by GitHub Actions. Dispatch the workflow on `main` for a release candidate. Same-repository pull requests that touch packaging inputs can run the same build and smoke test. Publication uses the separately verified manual candidate from `main`.

The build uses Collie’s locked pnpm dependencies, production generation and Electron packaging. The app ID, launcher, product name and Flatpak profile identify Collie Desktop. Flatpak handles package updates. The app encrypts its database key with the secret that the desktop's [Secret portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Secret.html) gives it alone, so the package has no permission to read the keyring. The plain key is removed once the computer has restarted and the encrypted one still opens. Without the portal the plain key stays in the app's private folder, unless you gave the app access to a keyring. The package may talk to `org.kde.StatusNotifierWatcher`, which the tray icon and its unread number need. It sets `ELECTRON_OZONE_PLATFORM_HINT=auto` so Wayland sessions run natively and can receive dragged files through the desktop's [FileTransfer portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.FileTransfer.html) without broad filesystem permissions. The package uses Freedesktop 26.08 with Electron2.BaseApp and launches through Zypak. The smoke test installs the bundle into a disposable Flatpak installation, checks its OSTree commit and launches it three times in a private X11 session, with network access disabled and a stand-in for the portal.

The `collie-desktop-flatpak-x86_64` Actions artifact contains `collie-desktop.flatpak`, `SHA256SUMS` and a `build.json` receipt. The receipt binds the bundle hash and OSTree commit to the source SHA, full app ref, application version and Actions run and attempt. The producer uses read-only repository permissions. Promotion signs and publishes the selected bundle separately.

## Local build

Install the repository’s pinned Node and pnpm, the Flatpak tools and AppStream with its `compose` command (`appstream-compose` on Ubuntu). Install the Freedesktop Platform, SDK and Electron2.BaseApp for 26.08 from Flathub. Start from a fresh Collie checkout with no pre-existing build outputs and choose an output path that does not exist.

```sh
pnpm install --frozen-lockfile
bash tooling/flatpak/build.sh "$(git rev-parse HEAD)" "$scratch/candidate"
export XDG_RUNTIME_DIR
XDG_RUNTIME_DIR=$(mktemp -d "$scratch/collie-runtime.XXXXXXXX")
trap 'rm -rf -- "$XDG_RUNTIME_DIR"' EXIT
dbus-run-session -- xvfb-run --auto-servernum bash tooling/flatpak/smoke.sh "$scratch/candidate" "$scratch"
```

The desktop icon comes from [CollieIM Android](https://github.com/0cwa/collieim-android/blob/2863a1507701951d3b372b4d807e8416908c10dd/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png). The package adapts the source-build path from [Signal Flatpak](https://github.com/signalflatpak/signal/tree/d73d9ed2822dd0a002e36f293cfe8c0a742b3e4e), the Electron runtime and launcher from [T3 Flatpak](https://github.com/0cwa/t3-flatpak/tree/fa7b0fb49d530ff1bc7d807f697bbea2efc3d596), and the locked source inputs from [Bramble Flatpak](https://github.com/0cwa/bramble-flatpak/tree/cf8e1521c88ced8accac9c0ae4195167d6bc4ec3).
