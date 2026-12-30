"""What is handed in (src/handin.js): files, clipboard, package and handover check; the cases are in handin_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("handin_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")

SEEN = "（見瀏覽器的下載清單）"
SRT = "SYNTHETIC_{}_20300101000000-20300101000100.srt"


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_a_file_has_the_line_still_being_typed_and_its_name_is_told_long_enough():
    r = case("files")
    assert [r[key]["name"] for key in ("exSheet", "exCsv", "exSrt")] == ["SYNTHETIC_核聽表.html", "SYNTHETIC_全部聲道核聽表.csv", SRT.format("A1")]
    assert [r[key]["type"] for key in ("exSheet", "exCsv", "exSrt")] == ["text/html;charset=utf-8", "text/csv", "text/plain"]
    for key, more in (("exSheet", "；用瀏覽器開啟，可列印或存成 PDF"), ("exCsv", ""), ("exSrt", "")):
        # The mark at the beginning tells a spreadsheet and Windows programs that the text is UTF-8.
        assert r[key]["mark"] == "efbbbf" and r[key]["lines"] == 2 and r[key]["shown"], key
        assert r[key]["since"] == [["finish"], ["已下載 " + r[key]["name"] + SEEN + more, 12]]


def test_the_subtitles_of_a_part_begin_with_it_and_say_which_line_goes_on_beyond_it():
    r = case("part")
    assert r["part"] == [["1", "00:00:00,000 --> 00:00:01,000", "Pilot：over the edge〔跨出時段〕"], ["2", "00:00:02,500 --> 00:00:03,000", "Pilot：inside"],
                         ["3", "00:00:06,000 --> 00:00:07,000", "Pilot：typed"], ["4", "00:00:09,000 --> 00:00:10,000", "Pilot：out at the end〔跨出時段〕"]]
    assert r["calls"] == ["finish"] and r["none"] == ""
    # Just as long as the line itself: nothing is cut off. As in a video, a line whose words are not heard there is not on the list.
    assert r["edge"] == "1\n00:00:00,000 --> 00:00:01,000\nPilot：before\n"
    assert [row[1:] for row in r["whole"]] == [["00:00:01,000 --> 00:00:02,000", "Pilot：before"], ["00:00:09,000 --> 00:00:11,000", "Pilot：over the edge"],
        ["00:00:12,500 --> 00:00:13,000", "Pilot：inside"], ["00:00:16,000 --> 00:00:17,000", "Pilot：typed"], ["00:00:19,000 --> 00:00:21,000", "Pilot：out at the end"], ["00:00:19,900 --> 00:00:21,000", "Pilot：after"]]


def test_with_nothing_typed_no_empty_sheet_is_downloaded():
    r, said = case("nothing"), [0, ["finish"], ["本時段尚無逐字稿", 12]]
    assert r["none"] == r["check"] == r["blank"] == said
    # Subtitles are those of one channel.
    assert r["srt"][0] == [0, ["finish"], ["本聲道在本時段沒有句子。", 12]] and r["srt"][1][0] == 1
    # The line still being typed counts, and so does one that nobody could make out.
    assert [r[key][0] for key in ("typing", "unclear")] == [1, 1] and all(r[key][2][0].startswith("已下載 SYNTHETIC_核聽表.html") for key in ("typing", "unclear"))


def test_the_accident_is_named_on_the_sheet_and_not_written_into_the_case():
    r = case("accident")
    assert r["head"] == r["same"] == "2030-01-01 00:00:00 – 00:01:00 UTC+00:00<br>事故 00:00:30 · 1 句，00:00:01–00:00:02"
    assert r["named"] == ["核聽表.html"]


def test_the_table_to_paste_has_all_lines_or_those_of_the_range_and_the_channels_ticked():
    r = case("copying")
    # In order of time over all channels; of the range whatever is spoken in it, whole, also over its edge.
    assert r["all"] == [["Pilot：before", "Pilot：over the edge", "Pilot：inside", "Pilot：other channel", "Pilot：after"], ["finish"], ["已複製 5 句，可貼到 Word 或 Excel", 12]]
    assert r["range"] == [["Pilot：over the edge", "Pilot：inside"], ["finish"], ["已複製 2 句，可貼到 Word 或 Excel", 12]]
    # Nothing goes to the clipboard without a line or a channel, and the reason is told.
    assert r["none"] == [None, ["finish"], ["本時段尚無逐字稿", 12]]
    assert r["unticked"] == [None, ["finish"], ["無法複製：請勾選聲道", 12]]
    # Lines outside the loaded period are not at hand: a range that goes beyond it is refused, but for the second that a rounded time may be out.
    refused = [None, ["finish"], ["無法複製：起訖須在本次時段內，且結束晚於開始", 12]]
    assert r["beyond"][:2] == [refused] * 2 and len(r["beyond"][2][0]) == 4


def test_the_sound_of_a_line_has_half_a_second_more_on_both_sides_within_the_period():
    r = case("clip")
    # The answer names the file, as after every other download.
    assert r["middle"] == [[["A2", 9.5, 12.5, False]], ["已下載 original.zip" + SEEN, 12]]
    assert r["beginning"][0] == [["A2", 0, 2.5, False]]
    assert r["end"] == [[["A2", 57.5, 60, True]], ["已下載 enhanced.zip" + SEEN, 12]]
    # A line outside the period has no sound here; a cancelled export is no failure.
    assert r["outside"] == [[], ["摘錄失敗：本句不在已載入錄音時段內", 6]]
    assert r["cancelled"] == [[], ["已取消匯出，未送出下載。", 6]] and r["failed"] == [[], ["摘錄失敗：made up", 6]]


def test_the_handover_check_opens_on_the_lines_of_now_and_keeps_its_keys_to_itself():
    r = case("check")
    # Not while an input method is putting a word together: its text is not in the case yet.
    assert r["composing"] == [False, "", []]
    assert r["opened"] == [True, 0, "", "2", ["pause", "finish"]]
    # Space and the arrows do not reach the player behind it; saving and the steps back and forward do.
    assert r["stopped"] == {"space": True, "s": True, "save": False, "back": False, "up": True, "left": True}
    assert r["language"] == [True, True, True]
    # Its button closes the check and makes the package, unless one is being made.
    assert r["busy"] == [True, []] and r["pack"] == [False, "", ["finish, keep", "hand over", ["A1", True]], 1]


def test_extra_material_opens_the_same_check_on_each_attempt_and_only_confirmation_starts_a_package():
    result = case("scope")
    assert set(result) == {"outside", "channel", "note"}
    for kind, r in result.items():
        assert r["first"] == r["again"] == [True, 0, ["finish, keep", "pause"]], kind
        assert r["closed"] == [False, 0, []], kind
        assert r["sent"] == [False, 1, ["finish, keep", "hand over", ["A1", True]]], kind
        assert r["review"] == [True, True, 1, ["pause", "finish"]], kind
        assert r["final"] == [False, 2, ["finish, keep", "hand over", ["A1", True]]], kind


def test_the_package_holds_every_file_in_order_and_says_what_became_of_it():
    r = case("package")
    def inside(srt, wav):
        return ["SYNTHETIC.vdr.json", "全部聲道核聽表.csv", *map(SRT.format, srt), "交接說明.txt", "核聽表.html", "完整事件序列.csv", *(ch + ".wav" for ch in wav), "SHA256SUMS.txt"]
    zipped = "SYNTHETIC_{}_核聽交接成果.zip"
    # The case is kept and counts as handed over; the button waits for the sound.
    assert r["one"] == {"inside": inside(["A2"], ["A2"]), "files": [zipped.format("A2")], "free": True,
                        "since": [["finish, keep", "hand over", ["A2", True]], ["已下載 " + zipped.format("A2") + SEEN, 12]]}
    # More sound than one ZIP holds: that of the channel chosen, or of the first with lines when the chosen one has none; all subtitles stay.
    assert r["large"]["inside"] == inside(["A1", "A2"], ["A2"]) and r["large"]["files"] == [zipped.format("A2")]
    assert r["first"]["inside"] == inside(["A1", "A2"], ["A1"]) and r["first"]["files"] == [zipped.format("A1")]
    # The page may bring a large file in its own way.
    made, saved = r["own"]
    assert made["files"] == [] and made["inside"] == r["one"]["inside"] and saved == [[zipped.format("A2"), True]]
    for key, said in (("cancelled", "已取消匯出，未送出下載。"), ("failed", "調查成果匯出失敗：made up")):
        assert r[key]["inside"] is None and r[key]["files"] == [] and r[key]["free"] and r[key]["since"][1] == [said, 12], key


def test_the_answer_stands_above_the_buttons_until_the_next_one_is_pressed():
    r = case("answer")
    said = "已下載 SYNTHETIC_A1.mp4" + SEEN
    assert r == {"said": [said, 12], "beside": said, "pressed": ""}
