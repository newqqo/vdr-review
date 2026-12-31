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
    assert [s[0] for s in series(r["inputs"])] == ["conn.of(trend.actual|in c3)", "conn.of(trend.actual|in d5)"]


def test_telegraphs_shafts_engines_and_pitch_are_not_merged():
    r = case("engine")
    # Two telegraphs that both call themselves engine 0 are two lanes; a report without a lever adds nothing.
    assert [(lane["key"], lane["range"]) for lane in r["telegraph"]] == [("telegraphc2|0", [0, 2]), ("telegraphc12|0", [-3, 4])]
    assert series(r["telegraph"], "telegraphc12|0") == [["trend.answer", False, [[1, 4], [7, -3]]], ["trend.telegraphOrder", True, [[5, -3]]]]
    assert [(lane["key"], lane["range"]) for lane in r["speeds"]] == [("rpmE", [-500, 500]), ("rpmS", [0, 100]), ("pitch", [0, 100])]
    # Shaft 1 has a fixed pitch, so only shaft 2 is listed there.
    assert [s[0] for s in series(r["speeds"], "pitch")] == ["rpmd6|S|2"]
    assert r["astern"] == [[["stw", 0, 10]], [["stw", -5, 10]]]
    # An invalid rate of turn (status V) is no value, and a ship without these instruments gets no lanes.
    assert series(r["rot"], "rot") == [["conn.row.rot", False, [[1, -12]]]] and r["none"] == [0, 0, 0]


def test_propulsion_orders_lie_over_what_they_order():
    r = case("propulsion")
    assert series(r["over"], "rpmE") == [["trend.actual", False, [[1, 50], [2, 20]]], ["trend.telegraphOrder", True, [[1, 55], [2, -35]]]]
    assert r["over"][0]["range"] == [-100, 100] and len(r["over"]) == 1
    assert [s[0] for s in series(r["two"], "rpmS")] == ["rpmd7|S|1", "rpmd7|S|2", "prcd6|1", "prcd6|2"]
    # Engine and shaft speed both recorded: the sentence does not say which of them it orders.
    assert r["apart"] == [["rpmE", [0, 500], 1], ["rpmS", [0, 50], 1], ["prcRpm", [0, 100], 1]]
    assert [lane["key"] for lane in r["alone"]] == ["prcRpm"]
    # A constant speed order in percent says nothing where the pitch is what changes; the lever is drawn only without either.
    assert [lane["key"] for lane in r["pitch"]] == ["rpmS", "pitch"] and series(r["pitch"], "pitch")[1] == ["trend.telegraphOrder", True, [[1, 10], [2, 30]]]
    assert (r["blades"][0]["key"], r["blades"][0]["range"]) == ("prcPitch", [-3, 3])
    assert series(r["lever"], "prc") == [["prcd6|1", True, [[1, 50], [2, 60]]], ["prcd6|0", True, [[1, 10], [2, -60]]]]
    assert r["invalid"] == 0 and r["before"] == [[5, 55], [15, 60]]


def test_thrusters_show_the_quantity_that_moves():
    r = case("thruster")
    first, second = r["lanes"]
    assert (first["title"], first["range"], first["sided"]) == ("conn.of(conn.row.thruster(1)|°)", [-15, 15], True)
    assert first["series"] == [["trend.answer", False, [[1, 0.2], [6, -14]]], ["trend.telegraphOrder", True, [[1, 0], [5, -15]]]]
    assert (second["title"], second["sided"]) == ("conn.of(conn.row.thruster(2)|%)", False) and second["series"] == [["trend.telegraphOrder", True, [[1, 40], [5, 60]]]]
    assert r["readout"][0] == "conn.of(conn.row.thruster(1)|°)　trend.answer conn.portSide(14.0°)　trend.telegraphOrder conn.portSide(15.0°)"
    # The short form names no unit. A thruster that is not in use, or never changes, is left out.
    assert (r["bare"][0]["title"], r["bare"][0]["sided"]) == ("conn.row.thruster(1)", False) and r["idle"] == 0
    assert [s[0] for s in r["inputs"]["series"]] == ["conn.of(trend.answer|in c4)", "conn.of(trend.answer|in c9)"]


