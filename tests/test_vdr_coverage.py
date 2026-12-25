"""What was recorded when (src/view_coverage.js) on synthetic reports; the cases are in coverage_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("coverage_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_a_gap_is_a_silence_longer_than_usual_for_the_source():
    r = case("silences")
    assert r["steady"] == [] and r["short"] == [] and r["edges"] == []
    assert r["hole"] == r["unsorted"] == [[99, 160]]
    assert r["slow"] == [[380, 480]]
    assert r["late"] == [[0, 60]] and r["early"] == [[539, 600]]
    assert r["outside"] == [[0, 30]]
    assert r["one"] == [[0, 300], [300, 600]]
    assert r["none"] == [[0, 600]], "a source that sent something only outside the window is silent all through it"
    assert r["before"] == [[0, 600]] and r["between"] == [[0, 60]] and r["rare"] == r["rarer"] == []
    assert r["empty"] is None, "a source that sent nothing at all has no row"


def test_only_a_row_without_a_gap_says_100_percent():
    assert case("share") == ["100%", "90.0%", "99.9%", "0.0%", "100%"]


def test_rows_for_what_the_recording_has():
    r = case("instruments")
    rows = dict(r["rows"])
    assert list(rows) == ["position", "sog", "heading", "rudder", "rpm", "ais"]
    assert rows["position"] == rows["sog"] == [[29, 60]]
    assert rows["heading"] == rows["rudder"] == []
    assert rows["rpm"] == [[49, 120]]
    # AIS: other ships and shore stations together.
    assert rows["ais"] == [[24, 120]]
    assert dict(r["none"]) == dict.fromkeys(["position", "sog", "heading"], [[0, 100]]), "silent for the whole window"
    assert dict(r["own"]) == {"position": [], "ais": []}, "the position from the ship's own AIS reports when no GPS sentence is there"


def test_sentences_of_one_moment_are_one_report():
    r = case("silences")
    assert r["pairs"] == [] and r["pairsHole"] == [[180.12, 480]]


def test_a_correction_moves_the_instruments_along_the_bar_and_keeps_their_times():
    heading, picture = "00:19:59 00:21:40 101 s", "00:23:19 00:25:00 101 s"
    # Reports 0.97 s into a second: the gap is named after that second, not the next.
    assert case("corrected") == [[[at, heading], [at + 200, picture]] for at in (199, 139, 259)] + [[[199.97, heading], [399.97, picture]]]


def test_a_tool_that_is_folded_up_looks_through_no_reports():
    # Seconds from the start of the window to the gap, and how often the reports were looked at: folded up, after a correction of the
    # clock, opened, corrected, corrected while folded up, opened again.
    assert case("folded") == [[-1, 0], [-1, 0], [139, 1], [79, 1], [79, 1], [139, 1]]
