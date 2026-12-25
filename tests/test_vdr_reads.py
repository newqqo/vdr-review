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
