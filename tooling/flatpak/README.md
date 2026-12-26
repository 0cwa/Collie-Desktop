# Collie Desktop Flatpak build

> To install Collie Desktop via Flatpak with automatic updates, use **[Kaia's Flatpaks](https://0cwa.github.io/flatpaks/)** ([`0cwa/flatpaks`](https://github.com/0cwa/flatpaks)) rather than adding the single-app remote directly.

**Build Collie Desktop Flatpak** builds `app/io.github._0cwa.CollieDesktop/x86_64/preview` from the exact Collie commit recorded by GitHub Actions. Dispatch the workflow on `main` for a release candidate. Same-repository pull requests that touch packaging inputs can run the same build and smoke test. Manual publication uses a verified candidate from `main`; releases also update the signed feed once bootstrapped.

The build uses Collie’s locked pnpm dependencies, production generation and Electron packaging. The app ID, launcher, product name and Flatpak profile identify Collie Desktop. The package uses Freedesktop 26.08 with `Electron2.BaseApp`, removes `chrome-sandbox`, and launches through Zypak (`collie-desktop`). The app encrypts its database key with the secret that the desktop's [Secret portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Secret.html) gives it alone, so the package has no permission to read the keyring. The plain key is removed once the computer has restarted and the encrypted one still opens. Without the portal the plain key stays in the app's private folder, unless you gave the app access to a keyring. It sets `ELECTRON_OZONE_PLATFORM_HINT=auto` so Wayland sessions run natively and can receive dragged files through the desktop's [FileTransfer portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.FileTransfer.html) without broad filesystem permissions. The smoke test installs the bundle into a disposable Flatpak installation, checks its OSTree commit and launches it four times in a private X11 session with network access, Wayland and GPU acceleration disabled and a stand-in for the portal: three times for portal key sealing, reboot cleanup and portal-only startup, and a fourth time for passphrase-lock close-and-reopen.

The `collie-desktop-flatpak-x86_64` Actions artifact contains `collie-desktop.flatpak`, `SHA256SUMS` and a `build.json` receipt. The receipt binds the bundle hash and OSTree commit to the source SHA, full app ref, application version and Actions run and attempt. The producer uses read-only repository permissions. Promotion signs and publishes the selected bundle separately (see [`PUBLICATION.md`](PUBLICATION.md)).

## Default permissions

`build.sh` passes `--no-inherit-permissions` so nothing is inherited from `org.electronjs.Electron2.BaseApp`. Every permission and environment flag in `flatpak build-finish` is listed below:

| Permission | Why |
| --- | --- |
| `--share=ipc` | Shared memory for Electron and X11 |
| `--share=network` | Messaging, calls and media |
| `--socket=wayland` | Native Wayland display |
| `--socket=fallback-x11` | X11 display when no Wayland session is available |
| `--socket=pulseaudio` | Audio output and microphone input for notifications and calls |
| `--device=dri` | GPU rendering for Electron compositing and video |
| `--env=ELECTRON_OZONE_PLATFORM_HINT=auto` | Selects native Wayland on Wayland sessions, enabling portal-backed drag-and-drop via the [FileTransfer portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.FileTransfer.html) |
| `--env=GTK_USE_PORTAL=1` | Routes GTK file dialogs and desktop integration through XDG portals |
| `--system-talk-name=net.reactivated.Fprint` | Optional fingerprint unlock while hidden (see [`docs/security/PASSPHRASE-LOCK.md`](../../docs/security/PASSPHRASE-LOCK.md)) |
| `--talk-name=org.kde.StatusNotifierWatcher` | Tray icon and unread count badge |

**Left out by default:** No `--filesystem=` access (home, host or Downloads; file picking and drag-and-drop use portals), no `--persist=` paths, no keyring D-Bus access (`org.freedesktop.secrets` or KWallet), no `--device=all` (no direct camera or USB device access), no SSH or GPG agent sockets, and no host command execution (`org.freedesktop.Flatpak`). Desktop locking uses the [Inhibit portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Inhibit.html), which requires no extra permission.

## Data and updates

| Item | Details |
| --- | --- |
| App profile (`userData`) | `~/.var/app/io.github._0cwa.CollieDesktop/config/Collie Desktop/` (`config.json`, encrypted database, attachments, `logs/`) |
| Other XDG dirs | `~/.var/app/io.github._0cwa.CollieDesktop/{config,data,cache,.local/state}/`; anything else written in the sandbox `$HOME` is discarded on exit |
| Updates | `build.sh` sets `updatesEnabled` to `false` in `config/local-production.json` to disable Electron's updater. Updates arrive through Flatpak from the signed preview repository (see [`PUBLICATION.md`](PUBLICATION.md)). |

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
