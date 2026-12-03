# Publishing the Collie Desktop Flatpak preview

The x86_64 preview uses `app/io.github._0cwa.CollieDesktop/x86_64/preview`.
The GitHub Pages site for `0cwa/Collie-Desktop` will serve the signed OSTree
repository at `https://0cwa.github.io/Collie-Desktop/repo/`. Once the first
publication passes verification, clients can add and install the preview with
these commands.

```sh
flatpak remote-add --user --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak remote-add --user collie-desktop https://0cwa.github.io/Collie-Desktop/collie-desktop.flatpakrepo
flatpak install --user collie-desktop io.github._0cwa.CollieDesktop//preview
flatpak update --user io.github._0cwa.CollieDesktop//preview
```

## Set up the publisher

Set GitHub Pages to GitHub Actions for this repository. Restrict its
`github-pages` deployment environment and the `collie-flatpak-signing`
environment to `main`.

Provision the release team's dedicated Collie Flatpak signing identity. Keep a
recoverable copy under the owner's control. In `collie-flatpak-signing`, set
`COLLIE_FLATPAK_GPG_FINGERPRINT` to the full uppercase primary fingerprint and
store the CI signing copy as armored material in
`COLLIE_FLATPAK_GPG_PRIVATE_KEY`. The CI copy must sign noninteractively.
Clients pin this identity through the repository descriptor. Changing it
requires a migration for existing clients.

## Promote a build

1. Dispatch the Collie Flatpak build workflow on `main`. Wait for a successful
   first attempt and its verification. A PR artifact cannot be promoted. If the
   build needs another attempt, dispatch a new run to get a new immutable run ID.
2. Take the run ID, source SHA, OSTree commit and bundle SHA-256 from the
   verified build record. Set `previous_commit` to the current signed preview
   commit, or `none` for the first publication. Run **Collie Flatpak
   publication** on `main` with `publish` left off. This checks the build
   evidence and imports the bundle without a signing secret or deployment
   permission.
3. When the evidence matches the release you intend to publish, repeat the same
   dispatch with `publish` on. The workflow revalidates the inputs, checks the
   prior signed remote and rejects a candidate older than the served commit
   before loading the key, then signs the commit and summary. A separate job
   deploys the Pages artifact. Read the final job's signature and exact
   clean-install receipt before announcing the feed.
4. For a real-app smoke test, use a private Flatpak installation with the
   declared Freedesktop runtime and a disposable profile. Launch the published
   preview with a private headless display. For an update, install the previous
   signed preview before promotion and verify that `flatpak update` reaches the
   new commit. The synthetic publication check exercises both commits with a
   disposable test key.

Publication retains the previous app commit in its object store and leaves
GitHub Releases and source tags alone. Record each successful deployment URL,
app commit and signing fingerprint. Before any rollback, verify the prior
deployment's signed commit and summary independently, and check its exact
contents. A failed served check after deployment calls for inspecting the
served feed before another dispatch.
