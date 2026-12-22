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


def test_opus_sound_and_no_sound():
    r = case("opus")
    # Version 0, two channels, 312 samples to skip, 48000 Hz, no gain, one stream.
    assert r["codec"] == "Opus" and r["given"] == r["none"] == "000201380000bb80000000"
    assert case("silent") == 1
