"""What the buttons of a line do to the transcript: split, joined, taken out, readback, overlap, trimmed, undone; cases in lines_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("lines_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_sentences_end_at_marks_and_at_full_stops_that_are_none_of_a_number_or_a_short_word():
    assert case("sentences") == [
        ["左舵十度。", "右滿舵！", "好？"], ["Midships.", "Steady so."], ["No. 1 tug, stop.", "Capt. Lee is here."],
        ["Now 10.5 knots.", "Coming to 0.8.", "OK?"], ["。先停"], ["，，"], [], ["one two"]]


def test_a_text_is_cut_at_the_cursor_but_never_inside_a_word():
    r = case("cut")
    assert r["characters"] == ["左舵十度|右滿舵"]
    assert r["word"] == ["hard a| port now", "hard a |port now", "hard a port| now", "hard a port |now"]
    # Within the first or the last word there is nothing before or after it: the first is cut off, the last begins the second part.
    assert (r["first"], r["last"]) == (["steady|"], ["all |stop"])
    assert r["mark"] == ["左舵十度，|右滿舵"] and r["ends"] == [[0, 3], [0, 1]]
    assert (r["middle"], r["early"], r["none"]) == (["stand by |the engine"], ["好，|左舵十度右滿舵"], ["左舵十度|右滿舵把定"])


def test_a_speaker_of_the_list_before_a_colon_is_who_said_it():
    r = case("speaker")
    assert r["named"] == [{"spk": "Captain", "text": "hard to port"}] * 2 + [{"spk": "船長", "text": "左舵：十度"}, {"spk": "VTS", "text": "go ahead"}]
    assert r["none"] == [None] * 6


def test_a_line_begins_where_the_sound_is_and_goes_there_whole_when_that_is_another_place():
    r = case("begins")
    # A little earlier or inside it: its end stays.
    assert (r["inside"], r["before"], r["long"]) == ([False, 11, 12], [False, 7, 12], [False, 4, 20])
    # Past its end or much earlier: all of it, as long as it was.
    assert (r["far"], r["further"], r["after"], r["edge"]) == ([True, 4, 6], [True, 4, 14], [True, 15, 17], [True, 11.95, 13.95])
    assert r["last"] == [True, 99.9, 100]


def test_an_empty_line_above_another_ends_where_that_one_begins():
    r = case("above")
    assert (r["gap"], r["wide"], r["touching"], r["across"], r["same"]) == ([9, 10], [8, 10], [9.9, 10], [9.9, 10], [10, 10.1])
    assert (r["first"], r["early"], r["zero"]) == ([8, 10], [0, 0.5], [0, 0.1])
    assert r["blank"] == {"id": 50, "start": 8, "end": 10, "spk": "", "text": "", "orig": "", "origNo": None, "st": 0, "ovl": False}


def test_the_second_part_of_a_split_line_keeps_its_speaker_mark_and_source_but_not_what_it_read_back():
    r = case("split")
    source = {"srt_source": {"name": "made.srt", "sha256": "a"}, "srt_range": [10, 16], "orig": "x", "origNo": 7}
    assert r["first"] == {"id": 3, "start": 10, "end": 13, "spk": "船長", "text": "左舵十度。", "st": 2, "ovl": True, "repOf": 1, **source}
    assert r["rest"] == {"id": 50, "start": 13, "end": 16, "spk": "船長", "text": "右滿舵", "st": 2, "ovl": True, **source}
    # The order of the names decides how the case file is written.
    assert r["keys"] == ["id", "start", "end", "spk", "text", "srt_source", "srt_range", "orig", "origNo", "st", "ovl"] and r["used"] == 1


def test_sentences_become_lines_that_share_the_time_by_their_length():
    r = case("parts")
    # 13 characters over ten seconds; only the first keeps the number, the speaker and what it reads back.
    assert [(c["start"], c["end"], c["text"]) for c in r["parts"]] == [(10, 13.846, "左舵十度。"), (13.846, 15.385, "好。"), (15.385, 20, "右滿舵右滿舵")]
    assert [(c["id"], c["spk"], c.get("repOf"), c["origNo"], c["timing_origin"]) for c in r["parts"]] == [
        (3, "船長", 1, 7, {"reason": "x"}), (50, "", None, 7, {"reason": "x"}), (51, "", None, 7, {"reason": "x"})]
    assert (r["used"], r["single"], r["after"]) == (2, [None, None], 2)


def test_stretches_of_sound_become_lines_and_take_the_sentences_in_turn():
    r = case("sound")
    assert r["three"] == [3, 3, [[10.1, 11.65, "左舵。"], [11.9, 13.15, "右舵。"], [13.9, 15.55, "把定。"]]]
    assert r["kept"] == [[False, "船長", 1, False], [True, "", 0, False], [True, "", 0, False]]
    assert r["left"] == [2, 3, [[10.1, 11.65, "左舵。"], [11.9, 15.15, "右舵。把定。"]]]
    assert r["few"] == [3, 1, [[10.1, 11.65, "左舵"], [11.9, 13.15, ""], [13.9, 15.55, ""]]]
    assert r["around"][:2] == [2, 3] and [x[:2] for x in r["around"][2]] == [[9.4, 10.65], [16.1, 16.85]]
    assert r["beside"] == [1, 3, None]
    assert (r["pause"], r["low"], r["click"]) == ([1, 2], 1, 1)
    assert r["single"] == [1, 3, None] and r["none"] == [0, 3, None]
    assert [x[:2] for x in r["last"]] == [[10.1, 11.65], [11.9, 14]]


def test_words_taken_out_begin_where_the_sound_is_and_end_before_the_next_line():
    r = case("taken")
    assert r["inside"] == [[12, 13.5, "十度"], [10, 16, "左舵，右滿舵"], 1]
    # The first words, said before the rest: the line begins after them, and without the comma that came next.
    assert r["first"] == [[10, 11.5, "左舵十度"], [11.5, 16, "右滿舵"], 1]
    assert r["typed"] == [[9.8, 10.2, "左舵十度"], [10.2, 16, "右滿舵"], 1]
    assert r["later"] == [[13, 14.5, "左舵十度"], [10, 16, "右滿舵"], 1]
    assert r["none"] == [[None, [10, 16, "左舵十度，右滿舵"], 0], [None, [10, 16, " 好"], 0]]
    assert (r["next"][0], r["close"][0], r["last"][0]) == ([12, 13, "十度"], [12, 12.4, "十度"], [99.6, 100, "十度"])
    assert r["kept"] == {"id": 50, "start": 12, "end": 13.5, "spk": "", "text": "十度", "srt_source": {"name": "made.srt", "sha256": "a"},
                         "orig": "x", "origNo": 7, "st": 2, "ovl": False}


def test_a_readback_begins_where_the_sound_is_when_that_is_in_the_line_or_just_after_it():
    r = case("readback")
    said = "左舵十度"
    assert r["inside"] == [[10, 12.5, said], [12.5, 16.5, said]]
    assert r["after"] == [[10, 14, said], [15, 19, said]]
    assert r["begin"] == r["late"] == r["before"] == [[10, 14, said], [14, 18, said]]
    assert r["end"][1] == [14, 15, said] and r["short"] == [[10, 10.2, said], [10.2, 11, said]]
    # It was typed here, not imported, and who said it is still to be told.
    assert r["line"] == {"id": 50, "start": 14, "end": 18, "spk": "", "text": said, "orig": "", "origNo": None, "st": 0, "ovl": False, "repOf": 3}


def test_somebody_else_at_the_same_time_marks_both_lines():
    r = case("overlap")
    assert r["other"] == {"id": 50, "start": 10, "end": 14, "spk": "", "text": "", "srt_source": {"name": "made.srt", "sha256": "a"},
                          "orig": "x", "origNo": 7, "st": 1, "ovl": True}
    assert r["marked"] is True and r["unclear"] == 0


def test_silence_is_cut_off_at_both_ends_but_the_line_never_grows():
    assert case("trim") == {"both": [True, 10.85, 14.25], "near": [True, 10, 16], "none": [False, 10, 16], "low": [False, 10, 16], "unread": [False, 10, 16]}


def test_joined_lines_keep_their_words_sources_marks_and_readback():
    r = case("join")
    # No space beside a full-width mark, so a sentence split there and joined again is as it was.
    assert r["texts"] == ["左舵，十度", "左舵。好", "port ten", "好", "好", "left, right"]
    assert (r["one"]["start"], r["one"]["end"], r["one"]["spk"], r["one"]["ovl"], r["one"]["orig"], r["one"]["origNo"]) == (10, 15, "B", True, "左舵 ｜ 十度", 4)
    assert r["one"]["srt_parts"] == [
        {"srt_source": {"name": "made.srt", "sha256": "a"}, "orig": "左舵", "origNo": 4, "srt_range": [10, 12], "source_start_utc": "at 10", "source_end_utc": "at 12"},
        {"srt_source": {"name": "other.srt", "sha256": "b"}, "orig": "十度", "origNo": 5, "source_start_utc": "at 12", "source_end_utc": "at 15"}]
    assert r["longer"] == 20 and r["marks"] == [1, 2, 2, 0]
    assert (r["parts"], r["own"], r["source"], r["same"]) == ([{"orig": "p"}, {"orig": "q"}], False, "other.srt", "x")
    assert r["reads"] == [9, 8, None]
    # The mark that what a line read back is gone, which nobody has looked at yet, stays.
    assert r["lost"] == [{"previous_id": 7, "reason": "deleted"}] * 2 + [None]


def test_lines_that_read_back_one_that_is_gone_follow_it_or_are_marked():
    r = case("links")
    # Deleted: line 3 has lost what it read back. The lines of a channel are told before they change, for the step back.
    assert r["deleted"] == [[[1, 0, None], [2, 1, None], [3, 0, {"previous_id": 2, "reason": "deleted"}], [4, 9, None]], [["C1", [2, 9]]]]
    assert r["taken"] == [[[1, 0, None], [2, 1, None], [3, 2, None], [4, 1, None]], [["C1", [2, 9]]]]
    assert r["self"][0][2] == [3, 0, None] and r["none"][1] == []


def test_the_number_of_a_speaker_goes_with_the_words_that_speaker_said():
    r = case("numbered")
    one, two = ["M1 講者 1", "Guest-1", "M1 講者 1"], ["M1 講者 2", "Guest-2", "M1 講者 2"]
    # Split by hand it is still the same speaker; of the parts found in the words only the first is known to be.
    assert r["split"] == [one, one] and r["parts"] == [one, ["", None, None], ["", None, None]]
    # Two lines made one: a name counts more than a number, and a number more than nothing; of two numbers the first stays.
    assert r["joined"] == [one, ["引水人", "Guest-2", "M1 講者 2"], ["引水人", "Guest-2", "M1 講者 2"], two, ["船長", "Guest-1", None]]
    assert r["undone"] == [["undoneSpeakers", None, 2], ["undone", None, None], ["undone", None, None]]


def test_a_step_back_says_what_it_changed_when_that_was_one_line():
    r = case("undone")
    assert (r["added"], r["deleted"]) == (["undoneLine", 2, "左舵"], ["undoneDelete", 2, "左舵"])
    assert (r["text"], r["times"], r["speaker"]) == (["undoneText", 2, "右舵"], ["undoneTimes", 2, "左舵"], ["undoneSpeaker", 1, "好"])
    assert r["mark"] == [["undoneMark", 1, "好"]] * 3 and r["several"] == [["undone", None, None]] * 3
