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


def test_the_closest_moment_of_a_whole_period():
    r = case("closest")
    # Closing at 20 kn from 2 NM: abeam to starboard after 6 minutes, between two reports.
    assert abs(r["meet"]["t"] - 360000) < 2 and (r["meet"]["range"], r["meet"]["bearing"], r["meet"]["row"]) == (0.4, 90, 353000)
    # Heard every two minutes only: the nearest report, at 6:03, with the distance at that moment.
    assert r["seldom"]["t"] == 363000 and abs(r["seldom"]["range"] - 0.4003) < 0.0011
    assert r["early"]["t"] == 240000 and r["early"]["range"] > 0.7
    assert r["late"]["t"] == 480000 and 90 < r["late"]["bearing"] < 180
    assert r["wrong"] == r["meet"], "a position that jumps away and back is not a close pass"
    assert r["berthed"] is None and (r["leaving"]["t"], r["leaving"]["range"]) == (199000, 0.05)
    assert r["unknown"]["range"] == 0.05, "an unknown speed is not taken for a stopped ship"
    assert r["nothing"] == [None, None, None]
    assert (r["line"]["range"], r["line"]["bearing"]) == (1.2, 90)


def test_the_hulls_decide_where_sizes_are_known():
    r = case("hulls")
    # Antennas 185.2 m apart abeam at 5:00; the other bow reaches 100 m, the own side 15 m. The own bow is there before the antenna.
    assert abs(r["bow"]["hull"] - 70.2) < 0.3 and 270000 < r["bow"]["t"] < 304000
    # Stern on, 50 m from its antenna.
    assert abs(r["away"]["hull"] - 120.2) < 0.3
    for name in ("noHeading", "noSize", "noOwn", "silent"):
        assert r[name]["hull"] is None and abs(r[name]["t"] - 300000) < 2 and r[name]["metres"] == 185, name
    assert r["far"]["hull"] is None, "only vessels that came within a mile"
    assert r["through"]["hull"] == 0 and r["through"]["t"] < 290000
    assert abs(r["course"]["hull"] - 70.2) < 0.3
    # A vessel without a hull distance is placed by the distance between the antennas.
    assert r["order"] == "4213"


def test_without_a_heading_at_the_closest_moment_the_hull_distance_is_not_known():
    r = case("headings")
    assert r["known"][2] is not None and abs(r["known"][0] - 300) <= 25
    # Both ships known to the second, but not which way they pointed: the closest moment stays right and has no hull distance.
    for name in ("before", "after", "theirs"):
        assert r[name] == [300, 185, None], name
    assert r["far"] == r["known"], "a heading missing far away does not matter"


def test_wrong_own_positions_make_no_collision():
    r = case("ownWrong")
    assert (r["right"]["offered"], r["right"]["label"]) == (1, "candidate 1497") and r["right"]["model"].startswith("148")
    # List, model and table alike, for one wrong position and for two in a row.
    for name in ("one", "two"):
        assert r[name] == r["right"], name
    assert (r["few"]["label"], r["few"]["model"], r["few"]["table"]) == (r["right"]["label"], r["right"]["model"], r["right"]["table"])
    # The targets now, and those of the whole period, use the same positions.
    targets = CASES.parent.parent.joinpath("scripts/vdr_review/src/view_targets.js").read_text(encoding="utf-8")
    assert "point = ownSound()[lastT(ownSound(), ms)]" in targets and "V.closest(ownSound().map(" in targets and "V.nearestPass(nearest, track, " in targets


def test_a_distance_that_is_not_known_is_not_called_far():
    r = case("labels")
    assert r["near"] == [1, "candidate 200"] and r["far"] == [0, "candidateFar 8984"]
    # Not offered unasked, and a dash instead of a distance when she is chosen.
    for name in ("noOwn", "apart"):
        assert r[name] == [0, "candidateUnknown 0"], name
    assert r["none"] == [0, "candidateNone 0"]


def test_a_position_of_the_own_ship_alone_counts_at_its_own_time():
    r = case("ownSeldom")
    for name in ("seldom", "once"):
        assert (r[name]["offered"], r[name]["label"]) == (1, "candidate 200") and r[name]["table"][:2] == [270 if name == "seldom" else 300, 200], name
        assert abs(r[name]["table"][2] - int(r[name]["model"].split()[0])) <= 1, name
    assert r["lost"] is None, "two that contradict each other are both unknown"


def test_a_wrong_position_of_a_ship_seldom_heard_is_left_out_and_no_true_one():
    r = case("strays")
    assert r["moored"] == [0, 1] and r["small"] == [0, 1]
    assert r["noSpeed"] == 0, "without a reported speed nothing says that it is wrong"
    assert r["reports"] and r["lost"] == 0
    assert r["passed"][1] == 1300, "not the 0 m of the wrong position"


def test_two_ships_with_one_number_are_measured_apart():
    r = case("sameNumber")
    assert r["near"]["label"] == "candidate 150" and r["both"] == r["near"]
    assert (r["run"], r["some"]) == (0, 0)


def test_every_report_of_a_file_from_ashore_counts_and_a_wrong_position_makes_no_close_pass():
    r = case("ashore")
    # The nearer of two ships with one number, and a craft faster than 60 knots.
    assert r["both"] == [0, [300, 150]] and r["fast"] == [0, [300, 898]]
    # A wrong position is kept too, but is no distance of the period and no row of the table; the VDR's own reports are shown as received.
    assert r["wrong"] == [0, [600, 1500]] and r["now"] == [[6], [3485], [3435]]


def test_the_hull_distance_is_not_given_where_it_could_have_been_less():
    r = case("blind")
    assert r["swing"][2] < r["known"][2] - 50, "the bow towards the other ship"
    assert r["missing"] == [300, 299, None] and r["before"] == r["known"]


def test_a_silent_ship_lay_still_only_when_she_reported_no_speed():
    r = case("silent")
    assert r["place"] == [True, True, True, False, False]
    assert abs(r["course"]["table"][2] - int(r["course"]["model"].split()[0])) <= 1


def test_vessels_are_listed_by_their_true_distance():
    r = case("vessels")
    # A ship at anchor reports every three minutes: it is there from the first second to the last, also between its reports.
    assert r["known"] == 3601 and r["passing"] == 100
    assert r["berth"] == 40, "a ship on the next berth is listed while both lie still"
    assert abs(r["wrong"] - 4000) < 10 and (r["dropped"], r["same"]) == (1, True), "one wrong position is no close pass"
    assert r["few"] == [0, 1, 2] and r["limited"] == [True] * 5
    # Headings on both sides of north have their middle there.
    assert r["headings"] == [0, 350, 90, 180, None, None]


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


def test_a_hull_needs_the_place_of_the_antenna_and_a_direction():
    r = case("sizes")
    # AIS: a length and a width with A = C = 0 mean that the antenna's place is not known (ITU-R M.1371).
    assert r["sizes"] == [True, True, False, False, False, False]
    # A course below half a knot is that of the position errors.
    assert r["pointing"] == [80, 90, 80, None, 90, None]
    assert r["craft"] == {"own": False} and r["other"] == ["A", "B", "C", "D", "own"]
    # The map keeps a voyage over 180° in one piece.
    assert r["lon"] == [-180.1, 180.05, 10, -90, 120.5]
