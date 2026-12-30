"""What one NMEA sentence says and the recorder's clock against it (src/nmea.js), and how the files behind VDR hang together;
the cases are in nmea_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("nmea_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_checksum_fields_numbers_and_inputs_of_a_sentence():
    r = case("sentence")
    # Right, in small letters, one digit changed, without a checksum (accepted), cut short, one character too many, no digits.
    assert r["checksum"] == [True, True, False, True, False, False, False]
    assert r["noted"] == [True, False, [1, 0, 2]]
    assert r["fields"] == ["$GPGLL", "1000.0", "N", "", "E"]
    assert r["numbers"] == [12.5, -0.5, 7, None, None, None, None, None, None]
    assert r["ports"] == [9, 12, "c2", "c10", "d1", None]


def test_a_sentence_cut_short_is_not_read_as_a_whole_one():
    r = case("cut")
    assert r["cut"] == {"marked": 2, "sog": [12.5], "cog": [274.3], "n": 30, "bad": 2}
    assert r["never"] == {"marked": 0, "sog": [12.5], "cog": [274.3], "n": 30, "bad": 0} and r["mixed"] == {**r["never"]}
    assert r["often"] == {"marked": 4, "sog": [12.5], "cog": [274.3], "n": 28, "bad": 4}
    assert (r["few"], r["first"], r["others"]) == (1, 0, 0)


def test_a_date_that_does_not_exist_is_never_moved_to_another():
    assert case("dates") == ["2028-02-29T00:00:00.000Z", None, "2028-02-29T23:59:59.990Z", None, None, None, None, "2030-12-31T12:00:00.000Z"]


def test_the_time_in_a_sentence_is_read_only_from_a_valid_one():
    r = case("times")
    assert (r["gga"], r["gns"], r["gll"]) == ("2029-12-31T23:59:59.500Z", "2030-01-01T00:00:01.000Z", "2030-01-01T00:00:00.700Z")
    assert (r["rmc"], r["old"], r["zda"]) == ("2029-12-31T23:59:58.000Z", "1999-01-01T00:00:00.000Z", "2030-01-01T00:00:01.250Z")
    assert [r[k] for k in ("none", "void", "other", "damaged")] == [None] * 4


def test_the_clock_check_names_steps_and_a_date_1024_weeks_early():
    r = case("clock")
    assert (r["step"]["n"], r["step"]["median_s"], r["step"]["p05_s"], r["step"]["steps"]) == (100, 2.25, 0.25, [{"t": 50100, "delta_s": 2}])
    assert (r["odd"]["median_s"], r["odd"]["steps"]) == (0.25, [])
    # Receive times in whole seconds: a change of one second is the rounding, not a step.
    assert (r["whole"]["resolution_s"], r["whole"]["steps"]) == (1, []) and "resolution_s" not in r["odd"]
    assert (r["early"]["rollover_weeks"], r["early"]["rest_s"]) == (1024, 0.5)


def test_a_sentence_sent_again_stands_for_each_copy():
    r = case("again")
    # Every fourth sentence is a heading; one of them was cut short. The same rate of turn comes from two inputs.
    assert r["headings"] and r["times"] and r["rot"] == [24000, True]
    assert r["streams"] == [["c1", 24000, [["HEHDT", 12000], ["TIROT", 12000]], 1], ["c2", 24000, [["TIROT", 24000]], 12000]] and r["unchecked"] == [0, 12000]
    assert r["asked"] == [3, 10000, True, 0, True]


def test_inputs_with_like_names_are_kept_apart():
    r = case("inputs")
    assert r["index"] == [["", [4]], [1, [0, 6]], ["1", [1, 5]], [None, [2, 3]]] and r["streams"] == [["", 1], [1, 2], ["1", 2], [None, 2]]


def test_the_sentences_of_a_file_are_held_once_without_its_text():
    r = case("once")
    assert r["read"] == [60000, True] and r["rows"] == [3000, ["c1", "$HEHDT,90.0,T*16"], ["c2", "$WIMWV,045.0,R,10.0,N,A*13"]]
    assert r["megabytes"] < 2, "8 MB of other lines stood beside them"


def test_vdr_hands_out_what_the_files_behind_it_offer():
    r = case("parts")
    # In the order of the page every file finds the ones it needs.
    assert r["loaded"] == ["VDRNmea", "VDRAis", "VDRConning", "VDRJrc", "VDR"] and r["page"]
    assert r["copies"] == [] and r["missing"] == []
    assert r["handed"] == {
        "nmea.js": ["ALERT_STALE_MS", "checksumOk", "goesAstern", "markCut", "markLost", "navAt", "navNearestAt", "navSampleAt", "navSeries", "remembered"],
        "ais.js": ["decodeAis"],
        "conning.js": ["alarmSpanAt", "alarmTable", "alertItem", "alertTitleKey", "bellPorts", "conningSeries", "eventsInWindow", "hasEngineReport", "isBellStep", "standardAlert", "standingAt"],
        "jrc.js": ["jrcEventLog", "jrcEventMeaning", "jrcOldEventMeaning", "jrcPanelCode", "jrcVersionSentences", "parseAudioRecord", "parseJrcCheck", "parseJrcConfig",
                   "parseJrcEvents", "parseOldScreen", "parseScreen", "readAudioRecord", "screenImage", "vrPort"]}
    assert r["own"] == ["READ_CONCURRENCY", "classify", "explainNoAudio", "findSources", "indexEntries", "listedPath", "mapLimit", "orderedReads",
                        "parseLog", "recognizedPath", "sentenceUses", "sourceEntries", "sourceIndex", "stats", "streamSummary"]
