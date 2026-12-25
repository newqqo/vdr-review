"""One device per navigation value (src/nmea.js) on synthetic sentences; the cases are in nav_cases.cjs."""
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


def test_speed_through_water_without_a_direction_never_stands_between_reports_that_have_one():
    r = case("signs")
    assert r["turns"] == [[0, 5], [20, -4.2]]     # one log on one input that sends both in turns
    assert r["two"] == [[3, 5], [23, -4.2]]       # two devices: the one with a direction, although it reports every ten seconds only
    assert r["late"] == [[0, 5], [20, 4.2], [30, -4.2]]    # the first with a direction comes later: nothing is known of it before
    # It stops for good: the other one only after two minutes, and the first again as soon as it is back.
    assert r["stops"] == [[0, 5], [20, -4.2], [179, 4.2], [240, -4.2]] and r["at"] == [-4.2, None, 4.2, 4.2, 4.2, -4.2]
    # Nothing with a direction at all: as before, one device, the next one after six silent seconds.
    assert r["only"] == [[0, 5], [20, 4.2]] and r["devices"] == [[0, 5.5], [20, 4.7], [35.5, 4.2]]


def test_a_lost_fix_and_a_position_that_is_no_satellite_fix_are_told():
    r = case("states")
    assert r["changes"] == [
        [0, "fix", "c2", "GP", "RMC", None, "none"],        # the first one is listed when it is no satellite fix
        [1, "fix", "c2", "GP", "RMC", "none", "ok"], [1, "fix", "c3", "GN", "GNS", "ok", "none"],
        [2, "fix", "c2", "GP", "RMC", "ok", "estimated"], [2, "fix", "c3", "GN", "GNS", "none", "estimated"],
        [3, "fix", "c1", "GP", "GGA", "ok", "none"], [3, "fix", "c2", "GP", "RMC", "estimated", "simulator"],
        [4, "fix", "c2", "GP", "RMC", "simulator", "ok"], [4, "fix", "c3", "GN", "GNS", "estimated", "ok"],
        [5, "fix", "c1", "GP", "GGA", "none", "estimated"], [6, "fix", "c1", "GP", "GGA", "estimated", "ok"],
        [7, "fix", "c1", "GP", "GGA", "ok", "manual"], [8, "fix", "c1", "GP", "GGA", "manual", "simulator"],
        [11, "fix", "c1", "GP", "GGA", "simulator", "ok"]]  # qualities 9 and "x" have no meaning and change nothing
    # No position while there is no fix, and none that is no satellite fix while another receiver has one.
    assert r["fixes"] == [[0, None], [1, None], [1.5, None], [2, None], [6, None], [11, None]]
    # One receiver alone: those are used and marked, ordinary ones carry nothing extra.
    assert r["alone"] == [[0, None], [1, None], [2, None], [5, "estimated"], [6, None], [7, "manual"], [8, "simulator"], [11, None]]
    assert r["plain"] == ["t", "lat", "lon", "port", "tag"]


def test_a_satellite_fix_goes_before_a_position_that_is_estimated_typed_in_or_simulated():
    r = case("guessed")
    taken = {"ports": [[0, "c1"], [105.5, "c2"], [200, "c1"]], "sog": [[0.1, 9], [105.6, 10], [200.1, 9]], "marked": 0}
    assert r["two"] == [taken] * 3
    assert r["alone"] == {"ports": [[0, "c1"]], "sog": [[0.1, 9], [100.1, 14], [200.1, 9]], "marked": 100}, "without a gap where it begins to estimate"
    # A receiver heard every ten seconds is waited for: the two do not take turns.
    assert r["seldom"] == {"ports": [[0, "c1"], [110.5, "c2"], [200, "c1"]], "sog": [[0.1, 9], [110.6, 10], [200.1, 9]], "marked": 0}
    assert r["stops"]["ports"] == [[0, "c1"], [105.5, "c2"], [156, "c1"]] and r["stops"]["marked"] == 44
    # Where nobody has a satellite fix, one device stays in use and its positions keep their mark; the last fix of the other one counts for some seconds.
    assert r["passedOn"] == r["alone"] and r["both"] == {"ports": [[0, "c1"]], "sog": [[0.1, 9], [106.1, 14], [200.1, 9]], "marked": 94}


def test_one_satellite_system_with_a_fix_gives_the_position_of_a_gns_sentence():
    # `N` says that one system has no fix, or takes no part. Unknown letters and an empty field say nothing.
    assert case("mixed") == {"AN": ["ok"], "NA": ["ok"], "AAN": ["ok"], "NNR": ["ok"], "EN": ["estimated"], "NM": ["manual"],
                             "NN": [], "N": [], "": [], "A?": []}


def test_a_position_is_no_longer_held_once_its_own_device_reports_no_fix():
    r = case("held")
    assert r["own"] == [[0, 4], [6, 9]]
    assert r["other"] == [[0, None], [5, None]]     # c1 is in use and goes on
    assert r["twice"] == 4 and r["first"] == [[2, None]]


def test_values_stay_in_time_order_when_the_records_are_not():
    assert case("unsorted") == {"runs": [[-5, 89], [0, 90]], "rising": True, "others": 10}


def test_north_sent_as_360_is_north():
    assert case("north") == {"hdg": [[0, 359.9], [1, 0], [2, 0.1]], "cog": [[0, 0]]}
