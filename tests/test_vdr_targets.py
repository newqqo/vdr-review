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
    # Hardly moving is as good as stopped, whatever the course; from half a knot on it is needed.
    assert r["anchored"] == [{"range": 2, "bearing": 0, "cpa": 0, "tcpa": 10}, {"range": 2, "bearing": 0, "cpa": None, "tcpa": None}]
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
    # Speed and course are those of the last report by then, also when the ships were closest at a report.
    assert r["turned"] == [2, 90]
    # Heard every two minutes: where the ship was in between is not known, and she may have been closer.
    assert r["gaps"] == [0, 120000, 120000]
    assert r["berthed"] is None and (r["leaving"]["t"], r["leaving"]["range"]) == (199000, 0.05)
    assert r["unknown"]["range"] == 0.05, "an unknown speed is not taken for a stopped ship"
    assert r["nothing"] == [None, None, None]
    assert (r["line"]["range"], r["line"]["bearing"]) == (1.2, 90)


def test_the_closest_moment_says_when_the_ships_were_still_closing_or_already_moving_apart():
    r = case("edge")
    assert r["passed"] == [0, 400] and r["early"] == [1, 240] and r["late"] == [-1, 480]
    # What ends or begins may be the reports of the other vessel or the own position, not only the period.
    assert r["lost"] == [1, 303] and r["found"] == [-1, 503] and r["ownLost"] == [1, 300]
    assert r["slow"] == [[0, 1200], [1, 1200]], "less than half a knot is no closing"
    # Known for six seconds only; between reports two minutes apart, whose distance in time is told; one report.
    assert [r[k][0] for k in ("short", "seldom", "alone")] == [0, 0, 0]
    assert r["berth"] == [0, 300]
    assert r["ways"] == [0, 303] and r["one"] == [1, 303]


def test_the_hulls_decide_where_sizes_are_known():
    r = case("hulls")
    # Antennas 0.1 NM apart abeam at 5:00, 185.5 m to the hull model; the other bow reaches 100 m, the own side 15 m. The own bow is there before the antenna.
    assert abs(r["bow"]["hull"] - 70.5) < 0.1 and 270000 < r["bow"]["t"] < 304000
    # Stern on, 50 m from its antenna.
    assert abs(r["away"]["hull"] - 120.5) < 0.1
    for name in ("noHeading", "noSize", "noOwn", "silent"):
        assert r[name]["hull"] is None and abs(r[name]["t"] - 300000) < 2 and r[name]["metres"] == 185, name
    assert r["far"]["hull"] is None, "only vessels that came within a mile"
    assert r["through"]["hull"] == 0 and r["through"]["t"] < 290000
    assert [(c["hull"], c["byCog"]) for c in r["course"]] == [(70.5, True), (None, False), (None, False)] and not r["bow"]["byCog"]
    # A vessel without a hull distance is placed by the distance between the antennas.
    assert r["order"] == "4213"


def test_a_hull_distance_that_rests_on_a_course_over_the_ground_is_marked_everywhere():
    r = case("noHeading")
    heading, course = r["heading"], r["course"]
    assert (heading["model"], heading["now"], heading["period"], heading["byCog"]) == ("280 m at 305", "280", "280", 0) and heading["known"] == 601
    # The same figures where the course is the heading, and each of them says what it rests on.
    assert course == {**heading, "model": "hullByCog 280 m at 305", "now": "targets.byCog 280", "period": "targets.byCog 280", "row": [280, True], "at": [280, True], "byCog": 601}
    # Below 5 knots, or without a speed, there is none: the antennas count, and the symbol on the map keeps its direction.
    for name in ("slow", "unknown"):
        assert r[name] == {"model": "modelAntennas 300 at 300", "now": "—", "period": "—", "row": [None, False], "at": [None, False], "known": 0, "byCog": 0, "marker": 180}, name
    # She slows down at 300 s: halfway to the next report the way she lies is not known any more, and she could have been nearer then.
    slowing = r["slowing"]
    assert 300 < slowing["known"] == slowing["byCog"] < 310 and slowing["now"] == "targets.byCog 280"
    assert (slowing["model"], slowing["period"]) == ("modelAntennas 300 at 300", "—")
    assert r["lying"] == "modelAntennas 300 at 300", "the courses of a ship that lies still are those of the errors of her positions"


