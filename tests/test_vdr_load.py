"""From choosing a folder to the main screen, with faulty data as well; the cases are in load_cases.cjs."""
from __future__ import annotations

import json
import re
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
    assert "暫存失敗，請立即儲存" in r["copy"]      # and not that a copy was found which could not be used


def test_a_setting_the_browser_kept_wrongly_does_not_stop_a_recording():
    assert case("settings") == ["完成"] * 6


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
    if name == "vdr":
        assert len(before) == 1 and "if (failed) return;" in before[0][0]
    else:                              # the others are handed that one and have none of their own
        assert not before and "mapLimit })" in source and "await mapLimit(" in source


def test_a_first_minute_that_cannot_be_read_keeps_the_recording_id_and_the_language_switch():
    r = case("firstMinute")
    assert r["message"] == "完成" and r["shown"]
    assert r["status"].startswith("讀不到檔案 EXPORT/Audio/203001010000/A1000000.dat：")   # the player says why
    assert r["after"] == "" and r["playing"]                      # playing tried again, now with the disk back
    assert len(r["identity"]) == 64
    assert "No indexed gaps" in r["language"]


def test_an_error_in_one_panel_leaves_the_others_and_the_sound_running_and_is_said():
    r = case("brokenPanel")
    assert r["message"] == "完成" and r["before"] == r["quiet"] == ""   # what a browser says of its own work is no error
    # Before, the first error ended the update of every panel after it, and playback with it.
    assert r["told"] == ["invented fault"] and r["clock"] == "08:02:05.0" and r["heading"] and r["playing"] and r["at"] == 125
    assert r["said"].startswith("有個面板更新時出錯") and "invented" not in r["said"]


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
    assert [key for _, key in r["unread"]] == ["core.vdr.aacLength", "core.vdr.fileEmpty", "core.vdr.logFormat"]
    assert "異常檔 3" in r["alert"] and "3 個檔案讀不出" in r["status"]
    assert "艏向66.1%" in r["coverage"], "the two minutes without a readable log are a gap"


def test_after_a_correction_the_damaged_logs_named_are_those_of_the_corrected_period():
    r = case("damagedCorrected")
    # The sound keeps its place whatever the clock; the values on screen are read from the logs of the corrected time.
    assert r["message"] == "完成" and r["none"] == ["A16", "L5"]
    assert r["later"] == ["A16", "L8"] and r["earlier"] == ["A16", "L3", "L5"] and r["back"] == r["none"]


def test_one_empty_or_odd_file_of_a_furuno_export_leaves_the_rest_usable():
    r = case("damagedFuruno")
    assert r["none"]["gaps"] == {"M1": [], "V1": []} and not r["none"]["unread"] and not r["none"]["status"]
    # An empty sound file is a gap of its own channel, named before loading and after it.
    empty = "EXPORT/audio1.1.000005002"
    assert r["sound"]["summary"] == ["⚠ 1 個檔案讀不出，沒有使用：" + empty, "檔案是空的：" + empty]
    assert r["sound"]["message"] == "完成" and r["sound"]["gaps"] == {"M1": [[30, 45]], "V1": []}
    assert r["sound"]["unread"] == [[empty, "core.vdr.fileEmpty", False]] and "艏向100%" in r["sound"]["coverage"]
    # Sentences that cannot be of their block: none of that block is used and the file is named, the sound stays.
    for name, gaps in (("far", []), ("set", [[60, 150]])):   # in the second the clock was put right by 90 s inside the block
        assert r[name]["message"] == "完成" and r[name]["gaps"] == {"M1": gaps, "V1": gaps}, name
        assert r[name]["unread"] == [["EXPORT/serial.1.000005003", "core.furuno.serialTime", True]], name
        assert r[name]["status"] == ["⚠ 1 個檔案讀不出，沒有使用：EXPORT/serial.1.000005003"], name
    assert "艏向86.6%" in r["far"]["coverage"]
    assert r["all"] == ["檔案是空的：EXPORT/audio1.1.000005000"], "without any sound there is nothing to open"


def test_two_tracks_are_read_in_the_order_of_time():
    r = case("tracksOutOfOrder")
    assert r["message"] == "完成" and r["blocks"] == [0, 15, 30, 45, 60, 75]
    assert r["ships"][1].startswith("LATER（"), "the name of the last message received"


def test_the_list_of_an_hour_is_found_however_the_folder_was_chosen():
    r = case("hourFolders")
    changed = "2030010100/20300101000000.dat"
    assert r["export"]["digest"] == [5, 0, ["EXPORT/" + changed]] and r["hour"]["digest"] == [5, 0, [changed]] and r["two"]["digest"] == [11, 0, [changed]]
    for name, logs in (("export", 2), ("hour", 2), ("two", 5)):   # the changed file is not used
        assert r[name]["logs"] == logs and any("digest.txt 記的 MD5 不同" in line and changed in line for line in r[name]["said"]), name
    # The settings come from the first file that holds any; the empty one is named.
    empty = "EXPORT/2030010100/20300101000000.ini"
    assert r["settings"]["lines"] == ["INVENTED BRIDGE"] and r["settings"]["unread"] == [[empty, "core.vdr.fileEmpty"]]
    assert r["settings"]["said"] == ["⚠ 1 個檔案讀不出，沒有使用：" + empty]
    assert r["cutSettings"]["lines"] == ["INVENTED BRIDGE"] and r["cutSettings"]["unread"] == []
    # Without any sound, that is what has to be said, not the empty settings file.
    assert "沒有錄音" in r["silent"] and "檔案是空的" not in r["silent"]


