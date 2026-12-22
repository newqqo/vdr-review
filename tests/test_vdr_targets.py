"""Range, bearing, CPA and TCPA of AIS targets, their order and their own statements; the cases are in targets_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("targets_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_closest_approach_of_known_situations():
    r = case("approach")
    assert r["headOn"] == {"range": 6, "bearing": 0, "cpa": 0, "tcpa": 18}
    assert r["crossing"] == {"range": 4.243, "bearing": 45, "cpa": 0, "tcpa": 18}
    # Already past: a negative time and the distance it had.
    assert (r["passed"]["cpa"], r["passed"]["tcpa"]) == (0.5, -12)
    # Same speed and course: the range stays, so there is no time of closest approach.
    assert r["together"] == {"range": 1, "bearing": 270, "cpa": 1, "tcpa": None}
    # Range and bearing need only positions; a missing speed or course leaves CPA unknown.
    for name in ("silent", "noCourse"):
        assert r[name] == {"range": 1, "bearing": 90, "cpa": None, "tcpa": None}
    assert (r["dateLine"]["range"], r["dateLine"]["bearing"]) == (0.6, 90)


def test_positions_move_ahead_at_the_reported_speed_and_course():
    r = case("ahead")
    assert (r["north"]["lat"], r["north"]["lon"]) == (60, 10.033333)   # 1 mile east at 60 degrees north
    assert r["over"]["lon"] == -179.984333 and r["unknown"]["lat"] == 1 and r["unknown"]["lon"] == 2


def test_order_puts_unknown_values_last_and_limits_ignore_past_approaches():
    r = case("order")
    assert (r["range"], r["far"]) == ("4231", "1324")
    assert (r["cpa"], r["cpaDown"], r["name"]) == ("4123", "2143", "3142")
    assert r["tcpa"] == "1423"
    assert r["close"] == [True, False, False, False, True, False]


def test_what_a_vessel_says_about_itself_keeps_every_change_of_destination():
    r = case("statements")
    one = r["details"]["200000101"]
    assert (one["imo"], one["type"], one["destinations"]) == (9000001, 71, [[0, "PORT ONE"], [720000, "PORT TWO"]])
    assert r["details"]["200000102"] == {"destinations": []} and r["details"]["200000103"] == {"type": 37}
    # The name and size stay as they were for the hull model.
    assert r["statics"] == {"name": "SYNTHETIC ONE", "callsign": "SYN01", "A": 50, "B": 30, "C": 8, "D": 7, "own": False}
    assert r["at"] == ["", "PORT ONE", "PORT ONE", "PORT TWO"]
    assert r["types"] == ["fishing", "towing", "tug", "cargo", "tanker", "other", None, None, None]
