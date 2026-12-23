<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Collie main-process features

Register feature IPC in `index.main.ts`. Early handlers are installed during
main-process initialization; ready handlers are installed after the startup
unlock and SQL initialization. Keep sender checks and per-window cleanup in
the feature handler. Account storage still owns its document binding and drain
lifecycle in the main process and shared SQL and attachment channels.

Put Collie English messages in `_locales/en/collie/<feature>.json`, using the
same message format as `_locales/en/messages.json`. Translations go in the same
file name under `_locales/<locale>/collie/` and come from
[Hosted Weblate](https://hosted.weblate.org/projects/collie-im/desktop/), so a
new English file also needs a Weblate component. Generation merges shards
in filename order and rejects duplicate keys. Compact locale packs retain the
usual translated-value and English-fallback behavior. The translation upload
also includes the merged English messages.