def test_a_text_file_named_as_furuno_names_one_is_no_second_recording():
    assert case("trackText") == {"itu": [True, ["A1"]], "hldb": [True, ["A1"]], "both": [False, []]}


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


def test_ais_files_stand_alone_and_those_that_cannot_be_read_are_named():
    r = case("aisFiles")
    plan = "plan.csv：找不到欄位：base station time stamp（標題列：nothing, here）"
    alone, several, none, taiwan = r["seen"]
    assert alone["said"] == ["讀不出船位資料，請確認是 GateHouse 下載的 CSV 或 ZIP。", plan] and alone["ships"] == {}
    loaded = "✓ 2 個檔案、3 筆船位（2 艘船），2030-01-01 08:00 ～ 09:30，沒有 COG、HDG 欄位"
    assert several["said"] == [loaded, "empty.csv：CSV 是空的", plan, "later.csv：沒有可用船位（1 筆資料不完整）", "cut.csv 的內容損壞",
                               "all.zip／voyage.csv：找不到欄位：base station time stamp（標題列：mmsi, port）"]
    assert several["ships"] == {"200000101": 2, "200000102": 1} and several["sources"] == ["one.csv", "all.zip"]
    # Nothing readable among the files chosen next: the tracks stay.
    assert none["said"] == [loaded, plan, "readme.txt 沒有讀取", "no.zip：ZIP 裡沒有 CSV 檔"] and none["ships"] == several["ships"] and none["sources"] == several["sources"]
    # Headings and names in Big5; the last day is named when it is another one.
    assert taiwan["said"] == ["✓ 1 個檔案、2 筆船位（1 艘船），2030-01-02 07:20 ～ 08:10，沒有 COG、HDG 欄位"] and r["name"] == "合成船"
    assert r["english"] == "✓ 2 files, 3 positions (2 vessels), 2030-01-01 08:00 – 09:30, no COG, HDG column"
    # The browser offers a corrected file of the same name again only when the field was emptied; the map has a field of its own.
    assert all(s["value"] == "" for s in r["seen"]) and r["map"] == [["200000101"], ""]


def test_files_of_other_programs_are_read_or_named():
    r = case("aisKinds")
    # Knots as they are, m/s and km/h turned into knots; miles per hour are not known.
    assert r["speeds"] == {"sog": [5, 90, 91], "sog (kn)": [5, 90, 91], "speed over ground [m/s]": [9.72, 90, 91], "speed (km/h)": [2.7, 90, 91], "sog (mph)": [None, 90, 91]}
    assert r["zones"] == ["✓ 1 個檔案、5 筆船位（1 艘船），2030-01-01 08:00 ～ 08:04，略過 1 筆不完整資料", [0, 1, 2, 3, 4]]
    assert r["odd"] == "合成船", "one odd byte does not change the letters of the others"
    # The report in both files counts once, and the blank name in the second one is no name.
    assert r["overlap"] == ["✓ 2 個檔案、3 筆船位（1 艘船），2030-01-01 08:00 ～ 08:02，沒有 SOG、COG、HDG 欄位", "ONE"]
    said, ships = r["nested"]
    assert ships == ["200000101", "200000102"] and said[0].startswith("✓ 2 個檔案、2 筆船位（2 艘船）")
    assert said[1:] == ["report.xlsx 沒有讀取", "inner.zip/deeper.zip 沒有讀取", "inner.zip/notes.txt 沒有讀取"]


def test_ais_rows_are_the_same_in_whatever_order_files_zones_and_language_are_chosen():
    r = case("aisZones")
    # The time zone was chosen first, after the files, while they were read, twice in a row, there and back, with another language in between, and before a file that cannot be read.
    assert all(kind["same"] == ["after", "during", "twice", "back", "language", "between", "unreadable"] for kind in r.values())
    # Only the files of which some times name a zone and some do not are read again; meanwhile nothing can be loaded, and the text is kept for them alone.
    assert {name: (kind["again"], kind["seen"], kind["kept"]) for name, kind in r.items()} == {
        "own": (0, [False, False], False), "page": (0, [False, False], False), "odd": (0, [False, False], False), "both": (1, [True, True], True), "files": (2, [True, True], True)}
    # At UTC+9 two of their rows are one report, at UTC+8 they are an hour apart; there the nine rows without a zone are in the other file too.
    assert [(r[name]["eight"], r[name]["rows"]) for name in ("page", "both", "files")] == [(3000, 3000), (3002, 3001), (3002, 3010)]
    assert [r[name]["first"] for name in ("own", "page", "both")] == [480, -60, -60]


def test_ais_files_follow_the_zone_of_a_folder_opened_before():
    after, before = case("aisZoneOfFolder")
    assert after == before and after[0] == "9" and "2030-01-01 09:00" in after[1] and after[2] == 0


