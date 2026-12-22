"""Volume aside, what is played: several channels together, the ear of each, enhanced sound; the cases are in listen_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("listen_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_channels_are_added_at_the_higher_rate_and_kept_in_their_ears():
    r = case("mixing")
    assert r["mono"] == [16000, 1, 1600, 3000]
    assert r["stereo"] == [2, 3200, 1000, 2000]
    # The first channel in both ears, the second only on the left.
    assert r["three"] == [2000, 1000]
    # Two loud channels are rounded off instead of wrapping; samples read ahead of the piece are not played.
    assert r["peak"] and r["lead"] == [400, 400]


def test_enhanced_sound_brings_quiet_speech_nearer_and_removes_rumble():
    r = case("enhancement")
    assert r["before"] == pytest.approx(26, abs=0.1) and r["after"] < 10
    assert r["quietLift"] > 10 and not r["clipped"]
    assert r["rumble"] < -20 and r["silence"] == 0


def test_enhanced_sound_lowers_steady_noise_and_does_not_lift_the_pauses():
    r = case("noise")
    assert set(r["rates"]) == {"8000", "16000", "48000"}
    for rate, x in r["rates"].items():
        # Quiet speech comes up with the gain, the pauses between it do not follow (#215).
        assert x["after"] > x["before"] + 1, (rate, x)
        assert x["hiss"] < 3, (rate, x)
    # A tone that lasts, such as an alarm, is lower but still clearly there.
    assert -14 < r["alarm"] < 3


def test_enhanced_pieces_join_without_a_step():
    r = case("joins")
    # Read from the same steps of the estimate, the pieces are the same to the sample.
    assert r["lengths"][0] == r["lengths"][1] and r["worst"] == 0 and 5.5 < r["from"] <= 6


def test_player_hears_channels_together_without_moving():
    r = case("player")
    # One channel stays the plain file it always was.
    assert r["plain"] == {"channels": 1, "rate": 8000, "bytesPerSecond": 16000, "frame": 2, "dataBytes": 960000,
                          "actualBytes": 960000, "first": [1000, 1000]}
    two = r["two"]
    assert (two["channels"], two["rate"], two["bytesPerSecond"], two["frame"]) == (2, 16000, 64000, 4)
    assert two["dataBytes"] == two["actualBytes"] == 60 * 16000 * 4
    assert two["first"] == [1000, 2000] and two["at"] == 70 and two["extra"] == ["B"]
    assert two["asked"] == [["A", 70, 130], ["B", 70, 130]]
    # Changing to a channel already heard swaps the two; to another one, the extra channel stays.
    assert r["swapped"] == {"channel": "B", "extra": ["A"], "first": [1000, 2000]}
    assert r["other"] == {"channel": "C", "extra": ["A"]} and r["unchanged"]
    # The enhancement reads a little earlier and later, and the position does not move.
    assert r["enhanced"] == {"channels": 1, "asked": ["C", 65.856, 130.1], "at": 70}
    assert r["tail"] == 149.9999
    assert r["unknown"] == "core.stream.channel" and r["kept"] == {"extra": [], "sides": {}, "enhanced": True}
    # A change of sound is not a jump: a line being typed stays open.
    assert set(r["reasons"]) == {"user", "buffer", "channel"}
    # The transcript follows the channels heard: told once per change, not for the same settings again.
    assert r["mixes"] == ["B", ""]
