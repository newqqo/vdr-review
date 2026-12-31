"""Analog inputs and sensor contacts (src/inputs.js) and where they are shown, on invented settings; the cases are in inputs_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("inputs_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_only_a_clear_name_and_unit_makes_an_input_a_rudder_an_order_or_a_speed():
    r = case("kinds")
    used = {name: kind for name, kind in r.items() if kind}
    assert used == {"RUDDER ANGLE|": "rudder", "Rudder response|DEG": "rudder", "STEERING GEAR ORDER|": "order", "RUDDER COMMAND|deg": "order",
                    "ROTATE SPEED|R/MIN": "rpm", "SHAFT TACHOMETER|rpm": "rpm"}
    # Not a speed in revolutions, not the ship's own shaft, not an angle, or an order nobody can place.
    assert {"SHAFT TACHOMETER|", "TACHOMETER|%", "BOW THRUSTER RPM|rpm", "RUDDER|V", "AUTOPILOT / ORDER|"} <= set(r) - set(used)


def test_volts_follow_the_calibration_of_their_block_and_stop_at_the_limits():
    rudder, renamed, tank = case("volts")
    assert (rudder["key"], rudder["kind"], rudder["scaled"]) == ("a3", "rudder", True)
    # Beyond the second point the line goes on; at full scale either way there is no value; from 20 s a new calibration applies.
    assert [value for _, _, value in rudder["samples"]] == [0, 20, None, None, 20, 30]
    assert (renamed["key"], renamed["name"], renamed["samples"]) == ("a3.2", "STERN GAUGE", [[41, 2, 20]])
    assert tank["scaled"] is False and tank["samples"] == [[1, 1.5, None]]


def test_counts_are_read_on_the_recorded_curve_only():
    r = case("counts")
    # A stopped shaft reads a little under its zero point; 5% beyond either end is the end value, further out is no value.
    assert r["values"] == {"0": None, "1": None, "899": None, "900": 0, "1000": 0, "1500": 50, "2500": 140, "3000": 180, "3100": 180, "3101": None, "4095": None}
    # A curve that covers the whole converter still gives no value at the converter's own limits.
    assert r["none"] is None and r["whole"] == [None, -34.983, 35, None]


def test_the_sensor_map_keeps_what_can_be_read_and_guesses_nothing():
    r = case("settings")
    assert r["curves"] == [[[100, 0], [200, 10], [300, 30]], [[100, 0], [200, 10]], None, None, None, None, None]
    assert r["list"] == [[1, "c1", "0101", "A", "OPEN", "SHUT"], [2, "c1", "0102", "B", "", ""]]


def test_a_first_state_and_a_pause_are_not_changes():
    r = case("contacts")
    # Off from 1 s, on at 3 s; the same state after a pause is no change, another one after a pause is.
    assert r["states"] == [[1, [[1, 0, 2, True], [3, 1, 3, False], [100, 1, 100, True], [200, 0, 260, False]]]]
    assert r["analog"] == [["a3", "rpm", [[1, 1500, 50]]]] and r["ports"] == ["c1"]
    assert r["nothing"] is None  # transducers of another device
    # The change at 200 s was seen only when the reports came back. All the time: 20 changes, less than three minutes apart on average.
    assert r["late"] == [[200]] and r["busy"] == [False, True, False]


def test_the_same_sentence_from_two_inputs_is_read_for_each():
    r = case("alike")
    steps = [[k * 1500, k % 2] for k in range(6)]
    assert r["level"] == [18000, True] and r["depth"] == [9000, True] and r["contact"] == [steps]
    assert r["points"] == [[[0, 1]], steps] and r["used"] == [["c8", 9000], ["c9", 9000]]
    assert r["lamps"] == ["TEST LAMP [c6]", "TEST LAMP [c7]"] and r["lit"] == [steps, steps]
    # Also while the wanted ones are picked out of all, the page gets its turn.
    assert r["turns"] == 63000 // 4096


def test_contacts_of_a_danelec_recording_and_the_ones_that_change_all_the_time():
    r = case("points")
    assert r["nothing"] is None and r["ports"] == [["d9", 45]]
    # Contacts with one name are told apart by group and number, and by input where those are the same too.
    assert r["names"] == [["TEST DOOR", "0A-2"], ["TEST ORDER", "0A-23"], ["TEST PUMP [d9 0B-14]", "0B-14"], ["TEST PUMP [c3 0B-14]", "0B-14"], ["PAST THE END", "0A-30"]]
    # Records in the order of their times; damaged, short and other sentences are not read.
    assert r["states"] == [[1, 2, [[1, 0, 2, True], [3, 1, 49, False]]], [2, 40, [[1, 0, 10, True], [11, 1, 11, False]]], [3, 1, [[1, 1, 1, True]]]]
    # Those that changed come first, each with its number of changes.
    assert r["now"] == "TEST DOOR|SHUT|00000003|1|\nTEST ORDER|OFF|00000020|39|\nTEST PUMP [d9 0B-14]|RUN|00000001 或更早||\n"
    assert "共 40 次" in r["all"] and "其中 1 個變化頻繁（39 次），不列入事件" in r["all"]
    assert r["events"] == [["TEST DOOR", "", "OPEN → ", "SHUT"]] and r["source"] == "PDAND 0A-23"
    assert r["one"].startswith(" · TEST ORDER 全部") and r["one"].count("→") == 39
    assert r["back"].count("→") == 1 and "TEST DOOR|OPEN → SHUT" in r["back"]


def test_switches_and_digit_fields_named_by_a_layout():
    r = case("switches")
    assert r["states"] == [[1, [[1, 1], [2, 0]]], [3, [[1, 1], [2, 0]]]]
    assert r["slow"] == [750, [[0, 0, 500, True], [700, 1, 700, False], [705, 0, 1705, False], [9000, 0, 9000, True]]]
    assert r["sources"] == ["XDR 77", "XDR 78", "QQABC 2", "QQABC 9"] and r["ports"] == [["c9", 4]]


def test_sentences_without_a_checksum_keep_their_last_field_whole():
    r = case("bare")
    assert r["checked"] == r["bare"] == [[["Synthetic contact 1"], [[1]], [[[1, 1500, 50], [1, 2000, 100]]]], [["TEST DOOR"], [[1]], []], [["TEST LAMP A", "TEST LAMP B"], [[1], [0]], []]]


def test_a_change_between_two_milliseconds_is_shown_when_it_is_gone_to():
    # At 2 s, at 2.000457 s where the contact changes, and at 2.5 s.
    assert case("fraction") == ["TEST DOOR|OPEN|00000001 或更早|1|\n", *["TEST DOOR|SHUT|00000002|1|\n"] * 2]


def test_a_sentence_with_several_kinds_of_values_counts_once():
    # Three sentences: a shaft speed with a contact, the contact with a named switch, the switch alone. Every value is read all the same.
    assert case("counted") == {"engine": 1, "contacts": [["c9", 1]], "switches": [["c9", 1]], "states": [[1], [0, 1]]}


def test_switches_that_carry_their_name_in_the_sentence():
    r = case("named")
    assert r["nothing"] is None and r["ports"] == [["7", 5], ["8", 1]]
    # A sentence that also has a step of the telegraph is counted there, and not a second time as switches.
    assert r["apart"] == [["7", 4], ["8", 1]]
    assert r["list"] == [[0, "QLC", "Test lamp A [7]"], [1, "QLC", "Test lamp B [7]"], [2, "ZZXDR", "ROOM CONTROL"], [3, "QLC", "Test lamp A [8]"], [4, "QLC", "Test lamp B [8]"]]
    assert r["states"] == [[[1, 1, 4, True]], [[1, 2, 2, True], [3, 1, 4, False]], [[3, 0, 3, True]], [[4, 2, 4, True]], [[4, 2, 4, True]]]
    # The state numbers stay as they are; the one that changed comes first.
    assert r["alone"].startswith("QLC｜Test lamp B [7]|狀態 1|00000003|1|\nQLC｜Test lamp A [7]|狀態 1|00000001 或更早||\n") and r["note"].startswith("句子裡自帶名稱的開關")
    # Beside the states a FURUNO recorder keeps itself.
    assert "FIRE｜ZONE 1|Closed|" in r["beside"] and r["beside"].count("QLC｜") == 4
    assert r["both"].startswith("名稱與狀態文字取自錄音內的設定。 句子裡自帶名稱的開關")
    assert r["rows"] == [["FIRE｜ZONE 1", "", "— → ", "Closed"], ["QLC｜Test lamp B [7]", "", "狀態 2 → ", "狀態 1"]]
    assert r["from"] == [["contact", "QLC Test lamp B"], ["digital", "Digital 1"]]
    # Only the last digit of the checksum, after a zero: read if it agrees, and in this form only.
    *sums, names, states = r["short"]
    assert sums == ["59", "58", "5E"] and names == ["TEST CALLS"] and states == [[1]]
    # A watch alarm: one state to a sentence, listed with the contacts that the settings name.
    source, now, note, rows = r["watch"]
    assert source == ["ZZXDR TEST AUTO"] and now.startswith("ZZXDR｜TEST AUTO|狀態 0|00000002|1|") and "Test port|SHUT|00000001 或更早|" in now
    assert "句子裡自帶名稱的開關" in note and rows == [["ZZXDR｜TEST AUTO", "", "狀態 1 → ", "狀態 0"]]


def test_inputs_stand_in_only_where_there_is_no_sentence():
    r = case("fill")
    assert r["none"] == {"rudder": [["a1", 10, True]], "order": [["a2", 20, True]], "rpm": [["a3", "I", 60]]}
    assert r["own"] == {"rudder": [["d5", 8, False]], "order": [["a2", 20, True]], "rpm": [["d6", "S", 75]]}


def test_a_signed_angle_names_no_side_anywhere():
    r = case("views")
    assert r["list"] == "舵角（RUDDER RESPONSE）|−25.0°|舵令（STEERING GEAR ORDER）|−20.0°|轉速（SHAFT SPEED）|75.0 rpm|"
    assert r["bar"] == ["track", "plain"] and r["words"] == "▼ 舵令 −20.0° 舵角 −25.0° · RUDDER RESPONSE −35° 0 +35°"
    assert r["lane"] == {"sided": False, "signed": True, "range": [-35, 35], "ticks": ["−20°", "0", "+20°"], "text": "−4.3°"}
    assert [x[0] for x in r["lanes"]] == ["rudder", "rpmI"]
    # 25 degrees is short of 30: the list goes down to the largest angle there was.
    assert r["found"] == [["plus", [[40, 59, 35]]], ["minus", [[20, 40, -25]]], ["reverse", []]]


def test_a_sign_is_not_drawn_beside_a_side():
    r = case("mixed")
    assert r["sided"]["list"] == "舵角|左 9.0°|舵令（STEERING GEAR ORDER）|+20.0°|"
    assert r["sided"]["bar"] == "舵角 左 9.0° 左 35° 0 右 35°" and r["sided"]["lane"] == [True, False, "trend.actual"]
    assert r["alone"]["bar"] == "▼ 舵令 +20.0° −35° 0 +35°" and r["alone"]["lane"][:2] == [False, True]


def test_the_panel_shows_state_value_and_what_is_not_known():
    r = case("panel")
    assert r["hidden"] is False and r["closed"] is None
    assert r["early"] == {"now": "NFU PORT|RELEASED|00000001 或更早|1|\nPANEL|狀態 0|00000001 或更早||\n",
                          "analog": "SHAFT SPEED|50.0 R/MIN|1500|\nTANK|沒有換算設定|700|\n"}
    assert r["late"]["now"].startswith("NFU PORT|PUSHED|00000011|1|\n") and r["late"]["analog"].startswith("SHAFT SPEED|超出範圍|4095|\n")
    # After a minute without a report the last state is not carried on.
    assert r["ended"]["now"] == "NFU PORT|—|00000030 之後沒有回報|1|\nPANEL|—|00000030 之後沒有回報||\n" and "（2 分 50 秒前）" in r["ended"]["analog"]
    assert "數位輸入 2 個；載入時段內 1 個有變化，共 1 次" in r["all"]
    assert r["rows"] == [["NFU PORT", "", "RELEASED → ", "PUSHED"]] and (r["origin"], r["source"]) == ("contact", "XDR 0101")


def test_inputs_with_one_name_are_told_apart_by_their_numbers():
    r = case("sameName")
    names = ["LEVEL (數位輸入 3)", "LEVEL (數位輸入 10)", "TANK｜LEVEL", "DOOR"]
    assert [line.split("|")[0] for line in r["now"].splitlines()] == names
    # The events and their file write category and name, and have the numbers too.
    assert r["rows"] == ["LEVEL｜LEVEL (數位輸入 3)", "LEVEL｜LEVEL (數位輸入 10)", "TANK｜LEVEL", "DOOR｜DOOR"] * 2


def test_furuno_states_still_hold_until_the_next_record():
    r = case("furuno")
    assert r["early"] == {"now": "FIRE｜ZONE 1|Closed|00000001|2|\n", "analog": "RUDDER ANGLE|−12.5°|−2.50 V|\n"}
    assert r["late"]["now"] == "FIRE｜ZONE 1|Opened|00000020|2|\n" and "(7 min 50 s old)" in r["late"]["analog"]
    assert "2 changes in total" in r["all"] and (r["origin"], r["source"]) == ("digital", "Digital 1")
