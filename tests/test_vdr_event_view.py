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


def test_playback_only_for_times_in_the_window_uses_the_cue_channel_unless_already_heard():
    # A two-second correction moves the transcript with the recording. The alarm has its own time.
    assert case("playback") == {
        "events": [2000, 14125, 70500],
        "alarms": [70500],
        "actions": [["change", "M2"], ["play", 14125], ["play", 14125], ["seek", 14125], ["play", 70500]],
    }


def test_a_description_belongs_to_its_own_alert_and_an_instance_is_named():
    r = case("alerts")
    said = [row.split("]", 1)[1] for row in r["twice"]]
    assert said == [" — TARGET 111 | — → active, unacknowledged", " — TARGET 111 | active, unacknowledged → normal", " — TARGET 222 | normal → active, unacknowledged",
                    " — TARGET 222 | active, unacknowledged → active, acknowledged", " — TARGET 222 | active, acknowledged → normal", " | normal → active, unacknowledged"]
    # Only the first of two alerts with one name cleared.
    assert [("3035/1" in row, row.endswith("normal")) for row in r["two"]] == [(True, False), (False, False), (True, True)]
    assert len(r["rows"]) == 2 and len(r["second"]) == 1 and "3035/2" in r["second"][0]


def test_a_saved_list_is_named_beside_the_play_bar():
    # The page shows nothing of a download by itself.
    for message, file in case("named"):
        assert message == "Downloaded: " + file and file.startswith("case_") and file.endswith(".csv")
    assert len({file for _, file in case("named")}) == 2, "the events and the alarms are two files"


def test_a_description_sent_first_belongs_to_the_alert_after_it():
    rows = case("descriptions")
    assert [("3035/1" in row, "TARGET 111" in row, "TARGET 222" in row) for row in rows] == [(True, True, False), (False, False, True)]


def test_the_list_by_alarm_gives_the_present_priority():
    rows = case("priority")
    assert len(rows) == 1 and "[alarm, category B" in rows[0]


def test_a_change_found_after_a_hole_in_the_recording_may_be_older():
    assert [row.rsplit(" | ", 1)[1] for row in case("hole")] == ["First received → Navigation full ahead, Stand-by (S/B) for 16 min 50 s", "normal, unacknowledged → active, unacknowledged (or earlier)", "closed, harbor mode (may open) → open, harbor mode (may open) (or earlier)",
                                                                 "Navigation full ahead, Stand-by (S/B) → Stop, Stand-by (S/B) (or earlier) for 3 min 10 s", "active, unacknowledged → normal, unacknowledged"]


def test_a_telegraph_row_says_how_long_the_order_stayed_and_between_which_reports_it_was_given():
    r = case("bells")
    told = lambda name: [(row.rsplit("(S/B)", 1)[1].strip(), held, old[11:19]) for row, held, old in r[name]]
    # Heard every ten seconds: the lever was moved at some time between two reports. The answer beside an order has no length of its own.
    assert told("slow") == [("for 2 min 0 s", "120.000", ""), ("", "", ""),
                            ("between 07:01:50 and 07:02:00, for 40 s", "40.000", "07:01:50"), ("between 07:01:50 and 07:02:00", "", "07:01:50"),
                            ("between 07:02:30 and 07:02:40, for 4 min 0 s", "240.000", "07:02:30"), ("between 07:02:30 and 07:02:40", "", "07:02:30"),
                            ("between 07:06:30 and 07:06:40, for 3 min 20 s", "200.000", "07:06:30"), ("between 07:06:30 and 07:06:40", "", "07:06:30")]
    # Heard every second, or only when it is moved: the time of the row is that of the move.
    said = ["for 1 min 55 s", "for 40 s", "for 4 min 5 s", "for 3 min 20 s"]
    assert [words for words, *_ in told("quick")] == said and [words for words, *_ in told("moved")] == said
    assert [old for *_, old in told("quick")] == ["", "07:01:54", "07:02:34", "07:06:39"] and [old for *_, old in told("moved")] == ["", "07:00:00", "07:01:55", "07:02:35"]
    assert told("answers") == [told("slow")[i] for i in (0, 2, 4, 6)]
    # The control given to another place is no new order.
    assert [(row.rsplit(")", 1)[1].strip(), held, old[11:19]) for row, held, old in r["place"]] == [("for 1 min 55 s", "115.000", ""), ("", "", "07:00:00"), ("for 8 min 5 s", "485.000", "07:01:40")]
    assert [r[locale].rsplit("（S/B）", 1)[1].strip() for locale in ("zh-TW", "ja", "zh-CN")] == ["07:01:50–07:02:00 之間・持續 40 秒", "07:01:50–07:02:00 の間・40 秒継続", "07:01:50–07:02:00 之间・持续 40 秒"]


