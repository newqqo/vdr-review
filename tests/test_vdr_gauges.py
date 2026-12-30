"""The pictures of the ship-state panel (src/view_gauges.js) on synthetic sentences; the cases are in gauge_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("gauge_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_wind_arrow_points_at_the_ship_from_where_the_wind_comes():
    r = case("wind")
    # The tip lies on the side the wind comes from: ahead at the top, starboard at the right. The ship is at 100, 100.
    assert r["bow"] == [["wind", 100, 35]] and r["starboard"] == [["wind", 165, 100]] and r["port"] == [["wind", 35, 100]]
    # True and theoretical wind stay in the text row; before the first report there is no arrow.
    assert r["other"] == "" and r["before"] == ["風 —"]


def test_sideways_speed_has_a_side_and_a_place():
    r = case("speed")
    marks, words, text = r["both"]
    assert [m[0] for m in marks] == ["ink", "port shaft", "port", "stbd shaft", "stbd"]
    assert marks[2][1] < 100 < marks[4][1] and marks[2][2] < marks[4][2]  # bow to port, stern to starboard
    assert words == ["12.1", "左 0.4", "右 0.3", "對地速度（節）"]
    assert "計程儀（in l）" in text and "對地 前進 12.1・橫移 左 0.4・船艉橫移 右 0.3 節" in text and "VBW" not in text
    # A single sideways speed is drawn amidships, going astern points down, and it is through the water here.
    assert r["one"][0][-1][2] == 86 and r["one"][0][0] == ["ink", 100, 118] and r["one"][1] == ["1.2", "右 0.5", "對水速度（節）"]
    assert "對水 後退 1.2・橫移 右 0.5 節" in r["one"][2] and "對地" not in r["one"][2]
    # A log without sideways speed has no picture; an invalid report shows no value instead of the previous one.
    assert r["ahead"][0] == "" and "對水 前進 9.0 節" in r["ahead"][1]
    assert r["invalid"][0] == [] and r["invalid"][1] == ["對地速度（節） —"] and "對地 — 節" in r["invalid"][2]
    assert "計程儀 VD（in l）" in r["sameInput"] and "計程儀 VM（in l）" in r["sameInput"]


def test_rudder_bar_shows_side_order_every_input_and_age():
    r = case("rudder")
    marks, words = r["order"]
    # 35 degrees are 88 units: 12 to port ends at 69.8, the order of 17.5 to port is at 56.
    assert marks == [["port", 69.8, 9, 30.2], ["ink", 56, 9]] and words[:2] == ["▼ 舵令 左 17.5°", "舵角 左 12.0°"]
    assert [m[0] for m in r["inputs"][0]] == ["stbd", "stbd", "port"]
    assert r["inputs"][1][:3] == ["舵角 右 8.0° · in a", "右舷舵 右 21.0° · in b", "左舷舵 左 3.0° · in b"]
    # The scale is fixed for the whole recording, so the bar does not rescale during playback.
    assert r["wide"][1][-3:] == ["左 70°", "0", "右 70°"]
    # The same 10 s limit as the text rows.
    assert r["old"][0][0][0] == "stbd old" and "11 秒前" in r["old"][1][0] and r["limit"][0][0][0] == "stbd"
    # Past it the picture is pale at once; the row gives the age in whole seconds, so from 10.5 s on.
    assert r["between"] == [["stbd old", False], ["stbd old", True]]


def test_telegraph_keeps_order_answer_and_engines_apart():
    r = case("telegraph")
    # Engine 1: answer half ahead, order slow ahead, two steps apart by one row; engine 2: slow astern.
    assert r["now"]["lit"] == [["lit", "半速 HALF"], ["lit", "慢速 SLOW"]]
    assert [m[0] for m in r["now"]["marks"]] == ["ahead on", "ink", "astern on"]
    assert all(m[0].endswith(" old") for m in r["later"]["marks"]) and "2 分 29 秒前" in r["later"]["keys"][0]
    assert ["stop on", 1, 76, 153] in r["stop"]["marks"] and ["lit", "停俥 STOP"] in r["stop"]["lit"]
    # A report without a lever position leaves the ladder unmarked, like the text row; without any position there is no ladder.
    assert r["noLever"]["lit"] == [["now", "慢速 SLOW"]] and r["subOnly"] == ""
    # The steps carry the English words of a bridge telegraph in every language.
    english = ["AHEAD", "ASTERN", "NAV FULL", "FULL", "HALF", "SLOW", "DEAD SLOW", "STOP", "DEAD SLOW", "SLOW", "HALF", "FULL", "CRASH"]
    assert r["locales"]["en"][1:] == english
    for locale in ("zh-TW", "ja", "zh-CN"):
        assert all(shown.endswith(" " + word) for shown, word in zip(r["locales"][locale][1:], english, strict=True)), locale


def test_closed_panel_draws_nothing_and_opening_it_draws_the_current_moment():
    r = case("closed")
    assert r["before"] == {"conningGauges": 0, "conningRudder": 0, "conningList": 0}
    assert r["opened"] == r["after"] == {"conningGauges": 1, "conningRudder": 1, "conningList": 1}
    assert list(r["none"]) == ["conningList"]


def test_rudders_telegraphs_and_thrusters_with_one_name_have_a_row_each():
    r = case("pairs")
    assert r["rudder"] == ["舵角（in c1 AG）: 右 10.0°", "舵角（in c1 II）: 左 20.0°"] and r["one"] == ["舵角: 右 10.0°"]
    assert r["bars"] == ["舵角 右 10.0° · in c1 AG", "舵角 左 20.0° · in c1 II"]
    # The bars and the values below them are in the order of the inputs, whichever was heard first.
    assert r["late"] == [["舵角（in c1）: 左 20.0°", "舵角（in c2）: 右 10.0°"], ["舵角 左 20.0° · in c1", "舵角 右 10.0° · in c2"]]
    assert [row.split(":")[0] for row in r["telegraph"]] == ["俥鐘（II）", "俥鐘（RC）"]
    # An order from one device and its answer from another belong together, on one input or on two.
    assert len(r["answered"]) == 1 and "指令＝回應" in r["answered"][0]
    assert r["apart"] == ["側推器 1: 指令 螺距 右 50.0%（駕駛台）／回應 螺距 右 48.0%"]
    assert r["thrusters"] == ["側推器 1（in c4）: 指令 —／回應 螺距 右 50.0%", "側推器 1（in c9）: 指令 螺距 左 45.0%（駕駛台）／回應 螺距 左 40.0%"]
    assert r["talkers"] == ["側推器 1（in c4 ER）: 指令 —／回應 螺距 右 50.0%", "側推器 1（in c4 II）: 指令 —／回應 螺距 左 40.0%"]


def test_two_instruments_of_one_kind_have_a_row_each():
    r = case("instruments")
    assert r["both"] == ["轉向率（in c1）: 右 5.0°/分", "轉向率（in c2）: 左 2.0°/分", "風（in c1）: 相對風 090°・10.0 kn", "風（in c2）: 相對風 100°・12.0 kn",
                         "水深（in c1 SD）: 換能器下 20.0 m", "水深（in c1 VD）: 換能器下 30.0 m"]
    # The arrow is that of the first one, which is named.
    assert r["picture"] == ["相對風 090°・10.0 kn in c1"]
    # Relative wind from one input and true wind from another, or two references of depth, are not two of a kind.
    assert r["one"] == ["轉向率: 右 5.0°/分", "風: 相對風 090°・10.0 kn · 理論風（相對船艏）080°・12.0 kn", "水深: 換能器下 20.0 m · 水面下 28.6 m"]
    assert [x.split(" · ")[1] for x in r["heading"]] == ["設定航向 10.0°", "設定航向 10.0° M"]


def test_levers_of_two_places_sent_in_turn_are_two_telegraphs():
    r = case("places")
    room = "俥鐘（機控室）: 指令 停俥・備俥（S/B）／回應 尚無紀錄"
    assert r["rows"][0] == r["rows"][1] == ["俥鐘（駕駛台）: 指令 全速前進・備俥（S/B）／回應 尚無紀錄", room]
    assert r["rows"][2] == ["俥鐘（駕駛台）: 指令 半速前進・備俥（S/B）／回應 尚無紀錄", room]
    assert r["ladders"] == [[["俥鐘（駕駛台）", "俥鐘（機控室）"], 2]] * 2
    # The command that moves to a wing and back stays one telegraph, which names the place, however often it moves.
    assert r["berth"] == [["俥鐘: 指令 微速後退・備俥（S/B）（右翼台）／回應 尚無紀錄"], ["俥鐘: 指令 停俥・備俥（S/B）（駕駛台）／回應 尚無紀錄"]]
    assert r["moved"] == [[f"俥鐘: 指令 全速前進・備俥（S/B）（{place}）／回應 尚無紀錄"] for place in ("駕駛台", "右翼台")]


def test_two_devices_with_one_number_or_one_function_keep_their_own_rows():
    r = case("devices")
    # The same at any moment, whichever device was heard last.
    for kind in ("rpm", "prc", "steer", "strip", "orders"):
        assert r[kind][0] == r[kind][1], kind
    assert r["rpm"][0] == ["主機轉速（主機 1・ER）: 500.0 rpm", "主機轉速（主機 1・II）: 0.0 rpm"]
    assert r["prc"][0] == ["推進指令（ER）: 俥鐘手柄 50%（駕駛台）", "推進指令（II）: 俥鐘手柄 0%（駕駛台）"]
    assert r["steer"][0] == ["操舵模式（in h1）: 自動（外部航向） · 設定航向 90.0°", "操舵模式（in h2）: 手動"]
    assert r["strip"][0] == "自動（外部航向） · 設定航向 90.0°（in h1） · 手動（in h2）"
    assert r["orders"][0] == [["▼ 舵令 0.0° · in o1", "▼ 舵令 左 20.0° · in o2", "舵角 右 5.0°"], [["ink", 100, 9], ["ink", 49.7, 9]]]


def test_of_two_rudders_the_one_without_an_angle_keeps_its_place():
    both, one = case("twin")
    assert both[0] == ["舵角: 右舷舵 右 5.0°／左舷舵 左 15.0°", "舵令: 右舷舵 右 4.0°／左舷舵 左 14.0°（駕駛台）"]
    assert one[0] == ["舵角: 右舷舵 —／左舷舵 左 15.0°", "舵令: 右舷舵 —／左舷舵 左 14.0°（駕駛台）"]
    assert one[1] == ["▼ 舵令 — / 左 14.0°", "右舷舵 —", "左舷舵 左 15.0°"]
    # The order for the port rudder is not marked on the bar of the starboard one.
    assert [m[0] for m in both[2]] == ["stbd", "ink", "port", "ink"] and one[2] == [["port", 62.3, 9, 37.7], ["ink", 64.8, 9]]


def test_the_panel_is_there_for_a_recording_with_the_speed_alone():
    assert case("speedOnly") == [False, True, True]


def test_a_tooltip_is_brought_up_to_date_when_the_mouse_leaves_the_value():
    r = case("tooltip")
    assert r["early"] == 0 and len(r["after"]) == 1 and r["after"][0][0] is True
    assert "00:00:04.000Z · 0.500 s" in r["after"][0][1]


def test_going_astern_over_the_ground_is_said_on_the_strip_and_in_no_export():
    r = case("astern")
    # Half a knot or more against the heading; less is the scatter of the positions, and without a heading nothing is known.
    assert [strip for strip, *_ in r["out"]] == ["6.2 kn 後退", "0.4 kn", "4.0 kn", "4.0 kn 後退", "4.0 kn", "6.2 kn"]
    # The transcript export, the table copied from the events and the video.
    assert [others for _, *others in r["out"]] == [[value] * 3 for value in ("6.2 kn", "0.4 kn", "4.0 kn", "4.0 kn", "4.0 kn", "6.2 kn")]
    assert r["said"] == ["6.2 kn 後退", "6.2 kn astern", "6.2 kn 後進", "6.2 kn 后退"]


def test_an_age_is_in_minutes_and_hours_on_the_screen_and_in_seconds_in_every_export():
    soon, later, much_later = case("ages")
    assert soon["strip"][0].endswith("（40 秒前）") and "前）" not in soon["strip"][1]
    for shown, age, seconds in ((later, "（32 分 50 秒前）", "（1970 秒前）"), (much_later, "（5 小時 10 分前）", "（18608 秒前）")):
        rudder, bell = shown["strip"]
        assert rudder.endswith(age) and bell.count(age) == 2 and shown["panel"] == [age] * 3 and age in shown["bar"] and all(x.endswith(age) for x in shown["keys"]) and len(shown["keys"]) == 2, shown
        # The transcript export, the table copied from the events and the video: rudder and telegraph.
        assert [x.count(seconds) for x in shown["exports"]] == [1, 2] * 3 and age not in "".join(shown["exports"]), shown


def test_a_value_written_as_zero_has_no_side_and_a_heading_is_never_360():
    r = case("small")
    assert r["rows"] == ["舵角: 0.0°", "操舵模式: 自動（外部航向） · 設定航向 0.0°", "軸轉速: 0.0 rpm 螺距 0.0%", "推進指令: 俥鐘手柄 0%（駕駛台）", "轉向率: 0.0°/分",
                         "AGHTD 艏向（in a）: 0.0° T", "計程儀（in l）: 對水 0.0・橫移 0.0 節"]
    assert r["bar"] == "舵角 0.0°" and r["ship"][:2] == ["0.0", "0.0"]
    assert r["strip"] == ["0.0°", "0.0°", "5.0 kn", "0.0 kn"] and r["curves"] == ["0.0°", "0.0 rpm", "-0.4%", "0.0°/分"]


def test_another_place_of_command_without_an_order_leaves_the_one_that_stands():
    assert case("otherPlace") == [["右 20.0°（駕駛台）"] * 2 + ["—"], ["俥鐘手柄 20%（駕駛台）"] * 2 + ["—"], ["指令 轉速 右 20%（駕駛台）／回應 —"] * 2 + ["—"]]


def test_a_value_ends_when_its_instrument_says_that_it_has_none():
    r = case("ended")
    before, first, last, after = r["at"]
    # Rows, pictures, curves and the wind of the values table; the heading is still sent.
    heading = r["labels"].index("AGHTD 艏向（in a）")
    assert "—" not in before["rows"] and before["ship"] and None not in before["curves"] + before["wind"]
    for at in (first, last):
        assert [x for i, x in enumerate(at["rows"]) if i != heading] == ["—"] * 10 and at["rows"][heading] == "90.0° T"
        assert at["ship"] == 0 and at["bar"] == ["▼ 舵令 —", "舵角 —"] and set(at["curves"] + at["wind"]) == {None}
    # The next valid report is there at once.
    assert after["rows"][:3] == before["rows"][:3] and after["curves"] == [20, 90, 80, 50, 40, 30, 20]
    # The list of values holds valid reports only. Of two instruments, the one without a value keeps its place.
    assert set(r["lengths"].values()) == {14, 20} and r["both"] == ["右 20.0°（in a） · 右 5.0°（in b）", "—（in a） · 右 5.0°（in b）"] and r["brief"] == "— · 右 5.0°"


def test_an_override_is_the_steering_mode_and_a_value_beyond_100_percent_is_kept():
    r = case("beyond")
    chosen = "操舵模式: 自動（外部航向） · 設定航向 90.0°"
    assert r["steer"] == [chosen, "操舵模式: 超控（手動）", chosen] and r["events"] == [[5, "O"], [10, "H"]]
    assert r["engine"] == ["軸轉速（軸 1）: 螺距 -100.4%", "推進指令: 俥鐘手柄 -100%（駕駛台）"]
    # Amidships has no side; any other angle without one is not guessed.
    assert r["orders"] == [-10, 0, None]


def test_a_log_that_goes_astern_is_the_same_speed_everywhere_from_second_to_second():
    r = case("turns")
    # The strip, the video, the transcript export, the values table, the curves and what is looked for all read the merged speed; the panel has the log's own sentence.
    assert [r[place] for place in ("strip", "video", "transcript")] == [["-4.2 kn"]] * 3
    assert [r[place] for place in ("values", "curve", "found")] == [[-4.2]] * 3
    assert len(r["panel"]) == 1 and "對水 後退 4.2" in r["panel"][0]