def test_chart_files_that_are_cut_off_or_have_no_names_say_so():
    r = case("chartKinds")
    named, no_names = [["light_P_1", "ONE", "TWO", "THREE"]], "light_P_1 的屬性表（.dbf）不在或不完整，缺少名稱"
    assert r["right"] == r["small"] == {"said": [], "layers": named}
    assert r["cut"] == {"said": ["light_P_1 的 .shp 檔損壞或不完整"], "layers": []}, "cut between two records"
    assert r["short"] == {"said": [no_names], "layers": [["light_P_1", "ONE", "TWO", None]]} and r["none"] == {"said": [no_names], "layers": [["light_P_1", None, None, None]]}
    # The other parts of a shapefile are not named.
    assert r["beside"] == {"said": ["wrecks.kml 沒有讀取"], "layers": named} and r["nested"] == {"said": ["area.gpkg 沒有讀取"], "layers": named}
    assert r["kml"]["layers"] == [] and len(r["kml"]["said"]) == 1 and "SHP" in r["kml"]["said"][0]


def test_chart_layers_lie_on_the_ships_side_of_180_degrees():
    r = case("chartSides")
    assert r["west"] == [180.1, 179.8, [[180.1, 180.2], [179.9, 180]]]
    assert r["east"] == [-179.9, -180.2, [[-179.9, -179.8], [-180.1, -180]]]


def test_a_chart_is_drawn_once_for_a_view_and_its_lines_are_placed_when_they_come_into_it():
    r = case("chartOnce")
    assert r["first"] == r["view"] == r["changed"] == "area line picture ship name"
    assert r["step"] == r["again"] == "picture ship name"
    # A map without any room, such as one in a closed panel, has no picture to copy; without a chart there is none.
    assert r["closed"] == "area line ship name" and r["none"] == "ship name"
    # Out of view, in view, moved, out again; after a zoom the line lies at the edge of the view and then beyond it.
    assert r["places"] == [[0, 0], [1, 1], [1, 1], [1, 0], [2, 1], [2, 0]]


def test_chart_layers_stand_alone_and_other_datums_are_refused():
    r = case("chartFiles")
    assert r["some"] == {"said": ["已讀取 助導航設施：2 筆", "channel_P_1.shp 的內容損壞", "light_P_1 的屬性表（.dbf）不在或不完整，缺少名稱", "wrecks_P_1 的 .shp 檔損壞或不完整"], "layers": [["light_P_1", 2, None]]}
    assert r["kept"] == {"said": ["已讀取 助導航設施：2 筆", "wrecks_P_1 的 .shp 檔損壞或不完整"], "layers": [["light_P_1", 2, None]]}
    # Names in Big5 in the ZIP and far down in the table; a last character cut by the width of the field.
    assert r["big"] == ["沉船_P_1", "燈塔_P_1", "航道_P_1"] and r["late"] == "合成燈塔" and r["short"] == ["合成", "沉船"]
    assert r["empty"] == [["rocks_P_1", 0]]
    # TWD67, Tokyo, Beijing 1954 and Xian 1980 lie hundreds of meters away; TWD97 and the like do not.
    assert r["other"] == [0] * 5 and r["same"] == [1] * 7


def test_a_corrected_chart_file_takes_the_place_of_the_earlier_one():
    lights, wrecks = "chart.layerchart.lights", "chart.layerchart.wrecks"
    r = case("chartAgain")
    assert r["first"] == r["again"] == [[lights, 1], [wrecks, 1]]
    assert r["corrected"] == [[lights, 3], [wrecks, 1]] and r["beside"] == [[lights, 4], [wrecks, 1]]
    assert sorted(r["held"]) == [1, 1, 3]
    # All layers of the earlier file go, also those the later one has under another name or not at all; a file that cannot be read replaces nothing.
    assert r["later"] == r["unread"] == [[lights, 3]] and r["names"] == ["a.zip/light_P_2", "b.zip/light_P_1"]


def test_names_from_files_reach_the_map_as_text():
    r = case("mapTexts")
    assert r["said"] == "完成" and r["alone"] == "" and r["missed"] == [], "a text for the map that this case does not go through"
    assert r["places"] >= 24 and r["raw"] == []
    # The layer list, the label beside the chosen vessel and the notes at the pointer.
    assert r["named"] == ["addOverlay", "bindTooltip", "setTooltipContent"]


def test_a_period_is_half_a_year_at_most():
    whole, longer, far = case("longPeriod")
    assert whole == 180 * 86400000 - 60000                       # the last one that is laid out
    assert longer == far == "時段最長 180 天，請指定起訖"


def test_shape_records_are_of_the_kind_their_file_names():
    r, damaged = case("oddShapes"), "core.charts.shp"
    assert r["line"] == [[[[1, 2], [1, 3]]]] and r["kinds"] == [[1, 2], [1, 3]] and r["empty"] == [None]
    assert r["other"] == r["point"] == r["unnamed"] == damaged and r["short"] == [damaged] * 3


def test_a_file_in_a_zip_is_unpacked_no_further_than_its_size():
    r, damaged, large = case("unpacking"), "core.gatehouse.damaged", "core.gatehouse.tooLarge"
    assert r["whole"] == r["more"] == [["a.csv", 1500], ["b.csv", 1500]]
    assert r["less"] == r["large"] == damaged and r["pieces"] < 5, "the rest of twenty megabytes is not unpacked"
    # All files of a ZIP share one limit, those of a ZIP inside it too; the ones that fit are read.
    assert r["full"] == large and r["listed"] == [[["a.csv", 1500], ["c.csv", 1]], [["b.csv", large]]]
    assert r["nested"] == [[["one.zip/a.csv", 1500], ["c.csv", 1500]], [["one.zip/b.csv", large]]]


