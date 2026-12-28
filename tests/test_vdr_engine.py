"""Engine speed, telegraph, lever and thruster in the less common sentence forms, on invented sentences; the cases are in engine_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("engine_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_numbers_padded_with_spaces_are_read():
    r = case("padded")
    # An empty field and a number with a space inside are still not numbers.
    assert r["rpm"] == [[1, "E", 1, 51.5], [2, "E", 1, -12]]
    # Time, engine, lever, speed demand, location: without the location the last field is the engine.
    assert r["prc"] == [[5, 1, 37.5, None, ""], [6, 2, 40, None, "B"]]


def test_speeds_sent_under_an_identifier_stay_apart_and_an_over_range_value_is_no_speed():
    r = case("speeds")
    assert [x for x in r["rpm"] if x[2] == "TST1"] == [[t, "X", "TST1", v] for t, v in ((10, 60), (20, 60), (30, 20), (40, -30), (50, 0))]
    assert [x[3:] for x in r["rpm"] if x[2] == "TST2"] == [[62], [None, "invalid", 1639], [15], [-32], [0]]
    assert [x[3:] for x in r["rpm"] if x[2] == "FAST"] == [[1200], [1639]]
    assert {x[2] for x in r["rpm"]} == {"TST1", "TST2", "FAST"}
    # The name in the recording's own layout is quoted after the identifier; an input without one shows the identifier.
    assert r["at20"][:2] == [["轉速（c3・TST1，原廠名稱「TEST ANSWER」）", "60.0 rpm"], ["轉速（c3・TST2）", "無效（1639）"]]
    assert r["at30"][:2] == [["Rotational speed (c3, TST1, maker’s name “TEST ANSWER”)", "20.0 rpm"], ["Rotational speed (c3, TST2)", "15.0 rpm"]]
    # The invalid value is not drawn, and both shafts turning back are one place.
    assert r["drawn"] == [["rpmc3|X|TST1", 5], ["rpmc3|X|TST2", 4], ["rpmc6|X|FAST", 2]]
    assert r["reverse"] == [[40, 50, -32]]


def test_the_order_among_two_speeds_is_inferred_from_what_moves_first_and_stays():
    r = case("roles")
    assert r["found"] == {"c3 TST1": "actual", "c3 TST2": "order"} and r["mixed"] == 1
    assert r["first"] == {"c3 TST2": "order", "c3 TST1": "actual"} and r["invalid"] == r["found"]
    # The name from the layout stays as written, even when the values show it is the wrong way round.
    assert r["labels"] == ["轉速（TST1，原廠名稱「TEST ORDER」・推定為實際值）", "轉速（TST2，原廠名稱「TEST ANSWER」・推定為指令）"]
    assert r["english"] == ["Rotational speed (TST1, maker’s name “TEST ORDER”, inferred actual)", "Rotational speed (TST2, maker’s name “TEST ANSWER”, inferred order)"]
    # The legend of the curves has room for two of them: the identifier and the role.
    assert r["legend"] == ["TST1conn.sepconn.role.actual", "TST2conn.sepconn.role.order"]
    # Only the order is drawn as a dashed step line.
    assert r["drawn"] == [[False, False], [True, True]]
    # Each input is judged by itself.
    assert r["two_inputs"] == {"c3 TST1": "actual", "c3 TST2": "order", "c4 TST1": "", "c4 TST2": ""}


def test_two_speeds_that_do_not_show_which_is_the_order_stay_without_a_role():
    r = case("roles")["none"]
    assert len(r) == 12
    assert {name: roles for name, roles in r.items() if any(roles.values())} == {}


def test_telegraph_steps_sent_as_named_switches_match_the_standard_codes():
    r = case("telegraph")
    assert r["each"] == ["15", "14", "13", "12", "11", "00", "01", "02", "03", "04", "05"]
    # A moment with no step on keeps the last one; other switches are not steps.
    assert r["telegraph"] == [[10, "O", "03"], [10, "A", "03"], [20, "O", "14"], [20, "A", "03"], [30, "O", "14"], [30, "A", "14"], [50, "O", "00"], [50, "A", "00"]]
    assert r["events"] == [[20, "etl", "O", "14", "03"], [30, "etl", "A", "14", "03"], [50, "etl", "O", "00", "14"], [50, "etl", "A", "00", "14"]]
    assert r["at"] == [["俥鐘", "指令 全速後退／回應 半速前進"]]
    assert r["astern"] == [[20, 50, -4]]


def test_sentences_of_the_equipments_own():
    r = case("own")
    assert r["engine"] == [[t, "c7", n] for t, n in ((1, 310), (2, 310), (3, 305), (4, 300), (5, 300), (6, 300), (7, 300), (8, 290), (9, 290), (10, 290), (11, 310))]
    # Turning before any clutch was seen: the direction is not known. It holds while the shaft runs down, and right after
    # the other clutch engages until the next reading. Another checksum, a short field or another talker: not this form.
    assert r["shaft"] == [[2, 0], [3, 0], [4, 0], [5, 80], [6, 80], [7, 20], [8, 20], [9, -70], [10, -70], [11, 0]]
    assert r["rudder"] == [[2, "c9", 5.5], [3, "c9", -12], [3, "c2", -11.5]]
    assert r["streams"] == [["c2", ["steering"], ["AGRSA 1"]], ["c7", ["rpm"], ["RYRCS 13", "ZZRCS 1"]], ["c9", ["steering"], ["LDXA 3"]]]


def test_telegraph_positions_sent_as_codes_are_read_from_the_input_named_so():
    r = case("codes")
    # An auxiliary telegraph and a telephone are something else.
    assert r["bells"] == ["c4", "c5", "c8"] and r["unnamed"] == 0
    # Not a code of a telegraph, or not the second identifier: no report.
    assert r["telegraph"][0] == [[10, "O", "00"], [10, "A", "00"], [20, "O", "01"], [20, "A", "00"], [21, "O", "02"], [21, "A", "00"], [23, "O", "02"], [23, "A", "02"],
                                 [40, "O", "13"], [40, "A", "02"], [44, "O", "13"], [44, "A", "13"]]
    assert r["telegraph"][1] == [[10, "A", "03"], [10, "O", "03"], [20, "A", "03"], [20, "O", "05"], [22, "A", "05"], [22, "O", "05"]]
    assert [e for e in r["events"] if e[1] == "c4"] == [[20, "c4", "etl", "O", "01", "00"], [21, "c4", "etl", "O", "02", "01"], [23, "c4", "etl", "A", "02", "00"],
                                                       [40, "c4", "etl", "O", "13", "02"], [44, "c4", "etl", "A", "13", "02"]]
    assert r["at"][0] == ["俥鐘（c4）", "指令 半速後退／回應 慢速前進"] and r["astern"][0][0] == 40
    assert r["streams"] == [["c4", ["telegraph"], 6], ["c5", ["telegraph"], 3], ["c6", [], 0]]


def test_alarms_with_the_fields_of_alr_are_read_whatever_the_address():
    r = case("alarms")
    assert r["events"] == [[2, "alr", "PZ", "TA02", "A", "V", "TEST FAN"], [3, "alr", "PZ", "TA01", "A", "V", "TEST PUMP"]]
    assert r["telegraph"] == 0 and r["uses"] == ["alerts"]


def test_short_thruster_and_speed_log_sentences():
    r = case("short")
    # Four fields say neither speed nor pitch and no unit: the value is shown as sent. Not valid or empty: no report, and the end of the value before it.
    assert r["thruster"] == [[1, 1, "order", -33.5, None, None], [1, 1, "response", -30, None, None], [1, 2, "order", None, 40, 10]]
    assert r["log"] == [[[7.5, None, None], [None, None, None]], [[-1.5, 0.3, None], [6, None, None]]]
    second = ["側推器 2", "指令 螺距 右 10.0° 轉速 40%（駕駛台）／回應 —"]
    assert r["at"][0][:2] == [["側推器 1", "指令 −33.5／回應 −30.0"], second]
    assert r["at"][1] == [["側推器 1", None], second, ["計程儀（in c5）", "對水 後退 1.5・橫移 右 0.3 節 · 對地 前進 6.0 節"]]


def test_the_stream_list_names_the_use_and_a_named_input_stays_beside_an_identifier():
    r = case("uses")
    # Only the sentences that hold a speed or a step count; a damaged one does not.
    assert r["streams"] == [["c3", ["rpm", "telegraph"], 2], ["c4", [], 0], ["c5", [], 0]]
    assert r["rpm"] == [[0, "I", 0, 55], [1, "X", "TST1", 60], [9, "I", 0, 56]]
