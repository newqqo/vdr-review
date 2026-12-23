"""From choosing a folder to the main screen, with faulty data as well; the cases are in load_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("load_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name, *args):
    out = subprocess.run([NODE, str(CASES), name, *map(str, args)], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_main_screen_opens_when_the_browser_refuses_its_storage():
    r = case("storage")
    assert r["message"] == "完成" and r["main"] and r["play"] == "function"
    assert "100%" in r["coverage"]


def test_progress_of_files_still_being_read_never_replaces_the_reason_of_a_stop():
    r = case("progress")
    assert r["reading"] == r["later"] and "讀取錄音檔" not in r["later"] and not r["bar"]
    lost = "讀不到檔案 {}：請確認磁碟仍接著，再試一次或重新選擇資料夾".format
    assert r["reading"] == lost("EXPORT/Internal_Storage/audio/203001010008/A1_0800.dat")
    assert r["hashing"] == r["still"] == "載入失敗。" + lost("EXPORT/Audio/203001010000/A1080000.dat")


@pytest.mark.parametrize("name", ["vdr", "hldb", "dm100", "itu", "furuno", "vee"])
def test_every_reader_stops_reporting_progress_after_a_failure(name):
    source = (Path(__file__).resolve().parents[1] / "scripts/vdr_review/src" / f"{name}.js").read_text(encoding="utf-8")
    before = [part.splitlines()[-2:] for part in source.split("onDone?.(++done")[:-1]]
    assert len(before) == 1 and "if (failed) return;" in before[0][0]


def test_a_first_minute_that_cannot_be_read_keeps_the_recording_id_and_the_language_switch():
    r = case("firstMinute")
    assert r["message"] == "完成" and r["shown"]
    assert r["status"].startswith("讀不到檔案 EXPORT/Audio/203001010000/A1000000.dat：")   # the player says why
    assert r["after"] == "" and r["playing"]                      # playing tried again, now with the disk back
    assert len(r["identity"]) == 64
    assert "No indexed gaps" in r["language"]


def test_a_failure_of_the_main_screen_brings_the_start_page_back_with_the_reason():
    r = case("mainScreen")
    assert r["message"].startswith("載入失敗。") and "invented fault" in r["message"]
    assert r["start"] and not r["main"] and not r["stop"]


def test_a_channel_and_an_instrument_silent_for_the_whole_period_are_named():
    r = case("silent")
    assert r["message"] == "完成" and r["channels"] == ["A1"] and r["omitted"] == ["C1"]
    assert "這段時間沒有錄音的聲道：C1（VHF 1–3）" in r["status"] and r["alert"] == "沒有錄音的聲道 1"
    assert r["rows"] == [["A1（MIC 1–3）", "100%"], ["C1（VHF 1–3）", "0.0%"], ["艏向", "0.0%"]]


def test_a_damaged_sound_file_is_named_and_its_minute_is_a_gap():
    r = case("damaged")
    # A1 lost its last minute, C1 the third; both files are named, the first three of a longer list.
    assert "2 個檔案讀不出，沒有使用：" in r["summary"] and "A1050000.dat" in r["summary"] and "C1020000.dat" in r["summary"]
    assert r["message"] == "完成" and r["gaps"] == {"A1": [[300, 360]], "C1": [[120, 180]]}
    assert "2 個檔案讀不出" in r["status"] and "異常檔 2" in r["alert"]


def test_a_damaged_log_leaves_the_sound_usable():
    r = case("damagedStamped")
    assert "2 個檔案讀不出，沒有使用：" in r["summary"] and "✓ 有航行資料" in r["summary"]   # one sound file and the empty log
    assert "A1_0200.dat：AAC 容器長度或檔尾不符" in r["summary"], "the reason names its file"
    assert r["message"] == "完成" and r["logs"] == 4
    assert [key for _, key in r["unread"]] == ["core.vdr.aacLength", "core.vdr.logFormat", "core.vdr.logFormat"]
    assert "異常檔 3" in r["alert"] and "3 個檔案讀不出" in r["status"]
    assert "艏向66.1%" in r["coverage"], "the two minutes without a readable log are a gap"


def test_nothing_but_damaged_files_is_refused_with_the_reason_and_the_file():
    aac, g726, locked = case("allDamaged")
    assert aac.startswith("EXPORT/Internal_Storage/audio/") and "AAC 容器長度或檔尾不符" in aac
    assert "60 秒" in g726 and "A1000000.dat" in g726 and locked


def test_blocks_without_sound_inside_a_file_are_shown_as_a_gap():
    r = case("lostBlocks")
    assert "2 個 .itu 檔有部分區塊不是 G.722.1 音框（共 2002 個區塊）" in r["summary"]
    assert r["message"] == "完成" and r["gaps"] == [[70, 110]] and r["read"] == [[10, 50]] and r["alert"] == "缺段 1"
    assert "77.7%" in r["coverage"] and r["peaks"][0] > 0 and r["peaks"][1] == 0 and r["peaks"][2] > 0
    assert r["sound"] and r["complete"] == [], "two blocks, 0.04 s, are no gap"


def test_breaks_are_named_before_loading_and_a_period_inside_one_reads_nothing():
    r = case("silentPeriod")
    assert "⚠ 沒有錄音的時間 1 段：2030-01-01 08:03:00 ～ 2030-01-31 08:00:00" in r["summary"]
    assert r["chosen"] == r["incident"] == "這段時間沒有錄音" and r["before"] == 0
    assert r["after"] == "完成" and r["start"] == (30 * 1440 - 29) * 60000


def test_more_than_three_breaks_give_the_longest_in_order_of_time():
    summary = case("silentMany")
    assert "⚠ 沒有錄音的時間 5 段，最長的 3 段：2030-01-01 08:01:00 ～ 08:05:00・2030-01-01 08:11:00 ～ 08:30:00・2030-01-01 08:37:00 ～ 09:00:00" in summary


def test_the_reason_of_the_tool_stands_beside_the_failure():
    r = case("changed")
    assert r["message"] == "載入失敗。來源在載入期間已改變，請重新選取資料夾：EXPORT/Log/203001010000/L0000000.log"
    assert "<details>" not in r["html"]
