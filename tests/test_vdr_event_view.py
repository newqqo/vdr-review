"""The event list, the table by alarm and the contacts as the page shows them; the cases are in event_view_cases.cjs. Every sentence is invented."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("event_view_cases.cjs")

pytestmark = pytest.mark.skipif(not NODE, reason="node is needed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_a_description_belongs_to_its_own_alert_and_an_instance_is_named():
    r = case("alerts")
    said = [row.split("]", 1)[1] for row in r["twice"]]
    assert said == [" — TARGET 111 | — → active, unacknowledged", " — TARGET 111 | active, unacknowledged → normal", " — TARGET 222 | normal → active, unacknowledged",
                    " — TARGET 222 | active, unacknowledged → active, acknowledged", " — TARGET 222 | active, acknowledged → normal", " | normal → active, unacknowledged"]
    # Only the first of two alerts with one name cleared.
    assert [("3035/1" in row, row.endswith("normal")) for row in r["two"]] == [(True, False), (False, False), (True, True)]
    assert len(r["rows"]) == 2 and len(r["second"]) == 1 and "3035/2" in r["second"][0]


def test_a_repeated_message_does_not_hide_the_one_in_between():
    assert [row.split(" | ")[3] for row in case("messages")] == ["H1 MADE UP HATCH OPEN 2 times (until 2031-04-06 07:00:05)", "H1 MADE UP HATCH CLOSED",
                                                                "H1 MADE UP HATCH OPEN 2 times (until 2031-04-06 07:00:45)", "H2 MADE UP DOOR"]


def test_an_alarm_that_comes_again_after_a_long_silence_is_listed_again():
    r = case("again")
    assert [row.split(" | ")[4] for row in r["list"]] == ["— → active, unacknowledged", "not received since 2031-04-06 07:01:05 → active, unacknowledged"]
    assert r["alarms"] == ["A1 MADE UP BILGE Alert ZZ (c1) | 2 | 0 | 07:01:00 | 09:00:00 | 0:00:05 | 0:00:05"]


def test_what_stood_before_the_period_comes_first_and_says_so():
    r = case("before")
    for locale, unknown, known in (("zh-TW", "（載入開始時已是如此）", "（載入開始時已是如此，自 2031-04-06 06:50:00 起）"), ("en", " (already so when the window starts)", " (already so when the window starts; since 2031-04-06 06:50:00)"),
                                   ("ja", "（読み込み開始時点で既にこの状態）", "（読み込み開始時点で既にこの状態、2031-04-06 06:50:00 から）"), ("zh-CN", "（载入开始时已是如此）", "（载入开始时已是如此，自 2031-04-06 06:50:00 起）")):
        rows = r[locale]
        assert len(rows) == 3 and all(row.startswith("07:00:00 | ") for row in rows)
        assert [row.endswith(end) for row, end in zip(rows, (unknown, unknown, known))] == [True] * 3
    # In the table file too, with its own source of time; no mark on the overview bar, since nothing happened then.
    assert len(r["csv"]) == 3 and all("时段开始时已存在的状态" in line for line in r["csv"]) and r["marks"] == 0


def test_the_count_of_an_alarm_lists_that_alarm_only():
    r = case("counts")
    assert len(r["same"]) == 1 and "| 1 MADE UP LEVEL |" in r["same"][0]
    assert [row.split(" | ")[4] for row in r["texts"]] == ["— → active, unacknowledged"] * 2 + ["active, unacknowledged → normal, unacknowledged"]
    assert [row.split(" Alert")[0] for row in r["alarms"]] == ["1 MADE UP PUMP", "1 MADE UP FIRE"]
    assert len(r["fire"]) == 2 and all("MADE UP FIRE" in row for row in r["fire"])


def test_contacts_that_change_all_the_time_are_left_out_and_a_late_change_says_so():
    assert case("contacts") == ["07:16:40 | Digital inputs | MADE UP S02 | OFF → ON (or earlier)"]


def test_a_line_marked_unclear_is_listed_without_words():
    assert case("unclear") == ["07:00:05 | Transcript | M1 | Unclear"]
