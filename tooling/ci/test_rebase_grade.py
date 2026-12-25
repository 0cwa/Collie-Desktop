# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
"""Grade ceilings and reproducible, side-effect-free Git replay fixtures for Collie Desktop."""
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import replace
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import backtest_rebase_grade as backtest
import fork_footprint as fp
import fork_grader_config as fg_config
import rebase_baselines as baselines
import rebase_grade as grade
import verify_vendored


def row(**changes):
    return {**dict(path="ts/A.ts", restored=False, generated=False, localization=False, hunks=1,
                   lines=2, replaced=0, deleted=0, churn=0, prior_conflicts=0, opaque=False,
                   copied=False, deleted_file=False, restoration=None, text_delta=None), **changes}


class GradeCeilings(unittest.TestCase):
    def test_strict_ceiling_not_average(self):
        self.assertEqual(grade.grade_rows([])["grade"], "S")
        self.assertEqual(grade.grade_rows([row()])["grade"], "A+")
        self.assertEqual(grade.grade_rows([row(churn=6)])["grade"], "B")
        self.assertEqual(grade.grade_rows([row(prior_conflicts=2)])["grade"], "C")
        self.assertEqual(grade.grade_rows([row(opaque=True)])["grade"], "D")
        self.assertEqual(grade.grade_rows([row(lines=600)])["grade"], "F")
        self.assertEqual(grade.grade_rows([row(lines=600)] + [row(restored=True)] * 100)["grade"], "F")

    def test_breadth_and_generated(self):
        self.assertEqual(grade.grade_rows([row()] * 10)["grade"], "C")
        self.assertEqual(grade.grade_rows([row(generated=True)], generated=1)["grade"], "A+")
        self.assertEqual(grade.grade_rows([row(localization=True, lines=700)])["grade"], "C")
        self.assertEqual(grade.grade_rows([row(localization=True, hunks=50, lines=700)])["grade"], "D")
        self.assertEqual(grade.grade_rows([], owned_runtime=1)["grade"], "A+")
        self.assertEqual(grade.grade_rows([row(copied=True)])["grade"], "C")
        self.assertEqual(grade.grade_rows([row(deleted_file=True)])["grade"], "D")

    def test_localization_regex_matches_upstream_only(self):
        cfg = grade.get_config()
        self.assertTrue(cfg.is_localization("_locales/sv/messages.json"))
        self.assertTrue(cfg.is_localization("_locales/en/messages.json"))
        self.assertFalse(cfg.is_localization("_locales/en/collie/settings.json"))
        self.assertFalse(cfg.is_localization("ts/locales/messages.json"))

    def test_vendored_hashes(self):
        config_path = Path(grade.__file__).with_name("fork_grader.toml")
        self.assertEqual(verify_vendored.verify(config_path), [])

    def test_restoration_is_not_new_debt(self):
        self.assertEqual(grade.grade_rows([row(restored=True, lines=1000, prior_conflicts=4)])["grade"], "S")
        self.assertEqual(grade.grade_rows([row(restored=True), row(prior_conflicts=2)])["grade"], "C")

    def test_localization_spread_is_not_called_a_rewrite(self):
        result = grade.grade_rows([row(localization=True, lines=10)] * 20)
        self.assertEqual((result["grade"], result["reasons"]), ("D", [grade.LOCALIZATION_SPREAD]))
        result = grade.grade_rows([row(localization=True, lines=10)] * 20 + [row()])
        self.assertEqual((result["grade"], result["reasons"]), ("D", [grade.COMBINED_SPREAD]))
        result = grade.grade_rows([row()] * 20)
        self.assertEqual((result["grade"], result["reasons"]), ("D", ["Broad integration surface or rewrite"]))


class GitFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name)
        self.addCleanup(patch.stopall)
        patch.object(fp, "REPO", self.repo).start()
        patch.object(grade.hot, "REPO_DIR", self.repo).start()
        self.git("init", "-b", "main")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        self.git("config", "commit.gpgsign", "false")
        self.write("ts/A.ts", "one\ntwo\nthree\n")
        self.write("ts/B.ts", "original\n")
        self.fork_base = self.commit("common")
        self.git("switch", "-c", "signal")
        self.write("ts/Signal.ts", "export class Signal {}\n")
        self.signal_tip = self.commit("signal")
        self.git("switch", "main")
        self.git("merge", "--no-ff", "signal", "-m", f"Merge Signal Desktop 8.40.0-alpha.1\n\nSignal-Upstream: {self.signal_tip}")
        self.base = self.git("rev-parse", "HEAD")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo, stderr=subprocess.PIPE).decode().strip()

    def write(self, path, content):
        p = self.repo / path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)

    def commit(self, message):
        self.git("add", ".")
        self.git("commit", "-m", message)
        return self.git("rev-parse", "HEAD")

    def test_real_lineage_and_exact_restore_with_signal_upstream_trailer(self):
        self.write("ts/A.ts", "one\nnew\ntwo\nthree\n")
        modified = self.commit("hook")
        result = grade.analyze(fp, self.base, modified)
        self.assertEqual(result["grade"], "A+")
        self.assertEqual(result["evidence_status"], "full")
        self.assertEqual(result["lineages"]["signal"]["grade"], "A+")
        self.assertEqual(result["confidence"], "low")
        self.assertEqual(result["confidence_notes"], ["1 recorded Signal Desktop upgrade, 3 needed"])
        rendered = "\n".join(grade.render(result, fp.inline_code))
        self.assertIn(f"Signal Desktop {self.signal_tip[:12]}: **A+**", rendered)
        self.assertIn("- Confidence: low; 1 recorded Signal Desktop upgrade, 3 needed.", rendered)
        self.write("ts/A.ts", "one\ntwo\nthree\n")
        restored = self.commit("restore")
        result = grade.analyze(fp, modified, restored)
        self.assertEqual(result["grade"], "S")
        self.assertEqual(result["debt"]["signal"], {"before": 1, "after": 0, "before_text_lines": 1, "after_text_lines": 0})

    def test_owned_runtime_vs_collie_locales_and_tests(self):
        self.write("_locales/en/collie/settings.json", '{"title": "Collie"}\n')
        self.write("ts/test-node/feature_test.node.ts", "export const t = 1;\n")
        self.write("ts/components/Feature.dom.test.tsx", "export const t = 1;\n")
        head = self.commit("non-runtime collie files")
        result = grade.analyze(fp, self.base, head)
        self.assertEqual((result["grade"], result["owned_runtime"], result["paths"]), ("S", 0, 0))
        self.write("app/collie/feature.main.ts", "export const run = () => {};\n")
        head2 = self.commit("collie runtime file")
        result2 = grade.analyze(fp, head, head2)
        self.assertEqual((result2["grade"], result2["owned_runtime"], result2["paths"]), ("A+", 1, 0))

    def test_exact_copy_not_s(self):
        self.write("ts/NewSignal.ts", "export class Signal {}\n")
        result = grade.analyze(fp, self.base, self.commit("copy"))
        self.assertIn(result["grade"], ("C", "D", "F"))

    def test_removing_one_of_several_fork_edits_is_credited_but_shorter_rewrite_is_not(self):
        lines = [f"line {n}\n" for n in range(20)]
        self.git("switch", "signal")
        self.write("ts/Seam.ts", "".join(lines))
        v2 = self.commit("signal seam")
        self.git("switch", "main")
        self.git("merge", "--no-ff", "-X", "theirs", "signal", "-m", "Merge Signal Desktop v2\n\nUpstream: signalapp/Signal-Desktop v2")
        self.write("ts/Seam.ts", "".join(lines[:5] + ["hook a\n", "hook b\n"] + lines[5:15] + ["hook c\n"] + lines[15:]))
        hooked = self.commit("two hooks")
        self.write("ts/Seam.ts", "".join(lines[:5] + ["hook a\n", "hook b\n"] + lines[5:]))
        result = grade.analyze(fp, hooked, self.commit("remove one hook"))
        self.assertEqual(result["grade"], "S")
        self.assertEqual(result["rows"]["signal"][0]["restoration"], "partial")
        self.write("ts/Seam.ts", "".join(lines[:5] + ["hook ab\n"] + lines[5:]))
        result = grade.analyze(fp, hooked, self.commit("shorter rewrite"))
        self.assertNotEqual(result["grade"], "S")
        self.assertIsNone(result["rows"]["signal"][0]["restoration"])

    def test_mode_or_binary_changes_are_not_credited(self):
        self.write("ts/A.ts", "one\nhook\ntwo\nthree\n")
        hooked = self.commit("hook")
        self.git("update-index", "--chmod=+x", "ts/A.ts")
        self.git("commit", "-m", "mode")
        self.assertEqual(grade.analyze(fp, hooked, "HEAD")["grade"], "D")
        self.write("ts/A.ts", "one\0two\n")
        self.assertEqual(grade.analyze(fp, hooked, self.commit("binary"))["grade"], "D")

    def _config_with_signal(self, pins, fork_bases):
        cfg = fg_config.load_config()
        signal = replace(
            cfg.upstreams["signal"],
            pins=tuple(fg_config.UpstreamPin(ref=ref, commit=oid) for ref, oid in pins),
            fork_bases=frozenset(fork_bases),
        )
        return replace(cfg, upstreams={**cfg.upstreams, "signal": signal})

    def test_verified_fork_base_pin_emits_real_grade_with_low_confidence(self):
        self.git("switch", "-c", "pre-merge", self.fork_base)
        self.write("ts/A.ts", "one\nhook\ntwo\nthree\n")
        head = self.commit("pre-merge hook")
        cfg = self._config_with_signal([("v8.39.0-alpha.1", self.fork_base)], [self.fork_base])
        with patch.object(fg_config, "load_config", return_value=cfg):
            result = grade.analyze(fp, self.fork_base, head)
        self.assertEqual(result["grade"], "A+")
        self.assertEqual(result["evidence_status"], "fork_base")
        self.assertEqual(result["confidence"], "low")
        self.assertEqual(result["baseline_evidence"]["signal"]["source"], "fork_base")
        self.assertIn("Signal Desktop release v8.39.0-alpha.1 is a verified exact fork base, not a recorded merge commit",
                      result["confidence_notes"])
        self.assertIn("0 recorded Signal Desktop upgrades, 3 needed", result["confidence_notes"])

    def test_unverified_reachable_release_pin_degrades_to_question_mark(self):
        self.git("switch", "-c", "pre-merge-unverified", self.fork_base)
        self.write("ts/A.ts", "one\nhook\ntwo\nthree\n")
        head = self.commit("pre-merge hook")
        cfg = self._config_with_signal([("v8.39.0-alpha.1", self.fork_base)], [])
        with patch.object(fg_config, "load_config", return_value=cfg):
            result = grade.analyze(fp, self.fork_base, head)
            clean = grade.analyze(fp, self.fork_base, self.fork_base)
        self.assertEqual(result["grade"], "?")
        self.assertEqual(result["observed_grade"], "A+")
        self.assertEqual(result["estimated_grade"], "A")
        self.assertEqual(result["evidence_status"], "recovered")
        self.assertEqual(result["confidence"], "low")
        self.assertEqual(result["baseline_evidence"]["signal"]["source"], "reachable_release")
        self.assertIn("Signal Desktop release v8.39.0-alpha.1 is a reachable snapshot, not an exact recorded integration",
                      result["confidence_notes"])
        self.assertEqual((clean["grade"], clean["observed_grade"], clean["estimated_grade"], clean["evidence_status"]),
                         ("?", "S", "A", "recovered"))

    def test_unrecoverable_baseline_returns_question_mark(self):
        self.git("switch", "-c", "orphan", self.fork_base)
        cfg = self._config_with_signal([], [])
        with patch.object(fg_config, "load_config", return_value=cfg):
            result = grade.analyze(fp, self.fork_base, self.fork_base)
        self.assertEqual(result["grade"], "?")
        self.assertEqual(result["evidence_status"], "unavailable")

    def test_shallow_history_says_how_to_recover(self):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(["git", "clone", "-q", "--depth=1", self.repo.as_uri(), tmp], check=True)
            with patch.object(fp, "REPO", Path(tmp)):
                result = grade.analyze(fp, "HEAD", "HEAD")
        self.assertEqual(result["grade"], "?")
        self.assertIn("git fetch --unshallow", result["reason"])

    def run_backtest(self, history):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            status = backtest.main(["--history", history])
        return status, [json.loads(line) for line in out.getvalue().splitlines()], err.getvalue()

    def test_backtest_fails_without_samples_or_with_a_failed_replay(self):
        status, results, errors = self.run_backtest(self.base)
        self.assertEqual((status, results), (1, []))
        self.assertIn("not a pass", errors)
        self.git("switch", "-c", "feature")
        self.write("ts/B.ts", "fork\n")
        self.commit("feature")
        self.git("switch", "main")
        self.git("merge", "--no-ff", "feature", "-m", "Merge pull request #7 from fork/feature")
        self.git("switch", "signal")
        self.write("ts/B.ts", "upstream\n")
        self.commit("signal v2")
        self.git("switch", "main")
        self.git("merge", "--no-ff", "-X", "ours", "signal", "-m", "Signal v2\n\nUpstream: signalapp/Signal-Desktop v2")
        status, results, errors = self.run_backtest("main")
        self.assertEqual(status, 0)
        self.assertEqual([(r["pr"], r["lineage"], r["added"], r["evidence_status"]) for r in results],
                         [(7, "signal", ["ts/B.ts"], "full")])
        self.assertIn('"added_conflicts": 1', errors)
        with patch.object(backtest, "replay", side_effect=ValueError("broken replay")):
            status, results, errors = self.run_backtest("main")
        self.assertEqual((status, results[0]["error"]), (1, "broken replay"))
        self.assertIn('"failed": 1', errors)

    def test_backtest_excludes_upstream_pr_merges_before_fork_base(self):
        self.git("switch", "-c", "upstream-pr", self.fork_base)
        self.write("ts/Up.ts", "export const up = 1;\n")
        self.commit("upstream pr")
        self.git("switch", "-c", "upstream-base", self.fork_base)
        self.git("merge", "--no-ff", "upstream-pr", "-m", "Merge pull request #7 from upstream/old")
        upstream_base = self.git("rev-parse", "HEAD")
        self.git("switch", "-c", "fork-main", upstream_base)
        self.git("switch", "-c", "fork-pr", upstream_base)
        self.write("ts/Fork.ts", "export const fork = 1;\n")
        self.commit("fork pr")
        self.git("switch", "fork-main")
        self.git("merge", "--no-ff", "fork-pr", "-m", "Merge pull request #7 from fork/new")
        self.git("switch", "-c", "upstream-v2", upstream_base)
        self.write("ts/Up2.ts", "export const up2 = 2;\n")
        self.commit("upstream v2")
        self.git("switch", "fork-main")
        self.git("merge", "--no-ff", "upstream-v2", "-m", "Signal v2\n\nUpstream: signalapp/Signal-Desktop v2")
        found = list(backtest.samples(self.git("rev-parse", "HEAD"), 10, 2))
        self.assertEqual([(r["pr"], r["lineage"]) for r in found], [(7, "signal")])

    def test_upgrade_comment_prints_a_command_for_its_own_merge(self):
        self.git("switch", "signal")
        self.write("ts/signal2.ts", "new\n")
        self.commit("signal v2")
        self.git("switch", "main")
        self.git("merge", "--no-ff", "signal", "-m", "Signal release\n\nUpstream: signalapp/Signal-Desktop v2")
        reason = grade.analyze(fp, self.base, "HEAD")["reason"]
        command = reason.split("`")[1].split()
        self.assertEqual(command[:2], ["python3", "tooling/ci/backtest_rebase_grade.py"])
        self.assertIn("--integrations", command)
        self.assertIn("--history", command)
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(backtest.main(command[2:]), 0)
        merges = [json.loads(line)["merge"] for line in out.getvalue().splitlines()]
        self.assertEqual({(m["kind"], m["ref"]) for m in merges}, {("signal", "v2")})

    def test_committed_outcomes_match_the_current_rubric(self):
        table = json.loads(Path(grade.__file__).with_name("rebase_outcomes.json").read_text(encoding="utf-8"))
        self.assertEqual(table["rubric"], grade.RUBRIC, "Replay past pull requests again after changing the rubric")
        self.assertEqual(set(table["lineages"]), {"signal"})

    def test_comment_reports_track_record_only_when_exact_and_matching_rubric(self):
        self.write("ts/A.ts", "one\nhook\ntwo\nthree\n")
        result = grade.analyze(fp, self.base, self.commit("hook"))
        table = {"rubric": grade.RUBRIC, "lineages": {
            "signal": {"upgrades": 5, "grades": {"A+": {"measured": 40, "more_work": 3, "unknown": 1}}}}}
        path = self.repo / "outcomes.json"
        with patch.object(grade, "OUTCOMES_PATH", path):
            path.write_text(json.dumps(table))
            text = "\n".join(grade.render(result, lambda x: x))
            self.assertIn("Signal Desktop track record: 3 of 40 earlier PRs graded A+ added conflict work at the next upgrade (5 upgrades checked)", text)
            self.assertIn("track record", "\n".join(grade.render({**result, "evidence_status": "fork_base"})))
            self.assertNotIn("track record", "\n".join(grade.render({**result, "evidence_status": "recovered"})))
            path.write_text(json.dumps({**table, "rubric": "older"}))
            self.assertNotIn("track record", "\n".join(grade.render(result)))

    def test_backtest_summary_and_outcome_table_count_only_exact_graded_rows(self):
        magnitude_more = {"totals": {"new_paths": 1, "unknown_paths": 0}, "paths": []}
        magnitude_clean = {"totals": {"new_paths": 0, "unknown_paths": 0}, "paths": []}
        rows = [
            {"pr": 1, "lineage": "signal", "upgrade": "u1", "grade": "A+", "lineage_grade": "A+",
             "evidence_status": "full", "added": ["a.ts"], "shared_regions_changed": [],
             "shared_regions_unknown": [], "magnitude": magnitude_more},
            {"pr": 2, "lineage": "signal", "upgrade": "u1", "grade": "B", "lineage_grade": "B",
             "evidence_status": "fork_base", "added": [], "shared_regions_changed": [],
             "shared_regions_unknown": [], "magnitude": magnitude_clean},
            {"pr": 3, "lineage": "signal", "upgrade": "u1", "grade": "A+", "lineage_grade": "A+",
             "evidence_status": "recovered", "added": ["b.ts"], "shared_regions_changed": [],
             "shared_regions_unknown": [], "magnitude": magnitude_more},
            {"pr": 4, "lineage": "signal", "upgrade": "u1", "grade": "?", "lineage_grade": "A+",
             "evidence_status": "recovered", "added": [], "shared_regions_changed": [],
             "shared_regions_unknown": [], "magnitude": magnitude_clean},
            {"pr": 5, "lineage": "signal", "upgrade": "u1", "grade": "?", "lineage_grade": "?",
             "evidence_status": "full", "added": [], "shared_regions_changed": [],
             "shared_regions_unknown": [], "magnitude": magnitude_clean},
        ]
        summary = backtest.summarize(rows)
        self.assertEqual(summary["pairs"], 5)
        self.assertEqual(summary["failed"], 0)
        self.assertEqual(summary["ungraded"], 3)
        self.assertEqual(summary["by_lineage_grade"]["A+"]["pairs"], 1)
        self.assertEqual(summary["by_lineage_grade"]["A+"]["added_conflicts"], 1)
        self.assertEqual(summary["by_lineage_grade"]["B"]["pairs"], 1)
        self.assertEqual(summary["by_lineage_grade"]["?"]["pairs"], 3)
        table = backtest.outcome_table(rows, "deadbeef")
        self.assertEqual(table["lineages"]["signal"]["upgrades"], 1)
        self.assertEqual(table["lineages"]["signal"]["grades"], {
            "A+": {"measured": 1, "more_work": 1, "unknown": 0},
            "B": {"measured": 1, "more_work": 0, "unknown": 0},
        })


if __name__ == "__main__":
    unittest.main()
