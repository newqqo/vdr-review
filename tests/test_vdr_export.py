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


def test_a_channel_with_lines_has_its_subtitles_beside_the_sound():
    r, transcription, package = case("words")
    name = "SYNTHETIC_A2_20300101000037750-20300101000040750"
    assert [n for n, _ in r["files"]][3:] == [name + end for end in (".wav", ".srt", "fileAlignment", "fileManifest")] and len(r["files"]) == 7
    assert r["files"][4][1] == "\ufeffWORDS"
    # What is written when the button is pressed counts, not what was changed while the sound was being decoded.
    assert r["asked"] == [["A1", 500, 3500, 0], ["A2", 500, 3500, 0]]
    # The copy for transcription begins somewhere else; the results package has subtitles of its own.
    for r in (transcription, package):
        assert r["error"] is None and r["asked"] == [] and not any(n.endswith(".srt") for n, _ in r["files"])


def test_transcription_omits_quiet_tracks_and_remembers_only_the_wavs_delivered():
    r = case("transcription")
    assert r["error"] is None and r["history"] == ["before", "A1", "A2"]
    assert r["given"] == [[["A1", 64], ["A2", 64]], [["A3", "asrQuiet"]]]
    # Two one-second bursts, each with a 750 ms margin at both ends. No source manifest for this copy.
    assert [value for name, value in r["files"]] == [80044, "A1", 160044, "A2"]
    assert r["files"][0][0].startswith("VDR-ASR_A1_") and r["files"][2][0].startswith("VDR-ASR_A2_")
    assert r["stores"] == {"made": 3, "closed": 3} and r["times"] == 1 and r["free"]


def test_the_copy_for_transcription_holds_the_samples_of_its_parts_wherever_a_reading_ends():
    for channel in case("transcription")["kept"]:
        assert channel["parts"] == [[1.25, 3.75], [6.25, 8.75]] and [s for s, _ in channel["seconds"]] == [2, 3, 7, 8]
    (kept,) = case("cuts")["kept"]
    # A pause of two seconds stays, a longer one is left out between its margins.
    assert kept["parts"] == [[53.45, 55.85], [57.15, 60.85], [111.15, 112.85], [115.45, 118.75], [167.25, 172.95]]
    expected, before = [], 0
    for start, end in kept["parts"]:
        expected += [[s, round((before + s - start) * 8000)] for s in range(200) if start <= s < end]
        before += end - start
    assert kept["seconds"] == expected


def test_long_quiet_transcription_can_fit_even_when_continuous_wavs_would_exceed_zip_capacity():
    r = case("longTranscription")
    assert r["error"] is None and r["times"] == 1 and r["history"] == ["before", "A1", "A2", "A3"]
    assert [value for name, value in r["files"] if name.endswith(".wav")] == [80044, 160044, 80044]


def test_no_transcription_download_or_history_after_silence_a_decode_error_or_cancel():
    for name, key in (("quiet", "asrQuiet"), ("unreadable", "exportReadError"), ("stopAnalysis", "exportCancelled")):
        r = case(name)
        assert r["error"][0] == key and r["times"] == 0 and r["history"] == ["before"]
        assert r["quiet"] and r["free"] and r["stores"]["made"] == r["stores"]["closed"]
        if name == "stopAnalysis":
            assert r["stores"]["made"] == 1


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


def test_the_results_package_goes_without_a_channel_that_cannot_be_read_unless_none_is_left():
    r = case("spared")
    assert [name[:12] for name, _ in r["files"]] == ["SYNTHETIC_A2"] * 3 and r["history"] == ["before", "A2"]
    assert r["given"] == [[["A2", 64]], [["A1", "exportReadError"], ["A3", "exportNoAudio"]]]
    assert r["error"] is None and r["stores"] == {"made": 3, "closed": 3} and r["free"]
    r = case("sparedAll")
    assert r["error"] == ["exportReadError", "A1"] and r["times"] == 0 and r["history"] == ["before"] and r["stores"]["closed"] == 2
    # Any other failure is one as before.
    assert case("sparedFails")["error"] == ["synthetic disk failure", ""]


def test_buttons_are_off_while_exporting_and_a_failure_is_no_success():
    r = case("failed")
    assert r["busy"] == [True] and r["free"]
    assert r["error"] == ["synthetic disk failure", ""] and "exportReady" not in r["said"] and r["history"] == ["before"]


def test_the_name_of_the_zip_is_told_when_it_was_made_and_not_after_a_failure():
    r = case("buttons")
    assert r["saved"] == ["SYNTHETIC_A1-A2_20300101000000-20300101000003fileAudioZip"] * 2 and r["told"] == r["saved"]
    for r in case("buttonsFail"):
        assert r["saved"] == r["told"] == [] and r["said"][-1] == "exportFailed" and r["history"] == 1


def test_channels_decoded_side_by_side_come_out_as_one_after_the_other():
    three, two, *single = case("sideBySide")
    assert [r["most"] for r in (three, two, *single)] == [3, 2, 1, 1]  # one decoder stays free for playing
    assert [line for line in three["said"] if "Progress" in line] == [
        f"exportProgress {ch} {percent}" for ch in ("A1", "A2", "A3") for percent in (0, 40, 80, 100)]
    for r in (three, two):
        assert {**r, "most": 1} == single[0] == single[1]
    assert three["error"] is None and three["stores"] == {"made": 3, "closed": 3}


def test_a_failure_of_a_later_channel_is_told_in_its_turn():
    together, single = case("laterFails")
    assert together["error"] == single["error"] == ["exportReadError", "A2"] and together["said"] == single["said"]
    assert together["times"] == 0 and together["history"] == ["before"]
    # The third one had begun: it is closed, and says nothing more. With one at a time it never begins.
    assert together["stores"] == {"made": 3, "closed": 3} and together["quiet"] and together["free"]
    assert single["stores"] == {"made": 2, "closed": 2}
    together, single = case("laterSpared")
    assert together["given"] == single["given"] == [[["A1", 64], ["A3", 64]], [["A2", "exportReadError"]]]
    assert together["files"] == single["files"] and together["said"] == single["said"] and together["history"] == single["history"]


def test_cancelling_stops_every_channel_and_begins_no_other():
    for r, made in zip(case("cancelled"), (3, 1)):
        assert r["error"][0] == "exportCancelled" and r["times"] == 0 and r["history"] == ["before"]
        assert r["stores"] == {"made": made, "closed": made} and r["quiet"] and r["free"]
        assert r["said"][-1] == "exportCancelling"


def test_more_than_a_zip_can_hold_is_refused_before_decoding():
    r = case("large")
    assert r["error"] == ["exportZipLimit", ""] and r["stores"]["made"] == 0 and r["said"] == []


def test_nothing_starts_while_a_video_is_being_made():
    r = case("video")
    assert r["error"] == ["exportBusy", ""] and r["stores"]["made"] == 0
    # The video keeps its own button to cancel.
    assert r["cancel"] == {"disabled": False, "hidden": False, "onclick": "video"}
