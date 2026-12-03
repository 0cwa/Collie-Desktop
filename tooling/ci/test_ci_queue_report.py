# SPDX-License-Identifier: AGPL-3.0-only

import unittest

from ci_queue_report import report


OLD = "a" * 40
LATEST = "b" * 40
CREATED = "2026-12-03T10:00:00Z"
STARTED = "2026-12-03T10:02:00Z"
ENDED = "2026-12-03T10:05:00Z"


def attempt(run_id=10, number=1, head=LATEST, status="completed"):
    return {
        "run": {
            "id": run_id, "run_attempt": number, "head_sha": head,
            "event": "pull_request", "pull_requests": [{"number": 87}],
            "path": ".github/workflows/collie-quality.yml",
            "status": status, "created_at": CREATED, "updated_at": ENDED,
        },
        "jobs": {"total_count": 0, "jobs": []},
    }


def add_job(item, job_id, **overrides):
    run = item["run"]
    item["jobs"]["jobs"].append({
        "id": job_id, "run_id": run["id"], "run_attempt": run["run_attempt"],
        "head_sha": run["head_sha"], "name": "Linux quality",
        "labels": ["ubuntu-22.04"], "runner_id": 123,
        "status": "completed", "conclusion": "success",
        "created_at": CREATED, "started_at": STARTED, "completed_at": ENDED,
        **overrides,
    })
    item["jobs"]["total_count"] += 1


def snapshot(*attempts):
    return {"pull_requests": [{"number": 87, "latest_sha": LATEST, "attempts": attempts}]}


class QueueReportTest(unittest.TestCase):
    def test_pins_superseded_work_and_counts_only_assigned_time(self):
        first = attempt(head=OLD)
        first["pushed_at"] = "2026-12-03T09:59:30Z"
        add_job(first, 1, conclusion="cancelled")
        add_job(first, 2, runner_id=0, conclusion="cancelled")
        add_job(first, 3, runner_id=0, conclusion="skipped")
        latest = attempt(run_id=11)
        add_job(latest, 4)
        row = report(snapshot(first, latest))["pull_requests"][0]
        old, new = row["attempts"]
        self.assertEqual(row["superseded_completed_runner_seconds"], 180)
        self.assertEqual(old["push_to_first_runner_seconds"], 150)
        self.assertEqual(old["run_creation_to_first_runner_seconds"], 120)
        self.assertEqual(old["push_to_completed_run_update_seconds"], 330)
        self.assertEqual(old["cancelled_without_runner"], 1)
        self.assertEqual(old["skipped_without_runner"], 1)
        self.assertIsNone(old["jobs"][1]["completed_runner_seconds"])
        self.assertIsNone(new["push_to_first_runner_seconds"])
        self.assertFalse(new["superseded"])

    def test_reruns_keep_separate_job_queue_time(self):
        first = attempt()
        retry = attempt(number=2)
        add_job(first, 1)
        add_job(retry, 2, created_at="2026-12-03T10:01:00Z")
        rows = report(snapshot(first, retry))["pull_requests"][0]["attempts"]
        self.assertIsNone(rows[1]["run_creation_to_first_runner_seconds"])
        self.assertEqual(rows[1]["jobs"][0]["creation_to_runner_seconds"], 60)

    def test_incomplete_listing_keeps_only_observed_runner_time(self):
        item = attempt()
        add_job(item, 1)
        item["jobs"]["total_count"] = 2
        row = report(snapshot(item))["pull_requests"][0]["attempts"][0]
        self.assertFalse(row["complete"])
        self.assertFalse(row["job_listing_complete"])
        self.assertIsNone(row["run_creation_to_first_runner_seconds"])
        self.assertEqual(row["completed_assigned_runner_seconds"], 180)

    def test_unknown_assignment_and_running_time_stay_unmeasured(self):
        item = attempt(status="in_progress")
        add_job(item, 1, runner_id=0, conclusion="cancelled", steps=[{}])
        add_job(item, 2, status="in_progress", completed_at=None)
        row = report(snapshot(item))["pull_requests"][0]["attempts"][0]
        self.assertFalse(row["complete"])
        self.assertIsNone(row["first_runner_at"])
        self.assertEqual(row["jobs_without_assignment_evidence"], 1)
        self.assertEqual(row["incomplete_assigned_jobs"], 1)
        self.assertEqual(row["completed_assigned_runner_seconds"], 0)

    def test_rejects_mismatched_metadata(self):
        item = attempt()
        add_job(item, 1, run_attempt=9)
        with self.assertRaisesRegex(ValueError, "mismatched job"):
            report(snapshot(item))
        item = attempt()
        item["run"]["pull_requests"] = [{"number": 88}]
        with self.assertRaisesRegex(ValueError, "does not belong"):
            report(snapshot(item))

    def test_rejects_duplicate_attempts_and_missing_latest(self):
        item = attempt()
        with self.assertRaisesRegex(ValueError, "duplicate run attempt"):
            report(snapshot(item, item))
        with self.assertRaisesRegex(ValueError, "explicit latest SHA"):
            report(snapshot(attempt(head=OLD)))


if __name__ == "__main__":
    unittest.main()
