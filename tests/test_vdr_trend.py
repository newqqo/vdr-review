"""The conning curves (src/view_trend.js) on synthetic sentences; the cases are in trend_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "scripts" / "vdr_review" / "src"
NODE = shutil.which("node")
CASES = Path(__file__).with_name("trend_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def series(lanes, key="rudder"):
    return next(lane["series"] for lane in lanes if lane["key"] == key)


def test_rudder_order_comes_from_ror_and_only_then_from_a_moving_htd():
    r = case("rudder")
    assert series(r["ror"]) == [["trend.actual", False, [[1, 0], [2, 5]]], ["trend.order", True, [[1, 10]]]]
    assert series(r["htd"])[1] == ["trend.orderHtd", True, [[1, 0], [2, -9]]]
    # An autopilot that is not steering keeps sending the same value; that is not an order.
    assert series(r["idleAutopilot"]) == [["trend.actual", False, [[1, -3]]]]
    assert r["ror"][0]["range"] == [-10, 10] and r["inputs"][0]["range"] == [-35, 35]


def test_twin_rudders_and_two_inputs_keep_their_own_lines():
    r = case("rudder")
    assert [s[0] for s in series(r["twin"])] == ["trend.stbdRudder", "trend.portRudder", "trend.order"]
    assert [s[0] for s in series(r["twinOrders"])][2:] == ["conn.of(trend.order|trend.stbdRudder)", "conn.of(trend.order|trend.portRudder)"]
    assert [s[0] for s in series(r["inputs"])] == ["conn.of(trend.actual|in d5)", "conn.of(trend.actual|in c3)"]


def test_telegraphs_shafts_engines_and_pitch_are_not_merged():
    r = case("engine")
    # Two telegraphs that both call themselves engine 0 are two lanes; a report without a lever adds nothing.
    assert [(lane["key"], lane["range"]) for lane in r["telegraph"]] == [("telegraphc2|0", [0, 2]), ("telegraphc12|0", [-3, 4])]
    assert series(r["telegraph"], "telegraphc12|0") == [["trend.answer", False, [[1, 4], [7, -3]]], ["trend.telegraphOrder", True, [[5, -3]]]]
    assert [(lane["key"], lane["range"]) for lane in r["speeds"]] == [("rpmE", [-500, 500]), ("rpmS", [0, 100]), ("pitch", [0, 100])]
    # Shaft 1 has a fixed pitch, so only shaft 2 is listed there.
    assert [s[0] for s in series(r["speeds"], "pitch")] == ["rpmd6|S|2"]
    # An invalid rate of turn (status V) is no value, and a ship without these instruments gets no lanes.
    assert series(r["rot"], "rot") == [["conn.row.rot", False, [[1, -12]]]] and r["none"] == [0, 0, 0]


def test_depth_hangs_from_the_surface_and_keeps_its_references_apart():
    r = case("depth")
    assert r["lanes"] == [{"key": "depth", "title": "conn.of(conn.row.depth|m)", "range": [15, 0], "series": [
        ["trend.depth.T", False, [[1, 12], [2, 12.1], [20, 8]]], ["trend.depth.K", False, [[3, 5]]]]}]
    assert r["two"] == ["conn.of(trend.depth.T|in d4)", "conn.of(trend.depth.T|in c1)"]
    assert r["readout"] == ["conn.of(conn.row.depth|m)　trend.depth.T 12.1 m　trend.depth.K 5.0 m"]
    # Shallower is higher; the line breaks between 2 s and 20 s, where the sounder sent nothing.
    path = r["drawn"][0]
    assert path[0][0] == "M" and path[-2][0] == "M" and path[-2][2] < path[0][2] < 158
    labels = dict(map(tuple, r["words"]))
    assert labels["0"] < labels["15"] and "trend.depth.T" in labels


def test_window_keeps_the_last_report_before_it():
    assert series(case("window"), "rot")[0][2] == [[8, 8], [12, 12], [25, 25]]


def test_lines_break_where_reports_stop():
    r = case("gaps")
    assert r["starts"] == [1, 30]
    # Within one pixel column the first, lowest, highest and last value stay visible.
    assert r["columns"] == [[7, -1, True], [7, -5, False], [7, 5, False], [7, -2, False]]
    # An instrument that reports every 20 s is not broken after 10 s.
    assert r["slow"] == [60, [0, 200]]
    # The telegraph holds, faint after two minutes; an order stops after ten seconds.
    assert r["telegraph"] == [[10, 130, 4, False, False], [130, 300, 4, True, True], [300, 400, 0, False, True]]
    assert r["order"] == [[1, 2, 5, False, False], [2, 12, 6, False, True], [30, 40, 7, False, False]]
    assert r["values"] == [None, {"value": 3, "age": 0}, None, {"value": 4, "age": 121000}, {"value": 0, "age": 0}]
    assert r["readout"] == ["telegraphd6|0　c04 conn.age(190)"]


def test_transcript_lines_are_ordered_on_the_corrected_clock():
    assert case("cues") == [{"from": 3000, "to": 3000, "who": "A1", "text": "midships"},
                            {"from": 6000, "to": 7000, "who": "A2 pilot", "text": "starboard ten"}]


def test_painting_keeps_the_actual_value_on_top_and_inside_its_lanes():
    r = case("paint")
    assert r["lines"][:2] == [["dashed", 2], ["solid", 3]] and r["inside"]
    assert r["height"] == [148, 186]  # two lanes and the time labels; with the transcript strip
    assert "c04" in r["words"] and r["strip"] == ["words", "starboard t…", "midships"] and r["bars"] == [[55, 10], [150, 5]]
    assert case("scale") == [1, 0.5, 10, 15, 20, 30, 100, 150, 500]


def test_plot_shares_its_axis_cursor_and_readout_with_the_curves():
    plot, app = ((SRC / n).read_text(encoding="utf-8") for n in ("view_plot.js", "app.js"))
    # Read again after a clock correction, and painted again after a language change or an edited transcript.
    assert "if (trendFor !== from) {" in plot and "cuesFor = null; repaint();" in plot and "return { draw, refreshLanguage: repaint, transcriptChanged, windowLanes };" in plot
    assert "plot.refreshLanguage();" in app and "plot.transcriptChanged();" in app
    assert app.index("VDRConningView.create(view)") < app.index("VDRPlotView.create(")
