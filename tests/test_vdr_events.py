"""The search in the Events tab and messages repeated at a fixed interval; the cases are in events_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("events_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_an_alert_number_is_followed_by_what_it_means():
    r = case("alerts")
    content = lambda lines: [x.split(" | ")[1] for x in lines]
    # ALF: the title as sent, then the number and instance; a standard number (IEC 62923-2) also gets its meaning, a maker's own does not.
    assert content(r["zh"])[:7] == [
        "MADE UP SUPPLY [警告・類別 B・代碼 3022/2：電源故障]", "MADE UP INPUT [警告・類別 B・代碼 ABC 12345/1]", "OTHER DEVICE [警告・類別 B・代碼 3015/7：感測器輸入中斷]",
        "MADE UP FIRE [緊急警報・類別 B・代碼 0004/1：火災]", "MADE UP NUMBER FOUR [警告・類別 B・代碼 4/9]", "NO NUMBER [警告・類別 B]",
        "NO INSTANCE [警告・類別 B・代碼 3048：出現新目標]"]
    # ALC has numbers only: the title from the same device's ALF, else the standard meaning with its priority; instances of one alert share a name.
    named = "3015/7＋3015/8（警告：感測器輸入中斷）・3022/1（警告：電源故障）・3022/2（MADE UP SUPPLY）・3048（NO INSTANCE）・3052（警告：目標丟失）・3999/1・4/5・ABC 12345/1（MADE UP INPUT）・ABC 3022/1・ABC 54321/1"
    assert [x.split(" | ")[2:] for x in r["zh"][7:]] == [["— → ", named], [named + " → ", "無"]]
    assert r["en"][7].endswith("3015/7 + 3015/8 (warning: sensor input lost), 3022/1 (warning: power failure), 3022/2 (MADE UP SUPPLY), 3048 (NO INSTANCE), 3052 (warning: lost target), 3999/1, 4/5, ABC 12345/1 (MADE UP INPUT), ABC 3022/1, ABC 54321/1")


def test_an_alert_about_a_lost_input_names_its_port_and_equipment():
    r = case("lost")
    # VR-3000: 300 + serial port, only in the alarm categories. A port that is not in the settings has no equipment.
    assert r["split"] == ["c3 MADE UP c3", "c72", "", "", ""]
    # VR-7000: 412300 + n, or 3003 with instance n + 1; from n = 17 on it is a LAN sensor.
    assert r["log"] == ["", "c1", "c2 MADE UP c2", "c16", "d1", "d5 MADE UP d5", "d64", "", "", "", ""]
    assert r["bam"] == ["", "c1", "c2 MADE UP c2", "c16", "d1", "d5 MADE UP d5", "d64", "", ""]
    # Sent as ALF: only from the recorder itself, and only in a FURUNO recording.
    assert r["sent"] == ["d5 MADE UP d5", "d5 MADE UP d5", "", ""] and r["other"] == ""


def test_a_changed_position_fix_is_an_event():
    r = case("fix")
    assert r["zh-TW"] == ["定位狀態 | GP (c1) GGA | — →  | 無定位", "定位狀態 | GP (c1) GGA | 無定位 →  | 推算", "定位狀態 | GP (c1) GGA | 推算 →  | 手動輸入",
                          "定位狀態 | GP (c1) GGA | 手動輸入 →  | 模擬", "定位狀態 | GP (c1) GGA | 模擬 →  | 衛星定位"]
    assert r["en"][:2] == ["Position fix | GP (c1) GGA | — →  | no fix", "Position fix | GP (c1) GGA | no fix →  | estimated"]
    assert all(len(set(rows)) == 5 and "fix." not in "".join(rows) for rows in r.values())


def test_the_first_telegraph_sentence_says_that_nothing_is_known_before_it():
    r = case("first")
    assert {locale: rows[1] for locale, rows in r.items()} == dict.fromkeys(r, "04 → 03")
    assert {locale: rows[0] for locale, rows in r.items()} == {"zh-TW": "首次收到 → 03", "en": "First received → 03", "ja": "初回受信 → 03", "zh-CN": "首次收到 → 03"}


def test_a_clock_set_wrong_for_a_while_does_not_change_what_was_open_when_the_period_began():
    r = case("jrcClock")
    inside = ["n9"]
    assert r["other"] == [["n5", "n3"], inside], "input 1 was back before, input 5 still lost"
    assert r["cleared"] == [["n2"], inside], "what was written under the late date counts too"
    assert r["first"] == [["n4"], inside], "a file that begins with the late date is still the older one"
    assert r["behind"] == [["n1", "n5"], inside], "and one with a date set back is still the newer one"
    assert r["none"] == [["n1"], []] and r["after"] == [[], []]


def test_the_event_log_of_the_older_jrc_recorder_is_listed_with_its_meaning():
    r = case("jrcOld")
    # Times carry 5 ms steps; a record that breaks the layout refuses the file.
    assert r["ms"] == 995 and r["refused"] == {**dict.fromkeys(["ticks", "byte7", "month", "cut", "empty"], "core.vdr.eventFormat"), "read": 1}
    # A start begins afresh: what was lost before it and is not reported again is no longer open. The second part of input 1 and the unknown record are only counted.
    assert r["open"] == [["m2", "22 12:00:00.0"], ["n0", "23 08:00:05.0"]] and [r["records"], r["other"]] == [24, 2]
    assert r["zh"] == [
        "23 09:00:00.0 jrcPrior | MIC 2（A1・Made-up desk） 自檢 | 〔代碼 12-03-00020002〕 | — →  | 失敗（載入開始時已是如此，自 22 12:00:00.0 起）",
        "23 09:00:00.0 jrcPrior | 序列埠輸入 CH 1（埠 0・MADE UP GPS｜G-1） | 〔代碼 18-01-0000〕 | — →  | 中斷（載入開始時已是如此，自 23 08:00:05.0 起）",
        "23 09:00:10.0 jrcLog | 序列埠輸入 CH 1（埠 0・MADE UP GPS｜G-1） | 〔代碼 18-00-0000〕 | 中斷 →  | 恢復",
        "23 09:00:20.0 jrcLog | NSK 艏向輸入 CH 33（MADE UP GYRO） | 〔代碼 18-01-0020〕 | — →  | 中斷",
        "23 09:01:00.0 jrcLog | 雷達畫面 CH 1 收圖 | 〔代碼 15-08-0012〕 | — →  | 中斷",
        "23 09:01:08.0 jrcLog | 面板代碼 7000（雷達 CH 1 沒有畫面訊號） | 〔代碼 2-01-7000〕 | — →  | 按下確認（推定）",
        "23 09:01:09.0 jrcLog | 面板代碼 6003（CH 3 MADE UP LOG：沒有有效資料） | 〔代碼 2-01-6003〕 | — →  | 按下確認（推定）",
        "23 09:01:10.0 jrcLog | 面板代碼 6046（舵角指示器：沒有有效資料） | 〔代碼 2-01-6046〕 | — →  | 按下確認（推定）",
        "23 09:01:11.0 jrcLog | 面板代碼 0300 | 〔代碼 2-01-0300〕 | — →  | 按下確認（推定）",
        "23 09:02:00.0 jrcLog | 雷達畫面 CH 1 收圖 | 〔代碼 15-08-0011〕 | 中斷 →  | 恢復",
        "23 09:03:00.0 jrcLog | MIC 2（A1・Made-up desk） 自檢 | 〔代碼 12-03-00010002〕 | 失敗 →  | 通過",
        "23 09:04:00.0 jrcLog | VDR 外部電源 | 〔代碼 1-0B-0000〕 | — →  | 中斷",
        "23 09:04:20.0 jrcLog | VDR 外部電源 | 〔代碼 1-0C-0000〕 | 中斷 →  | 恢復",
        # Input 2 is not in the settings: counted with the start instead of listed. No guess at why the recorder started.
        "23 09:10:00.0 jrcLog | VDR 開關機（推定） | 〔代碼 1-01-0000〕 | — →  | 啟動（開機時另有 1 筆紀錄沒有變化或與設定無關，未列出）",
        "23 09:10:06.0 jrcLog | 序列埠輸入 CH 3（埠 2・MADE UP LOG） | 〔代碼 18-01-0002〕 | — →  | 中斷"]
    assert "panel code 6046" in r["en"][7].lower() and "(rudder angle indicator: no valid data)" in r["en"][7] and r["en"][7].endswith("| acknowledged (inferred)")


def test_panel_codes_of_the_older_jrc_recorder_have_a_text_in_every_language():
    r = case("jrcOld")
    # 27 plain codes, 9 microphones, 2 radars, and 32 channels plus 34 devices for each of 60 and 61.
    assert r["codes"] == 27 + 9 + 2 + 2 * (32 + 34) and r["missing"] == [] and r["unknown"] == [None] * 9


def test_standard_alert_numbers_have_a_priority_and_a_text_in_every_language():
    r = case("alerts")
    assert len(r["numbers"]) == 62 and r["missing"] == []
    # The last digit gives the priority; below 100 only emergency alarms.
    assert all(p == ("E" if n < 100 else {1: "A", 4: "A", 7: "A", 2: "W", 5: "W", 8: "W", 3: "C", 6: "C", 9: "C"}[n % 10]) for n, _, p in r["numbers"])
    # A maker's own number, one that is not in the table, one from 10000 up, a low number that is no emergency alarm, and none at all.
    assert r["none"] == [None] * 5


def test_every_word_must_be_in_the_row_as_shown():
    r = case("search")
    everything = {"rows": [0, 1, 2, 3, 4], "counts": {"conn": 2, "alert": 1, "cue": 1, "text": 1}}
    assert r[""] == r["  "] == everything
    # Case and full-width letters make no difference; words may be in different cells.
    assert r["full ASTERN"] == {"rows": [0, 1, 3], "counts": {"conn": 2, "cue": 1}}
    assert r["order astern"]["rows"] == [0] and r["pilot astern"]["rows"] == [3]
    # What is typed is text, not a pattern.
    assert r["a+b"]["rows"] == [2] and r[".*"]["rows"] == []
    assert r["992000001"]["rows"] == [4] and r["alert"]["rows"] == r["nothing"]["rows"] == []
    # A type that is switched off keeps its count of matches.
    assert r["hidden"] == {"rows": [0, 1], "counts": {"conn": 2, "cue": 1}}


def test_telegraph_spellings_match_as_a_word_and_mark_the_original_characters():
    r = case("telegraphWords")
    assert r["all"] == [[0, 1, 2]] * 5 and r["half"] == {"rows": [0], "counts": {"conn": 1, "cue": 1}}
    assert r["marked"] == [f"<mark>{word}</mark>" for word in ("俥鐘", "车钟", "車鐘", "車鍾", "俥鍾")]
    assert r["single"] == [[2, 3], [0, 3], [0]]


def test_the_list_as_a_table_has_the_ship_state_of_each_row():
    r = case("table")
    rows = lambda text: [line.split("\t") for line in text.removesuffix("\r\n").split("\r\n")]
    # Whole seconds, cut off; the date is in the heading. Nothing is known of the speed in any row: no column for it.
    assert rows(r["day"])[0] == ["Time (2031-05-06 UTC+08:00)", "event.col.item", "event.col.content", "HDG", "Rudder angle"]
    assert [[c.replace('""', '"').strip('"') for c in row] for row in rows(r["day"])[1:]] == [
        ["15:08:09", "M1 Pilot", 'Hard to portseq.markChange {"change":"unclear"}', "—", "stbd 5.0°"],
        ["15:08:12", "Telegraph", 'Orderseq.markChange {"change":"Half ahead → Full astern"}', "—", "stbd 5.0°"],
        ["15:08:18", "Steering", "Manual", "12.3°", "stbd 5.0°"],
        ["15:08:21", "Note", "'=1+1", "12.3°", "stbd 5.0°"]]
    assert [row[0] for row in rows(r["days"])] == ["Time (UTC+08:00)", "2031-05-06 15:08:09", "2031-05-07 15:08:09"]


def test_marks_stay_escaped():
    assert case("marks") == ["a &lt;b>", "<mark>Full</mark> astern", "OFF COURSE (<mark>a+b</mark>)", "&lt;<mark>full</mark>>", "none"]


def test_messages_repeated_at_a_fixed_interval_are_one_row():
    """#253: time, text, count, last time and interval of each row."""
    r, alive = case("regular"), "MADE UP ALIVE"
    assert r["steady"] == [[10, alive, 6, 910.4, 180]]
    assert r["three"] == [[10, alive, 1, 10, None], [190.4, alive, 1, 190.4, None], [370, alive, 1, 370, None]]
    assert r["between"] == [[0, alive, 5, 720, 180], [50, alive, 4, 350.4, 100], [800, "MADE UP DOOR", 1, 800, None], [900, alive, 4, 1440.4, 180]]
    assert r["missed"] == [[0, alive, 4, 540.4, 180], [900, alive, 1, 900, None], [1080.4, alive, 1, 1080.4, None]]
    port, starboard = "MADE UP PORT", "MADE UP STARBOARD"
    assert r["pair"] == [[0, port, 9, 2400, 300], [0.1, starboard, 9, 2400.1, 300]]
    assert r["cut"] == [[0, port, 5, 1200, 300], [0.1, starboard, 5, 1200.1, 300], [1300, "MADE UP DOOR", 1, 1300, None], [1500.4, port, 4, 2400, 300], [1500.5, starboard, 4, 2400.1, 300]]
    # Not at a fixed interval: each one stays. A steady stretch may begin after a single one.
    assert [x[0] for x in r["uneven"]] == [0, 100, 250, 330, 600] and all(x[2] == 1 for x in r["uneven"])
    assert r["later"] == [[0, alive, 1, 0, None], [500, alive, 4, 770.4, 90]]
    # AIS safety messages are never merged this way.
    assert len(r["ais"]) == 5


