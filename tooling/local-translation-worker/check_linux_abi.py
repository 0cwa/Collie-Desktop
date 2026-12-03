# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Check the required glibc versions of the worker and its non-glibc dependencies."""

import argparse
import json
from pathlib import Path
import re
import subprocess


def check_binary(path, minimum):
    version_info = subprocess.check_output(
        ['readelf', '--wide', '--version-info', path], text=True, env={'LC_ALL': 'C'},
    )
    _, _, needs = version_info.partition('Version needs section')
    versions = re.findall(r'\bName: GLIBC_(\d+(?:\.\d+)+)\b', needs)
    if not versions:
        raise ValueError(f'No required glibc version found in {path.name}')
    required = max(tuple(map(int, version.split('.'))) for version in versions)
    if required > minimum:
        version = '.'.join(map(str, required))
        raise ValueError(f'{path.name} requires glibc {version}, above the Desktop baseline')
    print(f'{path.name} requires glibc {".".join(map(str, required))}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package_json', type=Path)
    parser.add_argument('binary', nargs='+', type=Path)
    args = parser.parse_args()
    package = json.loads(args.package_json.read_text())
    minimum_version = package['build']['linux']['releaseInfo']['vendor']['minGlibcVersion']
    deb_requirements = package['build']['deb']['depends']
    if f'libc6 (>= {minimum_version})' not in deb_requirements:
        raise ValueError('Linux metadata and DEB glibc requirements disagree')
    minimum = tuple(map(int, minimum_version.split('.')))
    for binary in args.binary:
        check_binary(binary, minimum)


if __name__ == '__main__':
    main()
