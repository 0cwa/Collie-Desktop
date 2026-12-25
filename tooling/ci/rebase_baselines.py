# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
"""Reviewed historical upstream release pins; no network access during grading.

These are release commit identities read from the canonical upstream history.
Reachability proves an ancestor, not an exact imported source snapshot. Missing
recorded integration provenance therefore remains unverified relative to a
recorded merge commit. Never treat a tag from the PR checkout or a newer
non-ancestor as historical evidence.
"""
import subprocess

# Verified pre-merge fork base, checked 2026-12-24:
# `01e59719454fec204b3f7902fb663d68419848c9` is the unique merge-base between
# pre-merge Collie Desktop (`590b3068f11e61126ebdb880f108ce79826658c1`) and
# Signal Desktop v8.40.0-alpha.1 (`c1bd1e308ca5339577d55b7380f183ab3040bdcc`).
# Its commit subject and package.json version are `v8.39.0-alpha.1` (no local
# tag ref points at it in this clone). Only releases reachable before the first
# recorded integration (`16405062f87f7d93ccee2fe3b8509964caa6a57d`) belong here:
# from then on recorded parents are used and a pin is never consulted.
PINS = {
    "signal": (
        ("v8.39.0-alpha.1", "01e59719454fec204b3f7902fb663d68419848c9"),
    ),
}
# Verified exact fork bases with zero intervening upstream imports before the
# first recorded integration (`16405062f87f7d93ccee2fe3b8509964caa6a57d`).
# `01e59719454fec204b3f7902fb663d68419848c9` is PR #5's exact first parent.
FORK_BASES = {
    "signal": frozenset({"01e59719454fec204b3f7902fb663d68419848c9"}),
}
REPOSITORY = {"signal": "signalapp/Signal-Desktop"}


def is_ancestor(fp, left, right):
    try:
        fp.git("merge-base", "--is-ancestor", left, right)
        return True
    except subprocess.CalledProcessError as e:
        if e.returncode == 1:
            return False
        # A reviewed pin may legitimately not exist in another repository.
        # Distinguish missing objects from an ordinary non-ancestor.
        try:
            fp.git("cat-file", "-e", left + "^{commit}")
        except subprocess.CalledProcessError:
            return False
        raise


def recover(fp, origin, kind, pins=None):
    """Select the uniquely maximal reachable release; incomparable pins are ambiguous."""
    candidates = [(tag, oid) for tag, oid in (PINS if pins is None else pins).get(kind, ())
                  if is_ancestor(fp, oid, origin)]
    maxima = [(tag, oid) for tag, oid in candidates
              if not any(other != oid and is_ancestor(fp, oid, other) for _, other in candidates)]
    if not maxima or len({oid for _, oid in maxima}) != 1:
        return None
    tag, oid = maxima[-1]
    source = "fork_base" if oid in FORK_BASES.get(kind, ()) else "reachable_release"
    return {"kind": kind, "repository": REPOSITORY[kind], "ref": tag, "upstream_parent": oid,
            "source": source}
