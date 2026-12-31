"""The first page by itself (src/start.js): what it hands over for loading, and how it is locked meanwhile; the cases are in start_cases.cjs.
From a folder with real files to the main screen it is tested in test_vdr_load.py."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("start_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_an_audio_subfolder_says_where_to_find_the_track_without_preventing_playback():
    (sound, blocked), (other, other_blocked) = case("soundAlone")
    assert "同時含 Audio 和 Log 的上層資料夾" in sound and not blocked
    assert "找不到航行資料" in other and "Log" not in other and not other_blocked


def test_the_choice_is_handed_over_as_it_was_typed():
    r = case("choice")
    # Start, end and the time of the accident in seconds from the start of the recording, the name of the case, and that it is loading now.
    assert r["whole"] == [0, 720, None, "", True] and r["typed"] == [180, 420, None, "SYNTHETIC", True]
    assert r["accident"] == [240, 480, 360, "", True] and r["all"] == [0, 720, 360, "", True]
    assert r["west"] == r["typed"][:3] + ["", True], "the same period, typed in another time zone"
    # The recording begins at a fraction of a second: an accident in that very second is where it begins.
    assert r["first"] == [.123, 120, .123, "", True]


def test_what_cannot_be_loaded_is_refused_with_the_reason_and_the_page_stays_open():
    r = case("choice")
    assert r["nothing"] == ["請先選一份可讀取的 VDR 資料", False]
    assert [reason.split("。")[0].split("：")[0] for reason, _, _ in r["refused"]] == [
        "請確認時區", "看不懂起訖時間", "結束時間必須晚於開始時間", "這段時間沒有錄音", "事故時間不在資料的時間範圍內，請確認日期與時區"]
    # Nothing is locked: the minutes around the accident are off only where none is given.
    assert [(loading, off) for _, loading, off in r["refused"]] == [(False, ["span"])] * 4 + [(False, [])]


def test_of_a_period_wider_than_the_recording_the_recorded_part_is_loaded():
    # Begins ten minutes before the recording, ends after it, both by days; the last one ends before the recording begins.
    r = case("choice")["over"]
    assert r[:3] == [[0, 300, None, "", True], [180, 720, None, "", True], [0, 720, None, "", True]]
    assert r[3] == ["這段時間沒有錄音", False, ["span"]]


def test_while_loading_only_cancel_can_be_pressed_and_a_failure_opens_the_page_again():
    for r, without_accident in ((case("lock")["plain"], ["span"]), (case("lock")["accident"], [])):
        assert r["before"] == without_accident and r["locked"] == [["fdirBtn", "evtdate", "evt", "span", "allRecording", "wstart", "wend", "tz", "cname", "loadbtn"], False]
        assert r["kept"], "a folder chosen in a window that was still open is not read"
        # The fields as they were, "Cancel" gone, the first page instead of the main screen; the same choice can be loaded again.
        assert r["after"] == [without_accident, True, False, True, False] and r["again"] == r["first"]
        assert r["reason"] == "載入失敗。來源在載入期間已改變，請重新選取資料夾：E/a"


def test_the_button_waits_for_the_ais_files_and_for_a_recording():
    # AIS files being read, the folder ready meanwhile, both ready, other AIS files, ready again; AIS files alone are not enough.
    assert case("held") == [True, True, False, True, False, True]


def test_ais_files_can_be_opened_without_a_recording():
    r = case("ships")
    page, choice = 0, 1
    assert r["none"][page][1:] == ["", "", "", ""] and r["unread"][page] == [True, "READ", "", "", "ui.wholeTracks"]
    assert r["whole"] == [[False, "READ\n沒有 VDR 也能看航跡：按「開始載入」。", "將載入全部 AIS 航跡：2030-01-01 08:00:05 ～ 2030-01-01 08:30:05 UTC+8，共 30 分鐘", "2030-01-01", "ui.wholeTracks"],
                          [5, 1805, None, "", True]]
    # The time of the accident typed after the files were chosen, and before.
    assert r["accident"][choice] == [480, 720, 600, "", True] and r["typed"][choice] == [5, 1805, 600, "", True]
    assert r["gap"][choice] == ["這段時間沒有 AIS 船位", False]
    # Times that name their zone are the same moments in another one; the others are read anew, and the period follows them.
    assert "09:00:05 ～ 2030-01-01 09:30:05 UTC+9" in r["named"][page][2] and r["named"][choice][:2] == [5, 1805]
    assert "08:00:05 ～ 2030-01-01 08:30:05 UTC+9" in r["page"][page][2] and r["page"][choice][:2] == [5 - 3600, 1805 - 3600]
    # A folder chosen afterwards is what is opened; AIS files alone take the place of a recording and of what was typed for it.
    assert r["folder"][choice] == r["beside"][choice] == [0, 720, None, "", True] and r["folder"][page][4] == "ui.wholeRecording"
    assert r["instead"] == r["whole"]


def test_a_folder_of_an_earlier_visit_brings_back_its_period_and_zone():
    r = case("folder")
    assert r["first"] == 8 and r["back"] == [9, "09:06", "將載入 2030-01-01 09:04:00 ～ 2030-01-01 09:08:00（UTC+9，4 分鐘）", True]
    assert r["choice"] == [240, 480, 360, "SYNTHETIC", True]
    # Files beside the recording follow the zone as soon as it is back; the folder keeps the same entries with the id of the work on it.
    assert r["zone"] == [9] and r["told"] == [7, "id", True, [0, 720]] and r["warm"] == [["warm", "A1"]]


def test_silence_is_named_where_no_channel_has_a_file():
    assert case("silent") == [[], [], [[121000, 300000], [360000, 500000]], []]
