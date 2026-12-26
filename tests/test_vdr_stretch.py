"""Skipping silence and playing stretch by stretch (stretch.js); the cases are in stretch_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("stretch_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_silence_and_clicks_are_left_out_and_a_far_voice_is_not():
    r = case("next")
    assert r["skip"] == [[9.6, 14.5, False], [39.6, 42.5, False], [59.6, 61.5, False]]
    # Stops come after speech only: the far voice is played, and playing goes on.
    assert r["parts"] == [[9.6, 12.5, True], [12.5, 14.5, True], [39.6, 42.5, False], [59.6, 61.5, True]]
    assert r["inside"][:2] == [13.5, 14.5] and r["silent"] == "end"
    assert r["undecided"] is None and r["open"] is None and r["settled"] == [9.6, 14.5, False, 10, 14]
    assert r["toTheEnd"] == [14.6, 20, False, 15, 20]
    # Channels heard together have to be silent together.
    assert r["two"] == [[9.6, 15.5, False], [49.6, 51.5, False]]


def test_estimate_counts_played_time_including_margins_on_the_selected_channels():
    r = case("estimate")
    # A five-second call with its margins, no click. Mixing in the distant voice adds 2.9 s.
    assert r["radio"] == {"until": 60, "seconds": 5.9}
    assert r["both"] == {"until": 60, "seconds": 8.8}
    assert r["within"] == {"until": 13.87, "seconds": 1.62}
    assert r["silent"] == {"until": 60, "seconds": 0}
    assert r["steady"] == {"until": 60, "seconds": 60}


def test_estimate_stops_at_the_first_unknown_bin_on_either_channel():
    r = case("knownTime")
    assert r["before"] == {"until": 20, "seconds": 5.9}
    assert r["after"] == {"until": 60, "seconds": 8.8}
    assert r["short"] == {"until": 13, "seconds": 3.4}
    assert r["gap"] is r["missing"] is r["empty"] is None


def test_transcription_keeps_even_one_soft_bin_and_every_playback_stretch():
    r = case("transcription")
    assert r["quiet"] == []
    assert r["faint"] == [[10000, 23200]]
    assert r["soft"] == [[10000, 22800], [42000, 54400], [90000, 110000]]
    # Bridge exactly 2 s, trim a 2.05 s pause to the two 0.75 s margins, keep a short final pause.
    assert r["pauses"] == [[0, 38000], [42400, 62000], [106000, 128000]]
    assert r["clipped"] == []


def test_transcription_removes_gaps_at_exact_samples_even_inside_a_single_bin():
    r = case("transcriptionGaps")
    assert r["fragments"] == [[27, 1234], [1235, 1236], [1237, 70003]]
    # Stop margins at the gap and ignore a whole burst of apparent sound inside another gap.
    assert r["margins"] == [[2000, 17000], [19600, 30000], [58000, 78000]]
    assert r["missing"] == r["rounded"] == []


def test_transcription_preserves_unmeasured_audio_and_uses_the_source_clock():
    r = case("transcriptionEdges")
    assert r["unknown"] == [[18000, 30800]]
    assert r["short"] == [[0, 123]]
    assert r["last"] == [[57600, 63601]]
    # A burst across a minute boundary and another near 36 h, at 1102.5 samples per bin.
    assert r["long"] == [[1304258, 1341743], [2857553213, 2857588493]]


def test_the_longer_the_speech_the_shorter_the_pause_that_ends_it():
    r = case("pauses")
    assert r["short"] == [8.4] and r["longer"] == [9.4, 12.45] and r["long"] == [14.2, 17.4]
    # No pause at all: parted at the quietest place after 20 seconds.
    assert r["steady"] == [22.18, 42.13, 45.4]


def test_skipping_plays_the_sound_only_and_ends_after_the_last():
    r = case("skipping")
    assert r["log"] == [["play", 0], ["seek", 9.6], ["seek", 99.6], ["seek", 199.6], ["pause", 201.5]]
    assert r["ended"] == 1 and r["at"] == 201.5
    # A line typed just after a jump is for what was heard before it.
    assert r["typed"] == 12.5 and r["later"] is None
    # At 8 times each of the 20 stretches ends on time: 50 s of sound in 6 s.
    assert case("fast") == {"seeks": 20, "stop": ["pause", 487.5], "ended": 1}


def test_playing_on_goes_to_the_next_stretch_or_repeats_the_one_being_typed():
    r = case("typing")
    assert r["first"] == [True, 12.5, True, [9.6, 12.5, True, 10, 12]]
    assert r["again"] == 9.6 and r["same"] == 12.5
    assert r["next"] == 13.1 and r["second"] == [15.5, True]
    assert r["back"] is False and r["end"] == 15.5 and r["stops"] == 5


def test_moving_elsewhere_one_line_and_another_channel_are_respected():
    r = case("moved")
    assert r["moved"] == [False, 53] and r["stopped"] == 58.4
    assert r["line"] == [False, 14]
    assert r["channel"] == 31.5 and r["all"] is None


def test_sound_is_analyzed_before_silence_is_skipped():
    r = case("analysis")
    assert r["early"] == 0.05 and 150 <= r["found"] < 151
    assert r["asked"] == [[0, 30], [0, 90], [0, 210]]
    assert r["given_up"] == [["play", 0], ["pause", 0.05]]


def test_silence_is_skipped_again_after_a_piece_played_by_itself_is_left():
    r = case("left")
    # Left for 20 s: on at 49.6 (the next speech is at 50), then to the end of the last speech or, part by part, of this one.
    assert r["skip"][0] == r["parts"][0] == [False, 51.6]
    assert r["skip"][1] == [True, 103.5] and r["parts"][1] == [True, 53.4]
    # The repeating of a part switched off in the middle of it: to the end of the speech, and on in the way chosen.
    assert r["skip"][2] == r["parts"][2] == [False, 6.6]
    assert r["skip"][3][0] is False and r["skip"][3][1] > 50 and r["parts"][3] == [True, 8.43]
    assert r["asked"] == [1, False]


def test_a_file_that_cannot_be_read_is_not_called_silence():
    # Playing goes on from where it is, and nobody says that nothing more is heard.
    assert case("unreadable") == {"skip": [False, True, 0], "parts": [False, True, 0]}
