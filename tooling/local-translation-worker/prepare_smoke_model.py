# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Fetch and verify only the pinned Spanish fixture for the synthetic hosted test."""

import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import subprocess
from urllib.parse import urlsplit
from urllib.request import urlopen

from probe import ROLES
from verify_slimt import COLLIEGLOT_REVISION


def fetch(asset, size, digest):
    url = asset['url']
    origin = urlsplit(url)
    if (origin.scheme, origin.hostname) != ('https', 'storage.googleapis.com'):
        raise ValueError('Unexpected translation model origin')
    if asset['encoding'] != 'gzip' or asset['installed'] != {'length': size, 'sha256': digest}:
        raise ValueError('Model policy does not match the fixed smoke model')
    wire = asset['wire']
    if not 0 < wire['length'] <= size:
        raise ValueError('Unexpected compressed model size')
    with urlopen(url, timeout=30) as response:
        payload = response.read(wire['length'] + 1)
    if len(payload) != wire['length'] or hashlib.sha256(payload).hexdigest() != wire['sha256']:
        raise ValueError('Compressed model failed verification')
    with gzip.GzipFile(fileobj=io.BytesIO(payload)) as archive:
        installed = archive.read(size + 1)
    if len(installed) != size or hashlib.sha256(installed).hexdigest() != digest:
        raise ValueError('Installed model failed verification')
    return installed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('collieglot_repository', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    policy_bytes = subprocess.check_output(
        ['git', 'show', f'{COLLIEGLOT_REVISION}:app/src/hardened/assets/model-policy.json'],
        cwd=args.collieglot_repository,
    )
    [pack] = [pack for pack in json.loads(policy_bytes)['packs']
              if pack['id'] == 'mozilla-base-memory-es-en']
    assets = {asset['role']: asset for asset in pack['assets']}
    args.output.mkdir(mode=0o700)
    for name, role, size, digest in ROLES:
        payload = fetch(assets[role], size, digest)
        with (args.output / name).open('xb') as destination:
            destination.write(payload)
        print(f'Verified Spanish fixture role: {role}')


if __name__ == '__main__':
    main()
