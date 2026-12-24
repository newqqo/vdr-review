"""Times and dates as they are typed, the time of a picture, and the focus after a redraw; the cases are in times_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("times_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_notes_take_the_dates_people_type_and_name_the_lines_they_cannot_read():
    r = case("notes")
    for line in ("08:40 x", "2030/01/02 08:40:00 x", "2030/1/2 08:40 x", "2030-1-2 08:40 x", "@2030/01/02 08:40 x"):
        assert r[line][:2] == [[["2030-01-02 08:40:00", "x"]], []], line
        assert r[line][2] == ("@" if line[0] == "@" else "") + "2030-01-02T08:40:00.000+08:00 x"
    # The colon of a Chinese or Japanese keyboard.
    assert r["08：40：05 x"][:2] == [[["2030-01-02 08:40:05", "x"]], []]
    # Meant as a time but not readable: the line is named and stays as it is.
    for line in ("2030/1/3 08:4 x", "08：4 x"):
        assert r[line] == [[], [1], line]
    assert r["only words"] == [[], [], "only words"]
    # A span of time is listed at its start; only a full stamp is followed by a time zone.
    for line, label in (("08:40-08:55 x", "–08:55 x"), ("08:40–08:55", "–08:55"), ("2030-01-02 08:40 ~ 08:55:30 x", "–08:55:30 x"),
                        ("2030-01-02T08:40:00.000+08:00 –08:55 x", "–08:55 x"), ("2030-01-01T19:40:00.000-05:00 x", "x"),
                        # To the second and then not, and over before it begins: a zone, also after a date and a space.
                        ("2030-01-01 19:40:00-05:00 x", "x"), ("2030-01-02 08:40:00-08:55 x", "–08:55 x")):
        assert r[line][:2] == [[["2030-01-02 08:40:00", label]], []], line


def test_both_ends_of_a_span_move_with_the_corrected_clock():
    assert case("spans") == [
        ["23:56:30", "–23:59:30 x", "@2030-01-01T23:55:00.000+08:00 –23:58 x"], ["23:56:10", "–23:59 x", "@2030-01-01T23:55:10.000+08:00 –23:58 x"],
        ["23:57:00", "–00:01 x", "@2030-01-01T23:55:00.000+08:00 –23:59 x"], ["23:59:00", "–00:00 x", "@2030-01-02T00:01:00.000+08:00 –00:02 x"],
        ["23:55:00", "–23:58 x", "2030-01-01T23:55:00.000+08:00 –23:58 x"]]


def test_a_note_without_its_date_from_another_period_is_on_the_nearest_day():
    r = case("nearest")
    assert [row[0] for row in r] == ["2030-01-02 09:32:00", "2030-01-02 07:10:00", "2030-01-01 21:00:00", "2030-01-02 19:00:00", "2030-01-01 23:00:00", "2030-01-02 01:00:00"]
    assert [row[1] for row in r] == [0] * 6      # typed in this period they stay unread, and the line is named


def test_a_time_without_its_date_goes_to_the_only_day_it_fits():
    r = case("jump")
    assert r["one"] == "2030-01-01 08:30:00"
    assert r["night"][:2] == ["2030-01-01 20:00:00", "2030-01-02 03:00:00"]
    # Over three dates: the day in the middle counts too, and where two fit the date is asked for.
    assert r["long"] == ["2030-01-02 12:00:00", None, None, "2030-01-02 03:00:00"]
    assert r["west"] == "2030-01-02 12:00:00"


def test_four_or_six_digits_are_a_time_of_day():
    assert case("digits") == ["11:59", "11:59:30", "11:59", "00:10", "123", "12345", "2030-01-01 1159", "+90", ""]


def test_an_empty_time_zone_is_not_utc():
    # Zones go by quarters of an hour: 5.5 is +5:30, and 5.30 is a slip of the pen.
    assert case("zone") == [8, -3.5, 0, None, None, None, None, None, 5.5, 5.75, None, None]


def test_a_picture_with_a_wrong_clock_has_the_time_of_its_receipt():
    r = case("pictures")
    assert r["right"] == [-1500, False, "jrc"]
    # What the picture's own clock said is kept, to be shown beside it.
    assert r["slow"] == [0, True, "jrc", -600000] and r["local"] == [0, True, "jrc", 28800000]
    assert r["none"] == [0, True, "jrc"]
    assert r["other"] == [-600000, False, "dm100"]


def test_the_correction_is_shown_as_it_was_typed():
    said = case("correction")
    assert [x.strip() for x in said[1::2]] == ["+2.0", "-12.25", "+0.04", "+37.125"]
    assert said[2::2] == ["−2.0", "+12.25", "−0.04", "−37.125"]


def test_the_focus_stays_where_the_keyboard_put_it():
    assert case("focus") == {"same": "b", "clicked": None, "off": "b", "gone": "a"}


def test_a_furuno_radar_with_a_wrong_clock_is_shown_at_the_time_of_receipt():
    r = case("radarClock")
    assert r["right"] == [-2, False, None, False] and r["minute"] == [60, False, None, False]
    assert (r["more"], r["slow"], r["local"]) == ([0, True, 70, False], [0, True, -300, False], [0, True, 28800, False])
    # Received outside its block: the time field is not understood.
    assert r["received"] == r["both"] == "core.furuno.radarTime"


def test_after_a_jump_back_the_later_picture_does_not_stay_on_show():
    assert case("jumpBack") == {"next": 6, "few": 1, "back": None, "first": None, "far": None}


def test_a_time_alone_outside_the_period_goes_to_the_nearest_day():
    assert case("jump")["near"] == ["2030-01-02 00:12:00", "2030-01-02 00:00:00", "2030-01-01 09:30:00", "2030-01-01 07:30:00", None, None]


def test_lengths_are_rounded_before_they_are_split():
    r = case("lengths")
    assert r["lasted"] == ["0.250 s", "59.9 s", "1 min 0.0 s", "2 min 0.0 s", "4 min 0.0 s", "60 min 0.0 s", "3 d 30.0 s"]
    assert r["off"] == ["−0.50 s", "+1 min 15.0 s", "−1 d 1 min 0.2 s"]


def test_a_correction_is_read_as_people_type_it_and_never_lost_by_a_slip():
    assert case("typed") == [60, 62.5, 62.5, -1.5, -0.25, 0.5, 0, "offsetInvalid", "offsetInvalid", "offsetInvalid", 7]


def test_the_export_range_keeps_its_place_when_the_clock_is_corrected():
    day = "2030-01-01 "
    assert case("exportFields") == [[day + "08:06:00", day + "08:08:00"]] * 2 + [[day + "08:04:30", ""], ["not a time", day + "08:07:02"]]


def test_marks_on_the_overview_bar_are_named_and_lead_to_the_very_moment():
    both, digital, event, late, none = case("marks")
    assert both == [["00:01:40  input 0", "00:01:40  event 0"], 100000]
    assert digital == [["00:05:00  input 1"], 300077] and event == [["00:08:20  event 1"], 500000]
    # 9 minutes 59.97 seconds is within the 59th second, as in the lists; so is a place on the bar without a mark.
    assert late == [["00:09:59  event 2"], 599514]
    assert none == [["00:11:39 · ui.seekOverview"], "at 699.514"]