def test_an_empty_side_of_a_ship_is_not_a_zero():
    r = case("zeroSide")
    # Four zeros say that the size is not known, and A = C = 0 that the place of the antenna is not (ITU-R M.1371).
    assert r["sizes"] == [["60,0,8,8", "280"], [",,,", None], ["0,80,0,16", None]]
    assert (r["emptied"], r["typed"], r["ownEmptied"]) == (None, "280", None)
    # Up to 1.77.0 a case held nothing for a side of 0. Where the ship says 0 it is that, also when her report comes later; where she says 20 it stays unknown.
    assert [size for size, _ in r["put"]] == ["60,20,0,16", "60,,0,16", "60,20,0,16"] and [model is None for _, model in r["put"]] == [False, True, False]


def test_without_a_heading_at_the_closest_moment_the_hull_distance_is_not_known():
    r = case("headings")
    assert r["known"][2] is not None and abs(r["known"][0] - 300) <= 25
    # Both ships known to the second, but not which way they pointed: the closest moment stays right and has no hull distance.
    for name in ("before", "after", "theirs"):
        assert r[name] == [300, 185, None], name
    assert r["far"] == r["known"], "a heading missing far away does not matter"
    assert r["moored"] == r["known"], "one that lies still has the middle of her headings all the time"


def test_wrong_own_positions_make_no_collision():
    r = case("ownWrong")
    assert (r["right"]["offered"], r["right"]["label"]) == (1, "candidate 1497") and r["right"]["model"].startswith("148")
    # List, model and table alike, for one wrong position and for two in a row.
    for name in ("one", "two"):
        assert r[name] == r["right"], name
    assert (r["few"]["label"], r["few"]["model"], r["few"]["table"]) == (r["right"]["label"], r["right"]["model"], r["right"]["table"])
    # The targets now, and those of the whole period, use the same positions.
    targets = CASES.parent.parent.joinpath("scripts/vdr_review/src/view_targets.js").read_text(encoding="utf-8")
    assert "near = standing(ownSound(), ms, ownAge)" in targets and "V.closest(V.plausible(own), " in targets and "new Set(V.plausible(own))" in targets and "V.nearestPass(nearest, track, " in targets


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
    assert r["seldom"]["gap"] == 90 and r["once"]["gap"] == 0
    assert r["lost"] == [300, 200, 180], "of two that contradict each other the nearer one"


def test_what_is_not_known_breaks_the_curve_and_the_model_follows_the_rule_of_the_table():
    r = case("missing")
    for name in ("positions", "heading"):
        assert (r[name]["rows"], r[name]["known"], r[name]["between"], r[name]["after"]) == (601, 402, None, True), name
    # The hulls are known up to 200 s; without a heading the antennas came closer after that.
    assert r["positions"]["jump"] and r["heading"]["jump"], "a jump to the last second that is known reads its distance"
    assert r["positions"]["model"] == "456 m at 200" and r["heading"]["model"] == "modelAntennas 300 at 300"


def test_a_ship_turns_the_short_way_round_between_two_reports():
    assert case("heading") == [5, 110, 80, 175, 12]


def test_a_wrong_position_of_a_ship_seldom_heard_is_left_out_and_no_true_one():
    r = case("strays")
    assert r["moored"] == [0, 1] and r["small"] == [0, 1]
    assert r["noSpeed"] == 0, "without a reported speed a ship may have done 60 kn"
    assert r["reports"] and r["lost"] == 0
    assert r["passed"][1] == 1300, "not the 0 m of the wrong position"
    # Meters off the track from which a single wrong position does not count; a speed of 0 kn that cannot be true is not used.
    assert r["off"] == [180, 200, 320]
    # The report after the period shows that the last one in it is wrong.
    assert r["end"] == 4000


