"""The downloadable synthetic sample (scripts/vdr_review/sample_export.py): layout, made-up identities, and the
same bytes on every run. verify_sample.py loads it in the built tool."""
import hashlib
import struct
import subprocess
import sys
import zipfile
import zlib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import furuno_fixture as FX  # noqa: E402
import sample_export as SAMPLE  # noqa: E402

META = {"Track.txt", "TrackInfo.txt", "VdrCheckList.dat", "VdrCheckFile.dat"}


@pytest.fixture(scope="module")
def files():
    return SAMPLE.files()


def lines(files):
    """(date, time, sentence) of every serial line."""
    for name in sorted(files):
        if name.startswith("serial."):
            for line in files[name].decode("latin1").splitlines():
                date, time, sentence = line.split("|", 1)[1].split(" ", 2)
                yield date, time, sentence


def unarmor(payload: str, fill: int) -> str:
    bits = ""
    for ch in payload:
        v = ord(ch) - 48
        bits += format(v - 8 if v > 40 else v, "06b")
    return bits[:len(bits) - fill]


def sixbit(bits: str) -> str:
    return "".join(chr(v + 64 if v < 32 else v) for v in (int(bits[i:i + 6], 2) for i in range(0, len(bits), 6))).rstrip("@ ")


def test_blocks_audio_and_check_list_follow_the_per_stream_layout(files):
    ids = [f"{SAMPLE.FIRST_ID + b:09d}" for b in range(SAMPLE.BLOCKS)]
    assert files["Track.txt"].decode().split("\r\n")[:-1] == [f"{bid},1,{SAMPLE.T0 + 15 * b}" for b, bid in enumerate(ids)]
    assert files["TrackInfo.txt"] == f"1,{SAMPLE.T0},{SAMPLE.T0 + 15 * SAMPLE.BLOCKS}\r\n".encode()
    for bid in ids:
        for member in ("audio0", "audio1"):
            assert len(files[f"{member}.1.{bid}"]) == 2 * SAMPLE.RATE * SAMPLE.BLOCK_S
        assert f"audio2.1.{bid}" not in files          # the inactive input records nothing
        for member in ("configure", "serial", "alarmblock", "radar0", "radar1"):
            assert f"{member}.1.{bid}" in files
    listed = files["VdrCheckList.dat"]
    entries = {listed[i:i + 48].rstrip(b"\0").decode(): listed[i + 48:i + 64] for i in range(0, len(listed), 64)}
    assert set(entries) == set(files) - META
    assert all(hashlib.md5(FX.text_mode(files[n])).digest() == digest for n, digest in entries.items())
    assert files["VdrCheckFile.dat"] == b"".join(hashlib.md5(FX.text_mode(files[n])).digest() for n in FX.CHECKED[:3])


def test_voices_are_where_the_schedule_puts_them(files):
    for member, speech in SAMPLE.SPEECH.items():
        pcm = b"".join(files[f"{member}.1.{SAMPLE.FIRST_ID + b:09d}"] for b in range(SAMPLE.BLOCKS))
        samples = struct.unpack(f"<{len(pcm) // 2}h", pcm)
        assert all(v % 64 == 0 for v in samples[:SAMPLE.RATE * 5])

        def rms(a, b):
            part = samples[int(a * SAMPLE.RATE):int(b * SAMPLE.RATE)]
            return (sum(v * v for v in part) / len(part)) ** 0.5
        for start, length, _ in speech:
            assert rms(start + 0.2, start + length - 0.2) > 5 * rms(0, 1.5), (member, start)