def test_long_runs_of_blanks_are_read_like_other_text():
    r = case("longBlanks")
    assert r["text"] == [[40002], True] and r["heading"][1]
    assert r["next"] == ["editor.srtBodyInvalid"] * 2 + [[11]] and r["units"] == [5.4, 19.44]


def test_the_number_for_the_next_line_can_always_be_counted_on():
    limit = "core.project.idLimit"
    assert case("lastNumber") == [9, 2, 8, True, limit, limit, True]


def test_times_typed_and_charts_chosen_while_files_are_still_being_read_are_kept():
    r = case("early")
    whole = ["2030-01-01", "", "2030-01-01 08:00:00", "2030-01-01 08:06:00"]
    assert r["none"] == [whole, whole]
    assert r["incident"][0][:2] == ["2030-01-01", "08:03"] and r["start"][0] == ["2030-01-01", "", "2030-01-01 08:01:00", "2030-01-01 08:06:00"]
    assert r["start"][1] == whole                       # they belong to the folder that was being read
    assert r["message"] == "完成" and r["drawn"] == [["light_P_1"]]
    assert "1 個航行資料檔是空的" in r["summary"]
    day = "2030-01-01 "
    assert r["again"] == [["9", "2030-01-01", "09:03", "1", day + "09:02:00", day + "09:04:00", "SYNTHETIC"],
                          ["9", "2030-01-01", "09:04", "1", day + "09:03:00", day + "09:05:00", "SYNTHETIC"],
                          ["9", "2030-01-01", "", "1", day + "09:02:00", day + "09:05:00", "SYNTHETIC"],      # an end of one's own, no accident time
                          ["8", "2030-01-01", "09:03", "1", day + "08:02:00", day + "08:04:00", "OTHER"]]      # the same period in the zone typed
    assert r["time"][0] == r["start"][0]                # without its date as well
    # Several recordings: typed while they were listed and while one is to be chosen. Back at the list, the next one starts anew.
    assert r["several"] == [["2030-01-01", "", day + "08:02:00", day + "08:04:00"], whole]


def test_start_and_end_typed_without_a_date_belong_to_the_recording():
    r = case("typedTimes")
    day = "2030-01-01 "
    line = f"將載入指定時段：{day}08:03:00 ～ {day}08:07:00 UTC+8，共 4 分鐘"
    # Said while it is typed, with its date once the field is left, and exactly this period is loaded.
    assert r["read"] == [[line, day + "08:03:00", day + "08:07:00", "完成", 180, 420]] * 4
    assert r["night"] == [f"將載入指定時段：{day}23:55:00 ～ 2030-01-02 00:05:00 UTC+8，共 10 分鐘", day + "23:55:00", "2030-01-02 00:05:00", "完成", 57300, 57900]
    # What the button would refuse stands in the line before it is pressed, in the same words. Nothing is loaded.
    assert [len(x) == 4 and x[0] == x[3] for x in r["refused"]] == [True] * 3
    assert [x[0].split("。")[0] for x in r["refused"]] == ["看不懂起訖時間", "結束時間必須晚於開始時間", "這段時間沒有錄音"]
    assert r["refused"][0][1:3] == [day + "08:03:00", "8.7"]                                      # what cannot be read stays as it was typed
    # Wider than the recording: the fields keep what was typed, the line names what is loaded.
    custom, whole = "將載入指定時段：", "將載入整份錄音："
    assert r["over"] == [[f"{custom}{day}08:03:00 ～ {day}08:12:00 UTC+8，共 9 分鐘", day + "08:03:00", day + "08:40:00", "完成", 180, 720],
                         [f"{custom}{day}08:00:00 ～ {day}08:07:00 UTC+8，共 7 分鐘", day + "07:59:00", day + "08:07:00", "完成", 0, 420],
                         [f"{whole}{day}08:00:00 ～ {day}08:12:00 UTC+8，共 12 分鐘", day + "07:59:00", day + "08:13:00", "完成", 0, 720]]


def test_the_period_shows_whole_seconds_and_loads_the_recording_to_the_millisecond():
    r = case("fractions")
    day = "2030-01-01 "
    line = f"將載入整份錄音：{day}08:00:00 ～ {day}08:06:00 UTC+8，共 6 分鐘"
    # It begins 0.910 s after 08:00:00 and ends 0.942 s after 08:06:00. A folder opened again and a changed zone keep both, too.
    assert r["first"] == r["again"] == r["zone"] == r["whole"] == [day + "08:00:00", day + "08:06:00", line, "完成", 910, 942]
    assert r["inputs"] == [day + "08:00:00.910", day + "08:06:00.942"]
    assert r["typed"][0] == day + "08:00:01" and r["typed"][3:] == ["完成", 1000, 942]             # a time of one's own is the whole second


