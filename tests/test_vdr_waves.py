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