def test_every_sentence_is_valid_and_every_identity_made_up(files):
    seen, static, stations = set(), {}, {}
    parts: dict[str, str] = {}
    for date, _, sentence in lines(files):
        assert date == "01/01/2030", date
        body, _, checksum = sentence[1:].rpartition("*")
        x = 0
        for ch in body:
            x ^= ord(ch)
        assert f"{x:02X}" == checksum, sentence
        seen.add(body[2:5] if sentence[0] == "$" else body[:5])
        if sentence.startswith(("!AIVDM", "!AIVDO")):
            f = body.split(",")
            if f[1] == "1":
                bits = unarmor(f[5], int(f[6]))
                kind, mmsi = int(bits[:6], 2), f"{int(bits[8:38], 2):09d}"
                if kind in (1, 3):
                    assert len(bits) == 168 and mmsi.startswith("200")
                else:                                              # aids start with 99, base stations with 00, then the country code
                    assert mmsi.startswith({4: "002000", 14: "002000", 21: "992000"}[kind]), (kind, mmsi)
                    stations[kind] = sixbit(bits[43:163]) if kind == 21 else sixbit(bits[40:]) if kind == 14 else len(bits)
            else:
                parts[f[3]] = parts.get(f[3], "") + f[5]       # fields: count, part, sequence id, channel, payload, fill
                if f[2] == f[1]:
                    bits = unarmor(parts.pop(f[3]), int(f[6]))
                    assert len(bits) == 424 and int(bits[:6], 2) == 5
                    number, name = int(bits[8:38], 2), sixbit(bits[112:232])
                    if f[0] == "AIVDO":
                        assert (number, name, int(bits[40:70], 2)) == (SAMPLE.OWN_MMSI, SAMPLE.OWN_NAME, SAMPLE.OWN_IMO)
                    else:
                        static[number] = name
    assert not parts
    assert {"RMC", "ZDA", "HDT", "ROT", "RSA", "HTD", "RPM", "ETL", "DPT", "MWV", "ALR", "AIVDM", "AIVDO"} <= seen, seen
    assert static == {t[0]: t[1] for t in SAMPLE.TARGETS}
    assert stations == {4: 168, 14: SAMPLE.SAFETY_TEXT, 21: SAMPLE.BUOY[1]}
    assert all(name.startswith("SYNTHETIC ") for name in static.values())


def test_screens_are_valid_pictures_of_two_sizes(files):
    sizes = {}
    for name, data in files.items():
        if name.startswith("radar"):
            png = data[8:]
            assert data[4:8] == FX.RADAR_TAG and png.startswith(b"\x89PNG\r\n\x1a\n")
            width, height = struct.unpack(">II", png[16:24])
            idat = png.index(b"IDAT")
            raw = zlib.decompress(png[idat + 4:idat + 4 + struct.unpack(">I", png[idat - 4:idat])[0]])
            assert len(raw) == height * (1 + 3 * width)
            sizes.setdefault(name.split(".")[0], set()).add((width, height))
    assert sizes == {"radar0": {(480, 480)}, "radar1": {(560, 400)}}


def test_the_zip_is_small_explains_itself_and_has_the_same_bytes_in_another_process(tmp_path):
    here = SAMPLE.write_zip(tmp_path / "here.zip")
    subprocess.run([sys.executable, "-I", str(ROOT / "scripts" / "vdr_review" / "sample_export.py"), "--zip", str(tmp_path / "there.zip")],
                   check=True, capture_output=True)
    assert (tmp_path / "here.zip").read_bytes() == (tmp_path / "there.zip").read_bytes()
    assert here["bytes"] < 2_500_000
    with zipfile.ZipFile(tmp_path / "here.zip") as archive:
        names = archive.namelist()
        assert names[0] == "vdr-review-sample/README.txt"
        assert all(n.startswith("vdr-review-sample/SYNTHETIC_SAMPLE_FURUNO/") for n in names[1:])
        assert {i.date_time for i in archive.infolist()} == {(2030, 1, 1, 0, 0, 0)} and {i.create_system for i in archive.infolist()} == {3}
        readme = archive.read(names[0]).decode("utf-8-sig")
    assert "SYNTHETIC_SAMPLE_FURUNO" in readme and "not a recording from any real VDR" in readme and "不是任何真實 VDR 的紀錄" in readme


def test_readme_picture_is_a_small_png_of_the_tool_that_both_readmes_show():
    data = (ROOT / "docs" / "vdr-review.png").read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) <= 1024 * 1024
    assert struct.unpack(">II", data[16:24]) == (1440, 1000)
    for readme in ("README.md", "README.zh-TW.md"):
        assert "](docs/vdr-review.png)" in (ROOT / readme).read_text(encoding="utf-8"), readme
    script = (ROOT / "scripts/vdr_review/readme_screenshot.py").read_text(encoding="utf-8")
    assert "sample_export" in script and "write_folder" in script, "the picture is made from the synthetic sample"
