# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Select and unpack one trusted Collie Desktop Flatpak build artifact."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import stat
import zipfile


REPOSITORY = "0cwa/Collie-Desktop"
WORKFLOW = ".github/workflows/collie-flatpak-build.yml"
ARTIFACT = "collie-desktop-flatpak-x86_64"
APP_REF = "app/io.github._0cwa.CollieDesktop/x86_64/preview"
BUNDLE = "collie-desktop.flatpak"
BUNDLE_LIMIT = 700 * 1024**2
MEMBERS = {BUNDLE: BUNDLE_LIMIT, "SHA256SUMS": 1024, "build.json": 8192}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate_run(run, run_id, source):
    require(
        run["id"] == int(run_id)
        and run["run_attempt"] == 1
        and run["path"] == WORKFLOW
        and run["event"] == "workflow_dispatch"
        and run["head_branch"] == "main"
        and run["head_sha"] == source
        and run["head_repository"]["full_name"] == REPOSITORY
        and run["repository"]["full_name"] == REPOSITORY
        and run["status"] == "completed"
        and run["conclusion"] == "success",
        "expected the first successful manual Collie main build attempt at the pinned source",
    )


def select_artifact(data, run_id, source):
    entries = [item for item in data["artifacts"] if item["name"] == ARTIFACT]
    require(len(entries) == 1, "expected exactly one matching build artifact")
    item = entries[0]
    require(
        type(item["id"]) is int
        and item["id"] > 0
        and item["expired"] is False
        and item["workflow_run"]["id"] == int(run_id)
        and item["workflow_run"]["head_sha"] == source
        and 0 < item["size_in_bytes"] <= BUNDLE_LIMIT + 1024**2
        and re.fullmatch(r"sha256:[0-9a-f]{64}", item["digest"]),
        "build artifact lacks valid digest, size, or run identity",
    )
    return item


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def object_pairs(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "duplicate JSON field")
    return result


def unpack(archive, item, output, run_id, source, commit, bundle):
    require(
        archive.stat().st_size == item["size_in_bytes"]
        and "sha256:" + digest(archive) == item["digest"],
        "downloaded artifact differs from GitHub artifact metadata",
    )
    with zipfile.ZipFile(archive) as zipped:
        members = zipped.infolist()
        require(
            len(members) == len(MEMBERS)
            and {entry.filename for entry in members} == set(MEMBERS),
            "unexpected artifact members",
        )
        for entry in members:
            mode = entry.external_attr >> 16
            require(
                stat.S_IFMT(mode) in {0, stat.S_IFREG}
                and 0 < entry.file_size <= MEMBERS[entry.filename],
                "artifact member is not a bounded regular file",
            )
        manifest = json.loads(zipped.read("build.json"), object_pairs_hook=object_pairs)
        version = manifest["version"]
        require(
            isinstance(version, str)
            and re.fullmatch(r"[0-9][0-9A-Za-z.+-]{0,63}", version)
            and type(manifest["schema_version"]) is int
            and manifest
            == {
                "schema_version": 1,
                "repository": REPOSITORY,
                "source_sha": source,
                "app_ref": APP_REF,
                "ostree_commit": commit,
                "version": version,
                "run_id": run_id,
                "run_attempt": "1",
                "bundle_sha256": bundle,
            },
            "build manifest does not match the pinned candidate",
        )
        require(
            zipped.read("SHA256SUMS") == f"{bundle}  {BUNDLE}\n".encode(),
            "artifact must contain a single matching bundle checksum",
        )
        output.mkdir()
        with zipped.open(BUNDLE) as data, (output / BUNDLE).open("xb") as target:
            shutil.copyfileobj(data, target)
    require(digest(output / BUNDLE) == bundle, "bundle SHA-256 mismatch")
    (output / "build.json").write_text(json.dumps(manifest) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("artifacts", type=Path)
    parser.add_argument("run_id")
    parser.add_argument("source")
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--commit")
    parser.add_argument("--bundle")
    args = parser.parse_args()
    require(re.fullmatch(r"[1-9][0-9]{0,19}", args.run_id), "invalid run ID")
    require(re.fullmatch(r"[0-9a-f]{40}", args.source), "invalid source SHA")
    validate_run(json.loads(args.run.read_bytes()), args.run_id, args.source)
    item = select_artifact(json.loads(args.artifacts.read_bytes()), args.run_id, args.source)
    if args.archive is None:
        print(item["id"])
    else:
        require(args.output is not None, "missing output directory")
        require(re.fullmatch(r"[0-9a-f]{64}", args.commit or ""), "invalid OSTree commit")
        require(re.fullmatch(r"[0-9a-f]{64}", args.bundle or ""), "invalid bundle digest")
        unpack(args.archive, item, args.output, args.run_id, args.source, args.commit, args.bundle)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, zipfile.BadZipFile) as error:
        raise SystemExit(f"Flatpak release input rejected: {error}") from None