def test_two_ships_with_one_number_are_measured_apart():
    r = case("sameNumber")
    assert r["near"]["label"] == "candidate 150" and not r["near"]["marked"] and r["near"]["broken"] is None
    # Offered in the list, with the same distances, and marked.
    assert r["both"] == {**r["near"], "marked": True, "broken": [2, None]}
    # Without speeds, heard only while the other one is silent, heard four times, a third ship, a speed of 0 kn all the way.
    others = r["others"]
    assert [others[k] for k in ("noSpeeds", "alone", "four", "three", "stuck")] == [[1, True, 165, 2], [1, True, 158, 2], [1, True, 165, 2], [1, True, 165, 3], [1, True, 165, 2]]
    # Fifteen reports in a row at another place, or eleven scattered ones: two readings, of which the nearer one counts.
    assert (r["run"]["label"], r["run"]["marked"], r["some"]["offered"], r["some"]["marked"]) == ("candidate 161", True, 1, True)
    # Two reports are no ship, but the distance of the nearer one is told.
    assert (r["twice"]["marked"], r["twice"]["table"][1], r["twice"]["broken"]) == (True, 6899, [1, 154])


def test_the_closest_row_says_what_its_distance_rests_on():
    r = case("table")
    assert r["1"][0] == "ONE · notContinuous" and r["1"][2] == ["targets.tracks 2"]
    # The second is still coming nearer when the period ends.
    assert r["2"][0] == "TWO · notContinuous" and r["2"][1] == "600 · targets.closing" and r["2"][2][:2] == ["targets.closingHint", "targets.tracks 1"]
    assert r["2"][2][2].startswith("targets.leftOut 0.11/301")
    assert r["3"][0] == "THREE" and r["3"][1].endswith("targets.apart 180")
    # Nothing is added where the positions are continuous. The name says it to those who cannot see the row's tooltip.
    assert r["4"][0] == "FOUR" and "·" not in r["4"][1] and r["4"][2] == []
    assert [r[k][3] for k in "1234"] == [2, 4, 1, 1]


def test_every_report_of_a_file_from_ashore_counts_and_a_wrong_position_makes_no_close_pass():
    r = case("ashore")
    # The nearer of two ships with one number, and a craft faster than 60 knots.
    assert r["both"] == [0, [300, 150]] and r["fast"] == [0, [300, 898]]
    # A wrong position is kept too, but is no distance of the period and no row of the table, whoever received it.
    assert r["wrong"] == [0, [600, 1500]] and r["now"] == [[3485], [3485], [3435]]


def test_the_hull_distance_is_not_given_where_it_could_have_been_less():
    r = case("blind")
    assert r["swing"][2] < r["known"][2] - 50, "the bow towards the other ship"
    assert r["missing"] == [300, 299, None] and r["before"] == r["known"]


def test_a_silent_ship_lay_still_only_when_she_reported_no_speed():
    r = case("silent")
    assert r["place"] == [True, True, True, False, False]
    assert r["course"]["table"] == [300, 299, None] and r["course"]["model"] == "modelAntennas 300 at 300"


def test_a_ship_that_leaves_her_berth_or_comes_to_it_is_not_put_at_the_berth_all_the_time():
    r = case("leaving")
    # Metres from the berth: at rest and at the end of the way, 90 s at 3 m/s.
    assert r["leaves"] == [0, 270] and r["comes"] == [270, 0]
    assert (r["wrong"], r["swings"]) == (0, 0), "one wrong position, and a ship that swings at a tenth of a knot"