def test_playing_begins_at_the_time_of_the_accident():
    r = case("accident")
    day = "2030-01-01 "
    whole = f"將載入整份錄音：{day}08:00:00 ～ {day}08:12:00 UTC+8，共 12 分鐘"
    # The text of the line, the field, whether the minutes around it are off, the message, the place in the sound and the clock.
    assert r["typed"] == [[f"將載入 {day}08:00:00 ～ {day}08:12:00（UTC+8，12 分鐘）", "08:06", False, "完成", 360, "08:06:00.0"]] * 3
    # All of the recording loads with it just as well. One that is not in the recording does not stand in the way.
    assert r["whole"] == [whole, "08:06:30", True, "完成", 390, "08:06:30.0"] and r["outside"] == r["none"] == [whole, "", True, "完成", 0, "08:00:00.0"]
    assert r["again"] == [[whole, "08:06", True], [f"將載入 {day}08:06:00 ～ {day}08:08:00（UTC+8，2 分鐘）", "08:07", False]]
    # Over midnight the day follows from the recording.
    assert [x[4:] for x in r["night"]] == [[720, "00:02:00.0"], [300, "23:55:00.0"]]
    # With a clock corrected by a minute it is the same moment, a minute earlier in the sound. Where the last visit stopped comes first.
    assert r["corrected"][3:] == ["完成", 300, "08:06:00.0"] and r["stopped"][3:] == ["完成", 100, "08:02:40.0"]


def test_a_folder_chosen_again_goes_on_like_the_day_before():
    r = case("chosenAgain")
    day = "2030-01-01 "
    whole = [day + "08:00:00", day + "08:12:00"]
    kept = ["9", "09:06", "2", day + "09:04:00", day + "09:08:00", "SYNTHETIC"]
    # The fields after choosing and whether the note stands there, the message, the period in minutes and the place in the sound, the clock.
    assert r["first"] == [["8", "", "30", *whole, "", False], "完成", [4, 8, 120], "09:06:00.0"]
    # Chosen in the window or dropped: the same period in the same zone, and it goes on 50 s into it, where the last visit stopped.
    assert r["again"] == r["dropped"] == [[*kept, True], "完成", [4, 8, 50], "09:04:50.0"]
    # An accident time typed before the folder was chosen is not written over; it means another period, which begins at its time.
    assert r["typed"] == [["9", "09:04", "2", day + "09:02:00", day + "09:06:00", "SYNTHETIC", True], "完成", [2, 6, 120], "09:04:00.0"]
    # Another recording in the same folder: its own times in the zone of the computer, and no note.
    assert r["replaced"][0] == ["8", "", "30", day + "09:30:00", day + "09:42:00", "", False] and r["replaced"][1] == "完成"
    # A browser that remembers no folder keeps them with the lines, and clears them with these.
    assert r["kept"] == [r["first"], r["again"]]
    assert r["cleared"] == ["已清除 1 份案件暫存和 0 個記住的資料夾", 0] and r["anew"] == r["first"][0]


def test_leaving_during_a_seek_keeps_the_place_once_and_respects_the_back_forward_cache():
    r = case("leaveSeeking")
    assert r["failed"] == r["done"] == [70, False, []]
    # Going back still plays. If a second visit cleared the copies in between, going forward must not put the place back.
    assert r["back"] == [70, 70, False, False]


def test_the_channel_menu_says_where_several_channels_are_heard_together():
    r = case("channelMenu")
    channels = [["option", "A1"], ["option", "C1"]]
    # Its own kind of row: it cannot be chosen, and nothing that counts the channels sees it.
    assert [[row[:2] for row in rows[:-1]] for rows in r["two"]] == [channels] * 2 and [rows[-1][0] for rows in r["two"]] == ["optgroup"] * 2
    assert [rows[-1][2] for rows in r["two"]] == ["要同時聽：按「聲音」", "To hear several: press “Sound”"]
    assert [row[:2] for row in r["one"]] == channels[:1]


def test_the_buttons_that_change_the_time_of_a_line_say_so():
    html = (Path(__file__).parent.parent / "scripts/vdr_review/src/app.html").read_text(encoding="utf-8")
    tools = html[html.index('id="edtool"'):html.index('data-a="above"')]
    assert tools.index("ui.changeTime") < tools.index('id="ts"') < tools.index('data-a="setS"') < tools.index('data-a="setE"')
    assert 'class="adv" data-i18n="ui.changeTime"' not in tools                                    # in sight with the two buttons, not only when everything is shown


def test_the_first_page_follows_the_order_of_the_work():
    html = (Path(__file__).parent.parent / "scripts/vdr_review/src/app.html").read_text(encoding="utf-8")
    page = html[html.index('<section id="loadpane"'):html.index("</section>")]
    at = lambda name: page.index(f'id="{name}"')
    # Folder or AIS files alone, accident time, start. What few people need is folded away in between or comes after the button.
    assert at("fdirBtn") < at("evt") < at("loadbtn") < at("extraData") < at("basemap")
    in_sight = re.sub(r"<details.*?</details>", "", page[:at("loadbtn")], flags=re.S)
    assert re.findall(r'<(?:button|input|select)\b[^>]*? id="(\w+)"', in_sight) == ["fdirBtn", "fdir", "aisAloneBtn", "aisAlone", "evtdate", "evt", "span", "allRecording"]
    folded = page[page.index("ui.customWindow"):at("loadbtn")]
    assert all(f'id="{name}"' in folded for name in ("wstart", "wend", "tz", "cname")) and "<details open" not in page


def test_a_picked_folder_with_150001_entries_loads_its_recording():
    assert case("largeFolder") == [False, 1, "完成"]


