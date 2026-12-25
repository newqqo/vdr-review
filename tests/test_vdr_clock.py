"""The clock of the recording, its correction and the field to go to a time (src/view_clock.js); the cases are in clock_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("clock_cases.cjs")
DAY = "2030-01-01 "
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_a_time_without_its_date_goes_to_the_only_day_it_fits():
    r = case("read")
    assert r["one"] == "2030-01-01 08:30:00" and r["wide"] == [r["one"]] * 2
    assert r["night"] == ["2030-01-01 20:00:00", "2030-01-02 03:00:00", "2030-01-01 17:30:00"]
    # Over three days noon happens once, on the day between; 20:00 and 03:00 happen twice.
    assert r["long"] == ["2030-01-02 12:00:00", None, None, "2030-01-02 03:00:00"] and r["west"] == "2030-01-02 12:00:00"


def test_a_time_alone_outside_the_period_goes_to_the_nearest_day():
    assert case("read")["near"] == ["2030-01-02 00:12:00", "2030-01-02 00:00:00", "2030-01-01 09:30:00", "2030-01-01 07:30:00", None, None]


def test_going_to_a_time_moves_to_its_place_or_says_why_not():
    r = case("go")
    outside, none = "gotoOutside 2030-01-01 08:00:00 2030-01-01 08:09:59", "gotoDate "
    assert r["before"] == [[60, "arrived", ""], [90, "arrived", ""], [80, "arrived", ""], [5.5, "arrived", ""], [600, "arrived", ""], outside, outside, none, none]
    # The clock is 62.5 s ahead of the names of the files: a time is that much earlier in the recording, a length from its start is not.
    outside = "gotoOutside 2030-01-01 08:01:02 2030-01-01 08:11:02"
    assert r["after"] == [outside, [27.5, "arrived", ""], [80, "arrived", ""], [5.5, "arrived", ""], [537.5, "arrived", ""], [597.5, "arrived", ""], outside, none, none]


def test_a_correction_is_read_as_people_type_it_and_never_lost_by_a_slip():
    # What is no number, or more than an hour, is refused before anything is told of it.
    assert case("typed") == [60, 62.5, 62.5, -1.5, -0.25, 0.5, 0] + [["offsetInvalid", 0, 0]] * 3 + [7]


def test_a_correction_needs_its_reason_and_tells_the_page_how_far_it_moved():
    r = case("apply")
    assert r["none"] == [0, "", "5", " ", False, "offsetBasisRequired"]
    # The page writes down its notes before the clock moves; only then is it told, with the difference from the correction before.
    assert r["hand"] == [5, "heard twice", 5, "heard twice", True, "before", [5, False]]
    assert r["more"] == [7.5, "again", 7.5, "again", True, "before", [2.5, False]]
    assert r["file"] == [-2, "from a file", -2, "from a file", True, [-9.5, True]]
    assert r["broken"] == [0, "", "", "", True, [2, True]] and r["cleared"] == [0, "", "", "", True, "before", [-3, False]]


def test_the_correction_is_shown_as_it_was_typed():
    said = case("labels")
    assert [text for text, _ in said] == ["0.0", "+2.0", "-12.25", "+0.04", "+37.125"]
    assert [tip for _, tip in said] == ["offsetUncorrected", "offsetBasis x − 2.0", "offsetBasis x + 12.25", "offsetBasis x − 0.04", "offsetBasis x − 37.125"]


def test_the_export_range_keeps_its_place_when_the_clock_is_corrected():
    assert case("fields") == [[DAY + "08:06:00", DAY + "08:08:00"]] * 2 + [[DAY + "08:04:30", ""], ["not a time", DAY + "08:07:02"]]


def test_places_in_the_recording_and_times_are_converted_both_ways():
    r = case("times")
    assert (r["now"], r["back"], r["period"]) == (89.5, 33.5, [DAY + "08:00:00", DAY + "08:10:00"])
    # The panel shows the time by the names of the files and the corrected one, only while it is open.
    assert (r["closed"], r["open"], r["expanded"]) == (None, ["2030-01-01T00:01:30.250Z", "2030-01-01T00:01:29.500Z"], "true")


def test_the_first_click_into_the_field_takes_the_earlier_time_as_a_whole():
    assert case("enter") == [1, 1, 1]


def test_the_panel_opened_with_the_keyboard_takes_the_focus():
    assert case("opened") == {"keyed": [[False, "focus tcofs"], [True]], "clicked": [[False], [True]]}


def test_the_field_asks_for_the_time_alone_within_one_day():
    # A period that ends at midnight is within the day; one second later it is not.
    assert case("hint") == ["ui.timeOnly", "ui.timeOnly", "ui.dateTime"]
