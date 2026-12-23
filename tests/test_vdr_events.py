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
    # ALF: the title as sent, then the number; a standard number (IEC 62923-2) also gets its meaning, a maker's own does not.
    assert content(r["zh"])[:7] == [
        "MADE UP SUPPLY [警告・類別 B・代碼 3022：電源故障]", "MADE UP INPUT [警告・類別 B・代碼 ABC 12345]", "OTHER DEVICE [警告・類別 B・代碼 3015：感測器輸入中斷]",
        "MADE UP FIRE [緊急警報・類別 B・代碼 0004：火災]", "MADE UP NUMBER FOUR [警告・類別 B・代碼 4]", "NO NUMBER [警告・類別 B]",
        "NO INSTANCE [警告・類別 B・代碼 3048：出現新目標]"]
    # ALC has numbers only: the title from the same device's ALF, else the standard meaning with its priority; instances of one alert share a name.
    named = "3015/7＋3015/8（警告：感測器輸入中斷）・3022/1（警告：電源故障）・3022/2（MADE UP SUPPLY）・3048（NO INSTANCE）・3052（警告：目標丟失）・3999/1・4/5・ABC 12345/1（MADE UP INPUT）・ABC 3022/1・ABC 54321/1"
    assert [x.split(" | ")[2:] for x in r["zh"][7:]] == [["— → ", named], [named + " → ", "無"]]
    assert r["en"][7].endswith("3015/7 + 3015/8 (warning: sensor input lost), 3022/1 (warning: power failure), 3022/2 (MADE UP SUPPLY), 3048 (NO INSTANCE), 3052 (warning: lost target), 3999/1, 4/5, ABC 12345/1 (MADE UP INPUT), ABC 3022/1, ABC 54321/1")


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