def test_depth_hangs_from_the_surface_and_keeps_its_references_apart():
    r = case("depth")
    assert r["lanes"] == [{"key": "depth", "title": "conn.of(conn.row.depth|m)", "range": [15, 0], "series": [
        ["trend.depth.T", False, [[1, 12], [2, 12.1], [20, 8]]], ["trend.depth.K", False, [[3, 5]]]]}]
    assert r["two"] == ["conn.of(trend.depth.T|in c1)", "conn.of(trend.depth.T|in d4)"]
    assert r["readout"] == ["conn.of(conn.row.depth|m)　trend.depth.T 12.1 m　trend.depth.K 5.0 m"]
    # Shallower is higher; the line breaks between 2 s and 20 s, where the sounder sent nothing.
    path = r["drawn"][0]
    assert path[0][0] == "M" and path[-2][0] == "M" and path[-2][2] < path[0][2] < 158
    labels = dict(map(tuple, r["words"]))
    assert labels["0"] < labels["15"] and "trend.depth.T" in labels


def test_window_keeps_the_last_report_before_it():
    assert series(case("window"), "rot")[0][2] == [[8, 8], [12, 12], [25, 25]]
    r = case("before")
    assert r["values"] == [{"value": 90, "age": 0}, {"value": 95, "age": 0}]
    # An instrument that stopped minutes ago has no line, but a lever stays where it was put.
    assert r["old"] == [1] and r["etl"] == [[1, 4]]


def test_two_instruments_on_one_input_are_two_lines():
    r = case("sources")
    two = lambda label, *talkers: [[f"conn.of({label}|in c1 {t})", 3] for t in talkers]
    assert r["rudder"] == [["rudder", two("trend.actual", "AG", "II")]]
    assert r["order"] == [["rudder", two("trend.order", "AG", "II")]]
    assert r["steer"] == [["rudder", two("trend.orderHtd", "AG", "AP")]]
    assert r["depth"] == [["depth", two("trend.depth.T", "SD", "VD")]]
    assert r["rot"] == [["rot", two("conn.row.rot", "HE", "TI")]]
    assert r["pair"] == [["telegraphe1|0", [["trend.answer", 1], ["trend.telegraphOrder", 1]]]]
    assert [key for key, _ in r["telegraphs"]] == ["telegraphe1|0|II", "telegraphe1|0|RC"]


def test_speeds_change_when_they_were_received():
    assert case("speeds") == {"lanes": [["sog", [[950, 8.1], [1950, 6], [2950, 5]]]], "at": [8.1, 8.1, 6], "none": 0}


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
    assert r["readout"] == ["telegraphd6|0　c04 conn.ago(moves.minutes(3|10))"]


def test_an_invalid_report_ends_the_value_before_it():
    r = case("invalid")
    assert r["values"] == [26, 26, None, None, -49, -50]
    assert r["starts"] == [0, 48]
    # The order stops at the invalid report, and the next valid one starts without a riser from the old value.
    assert r["steps"] == [[0, 16, 26, False], [16, 32, 26, True], [48, 64, -49, False], [64, 80, -49, True], [80, 90, -50, True]]
    assert r["twice"] == [26, None, None, 26] and r["last"] == [26, None, None]
    assert r["inside"] == [None, -49] and r["readout"] == ["conn.of(conn.row.rpmX|rpm)　—"]


def test_transcript_lines_are_ordered_on_the_corrected_clock():
    assert case("cues") == [{"from": 3000, "to": 3000, "who": "A1", "text": "midships"},
                            {"from": 6000, "to": 7000, "who": "A2 pilot", "text": "starboard ten"}]


