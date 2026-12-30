"""Rules that hold for any data, tried on invented cases, texts, sentences and sounds with fixed seeds; cases in properties_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("properties_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8", timeout=60)
    return json.loads(out.stdout)


def holds(result, **at_least):
    """No rule was broken, and each was tried often enough to mean something."""
    assert result["broken"] == []
    assert {rule: result["tried"].get(rule, 0) >= count for rule, count in at_least.items()} == dict.fromkeys(at_least, True), result["tried"]


def test_two_people_who_changed_different_lines_have_the_work_of_both_after_every_merge():
    # A file merged with itself or a second time changes nothing.
    holds(case("merge"), both=300, itself=150, twice=300, runs=100)


def test_two_transcripts_that_know_nothing_of_each_other_lose_no_line():
    holds(case("apart"), kept=300, written=300, runs=150)


def test_a_case_written_and_read_is_the_same_whatever_its_texts_hold():
    holds(case("file"), same=80, again=80, copy=60, longCopy=4, runs=80)


def test_subtitles_and_the_review_table_read_again_have_the_same_lines_and_times():
    holds(case("texts"), subtitles=150, cells=150, rows=150, runs=150)


def test_every_text_stays_one_cell_and_begins_no_formula():
    holds(case("tables"), cells=240, values=120, sentences=120, pasted=120, markup=120, runs=120)
    holds(case("events"), cells=80, events=40, runs=40)


def test_damaged_sentences_stop_nothing_and_no_time_lies_outside_the_period():
    holds(case("sentences"), times=120, alarms=120, places=120, runs=120)


def test_damaged_log_files_are_read_as_far_as_they_can_be_or_refused_with_a_reason():
    holds(case("logs"), offset=10, stamped=10, hldb=10, dm100=10, itu=10, reason=5, minute=150, times=100, runs=150)


def test_what_is_kept_for_transcription_does_not_depend_on_where_the_reading_is_cut():
    holds(case("parts"), same=150, runs=300)


def test_the_lengths_in_wav_zip_and_mp4_files_are_those_of_their_contents():
    holds(case("packages"), sound=60, package=60, runs=60)
    holds(case("videos"), boxes=60, runs=60)