def test_the_table_the_curves_and_the_list_name_one_distance_for_a_vessel_that_lies_still():
    r = case("lying")
    # Her reports scatter by up to 6 m, and she lay 6 m off: single reports would make it a contact at another second.
    assert (r["model"], r["table"][0], r["table"][2]) == ("5 m at 300", 300, 5)
    assert r["first"] == 300 and r["exact"] and r["list"] and r["between"] == [True] * 3
    assert r["byHand"] == [True, True], "the mark set by hand is for the curves"
    assert r["seldom"] == {"model": "6 m at 300", "table": [300, 26, 6], "gap": 0}
    assert (r["once"]["model"], r["once"]["table"][0], r["once"]["table"][2], r["once"]["gap"]) == ("5 m at 314", 314, 5, 540)
    assert r["moving"]["table"][0] == 400 and r["moving"]["gap"] == 300 and r["stray"]["table"][0] == 600


def test_the_list_has_the_distance_between_the_hulls_beside_the_name_and_begins_with_the_nearest():
    r = case("now")
    # The large ship comes before the tug, whose antenna is nearer. Without a size or a heading, over a mile away, and where the place
    # between two reports is not known, there is no such distance: those vessels stand where the distance of the antennas puts them.
    assert r["rows"] == [["1", 73, 90], ["2", 38, 110], ["3", None, 60], ["4", None, 70], ["5", 1680, 1697], ["6", None, 1897], ["7", None, 100]]
    assert r["order"] == "2341756" and r["heads"] == ["name", "hull", "side", "mmsi"] and r["written"] == ["unknownVessel", "38", "targets.side.beamS 90"]
    assert r["unknown"] == [0, 0, 0], "the own size, heading or position is missing"
    assert r["noOwn"] == "1234567"
    assert r["texts"] == [148, 148, 144, 141], "once a second while playing, at the moment where it stops, and with a corrected size of the own ship"


def test_the_list_says_on_which_side_of_the_own_ship_a_vessel_lies():
    # The bearing alone is from north: beside it stands the side of the ship, eight parts of 45 degrees around her bow, with the angle from the bow.
    now, period = case("sides")["known"]
    # Ahead and astern reach to both hands: these say to which, except right ahead and right astern.
    parts = {"ahead": [0], "aheadS": [22], "aheadP": [338, 359], "bowS": [23, 67], "beamS": [68, 90], "quarterS": [113, 157], "asternS": [158], "astern": [180], "asternP": [181, 202], "quarterP": [203], "beamP": [270], "bowP": [337]}
    assert now == {str(a): "targets.side.%s %d" % (part, min(a, 360 - a)) for part, angles in parts.items() for a in angles}
    assert period == now
    assert set(map(tuple, map(dict.values, case("sides")["none"]))) == {("—",) * 17}, "nothing is said without a heading"


def test_vessels_are_listed_by_their_true_distance():
    r = case("vessels")
    # A ship at anchor reports every three minutes: it is there from the first second to the last, also between its reports.
    assert r["known"] == 3601 and r["passing"] == 100
    assert r["berth"] == 40, "a ship on the next berth is listed while both lie still"
    assert abs(r["wrong"] - 4000) < 10 and (r["dropped"], r["same"]) == (1, True), "one wrong position is no close pass"
    assert r["few"] == [0, 1, 1] and r["limited"] == [True] * 5
    # Headings on both sides of north have their middle there.
    assert r["headings"] == [0, 350, 90, 180, None, None]


def test_positions_move_ahead_at_the_reported_speed_and_course():
    r = case("ahead")
    assert (r["north"]["lat"], r["north"]["lon"]) == (60, 10.033333)   # 1 mile east at 60 degrees north
    assert r["over"]["lon"] == -179.984333 and r["unknown"]["lat"] == 1 and r["unknown"]["lon"] == 2