def test_painting_keeps_the_actual_value_on_top_and_inside_its_lanes():
    r = case("paint")
    assert r["lines"][:2] == [["dashed", 2], ["solid", 3]] and r["inside"]
    assert r["height"] == [148, 186]  # two lanes and the time labels; with the transcript strip
    assert "c04" in r["words"] and r["strip"] == ["words", "starboard t…", "midships"] and r["bars"] == [[55, 10], [150, 5]]
    assert case("scale") == [1, 0.5, 10, 15, 20, 30, 100, 150, 500]


def test_each_report_far_from_the_next_one_has_a_dot_and_the_title_says_how_often_they_come():
    r = case("sparse")
    tens = list(range(50, 830, 65))
    assert r["ten"] == {"title": "conn.of(conn.row.rpmS|rpm)", "words": ["conn.of(conn.row.rpmS|rpm)trend.every(10)"], "dots": [["#1c6dd0", tens]]}
    # An order and its answer, sent again and again, are steps; their reports are marked as well.
    assert r["step"]["words"] == ["telegraphd6|0trend.every(10)"] and r["step"]["dots"] == [["#5b6b6f", tens], ["#1c6dd0", tens]]
    # Dense values are drawn as before, and so are sparse ones where the reports are too close on the screen.
    assert r["second"]["words"] == [r["second"]["title"]] and r["second"]["dots"] == [] and r["narrow"]["dots"] == []
    assert r["twice"] == r["ten"]
    # One of two shafts every second: only the reports of the other are far apart. A lever that reports when it is moved has no interval.
    assert r["two"]["words"] == [r["two"]["title"]] and r["two"]["dots"] == [["#1c6dd0", tens]]
    assert r["moved"]["words"] == ["telegraphd6|0"] and len(r["moved"]["dots"][0][1]) == 10
    # A speed every 20 s, which had no line at all, and one every 5 s.
    assert r["speeds"] == [["#277a7b", 30, 27]]


def test_the_curves_are_saved_as_a_picture_as_they_are_on_the_page():
    r = case("picture")
    # Everything on the page at twice the density, the legend above it on a line of its own and a strip below; all of it on white.
    assert r["twice"] and r["size"] == [1780, 848] and r["below"] == 170
    assert r["legend"] == ["plot.key.sog", "plot.key.hdg", "plot.key.note"] and r["ground"] == {"kind": "rect", "ink": "#fff", "r": [0, 0, 1780, 848]}
    assert r["words"] == ["Speed & heading · MADE UP", "1970-01-01 00:00:00–00:10:00 (UTC+8)", "app.title v1.2.3"]
    assert r["saved"] == [["MADE UP_Speed_&_heading_19700101-000000-001000.png", "png"]] and r["note"].startswith("radar.saved")
    # The page is as before: not painted again, and a click still goes to the moment under the pointer.
    assert r["painted"] == 2 and r["clicked"] == 300


def test_the_distance_is_dashed_where_it_rests_on_a_course_over_the_ground():
    r = case("distance")
    assert r["headings"] == [["solid", [[0, 600]]]] and r["course"] == [["dashed", [[0, 600]]]]
    # The pieces meet; from 400 to 450 s nothing is known.
    assert r["both"] == [["solid", [[0, 199], [299, 399], [450, 499]]], ["dashed", [[199, 299], [499, 600]]]]
    assert r["keys"] == [["plot.key.dist"], ["plot.key.dist", "plot.key.distCog"], ["plot.key.distCog"]]


def test_going_astern_is_a_bar_at_the_foot_of_the_curve():
    r = case("astern")
    # The speed over ground has no sign. From 200 to 260 s and from 500 s on, on an axis of 800 pixels for ten minutes; a few seconds without a report part nothing.
    assert r["two"]["bars"] == [[316.7, 372, 80, 4], [716.7, 372, 133.3, 4]]
    assert r["two"]["picture"] == ["plot.key.sog", "plot.key.hdg", "plot.key.astern"]
    assert r["little"] == {"bars": [], "picture": ["plot.key.sog", "plot.key.hdg"]}, "less than half a knot against the heading is the scatter of the positions"


