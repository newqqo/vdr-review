"""One piece of the sound played by itself and repeated (piece.js); the cases are in piece_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("piece_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_only_the_parts_of_a_joined_line_are_played_paused_and_repeated():
    r = case("joined")
    for run in r["speeds"]:
        assert run["initial"] == [False, 1, 0]
        assert run["seeks"] == [1, 15, 31, 55]
        assert run["stop"] == [False, 55.7, False, False]
        assert run["part"] == run["waiting"] == 0
    assert r["paused"] == [[False, 15.1, True, False], 2]
    assert r["finished"] == r["once"] == [False, 55.7, False, False]
    # The whole sequence repeats. It is never a single continuous range to attach to a new line.
    assert r["again"] == [[True, 1.1, True, True], None, [1, 15, 31, 55] * 2 + [1]]


def test_leaving_a_joined_line_does_not_jump_to_the_next_part_later():
    r = case("leaveParts")
    assert r["playing"] == [True, 0]
    assert r["line"] == [False, 12, False, False]
    assert r["other"] == [True, 8, False, False]
    assert r["typing"] == [True, 4.9, False, False]
    assert r["mixed"] == [False, 15.1, False, False]
    assert r["done"] == [True, 19.7, True, True]
    assert r["fresh"] == [False, 55.7, False, False] and r["seeks"] == [1, 15, 31, 1, 55]


def test_one_line_stops_at_its_end_at_every_speed():
    r = case("speeds")
    # Not playing, at the end of the line, nothing left that would stop or repeat it, no timer running.
    assert r["stops"] == [[False, 12, False, False, 0]] * 4
    # 2.15 s of sound at 8 times is 0.27 s, so eleven rounds in three seconds.
    assert r["again"] == [True, 11]
    # Paused and moved past the end: the limit is gone and playing goes on from there.
    assert r["past"] == [True, 21, False, False]
    # A line that runs past the end of the recording stops just before it.
    assert r["end"] == [False, 59.95, False, False]
    # Paused 0.25 s before the end: it stands there, still ends by itself, and no timer runs.
    assert r["held"] == [False, 11.75, True, False, 0]


def test_a_repeated_line_follows_its_corrections_and_ends_when_it_is_gone():
    r = case("repeat")
    assert r["first"] == [9.85, 9.85]
    # The start was corrected to 10.5 and the end to 11.5: it holds from the next round on.
    assert r["corrected"] == [10.35, 10.35, 10.35]
    # Deleted: it is heard to its end, and the button goes out.
    assert r["deleted"] == [[False, 11.5, False, False], False]
    # Its channel is not heard any more: the same time is repeated on the others, from the corrected start on.
    assert r["elsewhere"] == [[9.85, 10.35, 10.35], [True, True]]
    # Not repeated: it stops at its end as well.
    assert r["once"] == [False, 12, False, False]


def test_a_subtitle_too_short_for_a_syllable_is_heard_with_room_on_both_sides():
    r = case("moment")
    # Its words are somewhere around that moment. From the length of a syllable on, a line is heard alone, as every other.
    assert r["heard"] == [[18.1, 22.12], [18.1, 22.2], [18.1, 22.28], [19.95, 20.3]]
    # Neither before the beginning of the recording nor past its end.
    assert r["edges"] == [[0, 2.6], [57.5, 59.95]]
    # The same when it is repeated. Once its times are set, the next round begins and ends like that of any other line.
    assert r["again"] == [18] and r["corrected"] == [18.85, 18.85, 18.85]


def test_a_step_back_makes_the_line_begin_earlier_and_a_jump_away_ends_it():
    r = case("moves")
    assert r["back"] == [7.35, 7.35] and r["inside"] == [9.85, 9.85]
    # Played anew it begins at its own start (corrected to 11 meanwhile), and a jump within it leaves the beginning alone.
    assert r["anew"] == [10.85] and r["stays"] == [9.85]
    # The repeated line begins at 9.85. A jump just before it stays with it, one further away or past its end does not.
    assert r["near"] == [9.6, True, True] and r["before"] == [9.5, False, False]
    assert r["after"] == [12.5, False, False] and r["on"] == [13.85, False, False]


def test_repeat_takes_the_line_that_just_ended_or_the_sound_just_heard():
    r = case("button")
    # Nothing was played by itself: the speech just heard (20 to 22), with a little before and after it.
    assert r["heard"] == [[True, 19.7, True, True], [True, 20.1, True, True], [19.7, 19.7]]
    # Off again: listening goes on where it was going on before.
    assert r["off"] == [[False, False], True]
    # A line still ends at its end.
    assert r["line"] == [[True, False], [False, 12, False, False]]
    assert r["again"] == [True, 9.85, True, True] and r["still"] == [False, 9.85, False, False]
    # Gone on, or the line was deleted: the sound just heard.
    assert r["moved"] == [True, 19.7, True, True] and r["deleted"] == [True, 19.7, True, True]
    assert r["early"] == [True, 7.35, True, True]
    assert r["shown"] == [[True, False], [True, False, True, False]]


def test_typing_lets_a_line_go_on_and_a_part_end():
    r = case("typing")
    assert r["line"] == [True, 14.85, False, False]
    assert r["part"] == [False, 12, False, False]
    assert r["repeated"] == [True, 10.55, True, True]


def test_a_repeated_piece_is_known_once_it_has_been_heard():
    r = case("replay")
    assert r["plain"] is None and r["first"] is None and r["away"] is None
    assert r["heard"] == {"from": 9.85, "to": 12}
    assert r["just"] == {"from": 19.7, "to": 22.3}


def test_a_part_is_known_while_it_is_played_and_just_after():
    before, during, ended, after, away, line, paused = case("part")
    assert [before, during, after, away] == [False, True, True, False]
    assert ended == [False, 12, False, False]
    # [part, this line, another line]
    assert line == [False, True, False] and paused is False
