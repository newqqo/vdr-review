"""One row for each alarm (alarmTable in src/vdr.js) on invented sentences; the cases are in alarms_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("alarms_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")
FIELDS = ("count", "first", "last", "total", "acks", "waited", "before", "open")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def by_id(rows):
    return {r["id"]: tuple(r[k] for k in FIELDS) for r in rows}


def test_an_alarm_that_comes_and_goes_is_one_row():
    r = case("repeats")
    # A repeated report is not another alarm; the last one was acknowledged after it had cleared.
    assert by_id(r["rows"]) == {
        "A1": (3, 10, 50, 22, 2, 20, False, False),
        "B2": (1, 5, 5, 20, 1, None, True, False),      # already acknowledged when first received: the wait is not known
        "D4": (1, 80, 80, 20, 1, 0, False, True),       # first received long after the start: taken as raised then
        "C3": (1, 6, 6, 94, 0, 94, True, True)}         # neither cleared nor acknowledged; doors and water levels are not in the table
    # At every second as many as the ship-state strip counts.
    assert r["counts"] == []
    # Only what lies in the review window; an alarm from before it counts from its start.
    assert by_id(r["clipped"]) == {"A1": (2, 32, 50, 9, 1, 2, True, True), "C3": (1, 32, 32, 19, 0, 19, True, True)}


def test_states_of_the_alert_sentence():
    r = case("alf")
    # Silenced is not acknowledged; "rectified, unacknowledged" is no longer active.
    assert by_id(r["rows"]) == {"3001": (2, 10, 40, 25, 1, 10, False, False)} and r["counts"] == []


def test_an_alarm_not_received_any_more_counts_until_it_was_last_received():
    r = case("quiet")
    assert by_id(r["rows"]) == {"A1": (1, 60, 60, 60, 0, 60, False, True), "B2": (1, 60, 60, 1940, 0, 1940, False, True)}
    assert r["quiet"] == [[60, 1500], [1500, None], [120, None]] and r["counts"] == []


def test_a_pump_alarm_has_nothing_to_acknowledge():
    assert by_id(case("pump")) == {"P1": (1, 10, 10, 6, None, None, False, False)}
