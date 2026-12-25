"""One row for each alarm (alarmTable in src/conning.js) on invented sentences; the cases are in alarms_cases.cjs."""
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


def test_a_silence_ends_an_alarm_that_was_sent_again_and_again():
    r = case("quiet")
    # A1 had been repeated: counted until it was last received. B2 came back as it was: another one. C3 changed, as from equipment that sends changes only: the same one.
    assert by_id(r["rows"]) == {"A1": (1, 60, 60, 60, 0, 60, False, True), "B2": (2, 60, 1500, 500, 0, 500, False, True), "C3": (1, 60, 60, 1940, 1, 1440, False, True)}
    # The count of those not received for ten minutes goes by the time alone.
    assert r["stale"] == [[660, 2], [720, 3], [1500, 1], [2100, 3]] and r["counts"] == []


def test_an_alarm_heard_again_after_a_long_silence_is_another_one():
    r = case("again")
    assert by_id(r["sent"]) == by_id(r["other"]) == {"A1": (2, 60, 7200, 10, 0, 5, False, False)}
    assert r["spans"] == [[60, 65], [7200, 7205]] and r["counts"] == []
    # Nothing at all was recorded in between: that says nothing about the alarm. It is in the first sentence of the recording.
    assert by_id(r["hole"]) == {"A1": (1, 60, 60, 7145, 0, 7145, True, False)}


def test_an_alarm_stands_at_the_start_unless_its_own_reports_had_stopped():
    r = case("start")
    # The period begins where the recording has nothing.
    assert r["hole"][0] == [["A1", False, 0]] and by_id(r["hole"][1]) == {"A1": (1, 3000, 3000, 2400, 0, 2400, True, True)}
    # B2 stopped before the start: no occurrence in the period, only perhaps still active. C3 was sent once, when it was raised.
    assert r["silent"][0] == [["C3", True, 600]] and r["marks"] == []
    assert by_id(r["silent"][1]) == {"B2": (0, None, None, 0, 0, None, False, False), "C3": (1, 3000, 3000, 1000, 0, 1000, True, True)}
    # Another period of the same recording ends within those ten minutes: still active then.
    assert by_id(r["later"])["B2"] == (1, 1000, 1000, 1000, 0, 1000, True, True)


def test_an_alert_in_a_list_is_still_there():
    r = case("listed")
    # The acknowledgment after 19 minutes is no other alert. The second one counts until the list stopped, though the list comes again after the period.
    assert by_id(r["rows"]) == {"3001": (2, 60, 3000, 2340 + 600, 1, 1140, False, True)}
    assert r["spans"] == [[60, 2400], [3000, 3600]] and r["stale"] == [4200, 7500] and r["counts"] == []
    # The list says that it is there: no row and no other occurrence.
    assert r["listed"] == [60, 1200, 2400, 3000] and by_id(r["all"])["3001"][:4] == (2, 60, 3000, 2340 + 3900)


def test_what_stood_before_the_period_is_known_and_a_new_alarm_is_not_taken_for_an_old_one():
    r = case("before")
    # B2 began in the recording; A1 and the telegraph stood when it began. C3 had cleared, D4 was raised in one sentence, E5 was never active.
    assert r["standing"] == [["A1", False, 0], ["etl", False, 0], ["B2", True, 600], ["D4", True, 1200]] and r["first"] == 0
    assert dict(r["rows"])["A1"] is True and dict(r["rows"])["F6"] is False


def test_another_text_under_the_same_number_is_another_alarm():
    r = case("texts")
    assert r["rows"] == [["MADE UP PUMP 1.5 BAR", 1, 8, 1], ["MADE UP FIRE", 1, 11, 2]]
    assert r["listed"] == [[1, "MADE UP PUMP 1.5 BAR", "A"], [9, "MADE UP FIRE", "A"], [20, "MADE UP FIRE", "V"]] and r["counts"] == []


