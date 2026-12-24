"""The seek bar and the overview under it (src/view_seek.js); the cases are in seek_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("seek_cases.cjs")
SRC = Path(__file__).resolve().parents[1] / "scripts/vdr_review/src"
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_ticks_follow_the_local_clock_and_stay_readable():
    r = case("ticks")
    # A 6-hour recording starting 08:07 local gets half-hour ticks on the clock: 08:30, 09:00, ...
    assert r["six"] == {"step": 1800, "first": 23 * 60, "count": 12, "label": "08:30"}
    assert r["short"] == {"step": 300, "first": 0, "label": "00:00"} and r["narrow"] == 900
    assert r["long"] == [[3, 74, ["21:00", "00:00", "03:00", "06:00"]], [12, 84, ["12-31", "12:00", "01-01", "12:00"]],
                         [48, 78, ["12-31", "01-02", "01-04", "01-06"]], [528, 71, ["01-20", "02-11", "03-05", "03-27"]]]


def test_the_end_stops_the_playing_only_where_the_bar_is_let_go():
    assert case("drag") == {"back": [300, True], "end": [600, False], "inside": [300, True], "paused": [300, False], "later": [50, False]}


def test_the_bar_moves_with_the_keyboard_by_seconds_and_minutes():
    r = case("keys")
    assert r["step"] == [[99, True], [101, True], [160, True], [40, True], [0, True], [600, True]] and r["max"] == 600
    assert r["other"] == [[100, False], [100, False]]  # Alt+arrow steps back 3 s in the editor


def test_the_overview_is_drawn_again_for_every_change_of_the_picture_and_for_nothing_else():
    r = case("repaint")
    assert r["still"] == 1  # a changed text and more sound to come leave it alone
    assert r["each"] == [[1, True]] * 15


def test_a_click_goes_to_the_nearest_mark_and_elsewhere_to_that_time():
    r = case("clicks")
    # On or beside a mark: the event nearest to the pointer. Elsewhere, and past the end of the recording: that time.
    assert r["clicks"] == [34.7, 35, 35, 45.05, 45.05, 10, 44, 20, 120]
    assert r["names"] == ["event 0", "event 4"]


def test_marks_are_named_and_lead_to_the_very_moment():
    both, digital, event, late, none = case("marks")
    assert both == [["00:01:40  input 0", "00:01:40  event 0"], 100000]
    assert digital == [["00:05:00  input 1"], 300077] and event == [["00:08:20  event 1"], 500000]
    # 9 minutes 59.97 seconds is within the 59th second, as in the lists; so is a place on the bar without a mark.
    assert late == [["00:09:59  event 2"], 599514]
    assert none == [["00:11:39 · ui.seekOverview"], "at 699.514"]


def test_events_and_changes_of_the_steering_differ_in_shape_and_colour():
    # #74, #166: the legend beside the bar names both.
    source, events, html = ((SRC / name).read_text(encoding="utf-8") for name in ("view_seek.js", "view_events.js", "app.html"))
    assert "S.eventMarkGroups = eventRows.map(e => seqGroup(e) === 'conn' ? 'conn' : 'alert')" in events
    assert "S.eventMarkText = (i) => markText(eventRows[i])" in events
    assert "groups[k] === 'conn'" in source and "'#7048e8'" in source and "'#c92a2a'" in source
    assert "data-i18n=\"ui.legendEvent\"" in html and "data-i18n=\"ui.legendConning\"" in html
