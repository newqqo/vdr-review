"""The MP4 file of the video export (mp4.js), read back box by box; the cases are in mp4_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("mp4_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_index_comes_first_and_leads_to_every_sample():
    r = case("both")
    assert [t for t, _ in r["top"]] == ["ftyp", "moov", "mdat"] and sum(s for _, s in r["top"]) == r["size"]
    v, a = r["video"], r["audio"]
    assert (v["kind"], v["codec"], a["kind"], a["codec"]) == ("vide", "avc1", "soun", "mp4a")
    # Twenty pictures a quarter of a second apart: five seconds, one chunk a second.
    assert (v["scale"], v["length"], v["chunks"], v["stts"]) == (90000, 450000, 5, [[20, 22500]])
    assert v["clean"] and v["first"] == list(range(20)) and v["used"] == v["count"] == 20
    assert v["keys"] == [1, 9, 17] and v["ctts"] is None
    assert a["clean"] and a["first"] == [100, 101, 102] and a["used"] == a["count"] == 235
    # Times come rounded to a microsecond; nothing adds up over the packets.
    assert a["scale"] == 48000 and a["total"] == a["length"] and abs(a["length"] - 235 * 1024) <= 1
    assert set(a["steps"]) <= {1023, 1024, 1025}
    assert "119006" in a["entry"], "the decoder settings of the sound"


def test_pictures_sent_out_of_order_keep_their_own_time():
    r = case("reordered")
    assert r["clean"] and r["first"] == [0, 3, 1, 2, 6, 4, 5] and r["stts"] == [[7, 22500]]
    assert r["ctts"] == [[1, 0], [1, 45000], [2, -22500], [1, 45000], [2, -22500]] and r["keys"] == [1]


def test_the_file_is_byte_for_byte_the_one_made_from_all_samples_at_once():
    # The sums of 1.60.0, whose samples carried their bytes themselves: a minute with sound, pictures that change places across a second, and a single one.
    assert case("sums") == ["d7460b6b54f082a98c4c6b4d8bd4fc1a596433c71fd0b69360b4f9b04a4b9c59", "2e6e2b1019795d7c3d03f8c7afced50dd786885a77c587f31674b919c6b41ed9",
                            "9f32e30d09fbe5399ac5f138ddeaec9e4aa1140a217311874794ff58c852c18b"]


def test_what_is_encoded_goes_into_blobs_and_is_not_copied_for_the_file():
    r = case("blobs")
    # Ten seconds and one picture: one Blob a second. The file is its three heads and eleven pieces of them, without a new Blob of bytes.
    assert (r["taken"], r["whole"], r["more"]) == (11, 1, 0) and r["kinds"] == ["head"] * 3 + ["blob"] * 11


def test_only_lines_heard_in_the_piece_are_on_the_page():
    r = case("piece")
    # The room around the words of a line before or after the piece does not bring it in, and is not missed either.
    assert [heard for heard, _ in r["lines"]] == [False, True, True, False, True, False, False, False]
    assert [cut for heard, cut in r["lines"] if heard] == [True, False, True] and r["room"] == [[True, False], [True, False], [True, True]]


def test_the_video_says_which_line_is_a_readback():
    subtitles, video = case("marks")
    assert subtitles == ["", "", "", "〔起訖待確認〕〔聽不清楚〕"]
    assert video == ["", "〔覆誦〕", "〔覆誦〕", "〔起訖待確認〕〔聽不清楚〕〔覆誦〕"]


def test_a_short_video_shows_the_ships_by_the_last_position_before_it():
    assert case("plot") == [True, True, False, False, True, True, False]


def test_the_pictures_of_a_video_follow_each_other_when_their_clock_is_changed_meanwhile():
    assert case("frames") == [1, 2, 3]


def test_opus_sound_and_no_sound():
    r = case("opus")
    # Version 0, two channels, 312 samples to skip, 48000 Hz, no gain, one stream.
    assert r["codec"] == "Opus" and r["given"] == r["none"] == "000201380000bb80000000"
    assert case("silent") == 1


def test_values_over_two_lines_get_the_height_they_need():
    r = case("rows")
    assert r["roomy"] == {"tops": [0, 88, 176], "scale": 1} == r["columns"]
    assert r["short"]["scale"] == 1 and r["short"]["tops"][-1] == 720
    tight = r["tight"]
    heights = [b - a for a, b in zip(tight["tops"], tight["tops"][1:])]
    assert 0.95 < tight["scale"] < 1 and tight["tops"][-1] == pytest.approx(720)
    assert heights == pytest.approx([(74 if k in (3, 7) else 60) * tight["scale"] for k in range(12)])
    # Enough height for all together, only not in equal parts: nothing gets smaller.
    assert r["mixed"]["scale"] == 1 and r["mixed"]["tops"] == pytest.approx([0, 61.5, 137, 198.5, 260])
