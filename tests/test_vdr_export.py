"""Several channels exported at once; the cases are in export_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("export_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_each_channel_has_its_own_files_in_one_delivery():
    r = case("several")
    base = "SYNTHETIC_{}_20300101000000-20300101000003"
    assert r["files"] == [[base.format(ch) + end, value] for ch, size in (("A1", 48044), ("A2", 96044))
                          for end, value in ((".wav", size), ("fileAlignment", ch), ("fileManifest", ch))]
    assert r["times"] == 1 and r["error"] is None and r["history"] == ["before", "A1", "A2"]
    assert r["stores"] == {"made": 2, "closed": 2} and r["free"]
    assert case("one")["files"] == r["files"][3:]


def test_the_file_name_has_the_corrected_time_with_milliseconds_where_it_is_no_whole_second():
    assert [name for name, _ in case("corrected")["files"]][0] == "SYNTHETIC_A2_20300101000037250-20300101000040250.wav"


def test_the_file_name_and_the_alignment_give_the_same_millisecond():
    r = case("fraction")
    assert r["files"][0][0] == "SYNTHETIC_A2_20300101000000251-20300101000003251.wav"
    assert r["facts"] == [["2030-01-01T00:00:00.001Z", "2030-01-01T00:00:03.001Z", "2030-01-01T00:00:00.251Z"]]


def test_a_channel_without_recording_stops_the_export_and_is_named():
    r = case("silent")
    assert r["error"] == ["exportNoAudio", "A3"] and r["times"] == 0 and r["history"] == ["before"]
    assert r["stores"] == {"made": 2, "closed": 2} and r["free"]
    # With one channel the message is as before.
    assert case("silentAlone")["error"] == ["exportNoAudio", ""]


def test_buttons_are_off_while_exporting_and_a_failure_is_no_success():
    r = case("failed")
    assert r["busy"] == [True] and r["free"]
    assert r["error"] == ["synthetic disk failure", ""] and "exportReady" not in r["said"] and r["history"] == ["before"]


def test_more_than_a_zip_can_hold_is_refused_before_decoding():
    r = case("large")
    assert r["error"] == ["exportZipLimit", ""] and r["stores"]["made"] == 0 and r["said"] == []


def test_nothing_starts_while_a_video_is_being_made():
    r = case("video")
    assert r["error"] == ["exportBusy", ""] and r["stores"]["made"] == 0
    # The video keeps its own button to cancel.
    assert r["cancel"] == {"disabled": False, "hidden": False, "onclick": "video"}
