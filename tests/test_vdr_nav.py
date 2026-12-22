"""One device per navigation value (src/vdr.js) on synthetic sentences; the cases are in nav_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("nav_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_each_value_comes_from_the_kind_of_device_that_measures_it():
    r = case("kinds")
    assert r["sog"] == [[0.5, 4]] and r["cog"] == [[0.5, 40]]    # satellite receiver, not the speed log
    assert r["hdg"] == [[0.7, 90]] and r["stw"] == [[0.5, 7]]    # gyro, not log or autopilot; water speed from the log
    assert r["second"] == {"utc": 10, "hdg": 90, "cog": 40, "sog": 4, "stw": 7}
    assert (r["tag"], r["near"]) == ("HEHDT", "GPVTG")
    # The headings that are not used stay visible, each under its own device.
    assert r["others"] == ["c1 AG HDT T 91.5", "c2 VD THS T 92.5"] and r["count"] == 40


def test_another_device_takes_over_only_after_six_silent_seconds():
    r = case("fallback")
    assert r["runs"] == [[0, 90], [25.5, 95], [40, 90]]
    assert r["at"] == [90, 90, None, 95, 95, 90]


def test_two_receivers_do_not_alternate():
    r = case("receivers")
    assert r["letters"] == {"ports": ["c2"], "n": 10, "lat": [600.1], "sog": [[0.1, 1]]}
    assert r["swapped"] == {"ports": ["c2"], "n": 10, "lat": [600.5], "sog": [[0.6, 5]]}
    assert r["numbers"] == {"ports": [9], "n": 10, "lat": [600.5], "sog": [[0.6, 5]]}


def test_positions_of_the_other_devices_are_compared_with_the_one_in_use():
    r = case("positions")
    assert r["found"] == [{"port": "c2", "tag": "GPGGA", "main": {"port": "c1", "tag": "GPGGA"}, "n": 59, "median": 18.52, "high": 18.52, "max": 92.6, "at": 30500}]
    assert 3.6 < r["dateline"] < 3.7  # 0.002' of longitude at 10 degrees north, not once around the world
    assert r["one"] == []


def test_one_device_keeps_all_its_sentences():
    assert case("single") == {"sog": 20, "hdg": 20, "fixes": 10, "others": 0}


def test_a_device_with_long_pauses_goes_after_a_steady_one():
    assert case("slow") == {"sog": [[0.5, 4.3]], "port": "c1", "fixes": 12}


def test_values_stay_in_time_order_when_the_records_are_not():
    assert case("unsorted") == {"runs": [[-5, 89], [0, 90]], "rising": True, "others": 10}
