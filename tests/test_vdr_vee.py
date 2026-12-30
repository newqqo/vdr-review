"""Danelec VDR download files (.vee, src/vee.js) on generated data (vee_fixture.py)."""
from __future__ import annotations

import json
import shutil
import struct
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import vee_fixture as VX  # noqa: E402

NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")

CASES = Path(__file__).with_name("vee_cases.cjs")


def node(case, **values):
    out = subprocess.run([NODE, str(CASES), case], input=json.dumps(values), check=True,
                         capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    return VX.make_export(tmp_path_factory.mktemp("vee"))


def test_download_is_indexed_by_period_with_channels_screens_and_layout(made):
    r = node("index", P=made["file"])
    v, periods = r["vee"], made["periods"]
    assert (v["periods"], v["periods_used"], v["bad_periods"], v["bad_sections"]) == (10, 10, 0, 1)  # the cut-off tag
    assert (v["broken_audio_sections"], v["broken_nmea_sections"], v["without_audio"], v["without_nmea"]) == (1, 0, 0, 0)
    assert v["channels"] == ["A1", "A2", "A3"] and v["screens"] == 40 and v["screen_units"] == ["S1", "S2", "S3", "S4"]
    assert v["audio_format"] == {"codec": "MPEG-2 Layer III", "sample_rate": 16000, "frame_bytes": 108}
    assert r["channelInfo"] == {f"A{n}": {"kind": "Audio", "number": n} for n in (1, 2, 3)}
    for n, ch in enumerate(("A1", "A2", "A3")):
        files = r["audio"][ch]
        assert [f["frames"] for f in files] == [p["frames"] for p in periods]
        assert all(f["codec"] == "mp3" and f["rate"] == 16000 and f["channelId"] == n and f["sha"] for f in files)
        assert [f["stamp"] for f in files] == [p["start"] + p["first_ds"] * 100 for p in periods]
        assert max(abs(f["start"] - p["audio_start"]) for f, p in zip(files, periods)) < 1e-6
        # Decoding continues from the previous period unless that one was damaged; the layout runs are separate.
        assert [f["prev"] for f in files] == [False] + [True] * 8 + [False]
        assert [f["broken"] for f in files] == [p["broken"] for p in periods]
        assert files[0]["path"].startswith("Case/download.vee#audio@") and files[0]["path"].endswith(":" + ch)
    runs = v["alignment"]["A1"]
    assert [x["periods"] for x in runs] == [6, 3, 1] and all(x["max_off_s"] <= 0.25 for x in runs)
    assert r["logs"] == [[p["start"], "vee", k > 0, True] for k, p in enumerate(periods)]
    assert r["screens"][:4] == [["S1", periods[0]["start"] + 1400], ["S2", periods[0]["start"] + 4200],
                                ["S3", periods[0]["start"] + 8800], ["S4", periods[0]["start"] + 6600]]
    # Every byte is accounted for. The record of an unknown type and the record whose tag is cut off are the only data
    # that belongs to no known section; the preamble and the tail after the last period's last block are outside.
    u = v["unread"]
    assert (u["unrecognized"], u["unrecognized_places"], u["outside_periods"]) == (
        made["unread"]["unrecognized"], made["unread"]["places"], made["unread"]["outside"])
    assert u["read"] + u["period_head_rest_and_known_blocks"] + u["padding"] + u["outside_periods"] + u["unrecognized"] == made["bytes"]
    assert u["period_head_rest_and_known_blocks"] > 10 * 980 and u["padding"] > 0 and u["read"] > 0.9 * made["bytes"]


def test_false_markers_in_other_data_are_not_taken_for_sections(made):
    r = node("markers",
             P=made["file"])
    # Each period's first block has a false NMEA candidate that passes the header check (the record check rejects it
    # later); the false period and audio markers in the second block fail the fixed header fields. Four screens a period, plus the record whose tag
    # is cut off (rejected when the whole record is read); the tagged text records are found apart from the screens.
    assert r == {"period": 10, "nmea": 20, "audio": 10, "screen": 41, "text": len(VX.CHART_RECORDS) + 1}


def test_audio_is_read_up_to_a_damaged_record(made):
    k, n = VX.DAMAGED
    r = node("damage", P=made["file"], K=k)
    assert r == {"records": n, "broken": True, "frames": n * VX.FRAMES_PER_RECORD, "frameSize": 108, "rate": 16000,
                 "first": list(made["streams"][2][:4]), "bad": "core.vee.audio"}


def test_channel_frames_are_the_channels_own_stream(made):
    r = node("channels", P=made["file"])
    import hashlib
    frames = sum(p["frames"] for p in made["periods"][:3]) * VX.FRAME_BYTES
    assert r == {f"A{ch}": hashlib.sha256(s[:frames]).hexdigest() for ch, s in made["streams"].items()}


def test_adjacent_serial_sections_share_verification_only_within_the_same_read(made):
    r = node("serialReads", P=made["file"])
    assert (r["all"], r["middle"], r["gap"]) == (10, 2, 3)
    assert r["errors"] == ["core.stream.hashMismatch"] * 2


def test_nmea_sentences_take_the_time_of_the_record_holding_their_end(made):
    p2, p3 = made["periods"][2], made["periods"][3]
    r = node("serial", P=made["file"])
    ais = "!" + VX.AIS + "*" + VX.checksum(VX.AIS)
    # The AIS sentence begun at the end of period 2 is joined to its end at the start of period 3 and takes that time.
    assert r["joined"] == [[0, ais], [5300 + 200, ais]]
    assert r["alone"] == [[5500, ais]] and r["skipped"] == [1, 2]     # binary line; without period 2 also the orphan end
    assert r["gps"] == [[300, "$GPRMC", True], [300, "$GPGGA", True], [300, "$GPZDA", True]]
    assert r["hdt"] == 15 and r["blocks"] == p3["nmea_records"] and r["bad"] == "core.vee.nmea"
    assert p3["start"] - p2["start"] == 15000


def test_interleaved_serial_inputs_and_wind_without_a_start_delimiter():
    def make(kind, fields, lead="$"):
        return VX.sentence(",".join(["ZZ" + kind, *map(str, fields)]), lead)

    h = make("HDT", [17, "T"])
    wind = make("MWV", [23, "R", 8, "M", "A"], "")
    previous = VX.serial_section([(18, 149, wind[:5])])
    rows = [(18, 2, wind[5:-1]), (1, 1, h), (18, 2, wind[-1:]), (1, 1, h), (1, 2, h)]
    bad_sum = bytearray(wind)
    bad_sum[-3] = ord("1") if wind[-3] == ord("0") else ord("0")
    invalid = [bad_sum, wind[:-5] + b"\r\n", make("MWV", [361, "T", 1, "M", "A"], ""),
               make("MWV", [23, "R", 8, "M"], ""), h[1:]]
    r = node("wind", B=list(VX.serial_section(rows + [(18, 3, b"".join(invalid))])), P=list(previous))
    assert r == {"order": [2, 1, 2, 1, 2, 3], "stamps": [100, 100, 200, 200], "ports": ["c1", "c1", "c18", "c1"],
                 "inversions": 2, "restored": 1, "skipped": len(invalid), "broken": False, "raw": True,
                 "wind": [[200, 23, 8]], "used": ["wind"], "bad": 0, "brokenPrevious": 0}


def test_serial_timing_tolerance_does_not_hide_damage():
    cases = [[(1, 4), (2, 3), (1, 3)], [(1, 4), (2, 3), (3, 2)], [(1, 148), (2, 150)], [(1, 4), (1, 3)]]
    data = [list(VX.serial_section([(p, ds, bytes(1)) for p, ds in stamps])) for stamps in cases]
    data += [data[0][:], data[0][:]]
    data[-2][25] = 3
    data[-1][25] = 255
    assert node("timing", B=data) == [[n, True] for n in [2, 2, 1, 1, 0, 0]]


def test_second_telegraph_checksum_needs_both_xors_crlf_and_the_same_input():
    def suffix(line):
        return ("*" + VX.checksum(line[1:].decode("ascii")) + "\r\n").encode("ascii")

    a = VX.sentence(",".join(["ZZ" + "ETL", "8", "5"]))
    b = VX.sentence(",".join(["ZZ" + "HDT", "7", "T"]))
    bad = a[:-4] + (b"01" if a[-4:-2] == b"00" else b"00") + a[-2:]
    tail = suffix(a)
    wrong = tail[:1] + (b"01" if tail[1:3] == b"00" else b"00") + tail[3:]
    cases = [
        [(1, 2, a + tail)],
        [(1, 2, a + tail[:1]), (2, 3, b), (1, 3, tail[1:])],
        [(1, 2, a), (2, 2, tail)],
        [(1, 2, a + wrong)],
        [(1, 2, bad + suffix(bad))],
        [(1, 2, b + suffix(b))],
        [(1, 2, a + b"\r\n" + tail)],
        [(1, 2, a[:-2] + b"\n" + tail)],
        [(1, 2, a + tail[:-2] + b"\n")],
        [(1, 2, a + tail[:2]), (2, 2, b[:4])],
    ]
    results = node("checksums", B=[list(VX.serial_section(c)) for c in cases])
    assert results[:2] == [[n, 200, 1, 0, 0, False, 5, True] for n in (1, 2)]
    assert results[2:9] == [[1, 200, 0, 1, 0, True, 0, i != 4] for i in range(2, 9)]
    assert results[9] == [1, 200, 0, 0, 6, True, 0, True]


def test_checked_empty_alert_list_with_a_blank_slot_does_not_create_a_phantom_alert():
    def alert(count="0", fields=("",) * 4, total="1"):
        return VX.sentence(",".join(["ZZ" + "ALC", total, "1", "3", count, *fields]))

    full = alert("1", ("", "7", "2", "1"))
    bad = bytearray(alert())
    bad[-3] = ord("1") if bad[-3] == ord("0") else ord("0")
    reports = [full, alert(""), alert(fields=("",) * 3), alert(fields=("", "", "", "1")),
               alert(total="2"), bad, alert()[:-5] + b"\r\n", alert(), alert("00"), full, alert(fields=())]
    data = VX.serial_section([(9, ds, row) for ds, row in enumerate(reports)])
    assert node("alerts", B=list(data)) == [[0, "alc", 1], [700, "alc", 0], [900, "alc", 1], [1000, "alc", 0]]


def test_ais_type_inventory_counts_completed_groups_and_preserves_the_decoder_result():
    def fragment(content, total=1, number=1):
        fields = ["ZZ" + "VDM", str(total), str(number), "5", "A", content, "0"]
        return VX.sentence(",".join(fields), "!")

    # Only the message type is set. Counts precede application-specific field checks.
    def symbol(n):
        return chr(48 + n + (8 if n >= 40 else 0))

    rows = [fragment(symbol(i) + symbol(0) * 27) for i in range(64)]
    rows.extend(fragment((symbol(17) if j == 1 else symbol(0)) + symbol(0) * 8, 4, j) for j in range(1, 5))
    bad = bytearray(rows[21])
    bad[-3] = ord("0") if bad[-3] != ord("0") else ord("1")
    rows += [bad, fragment(symbol(4) * 24, 2, 1), fragment(symbol(8) * 3), VX.sentence(VX.AIS, "!")]
    expected = {str(i): 1 + int(i == 17) for i in range(64) if i not in (1, 2, 3, 4, 5, 9, 12, 14, 18, 19, 21, 24)}
    data = VX.serial_section([(4, i, line) for i, line in enumerate(rows)])
    assert node("coverage", B=list(data)) == {
        "coverage": {"total": 66, "raw": 53, "rawTypes": expected}, "failed": 1, "plotted": 1,
    }


def test_nested_period_directory_and_independently_hashed_streams(tmp_path, made):
    path = tmp_path / "sectors.vee"
    path.write_bytes(bytes(512) + VX.sector_period(made, fault="nested") + VX.sector_period(made, 1) + bytes(1536))
    r = node("directory", P=str(path))
    v = r["v"]
    assert (v["periods"], v["bad_sections"], v["screens"], v["without_audio"]) == (2, 0, 2, 0)
    assert v["structure"] == {"directories": 2, "invalid_directories": 0, "crc_checked": 16, "crc_failed": 0,
                              "serial_records": 4, "serial_inversions": 2, "network_sentences": 4, "diagnostics": 1}
    assert r["net"] == [["d201", 1200, True], ["d201", 1300, True]]
    assert r["logs"] == [False, False, True, False] and r["diagnostics"] == [1, 127, 800]
    assert r["hashes"] == [True] * 3 and r["reuse"] == [1, 4, 0]
    u = v["unread"]
    assert u["outside_periods"] == 2048 and u["unrecognized"] == 0
    assert sum(n for k, n in u.items() if k != "unrecognized_places") == v["bytes"]


def test_period_signature_and_directory_can_cross_the_scan_boundary(tmp_path, made):
    path = tmp_path / "boundary.vee"
    # Split the signature itself. The scanner needs a full extra sector
    # to validate the header before considering markers inside an image.
    prefix = 16 * 1024 * 1024 - 3
    with path.open("wb") as out:
        out.seek(prefix)
        out.write(VX.sector_period(made, fault="nested"))
        out.write(VX.sector_period(made, 1))
    r = node("directory", P=str(path))
    v = r["v"]
    assert v["periods"] == v["structure"]["directories"] == v["screens"] == 2
    assert v["unread"]["outside_periods"] == prefix
    assert v["unread"]["unrecognized"] == v["bad_sections"] == 0
    assert r["logs"] == [False, False, True, False] and r["reuse"] == [1, 4, 0]


def test_bad_directories_never_authorize_ranges_and_block_failures_stay_local(tmp_path, made):
    paths = {}
    for fault in ("offset", "head", "cut", "crc", "len", "count", "ds", "slot", "pad", "end_marker",
                  "slot_count", "reserved", "image", "serial_header"):
        f = tmp_path / (fault + ".vee")
        f.write_bytes(VX.sector_period(made, fault=fault))
        paths[fault] = str(f)
    r = node("corruption", P=paths)
    for k in ("offset", "head", "cut", "end_marker"):
        assert r[k][:7] == [1, 0, 0, 0, 0, 1, 0]
    for k in ("crc", "len", "count"):
        assert r[k] == [0, int(k == "crc"), 1, 0, 1, 1, 0, 1]
    assert r["ds"] == [0, 0, 1, 2, 0, 1, 0, 1]
    assert r["slot"] == [0, 0, 0, 2, 1, 1, 0, 2]
    assert r["pad"] == [0, 0, 0, 2, 1, 1, 0, 1]
    assert r["reserved"] == [0, 0, 1, 2, 1, 1, 0, 1]
    assert r["slot_count"] == [0, 0, 2, 2, 1, 1, 0, 2]
    assert r["image"] == [0, 0, 1, 2, 1, 0, 0, 1]
    assert r["serial_header"] == [0, 0, 1, 2, 1, 1, 1, 1]


def test_a_period_whose_time_is_damaged_is_put_nowhere_else(tmp_path, made):
    def files():
        good = [VX.sector_period(made, k) for k in range(9)]
        def damaged(k, at, bit):   # one bit of the header, whose checksum then does not fit; the time begins at byte 24
            data = bytearray(good[k])
            data[at + bit // 8] ^= 1 << bit % 8
            return bytes(data)
        yield "whole", good
        for name, k in (("first", 0), ("middle", 4), ("last", 8)):
            yield name, [*good[:k], damaged(k, 24, 14), *good[k + 1:]]          # 4.5 hours away
        yield "elsewhere", [*good[:4], damaged(4, 230, 0), *good[5:]]            # the time itself is right
        yield "alone", [damaged(0, 24, 14)]                                      # nothing to compare it with
    paths = {}
    for name, periods in files():
        paths[name] = str(tmp_path / (name + ".vee"))
        Path(paths[name]).write_bytes(b"".join(periods))
    r = node("headers", P=paths)
    def left(*used):   # where the periods in use lie, in seconds after the first of them
        return [round((VX.period_start(k) - VX.period_start(used[0])).total_seconds()) for k in used]
    assert r["whole"] == [9, 9, 0, left(*range(9)), 9] == r["elsewhere"]
    assert r["first"] == [9, 8, 1, left(*range(1, 9)), 8]
    assert r["middle"] == [9, 8, 1, left(0, 1, 2, 3, 5, 6, 7, 8), 8]
    assert r["last"] == [9, 8, 1, left(*range(8)), 8]
    assert r["alone"] == [1, 1, 0, [0], 1]


def test_sections_without_a_record_are_no_damage(tmp_path, made):
    f = tmp_path / "empty.vee"
    f.write_bytes(VX.sector_period(made, 0, "no_serial") + VX.sector_period(made, 1, "no_sound") + VX.sector_period(made, 2))
    r = node("empty", P=str(f))
    assert r["bad"] == [0, 0, 0] and r["unknown"] == [0, 0] and r["whole"]
    assert r["without"] == [1, 1] and r["logs"].count("nmea") == 2 and r["sound"] == 2


def test_a_file_of_many_periods_is_read(made):
    assert node("many", P=made["file"]) == [1, 150000, 150000, 0]


def test_gaps_and_bad_network_lines_are_not_silent_and_stale_cached_ranges_are_rebuilt(tmp_path, made):
    f = tmp_path / "gap.vee"
    f.write_bytes(VX.sector_period(made, fault="network_line") + bytes(512) + VX.sector_period(made, 1))
    r = node("ranges", P=str(f))
    assert r["logs"] == [[False, True, 0], [False, False, 2], [False, True, 0], [False, False, 0]]
    assert r["reuse"] == [1] + [0] * 8
    assert r["unknown"] == 512


def test_index_cross_check_and_filtered_settings_never_cache_labels(made, tmp_path):
    f = tmp_path / "catalog.vee"
    f.write_bytes(VX.sector_file([VX.sector_period(made, i) for i in range(9)]))
    r = node("catalog", P=str(f))
    assert r == {"reuse": 0, "changed": "core.stream.hashMismatch", "errors": 0, "safe": True,
                 "index": {"index_entries": 9, "disagreements": 0, "crc_checked": 15, "crc_failed": 0, "errors": 0},
                 "ports": [["c9", 3], ["c17", 5], ["d201", 0]], "audio": [[5, True]], "image": 1,
                 "explorer": {"sources": 1, "decoders": 1, "panels": 1, "controls": 1, "loggers": 0,
                              "scripts": 1, "alarms": 1, "checksums": None},
                 "versions": {"system": "9.8.7", "config": "6.5.4"}, "kinds": ["recorder", "explorer"]}


def test_long_term_files_have_the_settings_first_and_the_index_last(made, tmp_path):
    periods = [VX.sector_period(made, i) for i in range(9)]
    results = []
    for long_term in (False, True):
        f = tmp_path / f"{long_term}.vee"
        f.write_bytes(VX.sector_file(periods, long_term=long_term))
        results.append(node("catalog", P=str(f)))
    download, long = results
    # The same settings, versions and index as in a download; only the optional last directory of a download adds three checks.
    assert long.pop("index") == {**download.pop("index"), "crc_checked": 12} and long == download
    assert long["ports"] and long["versions"] and long["reuse"] == 0
    # An index that is not where the footer says is an error, and the periods stay.
    f.write_bytes(VX.sector_file(periods, "bounds", long_term=True))
    assert node("metadata", P={"bounds": str(f)})["bounds"] == [18, 0, 0, 1, 0, 0, False]


def test_recorder_settings_name_the_channels_of_the_first_audio_controller(made, tmp_path):
    f = tmp_path / "names.vee"
    plain = {f"A{n}": {"kind": "Audio", "number": n} for n in (1, 2, 3)}
    second = [2, 3, False, "Position 9", ""]
    # Older settings hold the inputs under SC/SND_CH only. Slots past the card and cards that are off are not listed.
    f.write_bytes(VX.sector_file([VX.sector_period(made)], "older_audio"))
    r = node("names", P=str(f))
    assert r["errors"] == 0
    assert r["audio"] == [[1, 1, False, "Position 1", "Model 1"], [1, 2, True, "", ""], second]
    # The second controller's inputs are listed but name no recorded channel.
    assert r["info"] == {"A1": {**plain["A1"], "position": "Position 1", "enabled": True},
                         "A2": {**plain["A2"], "position": "", "enabled": False}, "A3": plain["A3"]}
    # The place comes first, because the channel list cuts off the end; it replaces "Audio 1" but not "MIC 1+2".
    assert r["labels"] == ["A1 (Position 1, 16 kHz)", "A2 (not enabled, 16 kHz)", "A3 (Audio 3, 16 kHz)",
                           "M1 Bridge (Port / Center, MIC 1+2 mixed, 16 kHz)", "V1 Radio (VHF 1, 16 kHz)"]
    # Waveform rows show the inputs on the first line and the place on the second.
    assert r["bare"] == ["A1 (Audio 1)", "M1 (MIC 1+2)"] and r["places"] == ["Position 1", "not enabled", "", "Port / Center"]
    # Both forms, with a different name for input 1: that input is left out instead of picking one.
    f.write_bytes(VX.sector_file([VX.sector_period(made)], "both_audio"))
    r = node("names", P=str(f))
    assert r["audio"] == [[1, 2, True, "", ""], second]
    assert r["info"]["A1"] == plain["A1"] and r["info"]["A2"]["enabled"] is False


def test_ship_state_strip_never_shrinks_until_reset():
    assert node("steady") == ["20px", "40.4px", "40.4px", "60px", "", "20px"]
    ship = Path(CASES).parent.parent.joinpath("scripts/vdr_review/src/view_ship.js").read_text(encoding="utf-8")
    # The height is read when the strip changes size, not at every change of a value (#231).
    assert "new ResizeObserver(() => { if (widest) height.grow(); else reserve(); }).observe($('shipNow'));" in ship and ship.count("height.reset()") == 2


def test_recorder_versions_require_unique_numeric_fields(made, tmp_path):
    f = tmp_path / "versions.vee"
    for scenario in ("version", "duplicate_version", "duplicate_field"):
        f.write_bytes(VX.sector_file([VX.sector_period(made)], scenario))
        result = node("catalog", P=str(f))
        assert result["safe"] and result["versions"] is None
        assert len(result["ports"]) == 3


def test_explorer_checksum_settings_require_unambiguous_typed_properties(made, tmp_path):
    path = tmp_path / "settings.vee"
    for scenario in ("policies", "duplicate", "range", "declaration"):
        path.write_bytes(VX.sector_file([VX.sector_period(made)], scenario))
        r = node("catalog", P=str(path))
        if scenario == "declaration":
            assert r["errors"] == 1 and r["explorer"] is None
        elif scenario == "policies":
            assert r["explorer"]["checksums"] == {
                "enabled": 3, "disabled": 3, "unassigned": 1,
                "inputs": [{"input": 0, "enabled": 0, "disabled": 1}, {"input": 1, "enabled": 1, "disabled": 1},
                           {"input": 3, "enabled": 2, "disabled": 0}]}
        else:
            assert r["explorer"]["sources"] == 6 and r["explorer"]["checksums"] is None


def test_rudder_order_and_pumps_follow_the_layout_in_the_recording(made, tmp_path):
    def pump(letter, *states, lead="01"):
        return VX.sentence(f"PRMS,{lead},02,{letter}," + ",".join(map(str, states)))

    def order(raw, group="02"):
        return VX.sentence(f"PDANA,{group},,8,7,{raw},0,0,0,0,0,0")

    damaged = order(900)[:-4] + b"00\r\n"  # the wrong checksum
    periods = [
        VX.sector_period(made, 0, serial=pump("P", 1, 0, 1, 0, 0) + pump("Q", 0, 0, 0, 0, 0) + VX.sentence("ZZRSA,3.0,A,,V"), network=[order(500), order(700, "01"), damaged]),
        VX.sector_period(made, 1, serial=pump("P", 1, 1, 0, 0, 1) + pump("Q", 1, 0, 0, 0, 0) + pump("P", 1, "", 0, 0, 0) + pump("R", 1, 0, 0, 0, 0),
                         network=[order(-250), order(9000), order("")]),
    ]
    files = {"plain": [""], "disagree": ["disagree"], "one_point": ["one_point"], "same_raw": ["same_raw"], "no_scale": ["no_scale"],
             "other_script": ["other_script"], "pumps_only": ["pumps_only"], "miswired": ["miswired"], "same_twice": ["", ""], "two_ships": ["", "miswired"], "speeds": ["speeds"]}
    paths = {}
    for name, changes in files.items():
        paths[name] = []
        for i, change in enumerate(changes):
            f = tmp_path / f"{name}{i}.vee"
            f.write_bytes(VX.sector_file(periods if name == "plain" else periods[:1], layout=VX.steering_layout(change)))
            paths[name].append(str(f))
    (tmp_path / "none.vee").write_bytes(VX.sector_file(periods[:1]))
    r = node("steering", P={**paths, "none": [str(tmp_path / "none.vee")]})
    scale = {"port": "d200", "group": "02", "field": 6, "scale": [[1000, 30], [-1000, -30]]}
    pumps = [{"port": "c17", "id": p, "run": 5, "toPort": 6, "toStbd": 7, "alarms": [[8, "TEST ALARM ONE"], [9, "TEST ALARM TWO"]]} for p in "PQ"]
    layouts = r["layouts"]
    assert layouts["plain"] == layouts["same_twice"] == {"order": scale, "pumps": pumps}
    # Names of engine speeds sent as XDR: one per field, only where the script reads a value and its unit.
    assert layouts["speeds"] == {"order": scale, "pumps": pumps, "speeds": [{"port": "c17", "field": 3, "name": "TEST ANSWER"}, {"port": "c17", "field": 7, "name": "TEST ORDER"}]}
    # A scale that is incomplete, given twice with different values or used by another script is not used at all.
    for name in ("disagree", "one_point", "same_raw", "no_scale", "other_script", "pumps_only"):
        assert layouts[name] == {"order": None, "pumps": pumps}, name
    # A pump whose port and starboard order read the same field is wired wrongly in the layout; the other pump stays.
    assert layouts["miswired"] == {"order": scale, "pumps": pumps[1:]}
    assert layouts["none"] is None and layouts["two_ships"] is None
    # Other groups, damaged sentences, empty fields and angles no rudder has are not orders.
    assert r["order"] == [[1400, "d200", "PDANA", 15, None], [16400, "d200", "PDANA", -7.5, None]]
    assert r["pumps"] == [[800, "c17", "P", True, False, True, []], [800, "c17", "Q", False, False, False, []],
                          [15800, "c17", "P", True, True, False, ["TEST ALARM TWO"]], [15800, "c17", "Q", True, False, False, []]]
    # Starting and alarms are events and an alarm counts as active; rudder orders to a pump change all the time and are not events.
    assert r["events"] == [[15800, "P", True, ["TEST ALARM TWO"], {"run": True, "alarms": []}], [15800, "Q", True, [], {"run": False, "alarms": []}]]
    assert r["alerts"] == [[15800, 1], [615800, 1]]  # the second entry: not repeated for ten minutes
    assert r["withRor"] == [[None, 4]] and r["raw"] == [0, False]
    # Input 17 also carries the rudder angle: "steering" is listed once, with or without the layout.
    assert [u for u in r["uses"] if u[1]] == [["c17", 1, 4], ["d200", 1, 2]] and [u for u in r["unread"] if u[1]] == [["c17", 1, 0]]
    assert r["shown"]["zh-TW"] == [["舵令", "右 15.0°"], ["舵機泵 P", "運轉 · 左舵令 · 警報：TEST ALARM TWO"], ["舵機泵 Q", "運轉"]]
    assert r["shown"]["en"][1] == ["Steering gear pump P", "Running · port order · Alarms: TEST ALARM TWO"]
    assert all(len(rows) == 3 for rows in r["shown"].values())


def test_contacts_are_named_by_the_layout_in_the_recording(made, tmp_path):
    periods = [VX.sector_period(made, k, serial=VX.contact_sentence("0B", 3) + VX.sentence(f"ZZXDR,S,{k},,77"), network=[VX.contact_sentence("0A", 2, 23), VX.contact_sentence("0A", 23)]) for k in range(2)]
    paths = {}
    for name, changes in {"plain": [""], "same_twice": ["", ""], "two_ships": ["", "renamed"]}.items():
        paths[name] = []
        for i, change in enumerate(changes):
            f = tmp_path / f"{name}{i}.vee"
            f.write_bytes(VX.sector_file(periods, layout=VX.contact_layout(change), long_term=i == 1))
            paths[name].append(str(f))
    (tmp_path / "none.vee").write_bytes(VX.sector_file(periods))
    r = node("contacts", P={**paths, "none": [str(tmp_path / "none.vee")]})
    contact = lambda port, key, at, name, off, on, word="PDAND": {"port": port, "word": word, "key": key, "at": at, "name": name, "off": off, "on": on}
    plain = [contact("c17", "0B", 3, "TEST PUMP", "STOP", "RUN"), contact("d200", "0A", 2, "TEST DOOR", "OPEN", "SHUT"),
             contact("d200", "0A", 23, "TEST ORDER", "ON", "OFF"), contact("d200", "0B", 14, "TEST PUMP", "STOP", "RUN")]
    plain[1:1] = [contact("c17", 3, 2, "TEST HATCH", "OPEN", "SHUT", "QQABC"), contact("c17", "77", 0, "TEST SWITCH", "QUIET", "ALERT", "XDR")]
    # A script that reads two contacts or gives one state twice, and a contact with two names, are not used; nor are layouts that differ.
    assert r["layouts"] == {"plain": plain, "same_twice": plain, "two_ships": None, "none": None}
    # Two sentences in each period, 15 s apart; the contact at 1 in both never changes.
    assert r["ports"] == [["c17", 4], ["d200", 4]]
    assert r["states"] == [["TEST PUMP [0B-3]", [[800, 1, True]]], ["TEST SWITCH", [[800, 0, True], [15800, 1, False]]], ["TEST DOOR", [[1400, 1, True], [1400, 0, False], [16400, 1, False], [16400, 0, False]]], ["TEST ORDER", [[1400, 1, True]]]]


def test_rudder_registers_follow_the_rudder_gauges_in_the_layout(made, tmp_path):
    def frame(*registers, function=4, start=0, count=None, status="A", damage=False):
        n = len(registers) if count is None else count
        body = struct.pack(">BBHHB", 0, function, start, n, 2 * n) + struct.pack(f">{len(registers)}h", *registers)
        crc = 0xFFFF
        for byte in body:
            crc ^= byte
            for _ in range(8):
                crc = crc >> 1 ^ 0xA001 if crc & 1 else crc >> 1
        body += struct.pack("<H", crc ^ damage)
        return VX.sentence(f"PMTMRDRM,{body.hex()},{status},1,1,07,0")

    # Only complete answers to a read of registers from address 0 count. The last one holds an angle no rudder has.
    network = [frame(20, 7, 100, 3), frame(20, 7, -300, 3), frame(20, 7, 200, 3, damage=True), frame(20, 7, 200, 3, status="E"), frame(20, 7, 200, 3, function=2),
               frame(20, 7, 200, 3, start=1), frame(20, 7, 200, 3, count=5), frame(20, 7), frame(20, 7, 2000, 3)]
    files = {}
    for change in ("registers", "register_scale", "register_script", "register_control", "register_name"):
        files[change] = str(tmp_path / f"{change}.vee")
        (tmp_path / f"{change}.vee").write_bytes(VX.sector_file([VX.sector_period(made, 0, network=network)], layout=VX.steering_layout(change)))
    r = node("registers", P=files)
    scale = [[400, 20], [-400, -20]]
    order = {"kind": "order", "port": "d200", "register": 1, "scale": scale}
    assert r["layouts"]["registers"] == {"order": None, "pumps": [], "registers": [{**order, "name": "Order from test unit"},
                                                                                  {**order, "kind": "rudder", "register": 3, "name": "Responds"}]}
    # Two scales for one angle, an unknown script, another kind of gauge or another label: that angle is not read.
    assert r["layouts"]["register_scale"] == {"order": None, "pumps": [], "registers": [{**order, "name": "Order"}]}
    assert [r["layouts"][x] for x in ("register_script", "register_control", "register_name")] == [None] * 3
    assert [x[1:4] for x in r["rudder"]] == [["d200", "PMTMRDRM", 5], ["d200", "PMTMRDRM", -15]]
    # The words of the order gauge stay beside its value; a plain "order" adds nothing.
    assert [x[3:] for x in r["order"]] == [[1, "Order from test unit"]] * 4
    assert r["shown"] == [["舵角", "左 15.0°"], ["舵令", "右 1.0°（Order from test unit）"]]
    # The standard sentence goes first, and without the layout the sentences stay raw.
    assert r["withRsa"] == [["ZZ", 4]] and r["without"] == [0, 0] and r["uses"] == [[["steering"], 4]]


def test_longterm_streams_in_four_languages_and_changed_input_detection(made, tmp_path):
    f = tmp_path / "review.vee"
    f.write_bytes(VX.sector_file([VX.sector_period(made, i, display=True) for i in range(2)], "policies"))
    result = node("streams", P=str(f))
    assert result["languages"] == 4 and result["checks"] == ["core.stream.hashMismatch"] * 5
    assert result["sources"] == [[2, 2, 0, False], [0, 0, 0, False], [2, 2, 0, True], [0, 0, 0, False]]
    assert result["counts"] == [16, 4, 1, 2, 2]


def test_bad_optional_metadata_is_bounded_and_does_not_replace_periods(made, tmp_path):
    p = VX.sector_period(made)
    files = {}
    for fault in ("row", "table", "payload", "footer", "bounds", "gzip", "limit", "suffix"):
        f = tmp_path / (fault + ".vee")
        f.write_bytes(VX.sector_file([p], fault))
        files[fault] = str(f)
    r = node("metadata", P=files)
    assert r["row"] == [2, 1, 0, 0, 0, 3, True]
    assert r["table"] == r["suffix"] == [2, 0, 1, 0, 0, 3, True]
    assert r["payload"] == [2, 0, 1, 0, 0, 0, True]
    assert r["footer"] == [2, 0, 1, 0, 0, 0, False]
    assert r["bounds"] == [2, 0, 0, 1, 0, 0, False]
    assert r["gzip"] == r["limit"] == [2, 0, 0, 0, 1, 3, False]


def test_screens_are_timed_by_the_period_and_hash_checked(made):
    r = node("screens", P=made["file"])
    assert r["unit"] == "S2" and (r["w"], r["h"]) == (VX.SCREEN_W, VX.SCREEN_H) and r["recv"] == 0
    assert r["type"] == "image/png" and r["sig"] == [0x50, 0x4E, 0x47] and r["bytes"] == r["len"]
    assert r["bad"] == "core.stream.hashMismatch" and r["wrong"] == "core.vdr.screenFormat"


def test_tagged_screens_carry_their_source_time_and_image_type(made):
    r = node("tags", P=made["file"])
    s3, s4 = r["S3"], r["S4"]
    assert (s3["source"], s3["location"], s3["active"], s3["mime"], s3["type"]) == ("ECDIS.1", "ECDIS1", "yes", "image/jpeg", "image/jpeg")
    assert s3["head"] == [0xFF, 0xD8, 0xFF] and (s3["w"], s3["h"]) == (VX.SCREEN_W, VX.SCREEN_H) and s3["offset"] > 32
    # The tagged time is 15 s before the period time plus tenths (written into the next period).
    assert s3["early"] == VX.TAGGED_EARLY_S * 1000
    assert (s4["source"], s4["location"], s4["active"], s4["mime"], s4["early"]) == ("Xband.2", "No.2", "standby", "image/png", None)
    assert s4["head"] == [0x89, 0x50, 0x4E] and (s4["w"], s4["h"]) == (VX.SCREEN_W, VX.SCREEN_H)
    # A tagged time more than 60 s from the receive time is not used; a tag that is not JSON is refused.
    assert r["far"] is None and r["near"] is True and r["broken"] == "core.vdr.screenFormat"


def test_display_fields_are_selective_and_raw_counters_are_never_playback_times():
    def record(kind, fields, body):
        meta = VX.tag({"Source": "Z" * 3, "ndp_source_ip": "x" * 7, "ndp_sender_sfi": "y" * 5, **fields})
        return list(VX.tagged(0, kind, 0, meta, body)[:32 + len(meta) + len(body)])

    tags = {"ndp_image_timestamp": "00120", "Delay": "0.750", "ndp_image_type": "13",
            "ndp_recompression_level": "2", "ndp_type_name": "image/png", "ndp_status_text_version": "XYZ/3.1"}
    text_tags = {**tags, "ndp_image_type": "16", "ndp_type_name": "text/plain"}
    fields = ["software.application1", "software.application1.version", "chart.chart1.issuer", "chart.chart1.comment",
              "ownship.safety_depth", "ownship.safety_contour", "ownship.shallow_contour", "ownship.deep_contour",
              "alarm.ais.cpa", "alarm.ais.tcpa", "alarm.arpa.cpa", "alarm.arpa.tcpa", "alarm.arpa.lost_target_alarm_range",
              "presentation.lat/lon_grid"]
    entries = {k: str(i) for i, k in enumerate(fields)}
    values = {"identifier.version": "2.0", "chart.chart1": "Z" * 5, "chart.chart1.edition": "6", "chart.chart1.update": "7", **entries}
    lines = [k + "=" + v for k, v in values.items()]
    lines += ["alarm.unlisted=0", "ownship.extra=9", "software.application1=9", "chart.chart1.other=2"]
    body = "\r\n".join(lines).encode()
    r = node("display", B=record(13, tags, VX.png(0, 1)), T=record(16, text_tags, b"identifier=VDRI\r\n" + body),
             BAD=record(16, {"Delay": {}, "ndp_image_timestamp": "3e2", "ndp_type_name": "<>"}, body))
    assert r == {"time": None, "recv": 500, "at": 600, "ndp": tags, "textTags": text_tags,
                 "detail": values, "charts": [{"id": "Z" * 5, "edition": "6", "update": "7"}],
                 "other": [{}, None, None], "matched": [0, 1]}


def test_chart_records_give_each_ecdis_screen_the_charts_in_use(made):
    r = node("charts", P=made["file"])
    first, second = (VX.CHART_RECORDS[k] for k in sorted(VX.CHART_RECORDS))
    as_dict = lambda charts: [{"id": c, "edition": e, "update": u} for c, e, u in charts]
    early = VX.TAGGED_EARLY_S * 1000
    # Two chart lists, written when the charts change, and a text record that is not a chart list (no charts, not damaged).
    assert r["records"] == [["S3", "ECDIS.1", early, as_dict(first)], ["S3", "ECDIS.1", early, as_dict(second)], ["S3", "ECDIS.1", early, None]]
    # Each ECDIS screen takes the latest list at or before its time: none before the first one (its screen comes 0.2 s
    # earlier in the same period), the first list until the second, and the text record that is not a chart list changes nothing.
    ids = lambda charts: [c[0] for c in charts]
    changed = sorted(VX.CHART_RECORDS)[1]
    assert r["shots"]["S3"] == [[]] + [ids(first)] * (changed) + [ids(second)] * (VX.PERIODS - changed - 1)
    assert r["shots"]["S4"] == [[]] * VX.PERIODS
    # A text record whose tag is not JSON is refused; a text record is not a screen, and a screen is not a text record.
    assert r["broken"] == r["notScreen"] == r["notText"] == "core.vdr.screenFormat"


def test_charts_of_a_moment_are_the_last_of_that_source_and_the_records_are_ordered_once():
    r = node("chartsInUse")
    # Nothing before the first; of two at one time the later in the file; a record that was not understood changes nothing.
    assert r["seen"] == ["", "B", "B", "C", "C", "Z", ""]
    assert r["looks"], "a thousand pictures do not look through a thousand records each"


def test_kept_index_is_reused_and_a_changed_one_is_read_again(made):
    r = node("cache",
             P=made["file"])
    assert r == {"pictures": [0, 40, True], "reused": [True, 0], "changed": [False, True], "old": [False, 40], "recount": [False, True], "same": True}


def test_a_period_goes_on_from_the_one_written_before_it_also_after_the_clock_was_set(made):
    r = node("clock", P=made["file"])
    one = [None, *range(9)]                                            # each from the one before in the file
    late = [None if k == 4 else p for k, p in enumerate(one)]           # except where the clock went back past it
    broken = lambda rows: [None if k == 9 else p for k, p in enumerate(rows)]      # the sound of period 8 is damaged
    for step, logs in (("0", one), ("-5", one), ("5", one), ("-22", late), ("-40", late)):
        assert r[step] == [True, logs, broken(logs)], step


def test_bytes_between_read_sections_are_sorted_into_padding_known_blocks_and_unrecognized_data():
    r = node("gaps")
    gap = 4096
    pad = lambda **k: {"padding": 0, "known": 0, "unknown": 0, "places": 0, "outside": 0, **k}
    assert r["zeros"] == pad(padding=50)
    assert r["block"] == pad(padding=30, known=8 + 30 + 5 + 3)
    assert r["inner"] == pad(padding=gap, known=8 + 10 + gap - 1 + 10, unknown=4, places=1)
    assert r["unknown"] == pad(padding=6, unknown=40, places=1)
    assert r["twoRuns"] == pad(padding=gap, unknown=11, places=2)
    assert r["beforeBlock"] == pad(padding=2, unknown=40, places=1, known=10)
    assert r["tooLong"] == pad(known=64 * 1024, unknown=8 + 100, places=1)
    assert r["endLast"] == pad(known=8 + 20 + 8, outside=4 + 9 + 3)
    assert r["endMiddle"] == pad(known=8 + 20 + 8, padding=4 + 3, unknown=9, places=1)
    assert r["tailLast"] == pad(unknown=8, places=1, outside=gap + 9)


def test_verification_groups_adjacent_periods_and_retries_only_original_ranges(made):
    got = node("windows", P=made["file"])
    assert got["periods"] == 40 and got["windows"] >= 3
    assert got["bounded"] and got["calls"] <= 6 and got["direct"]
    assert got["message"] == "Error: original range"


def test_other_recordings_beside_a_download_file_are_refused(made, tmp_path):
    r = node("mixed", P=made["file"])
    assert r == {"two": "core.vdr.multipleRoots", "mixed": "core.vdr.multipleRoots", "listed": [True, True, False]}


def test_store_decodes_each_period_after_the_previous_periods_frames(made, tmp_path):
    for ch, s in made["streams"].items():
        (tmp_path / f"stream{ch}.mp3").write_bytes(s)
    r = node("decode", P=made["file"], TMP=tmp_path.as_posix(), FIRST=[p["first_frame"] for p in made["periods"]])
    for ch in ("A1", "A3"):
        c = r[ch]
        assert c["bad"] == 0 and all(d == 0 for d, _ in c["files"]), (ch, str(c["files"]))
        # Periods that continue the previous one match the continuous decode from their first sample; the period after
        # the damaged one starts without the bit reservoir and the overlap, so only its first 8 frames may differ.
        assert all(e <= 1 for k, (_, e) in enumerate(c["files"]) if k not in (0, 9)), (ch, c["files"])
        assert c["primed"] == [False] + [True] * 8 + [False], (ch, c["primed"])
    assert r["changedPrevious"] == "core.stream.hashMismatch"
    assert all(channels > 1 and sections > 1 and reads == sections for channels, sections, reads in r["reads"]) and len(r["reads"]) == 2


def test_a_download_file_dropped_on_its_own_is_read_by_its_bare_name(made):
    """A dropped .vee file has no folder in its path (#59); two of them are listed as two recordings (#57)."""
    r = node("drop", P=made["file"])
    assert r["channels"] == ["A1", "A2", "A3"] and r["periods"] == 10 and r["files"] == ["download.vee"]
    assert r["found"] == [["vee", "download.vee", 1], ["vee", "second.vee", 1]] and r["picked"] == ["second.vee"]
