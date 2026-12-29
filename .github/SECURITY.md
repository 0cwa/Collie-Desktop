<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Security policy

## Reporting a vulnerability

Please do **not** report security vulnerabilities through public GitHub issues,
discussions, or chat channels.

Submit reports privately through the Collie suite's GitHub Security Advisories
portal:

<https://github.com/0cwa/collieim-android/security/advisories/new>

Please explicitly name **`0cwa/Collie-Desktop`** in the report so it is routed
to the Desktop maintainers.

When reporting, include as much of the following as you safely can:

- The affected Collie Desktop version or commit SHA, edition/package type
  (for example Flatpak, AppImage, deb, macOS, or Windows), and OS version.
- Whether the issue is specific to Collie Desktop, shared with Collie IM for
  Android, or inherited from upstream Signal Desktop.
- Clear reproduction steps, proof of concept, or relevant code paths.
- Expected versus actual behavior and your assessment of security impact.

If a vulnerability affects upstream Signal Desktop rather than Collie-specific
changes, please let us know in your report so we can coordinate upstream
disclosure appropriately.

## Supported versions

Security fixes target the latest published Collie Desktop release and the
current `main` branch. Earlier releases are not backported.

## Handling and privacy

Please avoid including real account credentials, message contents, keys, or
personal data in vulnerability reports. Do not describe non-public
infrastructure in public follow-up issues or pull requests.
