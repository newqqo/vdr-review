"""Where the speech just heard starts and ends, how lines share it, and which mark a line shows; cases in heard_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("heard_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_sound_is_parted_at_pauses_and_unread_parts_and_clicks_are_left_out():
    r = case("phrases")
    assert r["all"] == [[1, 3], [3.3, 4], [8, 10]]
    assert r["unread"] == [[8, 9], [9.2, 10]]
    assert r["clipped"] == [[1.5, 3], [3.3, 3.6]]
    assert r["none"] == [[], [], []]
    assert r["without"] == [[1, 2], [4.5, 5.8]]


def test_only_speech_heard_since_the_last_jump_and_not_too_far_back_counts():
    r = case("heard")
    assert r["stopped"] == r["later"] == [[10, 12], [13, 14]]
    # However long the silence after it: people wait to be sure that nothing more is said.
    assert r["waited"] == [[13, 14], [20, 30]] and r["passed"] == [[20, 30]] and r["before"] == []
    assert r["jumped"] == [[13, 14]]
    assert r["playing"] == [[10, 12], [13, 14], [20, 30]] and r["paused"] == [[10, 12], [13, 14], [20, 25]]
    assert r["justBegun"] == [[10, 12], [13, 14]] and r["long"] == [[10, 12], [13, 14], [20, 30]] and r["near"] == [[26, 30]]


def test_the_beeps_of_an_alarm_are_no_speech_but_a_whistle_or_a_word_is():
    r = case("beeps")
    assert r["plain"] == [[9.95, 11.8], [12, 12.8], [15, 16], [17, 17.8]] and r["words"] == [[15, 16]] == r["playing"]
    # Too short to be an alarm, so it may be speech; a tone held for seconds is not.
    assert r["whistle"] == [[30, 31], [31.3, 31.6], [32, 33]] and r["tone"] == []


def test_a_buzzer_of_even_loudness_is_no_speech_but_a_clipped_voice_or_a_long_vowel_is():
    r = case("buzzer")
    assert r["list"] == [[5, 6], [15.2, 16]] and r["plain"][1] == [12.95, 14.85]
    # Its length would suit the text better than that of the words really spoken.
    assert r["line"] == [[15.1, 16.15]] and r["before"][0][0] == 12.85
    assert r["loud"] == [[30, 32]] and r["vowel"] == [[40, 42]]


def test_a_short_last_word_counts_as_soon_as_it_is_over():
    assert case("beeps")["short"] == [[[3, 4.3], [5, 5.2]], [[3, 4.3]]]


def test_after_going_back_the_next_speech_is_meant():
    r = case("ahead")
    assert r["unknown"] == r["next"] == [[9.9, 12.15]] and r["long"] == [[14.9, 19.15]]
    # Stopped after all of it, the same text would be the last thing said.
    assert r["stopped"] == [[24.9, 26.15]]


def test_lines_share_a_stretch_by_the_length_of_their_text_from_pause_to_pause():
    r = case("share")
    # Nothing typed yet: the last turn. A word or two: the pieces of sound that are not too long for it.
    assert r["one"] == r["unknown"] == [[13.4, 15.15]]
    assert r["two"] == [[9.9, 11.15], [13.4, 15.15]]
    assert r["three"] == [[9.9, 11.15], [11.2, 12.15], [13.4, 15.15]]
    # More lines than pauses: no two lines have the same time, and they meet where nothing parts them.
    assert r["four"][:2] == [[9.9, 11.15], [11.2, 12.15]] and r["four"][2][0] == 13.4 and r["four"][3][1] == 15.15
    assert r["four"][2][1] == r["four"][3][0] == 14.3
    assert r["even"] == [[19.9, 22], [22, 24.15]] and r["answer"] == [[19.9, 23.3], [23.3, 24.15]]
    assert r["pause"] == [[0, 2.15], [2.5, 6.15]] and r["clear"] == [[9.9, 12.15], [13.4, 14.65]]
    # Three letters of a Latin script are about one syllable; marks are not spoken.
    assert r["spoken"] == [2.667, 3.333, 3, 4, 2, 1, 1, 1]
    # An abbreviation of three or four capitals is spelled out, but not in a text typed all in capitals.
    assert r["spelled"] == [5, 4.333, 2.333, 4.667, 3.333, 1.667, 4, 1.333]
    assert r["close"] == [[0.9, 2.08], [2.08, 3.15]]
    assert r["empty"] == [[], []] and r["start"] == [[0, 1.15]]
    # Sound that nobody typed is left out: before, between and after the lines.
    assert r["fits"] == [[13.9, 18.15]] and r["left"] == [[9.9, 13.15], [17.9, 22.15]]
    # While the sound is playing the typing follows it. What was typed on another channel is less likely to be here too.
    assert r["stopped"] == [[9.9, 12.15]] and r["playing"] == [[15.9, 17.15]]
    assert r["typed"] == [[9.9, 13.15]] and r["others"] == [[11.4, 13.15]]
    assert r["twice"] == [[9.9, 12.2]]
    assert r["starting"] == [[9.9, 12.15]] and r["answered"] == [[9.9, 13.55]]
    # Five lines for half a second of sound still follow one another.
    assert len(r["crowded"]) == 5 and all(a[1] == b[0] and a[0] < a[1] for a, b in zip(r["crowded"], r["crowded"][1:]))


def test_sentences_with_long_silences_can_be_typed_after_hearing_all_of_them():
    r = case("lookback")
    assert r["list"] == [[4, 9], [24, 26], [41, 48]]
    assert r["lines"] == [[3.9, 9.15], [23.9, 26.15], [40.9, 48.15]] and r["last"] == [[40.9, 48.15]]
    # Not without end: what was heard more than a minute ago is no longer meant.
    assert r["older"] == [[24, 26], [41, 48]]


def test_only_imported_and_unclear_lines_carry_a_mark():
    assert case("marks") == {
        "typed": ["", False], "imported": ["new", True], "source": ["new", True], "confirmed": ["", False],
        "unclear": ["unclear", False], "older": ["unclear", False], "timing": ["", True], "readback": ["", True],
    }
