"""AIS aids to navigation, base stations, rescue aircraft and safety messages on invented messages; the cases are in ais_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("ais_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_buoys_base_stations_and_aircraft_are_kept_apart_from_vessels():
    r = case("stations")
    assert r["vessels"] == ["200000101"] and r["names"] == []
    aids = r["stations"]["aid"]
    # The off-position flag is per report, and unknown when the second says the position is not a timed fix.
    assert aids["992000001"] == {"type": 30, "name": "SYNTHETIC BUOY 1", "virtual": False,
                                 "track": [[0, -12.25, 100.5, False], [180000, -12.25, 100.5, True]]}
    assert (aids["992000002"]["virtual"], aids["992000002"]["type"], aids["992000002"]["track"]) == (True, 9, [[1000, 1, -170.125, None]])
    assert aids["992000002"]["name"] == "SYNTHETIC LONG NAME TWO"
    assert aids["992000003"]["name"] == "SYNTHETIC NAME TWENTY MORE"
    assert "992000004" not in aids                                       # position not available
    assert r["stations"]["base"] == {"002000001": {"track": [[4000, 10.5, 20.25]]}}   # the MMSI keeps its leading zeros
    assert r["stations"]["sar"] == {"111200001": {"track": [[5000, 5, 6, 300, 120, 45.5], [6000, 5.1, 6.1, None, None, None]]}}


def test_the_time_that_base_stations_broadcast_is_compared_with_vdr_time():
    # A clock outside the ship. Stations that take UTC directly come first and are the only reference.
    r = case("shoreTimes")
    steady, mixed, early, indirect = r["times"]
    assert steady == {"mmsi": "002000001", "direct": True, "n": 80, "median_s": -0.1, "p05_s": -3.1, "p95_s": -0.1, "steps": [[399.9, -3]]}
    # Of a station with both kinds of message only the direct ones count.
    assert mixed == {"mmsi": "002000003", "direct": True, "n": 5, "median_s": 0.2, "p05_s": 0.2, "p95_s": 0.2, "steps": []}
    # A station whose own GPS receiver has a week rollover: the time of day is right, so it can serve, after the others.
    weeks = 1024 * 7 * 86400
    assert (early["mmsi"], early["n"], early["rollover_weeks"], early["rest_s"], early["median_s"]) == ("002000006", 20, 1024, 0.3, pytest.approx(weeks + 0.3))
    assert (indirect["mmsi"], indirect["direct"], indirect["n"]) == ("002000002", False, 80) and 86400 < indirect["median_s"] < 86460
    assert r["none"] == []


def test_a_message_closed_by_an_empty_sentence_is_read():
    assert case("emptyPart") == {"length": 48, "closed": [["SYNTHETIC NAME TWENTYX", 1]], "open": [], "alone": []}


def test_a_safety_message_heard_on_two_inputs_is_one_event():
    assert case("texts") == [
        [0, "ais", "VDM", "002000001", "SYNTHETIC NOTICE 1", 3, 30],
        [40, "ais", "VDO", "200000101 → 200000102", "SYNTHETIC REPLY", 1, 40],
        [200, "ais", "VDM", "002000001", "SYNTHETIC NOTICE 1", 1, 200]]


def test_own_ship_identity_uses_only_complete_own_reports_and_never_mixes_ships():
    r = case("identity")
    assert r["traffic"] is r["incomplete"] is r["bad"] is None
    number = {"mmsi": "200000101", "name": "", "imo": 0, "conflict": False}
    assert r["position"] == r["reserved"] == number
    assert r["full"] == dict(number, name="SYNTHETIC OWN", imo=9000000)
    assert r["mixed"] == {"conflict": True}
    assert r["renamed"] == dict(number, imo=9000000, conflict=True)
    assert r["changed"] == dict(number, name="SYNTHETIC OWN", conflict=True)
    assert r["classB"] == r["extended"] == dict(number, name="SYNTHETIC B")


def test_a_report_heard_twice_is_no_new_place_at_the_later_time():
    r = case("again")
    tens = [0, 10, 20, 30, 40, 50]
    assert r["relay"] == [tens] and r["inputs"] == [tens, [f"{t},3" for t in tens]] and r["length"] == 7
    # A running second comes round after a minute; 59 is one, 60 and 63 are not.
    assert r["still"] == [7, 2, 7, 7] and r["later"] == [[0], [0, 31]]
    assert r["heard"] == [0, 1], "what others heard of the own ship stays beside what she sent"


def test_the_long_report_of_a_class_b_ship_says_who_she_is():
    r = case("longB")
    place = [[7, 8, 5.2, 90, 90]]
    assert r["alone"] == [place, {"own": False, "name": "SYNTHETIC YACHT", "A": 10, "B": 5, "C": 2, "D": 2}, 37]
    assert r["kept"] == [place, {"own": False, "name": "SHORT NAME", "callsign": "SYN02", "A": 9, "B": 4, "C": 1, "D": 3}, 36]


def test_a_part_without_its_beginning_is_never_joined_to_another_message():
    assert case("tail") == [["SHIP TWO", "PORT TWO"], ["SHIP THREE", "PORT THREE"]]


def test_a_name_ends_at_its_first_filler():
    assert case("leftover") == ["NEW NAME", "AB", "NEWPORT", "BUOY", "CALL VTS@PORT NOW"]


def test_the_own_position_says_when_it_is_no_satellite_fix():
    r = case("own")
    told = lambda t, before, now: [t, "fix", "AI", 3, "VDO", before, now]
    assert r["changes"] == [told(20, "ok", "manual"), told(30, "manual", "estimated"), told(40, "estimated", "none"), told(50, "none", "ok"), told(60, "ok", "none"), told(70, "none", "ok")]
    assert r["fixes"] == [[0, None], [10, None], [20, "manual"], [30, "estimated"], [40, "none"], [50, None], [70, None]]


def test_a_station_stays_on_the_map_longer_than_a_vessel():
    assert case("age") == {"vessel": [False, True, None], "station": [False, False, True, None]}


def test_the_heading_of_a_shore_export_may_name_the_zone_of_its_times():
    # The chosen zone here is +9.
    assert case("shoreZone") == {"utc": "08:00", "cst": "00:00", "chosen": "23:00", "said": "08:00"}


def test_a_quote_in_a_ship_name_does_not_take_the_rows_after_it():
    r = case("quotes")
    for odd in ("inside", "open", "two"):
        assert r[odd] == [600, 0, "SYNTHETIC"], odd
    assert r["end"] == [600, 0, 'SYN "A"'] and r["proper"] == [600, 0, 'SYN "A", B']
    assert r["lines"] == [["a", "b", "c"], ["1", "x,\r\ny", "3"], ["4", " 5, 6 ", "7"]]
    # A zone of whole hours may stand without minutes.
    assert r["hours"][:2] == [8, 0] and 11.5 < r["hours"][2] < 11.501


def test_a_report_received_twice_counts_once_and_texts_keep_their_encoding():
    r = case("sameReports")
    # The second place in the same second is a report of its own; a repeated one changes nothing, not even the name.
    assert (r["rows"], r["name"]) == (4, "SYN B")
    assert r["track"] == [[1, 1.5, 2], [2, 1.5, 2], [2, 1.6, 2], [2, 0, 0]]
    assert r["texts"] == [[False, "A 合成 B"], [False, "A 合成冰"], [True, "合成\ufffd B"], [True, "合"], [True, "A"], [True, ""]]


def test_the_own_track_of_a_file_keeps_its_lines_and_limits_its_points():
    r = case("history")
    short, long = r["short"], r["long"]
    # The wrong position is a point, and no line goes there.
    assert short["all"] == {"points": 2880, "wrong": 1, "joined": 2879, "across": False}
    assert long["positions"] == 259200 and long["all"]["joined"] == 259199 and 10000 < long["all"]["points"] <= 20000
    # With one day left on the map, that day has all its points and the others have none.
    assert short["one"]["points"] == 1440 and long["one"]["points"] == 8640


def test_two_ships_with_one_number_are_drawn_as_two_lines():
    assert case("otherLines") == {"both": [20, 100], "wrong": [99], "vdr": [20, 100]}


def test_map_interpolates_while_ship_state_and_transcript_keep_received_positions():
    rows = case("ownTrack")
    assert [r[0] for r in rows] == [1.0005, 1.001, None, 1.002]
    assert [r[1] for r in rows] == [0, 10000, None, 20000]
    assert [r[2] for r in rows] == ["01°00.000′N 002°00.000′E", "01°00.060′N 002°00.000′E", "—", "01°00.120′N 002°00.000′E"]
    assert all(strip == csv for _, _, strip, csv in rows)


def test_an_estimated_own_position_gives_way_to_a_satellite_fix():
    assert case("estimatedTrack") == {"both": "ais", "fix": "gps", "none": "ais", "own": "ais", "before": "ais"}


def test_the_own_ship_stays_on_the_map_between_two_positions():
    r = case("place")
    assert r["ais"] == ["position", "position", "missing", "position"]
    assert r["gps"] == ["position", "missing"] and r["jump"] == "position"
    # From the moment her own device says that it has no fix there is no ship on the map until the next position, as in the other views.
    assert r["lost"] == ["position", "missing", "missing", "position"]
    assert r["switched"] == [7500, 7500]
    # Nor does her hull lie between the last position before that and the next one.
    assert [bool(x) for x in r["hull"]] == [True, True, False, False, True]


def test_the_own_ship_does_not_sail_to_a_wrong_position_and_back():
    r = case("place")
    # Each position is shown as it was received, and none is made up between two that one ship cannot have reached.
    assert r["wrong"] == [[1, "false"], [1.1, "false"], [1.1, "false"], [1, "false"]]
    assert r["slow"] == [[1, "false"], None, [1.1, "false"], None, [1, "false"]]


def test_the_mark_for_a_moored_ship_follows_the_reports_in_use_until_it_is_set_by_hand():
    r = case("moored")
    assert r["chosen"] == [True, 200, 200, 80]
    assert r["sources"] == [[False, 200, 7400, 80], [True, 200, 200, 80]]
    # Cleared by hand it stays cleared, and so do the sizes typed; she is where she was heard, for as long as that.
    assert r["byHand"] == [[False, 200, None, 91], [False, 200, 7400, 91], [False, 200, None, 91]]
    assert r["another"] == [True, 400, 400, 60]


def test_sizes_corrected_by_hand_stay_with_another_source_for_the_same_ship():
    assert case("source") == [[True, "recalc"], [False, "recalc"], [False, "recalc"]]
