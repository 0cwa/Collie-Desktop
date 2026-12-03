# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Verify a Slimt tree prepared by the pinned Collieglot source materializer."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess


COLLIEGLOT_REVISION = '0a3dcc6a68d9bc018ba93d63bf95cbcd6cd700d4'


def verify_source(repository, source):
    def read_at_revision(path):
        return subprocess.check_output(
            ['git', 'show', f'{COLLIEGLOT_REVISION}:tooling/native/{path}'],
            cwd=repository,
        )

    policy = json.loads(read_at_revision('sources.json'))['slimt']
    for entry in (policy, *policy['gitlinks'].values()):
        if 'patch' in entry:
            digest = hashlib.sha256(read_at_revision(entry['patch'])).hexdigest()
            if digest != entry['patch_sha256']:
                raise ValueError('Pinned Collieglot native patch digest mismatch')

    # Use Collieglot's own tree verification to check the wrapper and nested Git links.
    verifier = {'__name__': 'collieglot_native_verifier'}
    exec(compile(read_at_revision('prepare.py'), 'Collieglot tooling/native/prepare.py', 'exec'), verifier)
    verifier['verify'](source, policy)
    return policy['result_tree']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('collieglot_repository', type=Path)
    parser.add_argument('materialized_slimt', type=Path)
    args = parser.parse_args()
    print('Verified Slimt source tree', verify_source(
        args.collieglot_repository, args.materialized_slimt,
    ))


if __name__ == '__main__':
    main()
