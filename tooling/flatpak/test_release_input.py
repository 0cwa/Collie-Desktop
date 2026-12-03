# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile


SPEC = importlib.util.spec_from_file_location(
    "release_input", Path(__file__).with_name("release-input.py")
)
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)

SOURCE = "a" * 40
COMMIT = "b" * 64
RUN_ID = "42"


class ReleaseInputTest(unittest.TestCase):
    def setUp(self):
        self.run_metadata = {
            "id": 42,
            "run_attempt": 1,
            "path": release.WORKFLOW,
            "event": "workflow_dispatch",
            "head_branch": "main",
            "head_sha": SOURCE,
            "head_repository": {"full_name": release.REPOSITORY},
            "repository": {"full_name": release.REPOSITORY},
            "status": "completed",
            "conclusion": "success",
        }
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.bundle = self.root / release.BUNDLE
        self.bundle.write_bytes(b"synthetic bundle contents")
        self.bundle_hash = release.digest(self.bundle)
        self.manifest = {
            "schema_version": 1,
            "repository": release.REPOSITORY,
            "source_sha": SOURCE,
            "app_ref": release.APP_REF,
            "ostree_commit": COMMIT,
            "version": "8.40.0-alpha.1",
            "run_id": RUN_ID,
            "run_attempt": "1",
            "bundle_sha256": self.bundle_hash,
        }

    def pack(self, extra=None):
        archive = self.root / "build.zip"
        with zipfile.ZipFile(archive, "w") as zipped:
            zipped.write(self.bundle, release.BUNDLE)
            zipped.writestr("build.json", json.dumps(self.manifest))
            zipped.writestr("SHA256SUMS", f"{self.bundle_hash}  {release.BUNDLE}\n")
            if extra:
                zipped.writestr(extra, b"extra")
        item = {
            "id": 99,
            "name": release.ARTIFACT,
            "expired": False,
            "size_in_bytes": archive.stat().st_size,
            "digest": "sha256:" + release.digest(archive),
            "workflow_run": {"id": 42, "head_sha": SOURCE},
        }
        return archive, item

    def unpack(self, archive, item, output):
        release.unpack(archive, item, output, RUN_ID, SOURCE, COMMIT, self.bundle_hash)

    def test_exact_run(self):
        release.validate_run(self.run_metadata, RUN_ID, SOURCE)

    def test_rejects_wrong_run_provenance(self):
        replacements = {
            "run_attempt": 2,
            "event": "pull_request",
            "head_branch": "preview",
            "path": ".github/workflows/other.yml",
            "head_sha": "0" * 40,
            "head_repository": {"full_name": "other/Collie-Desktop"},
            "conclusion": "failure",
        }
        for field, value in replacements.items():
            with self.subTest(field=field), self.assertRaises(ValueError):
                release.validate_run(self.run_metadata | {field: value}, RUN_ID, SOURCE)

    def test_accepts_exact_archive_and_bundle(self):
        archive, item = self.pack()
        self.assertEqual(release.select_artifact({"artifacts": [item]}, RUN_ID, SOURCE), item)
        output = self.root / "accepted"
        self.unpack(archive, item, output)
        self.assertEqual((output / release.BUNDLE).read_bytes(), self.bundle.read_bytes())

    def test_rejects_ambiguous_expired_or_wrong_source_artifacts(self):
        _, item = self.pack()
        for artifacts in [
            [],
            [item, item],
            [item | {"expired": True}],
            [item | {"workflow_run": {"id": 42, "head_sha": "0" * 40}}],
        ]:
            with self.subTest(artifacts=artifacts), self.assertRaises(ValueError):
                release.select_artifact({"artifacts": artifacts}, RUN_ID, SOURCE)

    def test_rejects_extra_archive_path_and_archive_digest_mismatch(self):
        archive, item = self.pack("../extra")
        with self.assertRaisesRegex(ValueError, "unexpected artifact members"):
            self.unpack(archive, item, self.root / "extra")
        with self.assertRaisesRegex(ValueError, "differs from GitHub artifact metadata"):
            self.unpack(archive, item | {"digest": "sha256:" + "0" * 64}, self.root / "wrong")

    def test_rejects_incorrect_manifest_ref_commit_or_digest(self):
        for field in ("app_ref", "ostree_commit", "bundle_sha256"):
            saved = self.manifest[field]
            self.manifest[field] = "incorrect"
            archive, item = self.pack()
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "pinned candidate"):
                self.unpack(archive, item, self.root / field)
            self.manifest[field] = saved

    def test_rejects_changed_bundle_bytes(self):
        self.bundle.write_bytes(b"changed")
        archive, item = self.pack()
        with self.assertRaisesRegex(ValueError, "bundle SHA-256 mismatch"):
            self.unpack(archive, item, self.root / "changed")


if __name__ == "__main__":
    unittest.main()
