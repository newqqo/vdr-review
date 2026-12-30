"""FURUNO blocks and HLD-B files read by the background workers give what the page's own thread gives (block_jobs_cases.cjs)."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import furuno_fixture as FX  # noqa: E402
import hldb_fixture  # noqa: E402

NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
CASES = Path(__file__).with_name("block_jobs_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")
LAYOUTS = {"blocks": FX.make_extract, "split": FX.make_split_extract}


@pytest.fixture(scope="module")
def folders(tmp_path_factory):
    return {name: make(tmp_path_factory.mktemp(name))["folder"] for name, make in LAYOUTS.items()}


def case(name, folder):
    out = subprocess.run([NODE, str(CASES), name, str(folder)], check=True, capture_output=True, text=True, encoding="utf-8", timeout=90)
    return json.loads(out.stdout)


@pytest.mark.parametrize("layout", LAYOUTS)
def test_workers_give_the_same_index_and_blocks(folders, layout):
    r = case("same", folders[layout])
    assert r["equal"] and r["size"] > 5000 and 5 <= r["jobs"] <= r["files"]
    if layout == "blocks":
        assert len(r["blocks"]) == 6 and all(same and records and radar and refused for same, records, radar, refused, _ in r["blocks"])
        assert all(set(members.split()) == {"audio", "radar"} for *_, members in r["blocks"])   # not the settings, about 1 MB


def test_sentences_far_from_their_block_are_left_out_and_named_by_both(tmp_path):
    made = FX.make_extract(tmp_path)
    folder, late = Path(made["folder"]), FX.serial(made["block_times_ms"][2] + 3600000).splitlines(keepends=True)[0]
    FX.rewrite_block(folder, "block.1.5002", lambda members: members.update({"serial.5002": members["serial.5002"] + late}))
    r = case("odd", folder)
    assert len(r) == 6 and all(same for *_, same in r)
    for k, (records, radar, unread, _) in enumerate(r):
        if k != 2:
            assert records and unread is None
        else:   # the pictures of that block stay
            path, key, params, length, sentences = unread
            assert records == 0 and radar and path.endswith("/block.1.5002") and key == "core.furuno.serialTime" and length == 15000 and sentences
            assert params["path"] == path


@pytest.mark.parametrize("layout", LAYOUTS)
def test_a_damaged_file_stops_both_with_the_same_message(folders, layout):
    r = case("damaged", folders[layout])
    for side in ("here", "there"):   # the page puts the message into its own language from the key
        assert r[side]["key"] == "core.furuno.checkList" and r[side]["params"]["path"] in r[side]["text"]
    assert r["here"]["params"] == r["there"]["params"]


@pytest.mark.parametrize("layout", LAYOUTS)
def test_a_disk_taken_out_names_the_file_in_the_language_of_the_page(folders, layout):
    r = case("lost", folders[layout])
    for step in ("indexing", "loading"):   # the browser's own reason is English and names no file
        assert r[step]["key"] == "core.fileLost" and r["file"] in r[step]["params"]["path"]
        assert r[step]["text"].startswith("Cannot read the file Case/")


@pytest.mark.parametrize("layout", LAYOUTS)
def test_a_browser_without_workers_does_the_same_itself(folders, layout):
    assert case("without", folders[layout]) == {"equal": True, "jobs": 0, "twice": 0}   # and reads each file once


@pytest.mark.parametrize("layout", LAYOUTS)
def test_a_file_that_can_no_longer_be_read_is_asked_for_once_and_named(folders, layout):
    assert case("gone", folders[layout]) == [{"key": "core.fileLost", "named": True, "reads": 1}] * 2


def test_hldb_files_are_indexed_alike_by_the_workers(tmp_path):
    r = case("hldb", hldb_fixture.make_export(tmp_path)["vdr"])
    assert r["equal"] and r["jobs"] == r["files"]["audio"] + r["files"]["nmea"] and r["empty"] == 1
    [(path, key, text)] = r["unread"]
    assert path.endswith(r["damaged"]) and key == "core.hldb.ogg" and path in text
    name, error = r["lost"]
    assert error["key"] == "core.fileLost" and name in error["text"]
