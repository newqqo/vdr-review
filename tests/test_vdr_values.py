"""The values table (one row every few seconds) and the caption of a saved picture; the cases are in values_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("values_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_a_position_that_is_no_satellite_fix_is_told_in_its_own_column():
    r = case("fix")
    assert r.pop("held") == [[True, False, False], [True, True, False]]
    assert r == {"plain": 2, "marked": ["event.kind.fix", "fix.ok", "fix.estimated", None],
                           "lost": [["values.lat", 1, None, None], ["values.lon", 2, None, None], ["event.kind.fix", "fix.ok", "fix.none", "fix.none"]]}


def test_each_cell_is_the_last_report_by_then_and_empties_when_it_is_old():
    r = case("table")
    assert r["rows"] == 181 and r["first"] == 0xFEFF and r["end"] == ""
    # Columns only for what the window holds (no COG), and a heading cannot start a formula.
    assert r["heads"][:7] == ['"\'=when"', '"UTC"', '"play"', '"values.lat"', '"values.lon"', '"SOG (kn)"', '"HDG (°)"']
    assert len(r["heads"]) == 16 and not any("COG" in head for head in r["heads"])
    at = {int(k): v for k, v in r["at"].items()}
    assert at[0][1:9] == ["2030-01-01T08:00:00.000Z", "0", "-1.5", "170.123457", "12.3", "", "-5", '"L04"']
    # The report of the next second is not used before it arrived.
    assert at[0][12] == "" and at[1][12:] == ["200", "12", "210", "10"]
    assert at[1][10:12] == ["30", "19.4"]                             # 10 m/s in knots
    assert at[7][5:7] == ["12.4", ""] and at[11][3:6] == ["", "", ""]  # heading after 6 s, position after 10 s
    assert at[13][7] == "" and at[13][8] == '"L04"'
    # A lever stays where it was put, with the age once it is old.
    assert at[121][8] == '"L04 conn.age(121)"'


def test_propulsion_orders_and_thrusters_have_columns():
    assert case("orders") == [["conn.of(conn.row.rpmE|rpm) trend.actual", 50, 50, None], ["conn.of(conn.row.rpmE|rpm) trend.telegraphOrder", -35, -35, None],
                              ["conn.of(conn.row.thruster(1)|%) trend.telegraphOrdervalues.sided", 0, -80, None]]


def test_a_cell_is_empty_from_an_invalid_report_to_the_next_valid_one():
    assert case("invalid") == [["26", "26", "", "", "-49", "-49"]]


def test_of_two_rudders_the_one_not_valid_ends_at_once_and_the_other_keeps_its_name():
    whole, later = case("rudders")
    assert whole[0] == [["conn.row.rudder (°) trend.stbdRuddervalues.sided", "-7.5", "-7.5", "", ""], ["conn.row.rudder (°) trend.portRuddervalues.sided", "7.5", "7.5", "7.5", "7.5"]]
    assert later == [[["conn.row.rudder (°) trend.portRuddervalues.sided", "7.5", "7.5"]], ["conn.row.rudder trend.portRudder conn.stbdSide(7.5°)"]]


def test_two_wind_gauges_on_one_input_have_their_own_columns():
    r = case("winds")
    assert r["two"] == [["values.wind.R P3 II (°)", 30], ["values.wind.R P3 II (kn)", 10], ["values.wind.R P3 WI (°)", 200], ["values.wind.R P3 WI (kn)", 10]]
    assert r["one"] == [["values.wind.R (°)", 30], ["values.wind.R (kn)", 10]]


def test_row_counts_and_cell_text():
    assert case("steps") == {"1": 61, "2": 31, "5": 13, "10": 7, "30": 3, "60": 2}
    assert case("cells") == ["", "", "", "0", "-1.5", '"a""b"', '"\'=1+1"', '"\' -x"', '"−5"', '"a,b"']


def test_caption_lines_fit_the_picture():
    assert case("caption") == [["one line"], ["two words", "here"], ["雷達一二", "三四五"], ["a", "verylo", "ngword", " b"], []]
