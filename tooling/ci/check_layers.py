#!/usr/bin/env python3
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
"""Check tooling/layers.toml against the files it describes.

Every path pattern and marker must still match something. With --base, source
files this branch adds must belong to a layer, and any `Layer:` trailer must name
one. Files that arrive through an upstream merge are not checked.
"""

import argparse
import functools
from pathlib import Path
import re
import subprocess
import sys
import tomllib

CATALOG = "tooling/layers.toml"
KINDS = {"feature", "infra", "upstream"}
NAME = re.compile(r"[a-z0-9][a-z0-9-]*")
SOURCE = ("app/", "ts/", "_locales/en/collie/")
TEST = re.compile(r"^ts/test-|[._]test\.|\.stories\.|/_test-helpers/")
ALLOWED_ROOT_FILES = {"codemagic.yaml"}


def git(root, *args):
    return subprocess.run(
        ["git", "-C", str(root), *args], check=True, stdout=subprocess.PIPE, text=True
    ).stdout


@functools.cache
def glob(pattern):
    # `**` spans directories and `*` stays within one. PurePath.full_match needs Python 3.13.
    parts = re.split(r"(\*\*|\*)", pattern)
    return re.compile("".join({"**": ".*", "*": "[^/]*"}.get(part, re.escape(part)) for part in parts))


def matches(path, pattern):
    return glob(pattern).fullmatch(path) is not None


def check_catalog(layers, files, read):
    """Return the problems in the catalog itself."""
    problems = []
    for name, layer in layers.items():
        if not NAME.fullmatch(name):
            problems.append(f"{name}: use lowercase letters, digits and hyphens")
        if "alias_of" in layer:
            target = layer["alias_of"]
            if target not in layers or "alias_of" in layers[target]:
                problems.append(f"{name}: alias_of must point to a non-alias layer")
            continue
        if layer.get("kind") not in KINDS or not layer.get("about"):
            problems.append(f"{name}: needs about and a kind ({', '.join(sorted(KINDS))})")
        paths, marker = layer.get("paths", []), layer.get("marker")
        if layer.get("kind") == "feature" and not paths and not marker:
            problems.append(f"{name}: a feature needs paths or a marker")
        for pattern in paths:
            if not any(matches(path, pattern) for path in files):
                problems.append(f"{name}: no file matches {pattern}")
        if marker:
            file, text = marker.get("file"), marker.get("text")
            if not text or file not in files:
                problems.append(f"{name}: marker needs an existing file and some text")
            elif text not in read(file):
                problems.append(f"{name}: {file} no longer contains {text!r}")
    return problems


def check_branch(layers, files, added, trailers):
    """Return the problems in what a branch adds."""
    patterns = [pattern for layer in layers.values() for pattern in layer.get("paths", [])]
    added_present = sorted(set(added) & set(files))
    problems = [
        f"{path}: add it to the paths of its layer in {CATALOG}, or add a layer"
        for path in added_present
        if path.startswith(SOURCE)
        and not TEST.search(path)
        and not any(matches(path, pattern) for pattern in patterns)
    ]
    problems += [
        f"{path}: add nothing new to the repository root; place files under docs/, tooling/, or .github/"
        for path in added_present
        if "/" not in path and path not in ALLOWED_ROOT_FILES
    ]
    problems += [f"Layer: {name} is not in {CATALOG}" for name in sorted(set(trailers) - set(layers))]
    return problems


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="check what the branch adds since this commit")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    args = parser.parse_args(argv)
    root = args.root
    layers = tomllib.loads((root / CATALOG).read_text(encoding="utf-8"))["layers"]
    files = set(git(root, "ls-files", "-z").split("\0")) - {""}
    problems = check_catalog(layers, files, lambda file: (root / file).read_text(encoding="utf-8"))
    if args.base:
        # First-parent, non-merge commits are the branch's own work; an upstream
        # merge brings its files in through the second parent.
        own = ["log", "--first-parent", "--no-merges", f"{args.base}..HEAD"]
        added = git(root, *own, "--diff-filter=AR", "--name-only", "--format=").split("\n")
        trailers = git(root, *own, "--format=%(trailers:key=Layer,valueonly)").split()
        problems += check_branch(layers, files, added, trailers)
    for problem in problems:
        print(problem, file=sys.stderr)
    if not problems:
        features = sum(layer.get("kind") == "feature" for layer in layers.values())
        print(f"{CATALOG}: {features} features and {len(layers) - features} other layers match the source.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