def test_alarms_that_share_a_number_and_are_sent_in_turn_are_kept_apart():
    # Not a change with every sentence. Cleared without a text means all of them, with a text only that one.
    both, one = case("turns")
    first = [[2, "MADE UP FIRE", "AV"], [4, "MADE UP PUMP 2 BAR", "AV"], [22, "MADE UP FIRE", "AA"]]
    assert both["listed"] == first + [[50, "MADE UP FIRE", "VV"], [50, "MADE UP PUMP 38 BAR", "VV"]] and one["listed"] == first + [[50, "MADE UP FIRE", "VV"]]
    assert [row[1:] for row in both["rows"]] == [[1, 48, 1], [1, 46, 0]] and [row[1:] for row in one["rows"]] == [[1, 48, 1], [1, 56, 0]]


def test_each_text_under_a_number_has_its_own_state():
    r = case("stages")
    low, high = "MADE UP LOW", "MADE UP HIGH"
    # HIGH took the place of LOW and LOW that of HIGH: over then, without a row, since nothing said "cleared". Two short ones, not one long one.
    assert r["stages"]["rows"] == [[low, 2, 80, False], [high, 1, 40, False]] and r["stages"]["counts"] == []
    assert r["stages"]["listed"] == [[10, low, "V", "A"], [50, high, None, "A"], [90, low, None, "A"], [130, low, "A", "V"]]
    assert r["digits"]["rows"] == [["MADE UP STAGE 1", 1, 50, True], ["MADE UP STAGE 2", 1, 150, False]] and len(r["digits"]["listed"]) == 2
    # A text that is never an alarm clears the others, every time.
    stopped = "MADE UP PUMP STOPPED"
    assert r["twoTexts"]["listed"] == [[20, stopped, "V", "A"], [40, stopped, "A", "V"], [80, stopped, "V", "A"], [100, stopped, "A", "V"]]
    assert r["twoTexts"]["rows"] == [[stopped, 2, 40, False]] and r["twoTexts"]["counts"] == []
    # HIGH is normal and says so in turn with LOW, which says for itself when it is normal.
    assert r["both"] == {"rows": [[low, 1, 160, False]], "listed": [[40, low, "V", "A"]], "counts": []}


def test_a_text_that_is_normal_all_the_time_clears_no_text_that_says_so_itself():
    r = case("shared")
    # Active from the first sentence on: one alarm, not one with every sentence of the other text.
    assert r["low"] == {"rows": [["MADE UP LOW", 1, 310, True]], "events": 2, "counts": 0}
    # A fault that comes and goes, with another text when all is well: each time counts.
    assert r["fault"] == {"rows": [["MADE UP PUMP STOPPED", 10, 200, True]], "events": 20, "counts": 0}


def test_a_reading_in_the_text_makes_no_other_alarm():
    r = case("readings")
    assert [len(r[name]) for name in ("decimal", "unit", "many", "zones")] == [1, 1, 1, 3] and r["ala"] == 1


def test_every_wait_and_every_acknowledgment_counts():
    # A1 was acknowledged, asked for it again for five minutes and got it. B2 cleared; the acknowledgment came with that.
    assert by_id(case("stretches")) == {"A1": (1, 10, 10, 490, 2, 300, False, False), "B2": (1, 70, 70, 30, 0, 30, False, False)}


def test_an_alarm_in_the_first_minute_of_the_data_may_be_older():
    assert {k: (v[1], v[6]) for k, v in by_id(case("first")).items()} == {"A1": (610, True), "B2": (730, False)}


def test_a_time_left_out_makes_no_other_alarm():
    assert by_id(case("times")) == {"MADE UP ZONE": (1, 10, 10, 20, 0, 20, False, False)}


def test_a_door_a_list_and_a_fix_do_not_stand_when_their_source_had_stopped():
    r = case("sources")
    assert r["sent"] == ["WT CC 001 001", "WT CC 001 002", "alc", "fix"]
    # The second door came back open: it is listed as already so, since no row tells of it later.
    assert r["silent"] == ["WT CC 001 002"]


def test_each_alarm_of_a_pump_has_its_row_and_nothing_to_acknowledge():
    r = case("pumps")
    assert r["rows"] == [["MADE UP LOW LEVEL", 1, 10, 90, None, None, False], ["MADE UP NO POWER", 1, 30, 170, None, None, True]] and r["counts"] == []
