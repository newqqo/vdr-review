"""The sound of a recording in the waveform, the player and the video; the cases are in sound_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("sound_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_waveform_keeps_to_the_sound_and_has_no_hole_between_files():
    r = case("bins")
    # A second of tone every five seconds; a bin is 0.05 s, so an edge may lie one bin off and never more.
    for name, count in (("short", 12), ("long", 60)):
        assert r[name]["unread"] == 0 and len(r[name]["bands"]) == count
        for i, (start, end) in enumerate(r[name]["bands"]):
            assert abs(start - (5 * i + 2)) <= 0.051 and abs(end - (5 * i + 3)) <= 0.051, (name, i, start, end)


def test_playing_on_from_where_a_minute_of_sound_ends_does_not_go_back():
    assert case("border") == [[59.5, 59.5, False], [60, 60, False]]


def test_a_video_of_a_range_with_fractions_and_one_over_a_damaged_file():
    r = case("video")
    # 8,000 samples a second; no piece is shorter than a sample, and ten minutes are ten minutes.
    assert r["minute"] == ["videoReady", 60 * 8000, 1]
    assert r["ten"] == ["videoReady", 600 * 8000, 10]
    assert "videoLimit" in r["longer"][0]
    assert r["part"] == ["videoReady", 598000, 2]
    # The file that cannot be decoded is named, as for the sound files, and no video is made.
    assert "exportReadError f7" in r["damaged"][0] and r["damaged"][1] is None
    # Another export is running.
    assert "exportBusy" in r["busy"][0] and r["busy"][2] == 0
