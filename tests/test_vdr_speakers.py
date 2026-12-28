"""The speakers a transcriber tells apart: the TXT, the subtitles it belongs to, and naming all lines of a number; cases in speakers_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("speakers_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_a_txt_is_read_line_by_line_with_its_times_and_speakers():
    r = case("parse")
    assert r["lines"] == [
        {"ms": 3960, "who": "Guest-1", "text": "Steady as she goes."},
        {"ms": 62500, "who": "Guest-2", "text": "左舵十度：好\nand hold"},
        {"ms": 3600000, "who": "", "text": "aye"}]
    assert r["windows"] == 3 and r["full"] == [{"ms": 1250, "who": "講者 3", "text": "好"}]
    assert r["none"] == [0] * 5 and r["words"] == 0


def test_the_speakers_go_to_the_subtitles_that_begin_at_the_same_millisecond():
    r = case("fit")
    assert r["same"] == ["Guest-1", "Guest-1", "Guest-2", "", "Guest-3"]
    assert r["corrected"] == ["Guest-1", None, "", "Guest-3"]
    assert r["deleted"] == ["Guest-2"] and r["added"] == ["Guest-1", "Guest-2", "", None] and r["rounded"] == 1


def test_the_txt_of_another_transcription_is_not_taken():
    r = case("fit")
    assert (r["other"], r["times"], r["none"]) == (None, None, None)


def test_a_number_is_shown_with_its_channel_and_a_real_name_as_it_is():
    r = case("names")
    assert r["numbers"] == [["M1 講者 1", "Guest-1", "M1 講者 1"], ["M1 講者 2", "Speaker 2", "M1 講者 2"], ["M1 講者 0", "SPEAKER_00", "M1 講者 0"],
                            ["M1 講者 3", "講者 3", "M1 講者 3"], ["M1 講者 4", "说话人4", "M1 講者 4"]]
    assert r["names"] == [["Captain", "Captain", "M1 Captain"], ["VTS 2", "VTS 2", "M1 VTS 2"], ["Guest", "Guest", "M1 Guest"]]
    assert r["second"] == [["M1 講者 1 (2)", "Guest-1", "M1 講者 1 (2)"], ["M1 講者 7 (2)", "Guest-7", "M1 講者 7 (2)"]]
    assert r["third"] == [["M1 講者 1 (3)", "Guest-1", "M1 講者 1 (3)"]] and r["none"] == []


def test_all_lines_of_a_number_get_a_name_at_once_and_a_line_corrected_by_itself_stays():
    r = case("all")
    assert r["first"] == [[1, 3, 5], 0, [True, True, True, False, True]]
    assert r["named"] == ["Captain", "M1 講者 2", "Captain", "Captain", "Captain"]
    assert r["changed"] == ["Pilot", "M1 講者 2", "Mate", "Captain", "Pilot"] and r["rest"] == [1, 5]
    assert r["cleared"] == ["M1 講者 1", "M1 講者 2", "Mate", "Captain", "M1 講者 1"]
    assert r["kept"] == {"id": 3, "spk": "Mate", "text": "words 3", "srt_speaker": "Guest-1"}


def test_two_numbers_with_one_name_can_be_told_apart_again():
    r = case("merged")
    assert r["together"] == ["Captain", "Captain", "Captain", "Captain", "Captain"]
    assert r["apart"] == ["Captain", "Pilot", "Captain", "Captain", "Captain"]


def test_a_name_counts_more_than_a_number_and_a_line_takes_over_both():
    r = case("take")
    assert r["rank"] == [0, 1, 2, 2]
    assert r["typed"] == {"id": 4, "spk": "M1 講者 2", "text": "typed", "srt_speaker": "Guest-2", "srt_speaker_group": "M1 講者 2"}
    assert r["a"] == {"id": 1, "spk": "Mate", "text": "words 1", "srt_speaker": "Guest-1"}
    # The channel is not written twice before a number.
    assert r["shown"] == ["M1 講者 2", "C1 M1 講者 2", "M1 Captain", "M1"]


def test_two_copies_of_a_case_come_together_with_the_names_that_either_has():
    r = case("copies")
    number, name = ["M1 講者 1", "Guest-1", "M1 講者 1"], ["Captain", "Guest-1", "M1 講者 1"]
    assert r["apart"] == [[name] * 3, [name] * 3, [number] * 3, [number] * 3, [name] * 3]
    assert r["both"] == [["Captain", "words 1"], ["Captain", "corrected"], ["Captain", "words 3"]] and r["back"] == [name] * 3
    # Two names for the same line: as before, both stay to be decided.
    assert r["two"] == [name, name, ["Mate", "Guest-1", None], name]


def test_a_case_file_keeps_the_numbers_and_the_copy_in_the_browser_is_the_same_text():
    r = case("file")
    assert r["back"] == [["M1 講者 1", "Guest-1", "M1 講者 1"]] * 3
    assert r["written"] == [True] * 5 and r["wrong"] == [[True, True], [True, True], [False, False]]
