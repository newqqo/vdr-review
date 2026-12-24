"""The strip of lines and the waveforms (src/waves.js); the cases are in waves_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("waves_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_page_follows_the_playhead_and_frames_the_selected_line():
    r = case("pages")
    # It is turned at its end, with a fifth of the new one before the playhead, and after a jump back.
    assert r["begins"] == r["stays"] == [0, 60, "60"] and r["turns"] == [47.9, 107.9, "60"] and r["back"] == [8, 68, "60"]
    # A line selected fills the page until the sound has gone past it; then the length chosen before counts again.
    assert r["line"] == r["heard"] == r["again"] == [98, 106, "line"] and r["goesOn"] == [94, 154, "60"]
    assert r["shorter"] == [100, 130, "30"] and r["end"] == [570, 600, "30"]


def test_a_click_on_the_strip_goes_to_the_line_under_it_and_elsewhere_to_that_time():
    assert case("strip") == [["line", 1], ["line", 2], ["line", 3], ["at", 11]]


def test_a_click_on_a_waveform_hears_that_channel_from_there_and_its_name_only_changes_the_channel():
    r = case("hear")
    assert r["before"] == [18, 78, "60"]
    assert r["wave"] == [[["hear", "A2", 48]], [18, 78, "60"]] and r["name"] == [[["hear", "A1", None]], [18, 78, "60"]]


def test_a_mark_moves_as_far_as_the_mouse_and_only_when_it_is_dragged():
    r = case("drag")
    # A press beside a mark is a click, also with a hand that moves a pixel or two: it goes there and changes nothing.
    assert r["still"] == r["trembling"] == [["hear", "A1", 100.07]]
    # Dragged 15 pixels, a fifth of a second, wherever beside the mark the button was pressed; to the edge of the page at most.
    assert r["start"] == [["take"], ["start", 100.2], ["leave"]] and r["end"] == [["take"], ["end", 103.8], ["leave"]]
    assert r["beyond"] == [["take"], ["start", 98], ["leave"]]
    # Away from the marks, and with the other button, nothing is dragged.
    assert r["beside"] == [["hear", "A1", 100.53]] and r["right"] == []
    # Of the two marks of a short line the nearer one, so that its end can be reached too.
    assert r["page"] == [188, 248, "60"]
    assert r["shortEnd"] == [["take"], ["end", 203.1], ["leave"]] and r["shortStart"] == [["take"], ["start", 199], ["leave"]]


def test_the_strip_is_marked_at_round_times_of_the_clock():
    assert case("marks") == [["59:50", 35], ["00:00", 235], ["00:10", 435], ["00:20", 635], ["00:30", 835], ["00:40", 1035]]
