#!/usr/bin/env python3
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only

import contextlib
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_layers

CATALOG = """
[layers.hubs]
kind = "feature"
about = "Hubs"
paths = ["ts/hubs/**"]

[layers.mask]
kind = "feature"
about = "Mask the number"
marker = { file = "ts/Settings.tsx", text = "revealed" }
"""


class CheckLayersTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.git("init", "-q", "-b", "main")
        self.write("tooling/layers.toml", CATALOG)
        self.write("ts/hubs/deep/Hub.tsx", "hub")
        self.write("ts/Settings.tsx", "const revealed = false;")
        self.commit("Base")
        self.git("switch", "-q", "-c", "work")

    def git(self, *args):
        identity = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"]
        subprocess.run(["git", "-C", self.root, *identity, *args], check=True, stdout=subprocess.DEVNULL)

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")

    def commit(self, message):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message)

    def run_check(self):
        errors = io.StringIO()
        with contextlib.redirect_stderr(errors), contextlib.redirect_stdout(io.StringIO()):
            status = check_layers.main(["--root", str(self.root), "--base", "main"])
        return status, errors.getvalue()

    def test_accepts_claimed_files_tests_and_registered_trailers(self):
        self.write("ts/hubs/Editor.tsx", "editor")
        self.write("ts/test-node/hubs_test.std.ts", "test")
        self.commit("Add editor\n\nLayer: hubs")
        self.assertEqual(self.run_check(), (0, ""))

    def test_rejects_an_unclaimed_source_file(self):
        self.write("ts/util/newFeature.std.ts", "new")
        self.commit("Add feature")
        status, errors = self.run_check()
        self.assertEqual(status, 1)
        self.assertIn("ts/util/newFeature.std.ts: add it", errors)

    def test_rejects_an_unknown_trailer(self):
        self.commit_empty("Change\n\nLayer: hub")
        self.assertIn("Layer: hub is not in", self.run_check()[1])

    def commit_empty(self, message):
        self.git("commit", "-q", "--allow-empty", "-m", message)

    def test_rejects_a_pattern_or_marker_that_no_longer_matches(self):
        self.git("rm", "-q", "-r", "ts/hubs")
        self.write("ts/Settings.tsx", "")
        self.commit("Remove both features")
        errors = self.run_check()[1]
        self.assertIn("hubs: no file matches ts/hubs/**", errors)
        self.assertIn("mask: ts/Settings.tsx no longer contains 'revealed'", errors)

    def test_ignores_files_from_an_upstream_merge(self):
        self.git("switch", "-q", "-c", "upstream", "main")
        self.write("ts/util/signalFile.std.ts", "signal")
        self.commit("Signal change")
        self.git("switch", "-q", "work")
        self.git("merge", "-q", "--no-ff", "-m", "Merge Signal Desktop", "upstream")
        self.assertEqual(self.run_check(), (0, ""))

    def test_rejects_new_top_level_file_at_repo_root(self):
        self.write("STRAY_NOTES.md", "stray")
        self.commit("Add stray root file\n\nLayer: hubs")
        status, errors = self.run_check()
        self.assertEqual(status, 1)
        self.assertIn("STRAY_NOTES.md: add nothing new to the repository root", errors)

    def test_allows_codemagic_yaml_at_repo_root(self):
        self.write("codemagic.yaml", "workflows: {}\n")
        self.commit("Add Codemagic config\n\nLayer: hubs")
        self.assertEqual(self.run_check(), (0, ""))

    def test_accepts_valid_alias_and_rejects_dangling_alias(self):
        self.write("tooling/layers.toml", CATALOG + '\n[layers.old-hubs]\nalias_of = "hubs"\n')
        self.commit("Add alias\n\nLayer: old-hubs")
        self.assertEqual(self.run_check(), (0, ""))

        self.write("tooling/layers.toml", CATALOG + '\n[layers.bad-alias]\nalias_of = "missing"\n')
        self.commit("Break alias")
        status, errors = self.run_check()
        self.assertEqual(status, 1)
        self.assertIn("bad-alias: alias_of must point to a non-alias layer", errors)


if __name__ == "__main__":
    unittest.main()
