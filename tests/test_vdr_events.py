"""The search in the Events tab; the cases are in events_cases.cjs."""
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