def test_order_puts_unknown_values_last_and_limits_ignore_past_approaches():
    r = case("order")
    assert (r["range"], r["far"]) == ("4231", "1324")
    assert r["hull"] == "321", "by the antennas where the hulls are not known, and last without a position"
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


def test_many_ships_under_a_number_that_none_can_have_are_not_sorted_for_long():
    r = case("oneNumber")
    # Under the number of a ship all are told apart, whatever it takes.
    assert r["ship"] == [16000, 80, 0]
    for reports, ways, alone in r["none"]:
        assert reports == 16000 and 1 <= ways <= 10 and ways * 200 + alone == 16000, "every report stays"
    # Those of a few ships are told apart in a long track too.
    assert r["few"] == [15000, 3, 0] and r["long"] == [102000, 2, 0]


def test_a_hull_needs_the_place_of_the_antenna_and_a_direction():
    r = case("sizes")
    # AIS: a length and a width with A = C = 0 mean that the antenna's place is not known (ITU-R M.1371).
    # A side that is missing is no zero, and a side of zero is one.
    assert r["sizes"] == [True, True, False, False, False, False, False, False, False, True]
    # What is measured from the hull asks for more than the symbol on the map does.
    assert r["along"] == [80, 90, 80, None, None, None]
    # A course below half a knot is that of the position errors.
    assert r["pointing"] == [80, 90, 80, None, 90, None]
    assert r["craft"] == {"own": False, "callsign": "SYN04"} and r["other"] == ["A", "B", "C", "D", "callsign", "own"]
    # The map keeps a voyage over 180° in one piece.
    assert r["lon"] == [-180.1, 180.05, 10, -90, 120.5]


def test_a_ship_chosen_is_added_to_the_list_and_nothing_else_is_worked_out_again():
    r = case("chosen")
    assert r["lists"][0] == ["3", "candidate 1 200", "candidate 2 898", "candidateFar 3 4991"] and r["lists"][1] == ["1", "candidate 1 200", "candidate 2 898"]
    assert r["same"], "after every click the list is the one of a page opened with that ship"
    # How often all vessels were gone through: not for four clicks, once for a correction of the clock and once for a file of AIS tracks.
    assert r["read"] == [0, 1, 2]
    assert r["added"] == ["5", "candidate 1 200", "candidate 5 399", "candidate 2 898"]


def test_a_file_from_ashore_says_who_a_ship_is_where_the_recording_does_not():
    r = case("about")
    assert r["before"] == [",,,", None] and r["names"] == ["TWO", "THREE"]
    # What the recording says itself comes first; the file adds the number that it does not know.
    assert [r["first"][0][k] for k in ("callsign", "A")] == ["SYN2", 130] and r["first"][1]["type"] == 70 and r["first"][1]["imo"] == 9000002
    assert r["second"] == {"callsign": "FILE3", "imo": 9000003, "A": 60, "B": 20, "C": 8, "D": 8}
    # Her size is filled in although she was chosen before; one typed by hand stays.
    assert r["added"] == "60,20,8,8" and r["typed"] == "70,20,8,8"


def test_a_day_at_a_berth_takes_no_more_than_one_look_at_each_position():
    r = case("berthed")
    assert r["range"] == r["least"]
    assert r["perSecond"] == 1, "a step that cannot bring the ships nearer is passed over"


def test_the_table_of_the_whole_period_grows_and_ends_as_if_worked_out_at_once():
    r = case("slices")
    assert r["same"] and len(r["rows"]) == 9
    assert r["grows"][0] < 4 and r["grows"][-1] == 9 and len(r["grows"]) > 2
    # Until all are worked out, how many of them are stands beside the table.
    assert r["notes"] == [f"targets.progress {done}/9" for done in r["grows"][:-1]] + ["targets.count 9"]


def test_a_table_that_fills_while_nobody_looks_keeps_to_its_own_period():
    r = case("foldedMeanwhile")
    assert r["own"], "the two periods have different figures"
    assert r["same"] and r["rows"] == 9
