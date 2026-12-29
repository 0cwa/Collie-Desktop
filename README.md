<!-- Copyright 2014 Signal Messenger, LLC -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Collie Desktop

Collie Desktop is the community-oriented, security-focused fork of [Signal Desktop](https://github.com/signalapp/Signal-Desktop) for Linux, macOS, and Windows. It links with [Collie IM for Android](https://github.com/0cwa/collieim-android) or compatible mobile clients.

Visit [collie.im](https://collie.im/) or download a build from [GitHub Releases](https://github.com/0cwa/Collie-Desktop/releases).

## Install and run

[![Install Collie Desktop from Kaia's Flatpaks](docs/assets/flatpaks-banner.svg)](https://0cwa.github.io/flatpaks/)

On Linux, the recommended way to install Collie Desktop is through **[Kaia's Flatpaks](https://0cwa.github.io/flatpaks/)** ([`0cwa/flatpaks`](https://github.com/0cwa/flatpaks)) rather than the single-app Flatpak remote or a standalone `.flatpak` bundle, so you receive automatic updates alongside Collie Pack and other apps from one remote:

```sh
flatpak remote-add --user --if-not-exists 0cwa https://0cwa.github.io/flatpaks/0cwa.flatpakrepo
flatpak install --user 0cwa io.github._0cwa.CollieDesktop
```

Releases are also published on [GitHub Releases](https://github.com/0cwa/Collie-Desktop/releases) along with `SHA256SUMS.txt` for verifying downloads:

- **Linux:** [Kaia's Flatpaks](https://0cwa.github.io/flatpaks/) (`x86_64`, recommended), plus `.deb` (`amd64`, `arm64`), `.AppImage` (`x86_64`, `arm64`), and standalone `.flatpak` bundle (`x86_64`, smoke-tested in CI; see [`tooling/flatpak/README.md`](tooling/flatpak/README.md)).
- **macOS:** universal `.dmg` and `.zip` (`arm64`, `x64`).
- **Windows:** `x64` NSIS `.exe` installer (Windows `x64` linked startup is smoke-tested in CI; `arm64` Windows installers are not currently published).

macOS and Windows packages are currently built unsigned in CI, so OS security prompts apply when launching them.

## Build from source

Building from source requires the Node.js version in [`.nvmrc`](.nvmrc) (`24.22.3`), the `pnpm` version in [`package.json`](package.json) (`11.24.0`), and platform C/C++ build tools (see [`CONTRIBUTING.md`](CONTRIBUTING.md)).

```sh
git clone https://github.com/0cwa/Collie-Desktop.git
cd Collie-Desktop
pnpm install --frozen-lockfile
pnpm run generate
pnpm start
```

`pnpm start` launches a development build configured for staging by default. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for standalone/production configuration, test commands (`pnpm run test-node`, `pnpm run test:axo`, `pnpm run test-electron`), and packaging, and [`tooling/flatpak/README.md`](tooling/flatpak/README.md) for local Flatpak builds.

## Community and contributing

- **Matrix:** [#collieim:worldethicaldataforum.org](https://matrix.to/#/#collieim:worldethicaldataforum.org)
- **Q&A and Discussions:** [Collie Discussions](https://github.com/0cwa/collieim-android/discussions)
- **Bug reports and pull requests:** Search [existing issues](https://github.com/0cwa/Collie-Desktop/issues) before opening a new report, and see [`CONTRIBUTING.md`](CONTRIBUTING.md) to get started.
- **Security advisories:** Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/0cwa/collieim-android/security/advisories/new) (mention `0cwa/Collie-Desktop`).
- **Translations:** Collie's own desktop strings are translated on [Hosted Weblate](https://hosted.weblate.org/projects/collie-im/desktop/), next to Collie IM for Android. They live in `_locales/<language>/collie/`, with the English in [`_locales/en/collie/`](_locales/en/collie/). Signal's strings keep Signal's translations:

  [![Translation status](https://hosted.weblate.org/widget/collie-im/svg-badge.svg)](https://hosted.weblate.org/engage/collie-im/?utm_source=widget)

## Donate to Collie

You can support Collie development via [Liberapay](https://liberapay.com/Collie/) or [GitHub Sponsors](https://github.com/sponsors/0cwa).

## Collie projects

- [collieim-android](https://github.com/0cwa/collieim-android) — Collie IM for Android
- [collie-pack](https://github.com/0cwa/collie-pack) — Collie Pack companion suite
- [colliesocket](https://github.com/0cwa/colliesocket) — Signal-facing encrypted-push sender
- [collie-whistle](https://github.com/0cwa/collie-whistle) — Push provider and conformance tests
- [collie-barkup](https://github.com/0cwa/collie-barkup) — Encrypted V2 backup sidecar
- [collie-howl](https://github.com/0cwa/collie-howl) — Write-only encrypted debug-log drop box
- [Collieglot](https://github.com/0cwa/Collieglot) — Local translation tooling
- [SpeechDog](https://github.com/0cwa/SpeechDog) — On-device offline speech-to-text for Android
- [collie-release-engineering](https://github.com/0cwa/collie-release-engineering) — Build and release engineering

## Cryptography Notice

This distribution includes cryptographic software. The country in which you currently reside may have restrictions on the import, possession, use, and/or re-export to another country, of encryption software.
BEFORE using any encryption software, please check your country's laws, regulations and policies concerning the import, possession, or use, and re-export of encryption software, to see if this is permitted.
See <http://www.wassenaar.org/> for more information.

The U.S. Government Department of Commerce, Bureau of Industry and Security (BIS), has classified this software as Export Commodity Control Number (ECCN) 5D002.C.1, which includes information security software using or performing cryptographic functions with asymmetric algorithms.
The form and manner of this distribution makes it eligible for export under the License Exception ENC Technology Software Unrestricted (TSU) exception (see the BIS Export Administration Regulations, Section 740.13) for both object code and source code.

## License

Copyright 2013-2024 Signal Messenger, LLC
Copyright 2026 Collie Desktop contributors

Licensed under the GNU AGPLv3: https://www.gnu.org/licenses/agpl-3.0.html
