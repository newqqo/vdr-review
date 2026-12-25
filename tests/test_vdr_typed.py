"""Which time a typed line gets, told what is played and typed and without a page; cases in typed_cases.cjs. What the
page does with it is in test_vdr_typing.py."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("typed_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_lines_take_the_turns_heard_and_undo_gives_them_back():
    r = case("turns")
    # The next line would be about the last turn; alone it may be either, and it leaves the first to the line before.
    assert r["shown"] == [13.4, 14.65]
    assert r["one"] == {"A": [["Hard to port", 9.9, 14.65]]}
    assert r["two"] == {"A": [["Hard to port", 9.9, 12.15], ["Hard to port, sir", 13.4, 14.65]]}
    # More lines than turns: two of them share one, by the length of their text.
    assert [c[1:] for c in r["three"]["A"]] == [[9.9, 11], [11, 12.15], [13.4, 14.65]]
    assert r["undone"] == [r["two"], r["one"], {}]


def test_listening_on_starts_with_the_speech_since_and_quiet_with_the_moment():
    r = case("further")
    assert r["shown"] == [19.9, 21.15]
    assert r["lines"] == {"A": [["Steady", 9.9, 12.15], ["Midships", 19.9, 21.15]]}
    # Nothing was said near 40: the line begins there and ends where the sound had come to while it was typed.
    assert r["quiet"]["A"][-1] == ["Quiet", 40, 45]


def test_after_a_step_back_a_line_takes_the_speech_that_was_heard_there():
    r = case("back")
    assert r["last"] == [[29.9, 32.15], [["one", 29.9, 32.15]]] and r["second"] == [[19.9, 22.15], [["one", 19.9, 22.15]]]
    assert r["both"] == {"A": [["Hard to starboard", 9.9, 12.15], ["Starboard twenty now", 19.9, 22.15]]}
    assert r["part"] == [9.9, 12.15]  # what was heard before it is meant


def test_lines_written_down_from_memory_after_going_back_share_what_was_heard():
    r = case("fromMemory")
    assert r["three"] == {"A": [["Hard to starboard", 9.9, 12.15], ["Starboard twenty now", 19.9, 22.15], ["Midships now please", 29.9, 32.15]]}
    assert r["two"] == r["undone"] == {"A": [["Port ten, please", 9.9, 13.55], ["Port ten, yes sir", 14.9, 16.55]]}
    assert r["all"] == {"A": [["Port ten, please", 9.9, 11.7], ["Port ten, yes sir", 11.7, 13.55], ["Midships now", 14.9, 16.55]]}
    assert r["run"] == {"A": [["Port ten, please", 9.9, 11.7], ["Port ten, yes sir", 11.7, 13.55]]}
    assert r["between"] == {"A": [["first", 9.9, 12.15], ["second", 15.9, 18.15], ["third", 21.9, 24.15]]}
    assert r["channels"] == {"C": [["Calling you", 3.9, 8.15], ["Go ahead please", 9.9, 14.15]], "A": [["Dead slow", 19.9, 22.15]]}


def test_a_line_begun_before_stepping_back_is_about_what_was_heard_again():
    r = case("stepped")
    assert r["begun"] == {"A": [["Hard to", 13.9, 15.65]]} and r["lines"] == {"A": [["Hard to starboard", 9.9, 12.15]]}
    assert r["next"] == {"A": [["Hard to starboard", 9.9, 12.15], ["Starboard, sir", 13.9, 15.65]]} and r["undone"] == {}
    # A step to the end of the same words changes nothing.
    assert r["end"] == {"A": [["Hard to starboard", 13.9, 15.65]]}


def test_a_line_begun_too_early_is_about_what_was_said_while_it_was_open():
    r = case("early")
    assert r["begun"] == {"A": [["Hard to starboard", 9.9, 11], ["St", 11, 12.15]]}
    assert r["lines"] == {"A": [["Hard to starboard", 9.9, 12.15], ["Starboard, sir", 13.9, 15.65]]}


def test_the_lines_left_stay_in_the_order_of_their_times():
    r = case("order")
    assert [x[0] for x in r["all"]["A"]] == ["Hard to starboard", "Aye", "Ocean"]
    assert r["deleted"] == {"A": [["Aye", 12.9, 14.15], ["Hard to starboard", 14.9, 17.15]]}
    assert r["moved"] == [["Hard to starboard", 9.9, 12.15], ["Aye", 12.9, 14.15]]


def test_speech_that_was_only_beginning_before_going_back_is_a_line_s_when_nothing_else_is_left():
    r = case("begun")
    assert r["next"] == {"A": [["What is your heading?", 9.9, 11.65], ["Two three zero", 11.9, 13.15]]}
    assert r["answer"] == {"A": [["Port fifteen, easy now", 9.9, 11.9], ["Port fifteen, sir", 12.15, 13.65]]}
    assert r["word"] == {"A": [["Port ten", 9.9, 12.05]]}
    assert r["stopped"] == {"A": [["Port ten", 9.9, 11.15]]}
    assert r["marked"] == r["open"] == {"A": [["Port fifteen, easy now", 9.9, 11.9, "at once"], ["A boat ahead", 9.9, 11.9, "at once"]]}
    assert r["apart"] == {"A": [["Port fifteen, easy now", 9.9, 11.9], ["A boat ahead", 12.15, 15.15]]}


def test_what_sounds_again_and_has_a_line_is_passed_over():
    r = case("heardAgain")
    assert r["shown"] == [19.9, 22.15]
    assert r["lines"] == {"A": [["first", 9.9, 12.15], ["second", 19.9, 22.15], ["third", 29.9, 32.15]]}


def test_one_long_run_of_sound_goes_on_with_the_next_line():
    r = case("long")
    assert r["lines"] == {"A": [["first part", 9.9, 16.15], ["second part", 15.9, 26.15]]}
    assert r["undone"] == {"A": [["first part", 9.9, 16.15]]}


def test_typing_while_the_sound_runs_on_ends_a_line_at_a_real_break():
    assert case("live") == {"A": [["Steer zero nine zero", 9.9, 13], ["Zero nine zero", 19.9, 22.15]]}


def test_a_low_voice_counts_when_there_is_nothing_louder():
    assert case("low") == {"A": [["hardly heard", 9.9, 12.15]]}


def test_a_channel_changed_to_starts_with_what_was_just_heard():
    r = case("channels")
    assert r["both"] == {"A": [["on the bridge", 9.9, 12.15]], "B": [["on the radio", 12.9, 14.15]]}
    assert r["changed"] == {"B": [["there", 10.2, 12.35]]}  # as it sounds on that channel
    assert r["nothing"] == {"B": [["there", 9.9, 12.15]]}  # as it sounded where it was heard
    assert r["typed"] == {"A": [["here", 9.9, 12.15]], "B": [["there", 19.9, 21.15]]}
    assert r["back"] == {"A": [["one", 9.9, 12.15], ["two", 13.4, 14.65]]}


def test_a_line_goes_where_somebody_spoke_when_nobody_did_on_the_channel_chosen():
    r = case("whose")
    assert r["shown"] == ["C", [14.4, 17.15]]
    assert r["lines"] == {"C": [["Synthetic Alpha, harbour control", 9.9, 13.65], ["Harbour control, go ahead", 14.4, 17.15]]}
    # Picked for this line, or with speech on it as well, the channel stays; and with none anywhere.
    assert r["picked"] == ["A", None] and r["both"] == ["A", [9.9, 12.15]] and r["nobody"] == ["A", None]
    # What was said after the last line comes first; a second line for the same speech stays beside it.
    assert r["since"] == ["C", [13.9, 16.15]] and r["before"][0] == "A"
    # One voice on two channels needs one line.
    assert r["same"] == [["A", None], ["A", [39.9, 41.15]]]
    assert r["bridge"] == {"A": [["Midships", 19.9, 22.15]], "C": [["Harbour control", 9.9, 12.15]]}
    # Of several the one that spoke last; of those that sounded at once the first.
    assert r["last"] == ["C", [13.9, 16.15]] and r["first"] == ["B", [13.9, 16.15]]


def test_a_line_moved_to_another_channel_is_as_if_typed_there():
    r = case("moved")
    assert r["wrong"] == {"A": [["Port twenty", 9.9, 12.15], ["Good morning", 13.4, 14.65]]}
    assert r["right"] == {"A": [["Port twenty", 9.9, 12.15]], "B": [["Good morning", 12.9, 15.15]]}
    assert r["next"]["B"] == [["Good morning", 12.9, 14.1], ["Morning", 14.1, 15.15]]
    assert r["undone"] == r["wrong"]


def test_lines_said_at_once_share_one_time_until_that_is_taken_back():
    r = case("atOnce")
    assert r["shared"] == {"A": [["Hard to port", 9.9, 11.6], ["Stop engine", 11.6, 14.15]]}
    assert r["on"] == {"A": [["Hard to port", 9.9, 14.15, "at once"], ["Stop engine", 9.9, 14.15, "at once"]]}
    assert r["off"] == r["shared"] and r["undone"] == r["shared"]
    # On two channels each keeps the time of its own sound.
    assert r["two"] == {"A": [["here", 9.9, 12.15, "at once"]], "B": [["there", 10.4, 12.65, "at once"]]}
    assert case("readback") == {"A": [["Port ten", 9.9, 11.3], ["Port ten, sir", 11.3, 14.15]]}


def test_a_piece_played_alone_is_what_a_line_is_about():
    r = case("pieces")
    assert r["after"] == {"A": [["whole part", 9.9, 14.65]]}
    assert r["loop"] == {"A": [["that piece", 9.9, 12.15]]}
    assert r["silent"] == {"A": [["nothing found there", 9.7, 12.35]]}


def test_another_case_has_nothing_to_do_with_the_lines_before():
    r = case("life")
    assert r["seen"] == [False, None] and r["latest"] == ["A", 1] and r["turn"] == [13.4, 14.65]
    assert r["forgotten"] is None and ["after", 9.9, 12.15] in r["after"]["A"]
    assert r["other"] == {"A": [["own", 9.9, 12.15]]}