def test_an_alarm_that_had_stopped_before_the_period_is_only_marked_as_perhaps_active():
    r = case("silent")
    assert [row[:8] for row in r["list"]] == ["07:01:40"] and [row.split(" Alert")[0] for row in r["alarms"]] == ["B2 MADE UP PUMP"]
    # As many as under the player.
    assert sorted(row.split(" Alert")[0] for row in r["active"]) == ["A1 MADE UP FIRE", "B2 MADE UP PUMP"] and any("| 0 | 0 | 0:00:00 | —" in row for row in r["active"])


def test_a_row_with_a_pump_alarm_belongs_to_the_alerts_and_each_alarm_has_its_own_line():
    r = case("pumps")
    # The pump started; then its alarms came, it stopped with them, and one of them cleared.
    assert r["list"] == [["07:00:10", "Telegraph / steering"], ["07:01:40", "Alerts"], ["07:03:20", "Alerts"], ["07:05:00", "Alerts"]]
    assert r["alarms"] == ["MADE UP LOW LEVEL Steering gear pump P | 1 | — | 07:01:40 | 0:03:20 | —", "MADE UP NO POWER Steering gear pump P | 1 | — | 07:01:40 | 0:08:20 | —"]


def test_the_count_of_a_pump_alarm_lists_that_alarm_and_not_the_other_of_the_pump():
    assert case("pumps")["counted"] == [["07:01:40", "07:02:30"], ["07:05:00", "07:05:50"]]


def test_an_answer_says_how_long_it_stayed_where_that_step_was_not_ordered():
    r = case("lengths")
    # One order among many answers takes the length from the answer to it only.
    assert r["one"] == [["00:01", "order", "9 min 59 s"], ["00:01", "answer", ""], ["01:40", "answer", "30 s"], ["02:10", "answer", "1 min 10 s"], ["03:20", "answer", "5 min 0 s"], ["08:20", "answer", "1 min 40 s"]]
    assert r["passed"] == [["00:10", "order", "9 min 50 s"], ["00:11", "answer", "1 s"], ["00:12", "answer", "1 s"], ["00:13", "answer", ""]]
    # The orders of one shaft say nothing for another that is heard on its own input.
    assert r["shafts"] == [["00:10", "order", "2 min 20 s"], ["00:11", "answer", ""], ["00:12", "answer", "2 min 20 s"], ["02:30", "order", "7 min 30 s"], ["02:31", "answer", ""], ["02:32", "answer", "7 min 28 s"]]


def test_the_time_of_a_line_never_empties_the_channel_menu():
    # [channel chosen, changes told]: a line on a channel without sound in the period is gone to, on the channel heard now.
    assert case("lineChannel") == [["V1", 1], ["M1", 0]]


def test_a_notice_of_one_station_is_repeated_only_until_it_sends_another():
    assert [row.split(" | ")[3] for row in case("notices")] == ["MMSI 992000001 MADE UP ONE 2 times (until 2031-04-06 07:00:01)", "MMSI 992000002 MADE UP ONE 2 times (until 2031-04-06 07:00:45)",
                                                               "MMSI 992000001 MADE UP TWO", "MMSI 992000001 MADE UP ONE 2 times (until 2031-04-06 07:00:41)"]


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
    r = case("contacts")
    assert r["often"] == ["07:16:40 | Digital inputs | MADE UP S02 | OFF → ON (or earlier)"]
    # Only the period counts, and less than three minutes apart on average.
    assert [row[:8] for row in r["early"]] == ["07:03:20", "07:13:40"] and r["slow"] == 35
    # Reported every five minutes: it may have changed at any time since the last report.
    assert r["rare"] == ["07:20:00 | Digital inputs | MADE UP S05 | OFF → ON (or earlier)"]


def test_a_furuno_contact_that_changed_often_before_the_period_is_listed():
    assert case("furuno") == 4


def test_a_line_marked_unclear_is_listed_without_words():
    assert case("unclear") == ["07:00:05 | Transcript | M1 | Unclear"]


def test_the_acknowledgements_of_two_alarms_are_told_apart():
    rows = [row.split(" | ") for row in case("acknowledged")]
    assert [row[-1] for row in rows] == ["— → Occurrence", "— → Occurrence", "— → RAP", "— → VDR", "Occurrence → Recovery", "RAP → VDR"]


def test_the_list_behind_the_count_of_an_alarm_follows_a_correction():
    r = case("corrected")
    assert [row[:8] for row in r["before"]] == ["07:00:30", "07:01:00"]
    assert [row[:8] for row in r["after"]] == ["07:11:40", "07:12:40"]


def test_inputs_keep_the_time_of_receipt_and_have_a_name_on_the_overview_bar():
    for tooltip, marks in case("inputs"):
        assert tooltip == "Analog input 3, received 07:00:40.0"
        assert marks == ["1 MADE UP LAMP (— → OFF)", "40 MADE UP LAMP (OFF → ON)"]


def test_the_csv_button_writes_one_file_at_a_time_and_says_why_there_is_none():
    r = case("csvButton")   # [while it is written and the list is drawn anew, afterwards, what the bar says]
    assert r["well"][:2] == [True, False] and r["well"][2].startswith("Downloaded: case_")
    assert r["badly"][1:] == [False, "Export failed: Error: MADE UP REASON"]
