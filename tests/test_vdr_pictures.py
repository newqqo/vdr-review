"""The pictures of radar and ECDIS: from one to the next, their own time, the screens in the enlarged view, and the sign that one was saved; the cases are in pictures_cases.cjs."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("pictures_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_after_a_jump_back_the_later_picture_does_not_stay_on_show():
    r = case("jumpBack")
    assert (r["next"], r["few"], r["back"], r["first"], r["far"], r["paused"]) == (6, 1, None, None, None, None)
    assert r["large"] == [6, 6, 6, 6, None, None], "in the enlarged view: one on, one back, far away; each paused and playing"


def test_the_buttons_go_from_picture_to_picture_to_the_end_and_back():
    r = case("steps")
    # Three pictures have one time and one says "no input": neither holds the buttons. One from before the period shows at its start; one after it is not reached.
    assert r["all"] == {"start": [False, True], "next": [5, 20, 35, 50], "back": [35, 20, 5, -10], "focus": [True, True]}
    assert r["received"]["next"] == [5.75, 20.75, 35.75, 50.75] and r["received"]["back"] == [35.75, 20.75, 5.75, -9.25]
    # Before the first picture there is nothing to go back to.
    assert r["first"] == {"start": [False, True], "next": [5, 20], "back": [5], "focus": [True, True]}
    assert r["same"], "of several pictures with one time the last is shown"


def test_pictures_with_times_between_two_milliseconds_are_shown_one_by_one():
    assert case("fraction") == [2.000457, 17.000457, 32.000457, 17.000457]


def test_zoom_and_place_stay_from_picture_to_picture():
    r = case("zoom")
    kept = ["150%", "translate(-250px,-200px) scale(1.5)", False]
    assert r["before"] == r["back"] == kept
    # The picture on show stays until the next one is read: nothing jumps under the mouse.
    assert r["during"] == r["after"] == [*kept, True]
    assert r["other"] == ["100%", "", False], "another screen begins at its whole picture"


def test_the_time_of_the_picture_stands_first_with_what_playback_is_past_it():
    r = case("time")
    assert r["zh-TW"] == ["Radar 1 畫面時間 2031-04-06 07:00:08.250 · 播放位置前 16 秒 · VDR 收到時間 07:00:09 · 收到時間差 0.8 秒", "07:00:08 · 前 16 秒"]
    assert r["en"] == ["Radar 1 Image time 2031-04-06 07:00:08.250 · 16 s before the playback position · VDR receive time 07:00:09 · Receive delay 0.8 s", "07:00:08 · 16 s before"]
    assert r["ja"] == ["Radar 1 画面時刻 2031-04-06 07:00:08.250 · 再生位置の 16 秒前 · VDR 受信時刻 07:00:09 · 受信時刻差 0.8 秒", "07:00:08 · 16 秒前"]
    assert r["zh-CN"] == ["Radar 1 画面时间 2031-04-06 07:00:08.250 · 播放位置前 16 秒 · VDR 收到时间 07:00:09 · 收到时间差 0.8 秒", "07:00:08 · 前 16 秒"]
    # No difference, no words about it; a narrow picture has the rest in its tooltip.
    assert r["on"] == ["畫面時間 2031-04-06 07:00:08.250 · VDR 收到時間 07:00:09 · 收到時間差 0.8 秒", "07:00:08"]
    assert r["bold"] and r["tip"] == "畫面時間 2031-04-06 07:00:08.250 · VDR 收到時間 07:00:09"
    # With the time of receipt as the clock, that is the one that stands out; and it is all there is without a picture.
    assert r["received"] == ["VDR 收到時間 2031-04-06 07:00:09 · 播放位置前 15 秒 · 畫面時間 07:00:08.250 · 收到時間差 0.8 秒", "07:00:09 · 前 15 秒"]
    assert r["none"] == ["VDR 收到時間 2031-04-06 07:00:30.750 · 播放位置前 14 秒 · 沒有影像輸入（No Input）", "07:00:30 · 前 14 秒 · 沒有影像輸入（No Input）"]
    assert r["charts"] == ["VDR 收到時間 2031-04-06 07:00:02.750 · 播放位置前 37 秒 / 使用中海圖：XX1（第 3 版、更新 1） · 距這張已超過 30 秒，可能缺圖",
                           "07:00:02 · 前 37 秒 · 海圖 1 幅 · 距這張已超過 30 秒，可能缺圖"]


def test_the_enlarged_view_begins_with_what_everybody_needs():
    page = Path(__file__).resolve().parents[1] / "scripts/vdr_review/src/app.html"
    view = page.read_text(encoding="utf-8").split('<dialog id="radarDialog"')[1].split("</dialog>")[0]
    # The time of the picture, from picture to picture, the screens, saving; zooming and measuring stand back after them, and closing has the end of the row.
    assert re.findall(r'<(?:div|span|button)[^>]*\bid="(radar(?!Stage|Saved|Rule|BigClock|ScaleFrom)\w+)"', view) == [
        "radarBigCap", "radarPrev", "radarPlay", "radarNext", "radarSwitch", "radarSave", "radarZoomOut", "radarZoomFit", "radarZoomIn", "radarMeasure", "radarClose"]
    assert view.index('class="radar-group radar-tools"') > view.index('id="radarSave"')


def test_the_enlarged_view_names_its_screens():
    r = case("screens")
    assert r["hidden"] == [True, False, False], "nothing to choose from one screen"
    assert r["seen"] == [["[ECDIS 1]", "Radar 1", "Radar 2"], ["ECDIS 1", "Radar 1", "[Radar 2]"], "Radar 2"]
    assert r["four"] == [["ECDIS 1", "ECDIS 2", "Radar 1", "[Radar 2]"], "Radar 2"]
    assert r["moved"] == 0, "another screen is shown at the same time"


def test_the_panel_keeps_its_screens_through_the_enlarged_view_and_an_open_tab():
    r = case("panel")
    assert r["seen"] == [["E1", "R1"]] * 3 and r["read"] == [True, False, True, False]


def test_a_saved_picture_names_its_file_for_some_seconds():
    r = case("saved")
    panel, large = "已下載 case_ECDIS_1_20310406-070002.png", "已下載 case_Radar_1_20310406-070002.png"
    assert ["已下載 " + name for name in r["files"]] == [panel, large]
    assert (r["panel"], r["large"], r["gone"], r["end"]) == (["", panel, ""], ["", panel, large], ["", "", large], ["", "", ""])
    assert (r["seconds"], r["role"]) == (6, "status")


def test_a_damaged_picture_is_told_in_the_language_of_the_page():
    undecoded, unread, good = case("damaged")
    # The browser would say it in English. What went wrong while reading stays as it is, and the next picture is shown.
    assert "radar.decode" in undecoded[0] and "source image" not in undecoded[0] and "gone" in unread[0]
    assert undecoded[1] is unread[1] is True and good is False


def test_paused_in_the_enlarged_view_the_pictures_beside_it_are_ready():
    r = case("ahead")
    assert r["panel"] == [22], "the panel reads only what it shows"
    assert r["enlarged"] == [27, 17], "the next one first, then the one before"
    # The next picture was read before the button was pressed; going back needs nothing new.
    assert r["next"] == [True, 32] and r["back"] == []
    assert r["closed"] == [2] and r["playing"] == [42, 47]


def test_a_page_nobody_sees_does_not_hold_up_the_later_pictures():
    r = case("unseen")
    # A page that is seen waits until the picture is decoded. In a hidden one decode() waits for the return: a loaded picture will do.
    assert r["seen"] == [2, 2, 2] and r["unseen"] == [7, 12, 17]
    assert r["looks"] == 0, "nothing goes on looking"


def test_a_picture_a_video_waits_for_is_read_whatever_the_page_goes_on_to():
    assert case("forVideo") == {"film": ["read", "read"], "gone": [12]}


def test_measuring_a_click_of_a_hand_that_is_not_quite_still_sets_its_point():
    # Pixels moved, points set, whether the picture was dragged.
    assert case("handMoves") == [[0, 1, False], [1, 1, False], [2, 1, False], [20, 0, True]]


def test_the_pictures_of_one_file_need_one_read_and_one_check():
    r = case("sameFile")
    assert r["once"] == [[True] * 4, 1, 1], "each picture of the file, from one read and one hash, with its own copy for the decoder"
    assert r["wrong"] == "core.stream.hashMismatch", "another hash is checked anew"
    assert r["four"] == [[2, 1, 1, 1, 1], 6], "the first of five files has made room and is read again"
    assert r["failure"] == ["unreadable", True, 2]
    # Two places passed and the last one: the read under way serves the last place in that file, and the file only passed is not hashed.
    assert r["drag"] == ["passed", "passed", True, 1, 1, 1]


def test_the_restart_points_belong_to_the_file_in_use():
    # Of two large files on one display the one in use restarts in its middle: picture 9 after 12 costs two decodings, not nine. The room for both is the same.
    assert case("points") == [[[[1, 7], []], 2, True, True], [[[1], [1, 7]], 2, True, True], [[[1, 7], [1]], 2, True, True]]


def test_the_charts_in_use_of_every_ecdis_are_listed_where_they_change():
    r = case("chartsInUse")
    # One row for each change, not for each block; a time within the period is a button. The input the settings do not name has the name of its member.
    # The first row is what was in use as the period began. Changes before that one and after the period are left out, and so is an ECDIS without charts in between.
    assert r["zh"]["list"] == ["使用中海圖", "E1 SYNTHETIC &lt;A&gt;", "展開 3 項", "2031-04-06 06:59:40 SY400001（第 8 版、更新 4）", "[30] 07:00:30 SY400001（第 8 版、更新 4）、SY400002（第 3 版、更新 —）",
                               "[59.999] 07:00:59 SY400001（第 8 版、更新 4）",
                               "attachedinfo5 沒有錄畫面", "展開 2 項", "[10] 07:00:10 SY400001（第 8 版、更新 4）", "[45] 07:00:45 —"]
    assert r["zh"]["members"] == ["attachedinfo0：2 個區塊 已讀取：沒有使用中海圖", *(f"attachedinfo{n}：4 個區塊 已讀取：使用中海圖" for n in (4, 5, 6)), "attachedinfo7：4 個區塊 尚未解讀"]
    assert r["en"]["list"][0] == "Charts in use" and r["en"]["list"][6] == "attachedinfo5 screen not recorded", r["en"]["list"]
    assert r["sought"] == [45000]
    assert r["none"]["list"] is None, "no ECDIS, no list"
