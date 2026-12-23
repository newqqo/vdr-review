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


def test_an_alarm_heard_again_after_a_long_silence_is_another_one():
    r = case("again")
    assert by_id(r["sent"]) == {"A1": (2, 60, 7200, 10, 0, 5, False, False)}
    assert r["spans"] == [[60, 65], [7200, 7205]] and r["counts"] == []
    # Nothing at all was recorded in between: that says nothing about the alarm.
    assert by_id(r["hole"]) == {"A1": (1, 60, 60, 7145, 0, 7145, False, False)}


def test_what_stood_before_the_period_is_known_and_a_new_alarm_is_not_taken_for_an_old_one():
    r = case("before")
    # B2 began in the recording; A1 and the telegraph stood when it began. C3 had cleared, D4 was not received for 40 minutes, E5 was never active.
    assert r["standing"] == [["A1", False, 0], ["etl", False, 0], ["B2", True, 600]] and r["first"] == 0
    assert dict(r["rows"])["A1"] is True and dict(r["rows"])["F6"] is False


def test_another_text_under_the_same_number_is_another_alarm():
    r = case("texts")
    assert r["rows"] == [["MADE UP PUMP 1.5 BAR", 1, 8, 1], ["MADE UP FIRE", 1, 11, 2]]
    assert r["listed"] == [[1, "MADE UP PUMP 1.5 BAR", "A"], [9, "MADE UP FIRE", "A"], [20, "MADE UP FIRE", "V"]] and r["counts"] == []


def test_alarms_that_share_a_number_and_are_sent_in_turn_are_kept_apart():
    # Not a change with every sentence. Cleared without a text means all of them, with a text only that one.
    both, one = case("turns")
    first = [[2, "MADE UP FIRE", "AV"], [4, "MADE UP PUMP 2", "AV"], [22, "MADE UP FIRE", "AA"]]
    assert both["listed"] == first + [[50, "MADE UP FIRE", "VV"], [50, "MADE UP PUMP 38", "VV"]] and one["listed"] == first + [[50, "MADE UP FIRE", "VV"]]
    assert [row[1:] for row in both["rows"]] == [[1, 48, 1], [1, 46, 0]] and [row[1:] for row in one["rows"]] == [[1, 48, 1], [1, 56, 0]]


def test_a_pump_alarm_has_nothing_to_acknowledge():
    assert by_id(case("pump")) == {"P1": (1, 10, 10, 6, None, None, False, False)}
