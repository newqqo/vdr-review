"""The search in the Events tab and messages repeated at a fixed interval; the cases are in events_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("events_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_every_word_must_be_in_the_row_as_shown():
    r = case("search")
    everything = {"rows": [0, 1, 2, 3, 4], "counts": {"conn": 2, "alert": 1, "cue": 1, "text": 1}}
    assert r[""] == r["  "] == everything
    # Case and full-width letters make no difference; words may be in different cells.
    assert r["full ASTERN"] == {"rows": [0, 1, 3], "counts": {"conn": 2, "cue": 1}}
    assert r["order astern"]["rows"] == [0] and r["pilot astern"]["rows"] == [3]
    # What is typed is text, not a pattern.
    assert r["a+b"]["rows"] == [2] and r[".*"]["rows"] == []
    assert r["992000001"]["rows"] == [4] and r["alert"]["rows"] == r["nothing"]["rows"] == []
    # A type that is switched off keeps its count of matches.
    assert r["hidden"] == {"rows": [0, 1], "counts": {"conn": 2, "cue": 1}}


def test_marks_stay_escaped():
    assert case("marks") == ["a &lt;b>", "<mark>Full</mark> astern", "OFF COURSE (<mark>a+b</mark>)", "&lt;<mark>full</mark>>", "none"]


def test_messages_repeated_at_a_fixed_interval_are_one_row():
    """#253: time, text, count, last time and interval of each row."""
    r, alive = case("regular"), "MADE UP ALIVE"
    assert r["steady"] == [[10, alive, 6, 910.4, 180]]
    assert r["three"] == [[10, alive, 1, 10, None], [190.4, alive, 1, 190.4, None], [370, alive, 1, 370, None]]
    assert r["between"] == [[0, alive, 5, 720, 180], [50, alive, 4, 350.4, 100], [800, "MADE UP DOOR", 1, 800, None], [900, alive, 4, 1440.4, 180]]
    assert r["missed"] == [[0, alive, 4, 540.4, 180], [900, alive, 1, 900, None], [1080.4, alive, 1, 1080.4, None]]
    # Not at a fixed interval: each one stays. A steady stretch may begin after a single one.
    assert [x[0] for x in r["uneven"]] == [0, 100, 250, 330, 600] and all(x[2] == 1 for x in r["uneven"])
    assert r["later"] == [[0, alive, 1, 0, None], [500, alive, 4, 770.4, 90]]
    # AIS safety messages are never merged this way.
    assert len(r["ais"]) == 5
