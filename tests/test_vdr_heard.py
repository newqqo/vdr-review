"""Where the speech just heard starts and ends, how lines share it, and which mark a line shows; cases in heard_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("heard_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_sound_is_parted_at_pauses_and_unread_parts_and_clicks_are_left_out():
    r = case("phrases")
    assert r["all"] == [[1, 3], [3.3, 4], [8, 10]]
    assert r["unread"] == [[8, 9], [9.2, 10]]
    assert r["clipped"] == [[1.5, 3], [3.3, 3.6]]
    assert r["none"] == [[], [], []]
    assert r["without"] == [[1, 2], [4.5, 5.8]]


def test_only_speech_heard_since_the_last_jump_and_not_long_over_counts():
    r = case("heard")
    assert r["stopped"] == r["later"] == [[10, 12], [13, 14]]
    assert r["forgotten"] == [] and r["before"] == []
    assert r["jumped"] == [[13, 14]]
    assert r["playing"] == [[10, 12], [13, 14], [20, 30]] and r["paused"] == [[10, 12], [13, 14], [20, 25]]
    # What was said before a long silence was passed over.
    assert r["quiet"] == [[20, 21], [23, 24]]
    assert r["justBegun"] == [] and r["long"] == [[21, 30]]


def test_lines_share_a_stretch_by_turns_or_by_the_length_of_their_text():
    r = case("share")
    assert r["one"] == [[13.4, 15.15]]
    assert r["two"] == [[9.9, 12.15], [13.4, 15.15]]
    assert r["three"] == [[9.9, 11.15], [11.2, 12.15], [13.4, 15.15]]
    # More lines than pauses: no two lines have the same time, and they meet where nothing parts them.
    assert r["four"][:2] == [[9.9, 11.15], [11.2, 12.15]] and r["four"][2][0] == 13.4 and r["four"][3][1] == 15.15
    assert r["four"][2][1] == r["four"][3][0] == 14.25
    assert r["even"] == [[19.9, 22], [22, 24.15]] and r["answer"] == [[19.9, 23.75], [23.75, 24.15]]
    assert r["pause"] == [[0, 1.02], [1.02, 6.15]] and r["clear"] == [[9.9, 12.15], [13.4, 14.65]]
    # Three letters of a Latin script are about one syllable; marks are not spoken.
    assert r["spoken"] == [2.667, 3.333, 3, 4, 2, 1, 1, 1]
    assert r["close"] == [[0.9, 2.08], [2.08, 3.15]]
    assert r["empty"] == [[], []] and r["start"] == [[0, 1.15]]


def test_only_imported_and_unclear_lines_carry_a_mark():
    assert case("marks") == {
        "typed": ["", False], "imported": ["new", True], "source": ["new", True], "confirmed": ["", False],
        "unclear": ["unclear", False], "older": ["unclear", False], "timing": ["", True], "readback": ["", True],
    }
