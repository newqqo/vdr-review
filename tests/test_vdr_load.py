"""From choosing a folder to the main screen, with faulty data as well; the cases are in load_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("load_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name, *args):
    out = subprocess.run([NODE, str(CASES), name, *map(str, args)], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_main_screen_opens_when_the_browser_refuses_its_storage():
    r = case("storage")
    assert r["message"] == "完成" and r["main"] and r["play"] == "function"
    assert "100%" in r["coverage"]


def test_progress_of_files_still_being_read_never_replaces_the_reason_of_a_stop():
    r = case("progress")
    assert r["reading"] == r["later"] and "讀取錄音檔" not in r["later"] and not r["bar"]
    assert r["hashing"] == r["still"] and r["still"].startswith("載入失敗。")


@pytest.mark.parametrize("name", ["vdr", "hldb", "dm100", "itu", "furuno", "vee"])
def test_every_reader_stops_reporting_progress_after_a_failure(name):
    source = (Path(__file__).resolve().parents[1] / "scripts/vdr_review/src" / f"{name}.js").read_text(encoding="utf-8")
    before = [part.splitlines()[-2:] for part in source.split("onDone?.(++done")[:-1]]
    assert len(before) == 1 and "if (failed) return;" in before[0][0]


def test_a_first_minute_that_cannot_be_read_keeps_the_recording_id_and_the_language_switch():
    r = case("firstMinute")
    assert r["message"] == "完成" and r["shown"] and r["status"]   # the player says why
    assert r["after"] == "" and r["playing"]                      # playing tried again, now with the disk back
    assert len(r["identity"]) == 64
    assert "No indexed gaps" in r["language"]


def test_a_failure_of_the_main_screen_brings_the_start_page_back_with_the_reason():
    r = case("mainScreen")
    assert r["message"].startswith("載入失敗。") and "invented fault" in r["message"]
    assert r["start"] and not r["main"] and not r["stop"]


def test_a_channel_and_an_instrument_silent_for_the_whole_period_are_named():
    r = case("silent")
    assert r["message"] == "完成" and r["channels"] == ["A1"] and r["omitted"] == ["C1"]
    assert "這段時間沒有錄音的聲道：C1（VHF 1–3）" in r["status"] and r["alert"] == "沒有錄音的聲道 1"
    assert r["rows"] == [["A1（MIC 1–3）", "100%"], ["C1（VHF 1–3）", "0.0%"], ["艏向", "0.0%"]]