def test_the_other_folders_fold_away_once_a_recording_is_chosen():
    # Nothing remembered, the folder just chosen; the next visit on arrival, after a folder without a recording, and after one with a recording.
    assert case("otherFolders") == [None, False, True, True, False]


def test_what_was_typed_stays_with_the_recording_it_was_typed_for():
    r = case("whoseInputs")
    day = "2030-01-01 "
    # The name and the start typed for one folder are not those of the next: exported files would carry the name of another ship.
    assert r["next"] == [[["", "", day + "09:00:00", day + "09:09:00"], "完成", False]] * 2
    # Two recordings of the same hour in one folder: name, accident time and period come back with the one they were typed for.
    assert r["list"] == 2 and r["x"] == r["back"] == ["JRC · EXPORT/X 改選其他份", "SHIP X", "08:03", day + "08:00:00", day + "08:06:00"]
    assert r["y"][:2] == r["goesOn"][:2] == ["JRC · EXPORT/Y 改選其他份", ""] and r["goesOn"][2] == ""
    # "Continue" is promised for the lines only while that button opens their recording.
    assert "按「繼續：EXPORT」" in r["before"] and "按「選擇 VDR 資料夾」" in r["after"]
    # Read again without the kept index: the other recordings of the folder are still offered.
    assert r["again"][0] == r["again"][1] == [True, False] and r["again"][2][:2] == ["JRC · EXPORT/Y 改選其他份", "SHIP Y"]
    # Another recording that covers the same time lies in the folder now.
    assert r["other"] == ["", "", day + "08:00:00", day + "08:09:00"]
    # A day chosen by hand stays when the zone is changed.
    assert r["day"] == ["2030-01-02", "完成"]


def test_lines_of_an_earlier_visit_are_announced_before_loading():
    r = case("keptLines")
    # It names the button that goes on.
    before = "上次的逐字稿還在（EXPORT，3 句，最後修改 2030-01-02 11:04）。按「繼續：EXPORT」，載入後就會回來。"
    assert r["none"] == [None, None]
    # "This recording" only once it is known to be this one.
    assert r["day"] == [before, "找到逐字稿暫存（3 句，最後修改 2030-01-02 11:04）。按「開始載入」核對錄音並接續。",
                        "Browser copy found (3 lines, last changed 2030-01-02 11:04). Press “Load recording” to check the source and resume.", before]
    assert r["elsewhere"] == [before, None]
    assert r["same"] and r["back"] == ["完成", "已復原本機暫存 3 句，還沒存檔"]                     # reading them changes nothing, and they do come back
    # Without a remembered folder it has the time of its beginning for a name.
    assert r["both"] == "上次的逐字稿還在（2030-01-01 09:30 的錄音，1 句，最後修改 2030-02-03 08:00；另有 1 份錄音）。按「選擇 VDR 資料夾」選同一個資料夾，載入後就會回來。"
    assert r["cleared"] == [None, 0] and r["refused"] == [None, "完成"]


def test_pictures_of_radar_or_chart_are_named_before_loading_without_opening_them():
    assert case("pictures") == [[["✓ 有雷達／電子海圖畫面"], 0], [[], 0]]


def test_every_time_on_the_page_follows_the_time_zone():
    r = case("zones")
    assert r["plain"] == ["2030-01-01 22:50:00 ～ 2030-01-01 23:10:00", "2030-01-01 23:50:00 ～ 2030-01-02 00:10:00", ["", "", "2030-01-01 23:50:00", "2030-01-02 00:10:00"]]
    inside = ["2030-01-02", "00:20", "2030-01-02 00:10:00", "2030-01-02 00:30:00"]
    assert r["incident"] == [["2030-01-01", "", "2030-01-01 23:10:00", "2030-01-01 23:30:00"], inside, "完成", inside]
    # 5.30 is not half past five: it is named at once, and the times stay as they were.
    assert all("半小時填 0.5" in said and start == "2030-01-01 08:00:00" for said, start in r["odd"][:3])
    assert "UTC+5.5" in r["odd"][3][0] and r["odd"][3][1] == "2030-01-01 05:30:00" and "半小時填 0.5" in r["refused"]


def test_a_folder_that_cannot_be_opened_leaves_nothing_ready_to_load():
    before, after, said, message, hidden = case("refused")
    assert not before and after and "not here" in said and message == "請先選一份可讀取的 VDR 資料" and hidden


def test_the_file_of_the_sentences_found_follows_the_box():
    r = case("rawFile")
    assert r["found"] == [6, 3, 9]
    # It is named beside the button, with its rows, as is the file of the values.
    assert r["notes"] == ["已下載 VDR_原始句子.csv（9 列）", "已下載 VDR_數值_每1秒.csv（181 列）"]


def test_a_button_that_follows_the_sound_reads_what_was_not_played_yet():
    r = case("unheard")
    # From 4:55 to 5:05: the fifth and the sixth minute, and only the first was read for the start of playback.
    assert r["before"] == [True] + [False] * 7
    assert r["after"] == [k in (0, 4, 5) for k in range(8)]
    assert r["says"][0] == "讀取這句的聲音…" and "未修剪" in r["says"][1]  # the invented noise is too low to be speech


