"""AIS files without a recording: what is read from them and how the ships move (src/ships.js); the cases are in ships_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("ships_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_a_file_of_a_harbour_gives_ships_their_particulars_and_the_stations_apart():
    r = case("reader")
    # In order of time, and without the values that say "not available".
    assert r["tracks"] == {"200000101": [[0, 1, 1.9, None, None, None], [20, 1, 2, 5, 90, 91]], "200000102": [[4, 1.5, 2.5, 0, 0, None]]}
    # Name, callsign, IMO number and size come in rows without a position, also of a ship that is nowhere on the map.
    assert r["names"] == {"200000101": "MADE UP ONE", "200000102": "MADE UP TWO", "200000103": "NEVER SEEN"}
    assert r["ships"] == {"200000101": {"callsign": "SYN1", "imo": 1234567, "type": 70, "A": 100, "B": 20, "C": 10, "D": 8}}
    assert r["stations"] == {"base": {"2000001": [[3, 1.1, 2.2], [5, 1.1, 2.2]]}, "sar": {"111200001": [[7, 1.3, 2.4, None, 120, 45]]},
                             "aid": {"992000001": [[6, 1.2, 2.3]]}}
    # Left out: the row of number 0 and the one with an impossible position. Neither the headings in between nor rows of particulars are missing data.
    assert (r["rows"], r["skipped"], r["missing"]) == (3, 2, [])
    # Without the kind of message a base station is known by its number.
    assert r["without"] == [["200000101"], ["2000001", "002000002"]]


def test_reports_that_would_throw_a_ship_off_her_way_are_left_out():
    r = case("rough")
    assert r["long"] == [0, 300, 480, 700]          # a long-range report counts where there is no better one within three minutes
    assert r["late"] == [0, 5, 12, 50]              # the message of second 0 came once more at 9; the place of second 12 again after 38 s is a report
    assert r["resting"] == [0, 9]


def test_files_are_put_together_and_follow_the_zone_of_the_page():
    r = case("files")
    assert r["both"] == r["kept"] == [2, 0, 10, [0, 10], [1, 2]]
    assert r["about"] == {"callsign": "SYN1", "A": 100, "B": 20, "C": 10, "D": 8}
    assert r["moved"] == [2, -3600, -3590, [-3600, -3590], [-3599, -3598]] and r["own"] is True


def test_the_order_of_files_and_rows_does_not_matter_and_contradictions_are_counted():
    r = case("anyOrder")
    first = r["first"]
    # What one copy of a report lacks comes from the other. Two that contradict each other are always settled the same way.
    assert first["track"] == [[0, 1, 2, 8, 90, 91], [20, 1.002, 2, 8.04, 90, 91], [40, 1.004, 2, 12, 270, 91], [60, 1.006, 2, 8, 90, 92]]
    # What she said last counts; a size of which one side is missing is none.
    assert first["names"] == {"200000101": "SYN A"} and first["rows"] == 4
    assert first["ships"] == {"200000101": {"A": 60, "B": 20, "C": 8, "D": 8}, "200000102": {"A": 0, "B": 50, "C": 0, "D": 10}}
    # Another speed and course at 40 s, another heading at 60 s. The two names of 70 s are past: she gave one name later.
    assert first["conflicts"] == 2 and r["alone"] == [0, 0]
    assert r["same"] == [True] * 5 and r["kept"], "in any order, in one file or two, and each file twice"


def test_the_copies_of_an_aircraft_fill_each_other_in_and_a_long_range_message_is_no_copy():
    r = case("otherKinds")
    # One result in any order. At 10 s the speeds differ, which counts.
    assert r["air"] == [[{"111200101": [[0, 1, 2, None, 120, 45], [10, 1.001, 2, None, 121, 46]]}, 1]]
    # Whole knots and degrees are no contradiction, and beside another report the long-range one is left out.
    assert r["long"] == [[[[0, 1, 2, 10.4, 90.4, 91], [60, 1, 2.003, 10.4, 90.4, 91]], 0]]


def test_a_hull_lies_along_the_course_only_from_five_knots_on():
    # The way the symbol points, the way the hull lies, and whether that is a course over the ground.
    r = case("hull")
    assert r["said"] == [80, 80, False] and r["fast"] == r["last"] == [90, 90, True]
    assert r["slow"] == r["unknown"] == [90, None, False]
    assert r["one"] == [85, 85, True], "halfway from a heading to a course"
    assert r["slowing"] == [[90, 90, True], [90, None, False]]


def test_the_ships_of_a_period_keep_the_report_on_either_side_of_it():
    seen, others = case("heard")
    assert seen == {"200000101": [1190, 1810], "200000104": [1500, 1520]} and others == ["200000104"]


def test_a_ship_moves_on_between_her_reports_and_stays_where_she_was_last_heard():
    r = case("place")
    # Before her first report; at it; halfway, the bow turning over north; at the next; three minutes apart; then a silence too long to go on through.
    assert r["way"][:7] == [None, [0, 0, 350, False, False], [0.1, 0, 0, False, True], [0.2, 0, 10, False, False], [2.1, 0, 10, False, True],
                            [4, 0, 10, False, False], [4, 0, 10, False, False]]
    # After her last report: as she was, faded after three minutes, gone after ten.
    assert r["way"][7:] == [[8, 0, 10, False, False], [8, 0, 10, False, False], [8, 0, 10, True, False], None]
    assert r["two"] == [[0, 0, None, False, False], [20.3, 0, 0, False, False], [0, 0, None, False, True]]
    assert [p[0] for p in r["wrong"]] == [0.9, 1, 1.1] and r["none"] is None
    assert r["pieces"] == [[0, 10, 190], [420]] and r["limit"] == 200000


def test_the_clock_without_sound_goes_by_the_time_that_has_passed():
    r = case("clock")
    assert r["out"] == [[0, True, False], [20, False, False], [60, False, False], [72, False, False], [10, True, False], [11, False, False],
                        [100, True, True], [2, False, False], [0, True, False], [100, True, True]]
    assert r["started"] == 3 and r["ends"] == 1 and set(r["said"]) == {"play", "pause", "timeupdate", "ended", "seeked", "ratechange"}