def test_the_state_of_a_section_a_telegraph_and_an_alert_changes_as_it_was_sent():
    r = case("changes")
    lines = lambda name: r[name]["cells"]
    # Section messages: the number of detectors or doors belongs to the state, so the alarm ends when the section is quiet again.
    place = "FD 01 002 MADE UP DECK | "
    assert lines("fire") == [
        f"0 {place}activated, count 1, unacknowledged", f"10 {place}activated, count 1, unacknowledged → activated, count 2, unacknowledged",
        f"30 {place}activated, count 2, unacknowledged → not activated, count 0, unacknowledged"]
    assert r["fire"]["alerts"] == [[0, 1], [30, 0]] and r["fire"]["spans"] == [["fir", 1, 0, 0, 30]]
    assert r["quiet"] == {"cells": [], "alerts": [], "spans": []}
    assert [x.split(" | ")[1] for x in lines("doors")] == [
        "closed, count 0, harbor mode (may open) → open, count 2, harbor mode (may open)", "open, count 2, harbor mode (may open) → closed, count 0, harbor mode (may open)"]
    assert r["bare"]["cells"] == []
    # A text one field early is no acknowledgement; a field more before the text moves nothing.
    assert lines("forms") == ["0 BI 22 MADE UP WELL | code H", "5 BI 22 MADE UP WELL | code H → code V", "10 FD 99 999 MADE UP FIRE | activated, unacknowledged"]
    # Control goes to the engine control room and comes back: every order is listed, with the position where it changed.
    bridge, room = "Navigation full ahead, Stand-by (S/B) (bridge)", "Stop, Stand-by (S/B) (engine control room)"
    orders = [x.split(" | ")[1] for x in lines("telegraph") if " order, " in x]
    assert orders == ["First received → Navigation full ahead, Stand-by (S/B)", f"{bridge} → {room}", f"{room} → {bridge}"] and len(lines("telegraph")) == 6
    assert [x.split(" ")[0] for x in lines("turns")] == ["0", "5", "115"]
    # A warning nobody acknowledged becomes an alarm: the same state, another priority.
    assert [x.split(" | ")[1] for x in lines("escalated")] == ["active, unacknowledged", "active, unacknowledged, warning → active, unacknowledged, alarm", "active, unacknowledged → normal"]
    assert r["escalated"]["spans"] == [["alf", 1, 0, 0, 180]]
    # Without a number the text tells two alarms apart; with one a changing text is the same alarm.
    assert r["unnumbered"]["alerts"] == [[0, 1], [10, 2], [20, 1], [30, 0]] and len(lines("unnumbered")) == 4
    assert [x.split(" ")[0] for x in lines("numbered")] == ["0", "20"]
