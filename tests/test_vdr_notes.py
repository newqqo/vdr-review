"""Event notes and the button "Mark" (src/view_notes.js); the cases are in notes_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("notes_cases.cjs")
DAY = "2030-01-01 "
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_notes_inside_the_period_are_marked_and_the_other_lines_are_named():
    r = case("read")
    marked = [[DAY + "08:02:00", "08:02:00 pilot on board", "pilot on board"], [DAY + "08:05:00", "08:05:00 tug fast", "tug fast"],
              [DAY + "08:06:00", "08:06:00 M1 whistle", "M1 whistle"]]
    assert r["all"]["marks"] == r["readable"]["marks"] == r["inside"]["marks"] == marked
    # A time that cannot be is a mistake to correct; one outside the period may be meant so.
    assert r["all"]["said"] == ["evst", "notes.unresolved", "6"] and r["all"]["warn"] is True
    assert r["readable"]["said"] == ["evst", "notes.outside", "5"] and r["readable"]["warn"] is False
    assert r["inside"]["said"][1] == "notes.hint" and r["inside"]["warn"] is False


def test_only_a_mark_on_the_recording_moves_with_the_correction():
    # Corrected by a minute and a half: times read from a clock on board stay where they are.
    assert [m[0] for m in case("read")["corrected"]] == [DAY + "08:02:00", DAY + "08:05:00", DAY + "08:07:30"]


def test_typing_in_the_notes_reads_them_and_marks_the_case_as_changed():
    assert case("type") == {"marks": 1, "changes": 1}


def test_mark_writes_the_moment_it_was_pressed_and_gives_the_focus_back():
    r = case("mark")
    assert r["open"] == [False, "markText", "the clock"]
    # Enter while a word is being composed, and any other key, belong to the field.
    assert r["composing"] == r["letter"] == 0 and r["before"] == "08:01:00 first"
    assert r["stopped"] == 2 and r["value"] == "08:01:00 first\n@2030-01-01T08:02:05.400+08:00 M1 rudder"
    assert r["marks"] == [[DAY + "08:03:35", "08:03:35 M1 rudder", "M1 rudder"]] and r["changes"] == 1
    assert r["said"] == ["playstatus", "markWritten", "the clock"]
    # Pressing the button a second time must not make the note's own field the place to go back to.
    assert r["after"] == [True, "edcompose", ""]


def test_a_mark_may_have_no_words_and_escape_drops_it():
    r = case("leave")
    assert r["empty"] == "08:01:00 first\n@2030-01-01T08:00:00.000+08:00 M1" and r["button"] == "mark"
    assert r["stopped"] == 2 and r["same"] is True and r["after"] == [True, "mark", ""] and r["changes"] == 1


def test_notes_of_a_case_file_keep_the_day_the_zone_and_the_correction_they_were_saved_with():
    r = case("from")
    assert r["here"] == "2030-01-01T08:03:00.000+08:00 a" and r["corrected"] == "@2030-01-01T08:03:00.000+08:00 a"
    assert r["zone"] == "2030-01-01T00:03:00.000+00:00 a" and r["otherDay"] == "2030-01-04T23:55:00.000+08:00 a"
    assert r["none"] == "" and r["settled"] == "2030-01-01T08:03:00.000+08:00 here"
