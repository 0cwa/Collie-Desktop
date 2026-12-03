#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Measure Desktop PR queue and runner time from saved Actions metadata."""

import argparse
import json
import re
from datetime import datetime
from pathlib import Path


def timestamp(value):
    if not value:
        return None
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError(f"expected a timestamp with timezone: {value}")
    return parsed


def elapsed(start, stop):
    if start is None or stop is None or stop < start:
        return None
    return int((stop - start).total_seconds())


def measure(attempt, pr, latest_sha):
    run = attempt["run"]
    jobs = attempt["jobs"]
    run_id, attempt_number = run["id"], run["run_attempt"]
    head = run["head_sha"]
    reported_prs = {link["number"] for link in run.get("pull_requests", [])}
    if run["event"] != "pull_request" or (reported_prs and pr not in reported_prs):
        raise ValueError(f"run {run_id} does not belong to PR {pr}")
    if not re.fullmatch(r"[0-9a-f]{40}", head):
        raise ValueError(f"invalid head SHA for run {run_id}")

    seen_jobs = set()
    starts = []
    reported_jobs = []
    cancelled_unassigned = skipped_unassigned = unknown_assignment = 0
    incomplete_assigned = runner_seconds = 0
    missing_start = False
    for job in jobs["jobs"]:
        job_id = job["id"]
        if (
            job_id in seen_jobs
            or job["run_id"] != run_id
            or job["run_attempt"] != attempt_number
            or job["head_sha"] != head
        ):
            raise ValueError(f"duplicate or mismatched job {job_id}")
        seen_jobs.add(job_id)
        assigned = bool(job.get("runner_id") or job.get("runner_name"))
        start = timestamp(job.get("started_at")) if assigned else None
        duration = None
        if assigned:
            if start is not None:
                starts.append(start)
            else:
                missing_start = True
            if job["status"] == "completed":
                duration = elapsed(start, timestamp(job.get("completed_at")))
            if duration is None:
                incomplete_assigned += 1
            else:
                runner_seconds += duration
        elif job.get("conclusion") == "skipped":
            skipped_unassigned += 1
        elif job.get("conclusion") == "cancelled" and not job.get("steps"):
            cancelled_unassigned += 1
        elif job["status"] != "queued":
            unknown_assignment += 1
        reported_jobs.append({
            "id": job_id,
            "name": job["name"],
            "labels": job.get("labels", []),
            "conclusion": job.get("conclusion"),
            "assigned": assigned,
            "creation_to_runner_seconds": elapsed(timestamp(job.get("created_at")), start),
            "completed_runner_seconds": duration,
        })

    listing_complete = len(seen_jobs) == jobs["total_count"]
    if len(seen_jobs) > jobs["total_count"]:
        raise ValueError(f"invalid job total for run {run_id}")
    first = (
        min(starts)
        if starts and listing_complete and not unknown_assignment and not missing_start
        else None
    )
    complete = (
        run["status"] == "completed"
        and listing_complete
        and not incomplete_assigned
        and not unknown_assignment
        and all(job["status"] == "completed" for job in jobs["jobs"])
    )
    pushed = timestamp(attempt.get("pushed_at"))
    # A rerun shares the run's initial creation time. Use per-job creation
    # timestamps for rerun queue delay instead.
    created = timestamp(run.get("created_at")) if attempt_number == 1 else None
    final_update = timestamp(run.get("updated_at")) if complete else None
    return {
        "run_id": run_id,
        "attempt": attempt_number,
        "workflow": run["path"],
        "head_sha": head,
        "superseded": head != latest_sha,
        "complete": complete,
        "job_listing_complete": listing_complete,
        "first_runner_at": first.isoformat() if first is not None else None,
        "push_to_first_runner_seconds": elapsed(pushed, first),
        "run_creation_to_first_runner_seconds": elapsed(created, first),
        "push_to_completed_run_update_seconds": elapsed(pushed, final_update),
        "run_creation_to_completed_run_update_seconds": elapsed(created, final_update),
        "completed_assigned_runner_seconds": runner_seconds,
        "cancelled_without_runner": cancelled_unassigned,
        "skipped_without_runner": skipped_unassigned,
        "jobs_without_assignment_evidence": unknown_assignment,
        "incomplete_assigned_jobs": incomplete_assigned,
        "jobs": reported_jobs,
    }


def report(snapshot):
    rows = []
    seen_prs = set()
    seen_attempts = set()
    for pr in snapshot["pull_requests"]:
        number, latest = pr["number"], pr["latest_sha"]
        if number in seen_prs or not re.fullmatch(r"[0-9a-f]{40}", latest):
            raise ValueError(f"duplicate PR or invalid latest SHA for PR {number}")
        seen_prs.add(number)
        attempts = []
        for attempt in pr["attempts"]:
            row = measure(attempt, number, latest)
            key = row["run_id"], row["attempt"]
            if key in seen_attempts:
                raise ValueError(f"duplicate run attempt {key}")
            seen_attempts.add(key)
            attempts.append(row)
        if not any(not row["superseded"] for row in attempts):
            raise ValueError(f"no attempts for the explicit latest SHA of PR {number}")
        rows.append({
            "pr": number,
            "latest_sha": latest,
            "attempts": attempts,
            "superseded_completed_runner_seconds": sum(
                row["completed_assigned_runner_seconds"]
                for row in attempts if row["superseded"]
            ),
        })
    return {"pull_requests": rows}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(report(json.loads(args.snapshot.read_text())), indent=2))
    except (OSError, KeyError, TypeError, ValueError) as error:
        parser.exit(2, f"Could not read queue snapshot: {error}\n")