def test_the_curves_of_a_long_period_can_show_a_minute_on_either_side_of_the_position():
    r = case("range")
    assert r["choice"] == [False, [False, False, False]] and r["short"]
    # The first and last time below the plot, the place of the cursor and how often the plot was painted.
    assert r["whole"] == ["00:00", "03:00", 450, 1] and r["near"] == ["01:29:00", "01:31:00", 450, 2]
    # Only the reports of that part are drawn, one for every 10 s and the ones just outside.
    assert r["points"] == [15] and r["dots"] == [[], [["#1c6dd0", 14]]]
    # In the middle half nothing moves; past it the position is in the middle again, except at the ends.
    assert r["on"] == ["01:29:00", "01:31:00", 643, 2] and r["moved"] == ["01:29:40", "01:31:20", 450, 3]
    assert r["start"] == ["00:00:00", "00:02:00", 70, 4] and r["end"] == ["02:58:00", "03:00:00", 843, 5]
    # A click on the left edge goes to the start of the part shown.
    assert r["clicked"] == 10680 and r["back"] == ["00:00", "03:00", 450, 6]
    # The distance to the other ship has a scale for the part that is shown, too: in the last minute before they meet it is not a flat line at the foot.
    whole, near = r["apart"]
    assert whole[0] == ["0m", "5km", "10km", "15km", "20km"] and near[0] == ["0m", "100m", "200m", "300m"] and near[1] > 150, r["apart"]
    assert r["unknown"] == [[], 0], "no scale and no line where the distance is not known"


def test_the_time_of_the_accident_is_one_line_over_the_plot_and_all_lanes():
    whole, near, elsewhere = case("range")["accident"]
    # Painted last, over the plot and the lanes under it, and named once at the top.
    line = lambda x: [[["M", x, 8], ["L", x, 292], ["M", x, 316], ["L", x, 380]]]
    assert whole == [line(452), [[363, 19]], 2] and near == [line(650), [[561, 19]], 2]
    assert elsewhere == [[], [], 0], "not in the part shown"


def test_plot_shares_its_axis_cursor_and_readout_with_the_curves():
    plot, app = ((SRC / n).read_text(encoding="utf-8") for n in ("view_plot.js", "app.js"))
    # Read again after a clock correction, and painted again after a language change or an edited transcript.
    assert "if (trendFor !== from) {" in plot and "cuesFor = null; repaint();" in plot and "return { draw, refreshLanguage: repaint, transcriptChanged, windowLanes };" in plot
    assert "plot.refreshLanguage();" in app and "plot.transcriptChanged();" in app
    assert app.index("VDRConningView.create({ ...view, nav })") < app.index("VDRPlotView.create(")


def test_the_curves_in_the_second_window_go_on_while_this_one_is_covered():
    # Under another program this window counts as hidden and nothing is painted in it.
    assert case("covered") == {"here": 0, "second": 1}


def test_a_heading_near_north_is_one_curve_and_not_a_line_from_edge_to_edge():
    r = case("north")
    assert r["list"] == [[-1.5, 0, 1.5, None, -1], [-20, -10, 0, 10, 20, 30], [0, 100, 200, 300, 40], [10, 20], []]
    assert r["yaw"] == [["340°", "0°", "20°"], True] and r["left"] == [["340°", "0°", "20°"], True]
    assert r["below"] == [["340°", "360°", "20°"], True] and r["plain"][0] == ["100°", "120°", "140°"]
    # More than once round: from 0 to 360 as received, without a line where it passes north.
    assert r["round"] == [[f"{v}°" for v in range(0, 361, 40)], True]


def test_the_figures_of_a_low_chart_are_not_on_top_of_each_other():
    low, full = case("low")
    assert low[0][0] == [0, 10, 20] and low[1][0] == [0, 90, 180, 270, 360]
    assert full[0][0] == list(range(0, 25, 4)) and full[1][0] == list(range(0, 361, 40))
    assert min(gap for chart in (low, full) for _, gap in chart) >= 15