def test_what_the_main_screen_needs_is_read_before_it_is_asked_for():
    r = case("ahead")
    direct, early, cut = r["direct"], r["early"], r["cut"]
    assert direct["said"] == "完成" and cut["said"] == "完成" and cut["shown"] != direct["shown"]
    before, said = early["said"]
    look = 1                                                       # the press looks once whether the files are still there, and reads nothing again
    assert said == "完成" and before == direct["reads"] and early["reads"] == before + look and early["shown"] == direct["shown"]
    # Another period: read ahead as well when the page hears of it, and otherwise when "Load" is pressed.
    first, again, said = r["later"]["said"]
    assert said == "完成" and again > first and r["later"]["reads"] == again + look and r["later"]["shown"] == cut["shown"]
    assert r["unseen"]["said"][1] == "完成" and r["unseen"]["reads"] > r["unseen"]["said"][0] and r["unseen"]["shown"] == cut["shown"]
    assert r["words"]["said"][1] == "Done" and r["words"]["reads"] > r["words"]["said"][0]      # some of it is in the words of the interface
    quiet, first, then = r["lost"]["said"]
    assert not any(quiet) and first.startswith("載入失敗") and then == "完成" and r["lost"]["shown"] == direct["shown"]
    # The disk was away for a moment only while it was read ahead: nothing is missing. Away when "Load" is pressed: the first page says so and stays.
    assert r["moment"] == {"said": "完成", "frames": 12, "errors": 0}
    first, opened, then = r["pulled"]["said"]
    assert first.startswith("載入失敗") and not opened and then == "完成" and r["pulled"]["shown"] == direct["shown"]
    away, *there = r["soundFirst"]
    assert "讀不到檔案 EXPORT/serial.1.000005001" in away and there == ["完成", 5]
    away, opened = r["emptyFirst"]
    assert away.startswith("載入失敗") and not opened
    begun, more = r["calledOff"]
    assert 30 <= begun < 100 and more <= 8, "the pictures of a period that is no longer wanted were read on"
    assert r["other"]["later"] < r["other"]["all"] and r["other"]["said"] == "完成" and r["other"]["of"] == ["EXPORT"]


def test_a_recording_being_loaded_cannot_be_exchanged_for_another_one():
    r = case("whileLoading")
    for run in r.values():
        assert run["before"] == [["sourceSwitch", False]]
        # The summary is written anew when the language changes: its buttons stay off.
        assert run["loading"] == run["redrawn"] == [["sourceSwitch", True]]
        # "Another recording" and "read again" were pressed all the same: sound and sentences are of one recording.
        assert run["sound"] == ["A"]
    assert r["loaded"]["said"] == "Done" and r["loaded"]["sentences"] == ["A"]
    # A folder chosen in the browser's own window arrives when that has listed it. It comes too late as well, and the window is
    # emptied: the browser reports a choice only when it differs from the one before.
    assert r["listed"]["said"] == "Done" and r["listed"]["sentences"] == ["A"] and r["listed"]["window"] == ""
    # After a failure another recording can be chosen again, also with the buttons written meanwhile.
    assert r["failed"]["said"].startswith("Loading failed") and r["failed"]["after"] == [["sourceSwitch", False]]


def test_a_folder_that_was_overtaken_by_another_one_is_read_no_further():
    r = case("overtaken")
    assert set(r["read"]) == {"aac", "itu", "hldb", "dm100", "split", "vee"}
    for name, run in {**r["read"], "listed": r["listed"]}.items():
        assert run["seen"] >= 6 and run["later"] == 0, name
        assert run["own"] and run["ready"], name   # what was chosen last is there and can be loaded


def test_of_two_chart_files_chosen_in_a_row_the_second_one_counts():
    r = case("chartsInARow")
    first, second = ["first.zip", 1], ["second.zip", 2]
    for name in ("slowFirst", "slowSecond", "unreadableFirst"):
        assert r[name]["layers"] == [second], name
        assert "2 筆" in r[name]["said"][-1] and not r[name]["busy"], name
    # When the second one cannot be read, the first one stays, and both are said, whichever was read first.
    assert r["unreadableSecond"]["layers"] == [first] and not r["unreadableSecond"]["busy"]
    assert "1 筆" in r["unreadableSecond"]["said"][-1] and "second.zip" in r["unreadableSecond"]["said"][-1]


def test_charts_added_on_the_map_stay_when_those_of_the_first_page_arrive_later():
    r = case("chartsInARow")
    late, added = ["first.zip", 1], ["added.zip", 2]
    assert sorted(r["onTheMap"]["layers"]) == sorted([late, added])
    assert r["onTheMap"]["drawn"] == [[["added.zip"], []], [["first.zip"], []]]   # [drawn, taken off]
    # The same file added on the map meanwhile is there once, as it was chosen last.
    assert r["sameOnTheMap"]["layers"] == [["first.zip", 2]]


def test_a_folder_opened_again_after_a_failure_has_what_was_typed_last():
    r = case("afterFailure")
    assert r["kept"] == ["2030-01-01", "08:03", "5", "BEFORE"] and "失敗" in r["said"]
    assert r["back"] == ["2030-01-01", "08:06", "10", "AFTER"]


def test_cancelling_while_the_files_are_checked_keeps_what_was_typed():
    r = case("cancelled")
    assert r["said"].startswith("核對來源檔") and r["back"] == r["typed"]


