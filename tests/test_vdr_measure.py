"""Distances, bearings and the two clicks of the ruler; the cases are in measure_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("measure_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_distance_and_true_bearing_on_the_ellipsoid():
    r = case("between")
    # One minute of latitude and of longitude at 20° on WGS84.
    assert r["northMinute"] == [1845.1, 0] and r["eastMinute"] == [1744.1, 90]
    assert r["south"] == [1845.1, 180] and r["none"] == [0, 0]
    # On the equator a degree of longitude is longer than a degree of latitude.
    assert r["northWest"] == [1569.0, 314.8]
    assert r["acrossDateLine"] == [1116.0, 90]


def test_angle_on_a_picture_is_clockwise_from_its_top():
    assert case("picture") == [[10, 0], [10, 90], [10, 180], [10, 270], [5, 36.9]]


def test_lengths_as_written_and_as_typed():
    r = case("words")
    assert (r["short"], r["long"], r["far"]) == ("0.19 NM · 356 m", "1.50 NM · 2,778 m", "12.7 NM · 23.5 km")
    assert (r["full"], r["low"]) == ("000.0°", "004.3°")
    assert r["typed"] == [3, 0.5, 0.25, None, None, None, None, None]


def test_two_clicks_make_a_line_and_the_next_starts_another():
    assert case("clicks") == [[[0, 0], [0, 0], False], [[0, 0], [1, 1], False], [[0, 0], [2, 2], True], [[7, 7], [7, 7], False], None]


def test_without_a_scale_it_asks_for_a_known_distance_first():
    assert case("asks") == {"first": "measure.startKnown", "length": "measure.noScale", "then": "measure.start"}


def test_a_length_typed_for_a_double_click_sets_no_scale():
    r = case("doubled")
    assert r["none"] == ["", "000.0°"] and r["before"] == ["", "090.0°"]
    assert r["set"] == ["3.00", "5,556 m · 090.0°"]
