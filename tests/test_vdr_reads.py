"""Files asked for several at a time, on a disk that answers late and in any order: the results, their order, the progress and the error named
are those of reading one after another. The cases are in reads_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("reads_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8", timeout=60)
    return json.loads(out.stdout)


def test_folders_are_opened_ahead_and_handed_on_in_their_order():
    r = case("folders")
    assert r["same"] == [True, True], "neither the last answer first nor any other order changes entries, counts or the order of asking"
    assert [e.split(",")[0].removeprefix("EXPORT/") for e in r["entries"]] == [
        "top.dat", "m0/b0.png", "m0/a0.dat", "m0/c0.dat", "m1/b1.png", "m1/a1.dat", "m1/c1.dat", "m2/b2.png", "m2/a2.dat", "m2/c2.dat", "m2/deep/deep.dat", "m3/b3.png"]
    assert r["counts"] == [1, 4, 7, 10, 11] and r["opened"] == ["top.dat", "a0.dat", "c0.dat", "a1.dat", "c1.dat", "a2.dat", "c2.dat"]
    assert 50 < r["ahead"] <= 66      # while the first file is awaited; two more folders would be 70


def test_a_wide_folder_shares_the_64_open_slots_and_reports_only_when_complete():
    r = case("wideFolder")
    peak, counts, skipped, sizes, ordered = r["ok"]
    assert peak == 64 and counts == [64, 265, 267]
    assert skipped == ["root/skip.txt", "root/wide/skip.txt", "root/wide/end/skip.txt"]
    assert ordered and sizes == [*range(63), *range(200), 0]
    assert r["lost"] == ["lost", 64, 64, [64]]


def test_the_first_folder_with_an_error_decides_and_nothing_more_is_asked_for():
    r = case("folderErrors")
    # The error, the counts before it, how many of the 122 files had been asked for by then, and how many more afterwards.
    assert r["file"] == ["c3.dat", [1, 4, 7, 10, 11], 64, 0]
    assert r["before"] == ["c3.dat", [1, 4, 7, 10, 11], 10, 0] and r["listing"] == ["m4", [1, 4, 7, 10, 11, 14], 10, 0]


def test_the_count_can_end_the_walk():
    r = case("folderStop")
    assert r["message"] == "another folder" and r["asked"] <= 80 and r["more"] == 0


def test_an_error_or_a_stop_does_not_wait_for_a_list_that_never_comes():
    assert case("lateListing") == {"lost": "a.dat", "stopped": "another folder"}


def test_minute_files_are_read_eight_at_a_time():
    r = case("formats")
    assert r["itu"] == r["aac"] == [20, 8, True]


def test_of_two_files_that_cannot_be_read_the_first_in_the_list_is_named():
    r = case("damagedFiles")
    # The error, and how many files were asked for and how many counts came after it. Behind a read that never ends lies nothing that matters.
    assert r["first"] == r["last"] == r["behind"] == ["file 5", 0, 0] and r["any"] == ["file 5,0,0"]


def test_the_page_reads_furuno_files_for_its_workers_within_16_mb():
    r = case("blockJobs")["runs"]
    assert r["order"] and r["peak"] == 8 and r["most"] <= 16
    assert r["others"] == [[True, 1], [True, 1]] and r["large"] == [False, 0]   # the bytes, moved and not copied; a large one as a file
    assert r["asked"] == [1, 0]


def test_a_worker_that_dies_with_the_bytes_of_a_file_does_not_lose_it():
    r = case("blockJobs")["dies"]
    assert r["order"] and r["asked"] == [2, 1]


def test_a_large_furuno_file_that_is_gone_is_named_too():
    assert case("largeFile") == ["core.fileLost", " serial.1.5001"]


def test_loading_a_per_stream_export_asks_for_eight_files_at_once():
    r = case("blockFiles")
    assert r["peak"] == 8 and r["same"] and r["sources"] == ["serial", "alarmblock", "radar0", "radar1", "sporadic"]
    assert r["lost"] == "core.furuno.read alarmblock.7" and r["changed"] == "core.stream.hashMismatch alarmblock.7"


def test_sections_of_a_vee_file_are_read_together_and_kept_in_order():
    r = case("sections")
    assert r["own"][0].endswith("own") and r["before"][0] == "gone before" and r["own"][1] == r["before"][1] == 2
    assert r["peak"] == 8 and r["same"] and r["errors"] == [["t3", "damaged"]]
    assert r["diagnostics"] == [f"d{i}" for i in range(20) if i != 4] and r["records"] == [f"t{i}" for i in range(20) if i != 3]
    assert r["lost"] == ["gone d7", "gone t6"]                # the first in their order, not the first to fail
