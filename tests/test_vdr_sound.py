"""The sound of a recording in the waveform, the player and the video; the cases are in sound_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("sound_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_waveform_keeps_to_the_sound_and_has_no_hole_between_files():
    r = case("bins")
    # A second of tone every five seconds; a bin is 0.05 s, so an edge may lie one bin off and never more.
    for name, count in (("short", 12), ("long", 60)):
        assert r[name]["unread"] == 0 and len(r[name]["bands"]) == count
        for i, (start, end) in enumerate(r[name]["bands"]):
            assert abs(start - (5 * i + 2)) <= 0.051 and abs(end - (5 * i + 3)) <= 0.051, (name, i, start, end)


def test_one_frequency_is_told_from_a_voice_and_kept_beside_the_waveform():
    r = case("tones")
    for loud, tones, hertz in r["beep"]:
        # Two seconds at 20 bins a second; the bin in which it begins or ends may be no clean tone.
        assert 39 <= loud <= 42 and loud - 2 <= tones <= loud and all(abs(x - 2400) <= 15 for x in hertz)
    assert r["voice"][0] >= 39 and r["voice"][1] <= 2 and r["quiet"][1] == 0
    # One strong overtone of a high voice, 520 Hz here, is no beep.
    assert r["high"][0] >= 39 and r["high"][1] == 0
    assert r["length"] == 241 and abs(r["first"] - 2) <= 0.1 and abs(r["last"] - 9.45) <= 0.1 and 46 <= r["some"] <= 52
    assert abs(r["code"] - 1000) <= 15


def test_the_spectrum_by_the_kernel_is_the_scalar_one_to_the_last_bit():
    r = case("fourier")
    assert r.pop("lines") == [[5, 128], [251, 128]]
    # Windows of 256 to 2048 points are in use; 4,096 is a rate above 73,000 samples a second, without the kernel.
    assert r == {str(n): [7, 7, n] for n in (8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096)}


def test_playing_on_from_where_a_minute_of_sound_ends_does_not_go_back():
    assert case("border") == [[59.5, 59.5, False], [60, 60, False]]


def test_a_video_of_a_range_with_fractions_and_one_over_a_damaged_file():
    r = case("video")
    # 8,000 samples a second; no piece is shorter than a sample, and ten minutes are ten minutes.
    assert r["minute"] == ["videoReady", 60 * 8000, 1, 1]
    assert r["ten"] == ["videoReady", 600 * 8000, 10, 1]
    assert "videoLimit" in r["longer"][0]
    assert r["part"] == ["videoReady", 598000, 2, 1]
    # The file that cannot be decoded is named, as for the sound files, and no video is made.
    assert "exportReadError f7" in r["damaged"][0] and r["damaged"][1] is None and r["damaged"][3] == 0
    assert r["corrected"] == [5, 62.5]
    # What the browser is given to decode: the head and every sample once, in order, 126.75 s in one and in two ears.
    assert r["wav"] == [["RIFF", ears, 8000, True, 1014000, True] for ears in (1, 2)]
    # Another export is running.
    assert "exportBusy" in r["busy"][0] and r["busy"][2:] == [0, 0]
    # Named after its channels, as the sound files are; the page says this name.
    assert r["names"] == ["X_A_20310101-000000-000000.mp4", "X_A-C_20310101-000000-000000.mp4"] == r["told"]