def test_a_name_copied_from_a_table_does_not_stop_the_exports():
    assert case("tabInName") == {"names": ["SHIP_X_A1_20300101080000-20300101080600_音檔與時間對照.zip"], "said": "ZIP 已下載"}


def test_leaving_the_page_while_an_export_is_running_asks_first():
    r = case("leaving")
    held, asked, reloads = r["running"]
    # Nothing is unsaved; "no" was answered, so the page stays and the export goes on to its end.
    assert held and len(asked) == 1 and "匯出還沒完成" in asked[0] and reloads == 0
    assert "失敗" not in r["said"]
    assert r["done"] == [False, [], 1]


def test_a_video_keeps_the_vessel_the_ais_record_and_the_language_it_began_with():
    r = case("film")
    # They were changed on the page in between: while the pictures were drawn, or already while the sound was read.
    for name, run in r.items():
        assert run["frames"] == 40 and run["turns"] > 5 and run["page"] == "en", name
        assert run["first"] == run["last"] == r["pictures"]["first"] and run["sources"] == ["vdr"], name
    # The mark behind a line is of the same language as the rest.
    assert any("LINE" in word and "起訖待確認" in word for word in r["sound"]["first"]["words"])


def test_the_lines_in_a_video_are_whole():
    r = case("filmLines")
    # Four rows. A line that is over makes room first, one still being spoken stays; a line too long for all of them ends in a mark.
    assert r["over"] == ["P2", "b0", "b1", "P3", "c0"] and r["still"] == ["P1", "a0", "a1", "P3", "c0"]
    assert r["one"] == ["P1", "a0", "a1", "a2", "a3…"]


def test_a_video_that_is_stopped_leaves_nothing_open_and_its_sound_goes_before_the_pictures():
    r = case("filmStopped")
    nothing = {"encoders": 0, "sounds": 0, "frames": 0, "pictures": 0}
    # Forty pictures in ten seconds: at the last one the decoded sound, up to 23 MB a minute, is no longer in memory.
    assert r.pop("never") == ["videoReady", 1, nothing, True, True]
    assert r.pop("pictureEnd") == ["exportCancelled", 0, nothing, True, True]
    assert r == {stage: ["exportCancelled", 0, nothing, None, True] for stage in ("reading", "decoding", "sound", "soundEnd", "picture")}


def test_an_index_is_used_also_when_the_browser_has_no_room_left_but_not_with_a_digit_changed():
    # The list of hashes of an hour (HLD-B) and that of the blocks (FURUNO) are read each time.
    assert case("noRoom") == {"jrc": [20, 0, 0, 20], "hldb": [5, 1, 1, 5], "itu": [2, 0, 0, 2], "furuno": [9, 1, 1, 9]}


def test_a_kept_index_is_written_again_only_with_something_new_in_it():
    first, again, later, both, more = case("keptIndex")
    assert [r["message"] for r in (first, again, later, both, more)] == ["完成"] * 5
    assert (first["before"], first["writes"]) == ([], [[8, 0], [8, 2]])    # the files, then the two pictures of the period
    assert (again["before"], again["writes"]) == ([[8, 2]], [])             # only the date of its use
    assert (later["before"], later["writes"]) == ([[8, 2]], [[8, 4]]) and later["reused"] == 0
    assert (both["before"], both["writes"]) == ([[8, 4]], []) and both["frames"] == both["reused"] == 4
    assert (more["before"], more["writes"]) == ([[7, 4]], [[8, 4]])         # a file that had not been read before
    assert all(r["lists"] == 1 and r["charts"] == ["SY400001"] for r in (first, again, later, both))


def test_chart_records_are_read_as_many_at_a_time_as_the_pictures():
    r = case("chartRecords")
    assert r["message"] == "完成" and r["peak"] == r["limit"] > 1
    assert r["errors"] == list(range(30)) and r["kinds"] == ["core.vdr.screenFormat"]     # each one is named, in its order


def test_what_only_the_loading_needed_is_let_go_and_the_main_screen_goes_on():
    first, again = case("letGo")       # the second visit reuses the index kept by the first
    assert not first["reused"] and again["reused"]
    for r in (first, again):
        assert r["message"] == "完成" and r["before"] == [True, True] and r["sentences"] == 12
        assert r["alive"] == 0, "no sentence is left as the object it was read into"
        assert r["lists"] == [None, None]
        # A second AIS file from the map, another language, and what could not be read of a period.
        assert r["ships"] == ["200000102"] and not r["english"] and r["said"].startswith("✓ 1 file") and r["unread"] == 0


def test_the_table_of_the_pictures_is_let_go():
    assert case("letGoPictures") == {"message": "完成", "pictures": 3, "gone": True}


def test_the_text_of_an_ais_table_is_let_go():
    r = case("letGoTable")
    assert r["names"] == {"200000101": "MADE UP VESSEL ONE"} and r["rows"] == 1 and r["megabytes"] < 2, "8 MB of other lines stood under it"


def test_the_readings_and_texts_of_furuno_blocks_are_let_go():
    r = case("letGoFuruno")
    assert r["message"] == "完成" and r["lists"] == [0, 0] and r["shown"]
    assert r["sentences"] == ["$HEHDT,90.0,T*16", "$WIMWV,045.0,R,10.0,N,A*13"] and r["megabytes"] < 2, "8 MB of other lines stood beside it"
