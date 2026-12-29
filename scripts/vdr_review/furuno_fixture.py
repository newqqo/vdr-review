"""Synthetic FURUNO VR-7000 Live Player "Furuno Format" extracts, and per-stream exports of an older FURUNO VDR
(make_split_extract, at the end), for tests and browser checks.

Every value here is generated: tones, positions, equipment names, block numbers and times. The layout follows
what src/furuno.js reads: per input pair one continuous Ogg Vorbis stream, cut at the Ogg page boundary at or
before each 15-second block time, with the three header packets repeated and the granule positions restarted
in every block; each block is a gzip-compressed tar whose members end in ".<block number>"; Track.txt,
TrackInfo.txt, VdrCheckList.dat (block MD5) and VdrCheckFile.dat (MD5 of the four metadata files).
Radar members carry a "VDRI/1.0" text header and a small generated JPEG; the sporadic member carries the input
table and records in the layout src/furuno.js reads (state plus the UTC time of the last change).
"""
from __future__ import annotations

import gzip
import hashlib
import io
import shutil
import struct
import subprocess
import tarfile
from datetime import datetime, timezone
from pathlib import Path

RATE = 16000
BLOCK_S = 15
T0 = 1_790_000_000                     # synthetic first block time, UTC seconds
LEAD_S = 7.3                           # the encoder starts this long before the first exported block
PAGE_US = 250_000                      # Ogg page length, so every cut lands within 0.25 s before its tick
FIRST_ID, TRACK = 5000, 1
CHANNELS = (                           # (configure id, Input Type, active, tone left Hz, tone right Hz)
    (1, "VHF1/VHF2", True, 523, 659),
    (2, "MIC1/MIC2", True, 440, 587),
    (3, "MIC3/MIC4", False, 0, 0),
)
CHECKED = ("Track.txt", "TrackInfo.txt", "VdrCheckList.dat", "viewerConfig.dat")
# Other configured inputs for the data-stream list: (category, id, active, Data Name, Equipment Category).
INPUTS = (
    ("Serial", 1, True, "Synthetic GPS", "Serial"),
    ("Serial", 2, True, "Synthetic gyro", "Serial"),
    ("Serial", 3, True, "Synthetic echo sounder", "Serial"),     # configured, but sends nothing
    ("Serial", 4, False, "Synthetic spare", "Serial"),
    ("Sensor", 5, True, "Synthetic steering", "Sensor(LAN)"),
    ("Digital", 1, True, "Synthetic fire zone 1", "Safety: FIRE"),
    ("Digital", 2, True, "Synthetic fire zone 2", "Safety: FIRE"),
    ("Digital", 3, True, "Synthetic bilge", "Safety: WATER-INGRESS"),
    ("Digital", 4, False, "Synthetic unused", "Safety: FIRE"),
    ("Analog", 1, False, "Synthetic analog", "Analog"),
    ("Analog", 2, True, "Synthetic rudder indicator", "Analog"),
    ("Analog", 3, True, "Synthetic tank gauge", "Analog"),
    ("ImageRecordSetting", 1, True, "Radar1", ""),
    ("ImageRecordSetting", 2, True, "Radar2", ""),
    # The screen inputs: channel n + 1 is input n of radar<unit>_<n> and attachedinfo<n>.
    ("ImageInterface", 1, True, "R1", ""),
    ("ImageInterface", 2, True, "E1", ""),
    ("ImageInterface", 3, False, "R3", ""),
    ("ImageInterface", 6, True, "E2", ""),
)
HIDDEN = "SYNTHETIC HIDDEN VESSEL NAME"   # in the Vessel category, which the tool must not show
STATUS = {"Safety: FIRE": ("Closed", "Opened"), "Safety: WATER-INGRESS": ("Alarm", "Normal")}   # Active Status(1)/(0)
# Analog inputs: id -> (unit, calibration ((volts, value), (volts, value)) or None, constant volts). Input 3 has no calibration.
ANALOG = {2: ("deg", ((0, 0), (4, 20)), 2.5), 3: ("", None, 1.25)}
# Synthetic history of the active digital inputs: id -> [(UTC ms of the change, state)]; the first entry is before
# the recording. Input 1 changes twice inside the second block (a chained record) and once more later.
MS0 = T0 * 1000
DIGITAL_HISTORY = {
    1: [(MS0 - 3_600_000, 1), (MS0 + 19_000, 0), (MS0 + 23_000, 1), (MS0 + 50_000, 0)],
    2: [(MS0 - 86_400_000, 1)],
    3: [(MS0 - 7_200_000, 0), (MS0 + 64_000, 1)],
}
RADAR_SOURCE, RADAR_LOCATION = "SYN-RADAR", "SYNTHETIC X-BAND"


def _crc_table():
    table = []
    for i in range(256):
        r = i << 24
        for _ in range(8):
            r = ((r << 1) ^ 0x04C11DB7) if r & 0x80000000 else (r << 1)
        table.append(r & 0xFFFFFFFF)
    return table


CRC = _crc_table()


def ogg_crc(data: bytes) -> int:
    c = 0
    for x in data:
        c = ((c << 8) & 0xFFFFFFFF) ^ CRC[((c >> 24) ^ x) & 0xFF]
    return c


def ogg_pages(data: bytes) -> list[dict]:
    pages, o = [], 0
    while o < len(data):
        assert data[o:o + 4] == b"OggS", o
        n = data[o + 26]
        lace = data[o + 27:o + 27 + n]
        size = sum(lace)
        gran, serial, seq = struct.unpack_from("<qII", data, o + 6)
        pages.append({"htype": data[o + 5], "gran": gran, "serial": serial, "seq": seq,
                      "lace": bytes(lace), "body": data[o + 27 + n:o + 27 + n + size],
                      "raw": data[o:o + 27 + n + size]})
        o += 27 + n + size
    return pages


def ogg_page(htype: int, gran: int, serial: int, seq: int, lace: bytes, body: bytes) -> bytes:
    page = bytearray(b"OggS" + bytes([0, htype]) + struct.pack("<qIII", gran, serial, seq, 0)
                     + bytes([len(lace)]) + lace + body)
    struct.pack_into("<I", page, 22, ogg_crc(page))
    return bytes(page)


def encode(ffmpeg: str, seconds: float, left_hz: int, right_hz: int) -> bytes:
    """One continuous stereo Ogg Vorbis stream: two tones with different slow amplitude envelopes."""
    expr = (f"0.30*sin(2*PI*{left_hz}*t)*(0.55+0.45*sin(2*PI*0.71*t))"
            f"|0.25*sin(2*PI*{right_hz}*t+1)*(0.5+0.5*sin(2*PI*1.37*t+0.4))")
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi",
           "-i", f"aevalsrc={expr}:s={RATE}:d={seconds}", "-c:a", "libvorbis", "-q:a", "2",
           "-fflags", "+bitexact", "-flags:a", "+bitexact", "-page_duration", str(PAGE_US), "-f", "ogg", "pipe:1"]
    return subprocess.run(cmd, check=True, capture_output=True).stdout


def cut(stream: bytes, ticks: list[int]) -> list[dict]:
    """Chunks between consecutive ticks (sample positions), each starting at the last page boundary <= its tick."""
    pages = ogg_pages(stream)
    k = done = 0
    while done < 3:
        done += sum(1 for v in pages[k]["lace"] if v < 255)
        k += 1
    head, audio = pages[:k], pages[k:]

    def boundary(tick: int) -> int:
        best = None
        for j, p in enumerate(audio):
            if 0 <= p["gran"] <= tick and not (j + 1 < len(audio) and audio[j + 1]["htype"] & 1):
                best = j
        assert best is not None and best + 1 < len(audio), tick
        return best

    marks = [boundary(t) for t in ticks]
    header = b"".join(p["raw"] for p in head)
    chunks = []
    for a, b in zip(marks, marks[1:]):
        base, seq = audio[a]["gran"], head[-1]["seq"] + 1
        body = []
        for p in audio[a + 1:b + 1]:
            assert p["gran"] >= base
            body.append(ogg_page(p["htype"] & ~4, p["gran"] - base, p["serial"], seq, p["lace"], p["body"]))
            seq += 1
        chunks.append({"ogg": header + b"".join(body), "base": base, "samples": audio[b]["gran"] - base})
    return chunks


# Layout of the vdr_version member as observed (synthetic values): one Softversion category, parameters name = item, value = version.
# The second parameter is not version-like and must be left out.
VERSION_XML = ('<?xml version="1.0" encoding="UTF-8"?><config><category id="Softversion"><data><channel id="1" validity="true">'
               '<parameter id="1" name="Synthetic program" value="0000000-00.01"/><parameter id="2" name="Synthetic note" value="not a version"/>'
               '</channel></data></category></config>\n').encode()


def configure(channels=CHANNELS, *, codec: str = "oggvorbis", delay: str = "0", note: str = "") -> bytes:
    rows = []
    for cid, inputs, active, _, _ in channels:
        params = [("Active", "true" if active else "false"), ("Brand", "SYNTHETIC"),
                  ("Type No.(Equipment Name)", f"SYN-{cid}"), ("Data Name", f"Synthetic audio {cid}"),
                  ("Input Type", inputs), ("Sampling Frequency", f"{RATE}Hz"), ("Codec", codec),
                  ("Delay Offset(ms)", delay), ("MIC 1/3/5/7 Position", f"Synthetic position {2 * cid - 1}"),
                  ("MIC 2/4/6/8 Position", f"Synthetic position {2 * cid}"), ("Equipment Category", "Synthetic"),
                  ("Note", note)]
        rows.append(f'      <channel id="{cid}" validity="true">\n' + "".join(
            f'        <parameter id="{i + 1}" name="{n}" value="{v}"/>\n' for i, (n, v) in enumerate(params))
            + "      </channel>\n")
    other = {}
    for cat, cid, active, name, category in INPUTS:
        params = [("Active", "true" if active else "false"), ("Brand", "SYNTHETIC"), ("Type No.(Equipment Name)", f"SYN-{cat[:3].upper()}{cid}"),
                  ("Data Name", name), ("Equipment Category", category)] + ([("No", name)] if cat.startswith("Image") else [])
        if cat == "Digital" and category in STATUS:
            params += [("Active Status(1)", STATUS[category][0]), ("Active Status(0)", STATUS[category][1])]
        if cat == "Analog" and cid in ANALOG:
            unit, points, _ = ANALOG[cid]
            params += [("Engineering Value Unit", unit), ("Calibration Active", "true" if points else "false")]
            for i, (volts, value) in enumerate(points or ((1, 1), (2, 2)), 1):
                params += [(f"Calibration Point{i}", volts), (f"Calibration Point{i} Value", value)]
        other.setdefault(cat, []).append(f'      <channel id="{cid}" validity="true">\n' + "".join(
            f'        <parameter id="{i + 1}" name="{n}" value="{v}"/>\n' for i, (n, v) in enumerate(params)) + "      </channel>\n")

    def section(cat: str, body: str) -> str:
        return f'  <category id="{cat}">\n    <data>\n{body}    </data>\n  </category>\n'
    vessel = f'      <channel id="1" validity="true">\n        <parameter id="1" name="Vessel Name" value="{HIDDEN}"/>\n      </channel>\n'
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<config>\n'
            + "".join(section(cat, "".join(body)) for cat, body in other.items() if cat != "Serial")
            + section("Audio", "".join(rows)) + section("Serial", "".join(other["Serial"])) + section("Vessel", vessel)
            + "</config>\n").encode()


def nmea(sentence: str) -> str:
    c = 0
    for ch in sentence[1:]:
        c ^= ord(ch)
    return f"{sentence}*{c:02X}"


def serial(block_ms: int, *, n: int = 1, split: bool = False) -> bytes:
    """Per second: RMC on serial 1, HDT on serial 2, rudder RSA on LAN sensor 5; once per block an ETL on
    LAN sensor 9, which the configuration does not list. Each line carries its own UTC receive time. With split, the
    serial tags are numbered as in the per-stream exports: main-board channel n is tag 0x40 + n."""
    from datetime import datetime, timezone
    lines = []

    def line(t, tag, port, text):
        nonlocal n
        d = datetime.fromtimestamp(t / 1000, timezone.utc)
        raw = port + 0x40 if split and tag == "c" else port
        prefix = f"001/10/01/{d:%H/%M/%S}/{t % 1000:03d}/{n:06d}:<{tag}9,{0x100000 + raw:x},1>:10:0:0:0"
        lines.append(f"{prefix}|{d:%d/%m/%Y %H:%M:%S}.{t % 1000:03d} {text}")
        n += 1

    for s in range(BLOCK_S):
        t = block_ms + s * 1000 + 120
        d = datetime.fromtimestamp(t / 1000, timezone.utc)
        minutes = 30 + (t - T0 * 1000) / 1000 * 0.0004
        line(t, "c", 1, nmea(f"$GPRMC,{d:%H%M%S}.00,A,22{minutes:07.4f},N,12015.0000,E,8.0,45.0,{d:%d%m%y},,,A"))
        line(t + 37, "c", 2, nmea("$HEHDT,45.0,T"))
        line(t + 61, "d", 5, nmea("$AGRSA,5.0,A,,V"))
    line(block_ms + 14500, "d", 9, nmea("$RCETL,,O,05,,E,1"))
    # Conning data and alerts (IEC 61162-1 layouts). Steering goes manual -> autopilot in the fourth block; the
    # telegraph answer-back moves from half to full ahead in the third (and a second telegraph, below, goes astern in
    # the fifth); one ALR is raised, acknowledged and cleared;
    # two ALF alerts (the second in two sentences); one EVE repeats every block; VLW on LAN sensor 7 is not decoded.
    i = (block_ms - T0 * 1000) // (BLOCK_S * 1000)
    hms = datetime.fromtimestamp((block_ms + 2000) / 1000, timezone.utc).strftime("%H%M%S")
    line(block_ms + 500, "d", 5, nmea("$AGROR,4.0,A,,V,B"))
    line(block_ms + 600, "d", 5, nmea(f"$AGHTD,V,4.0,R,{'S' if i >= 3 else 'M'},N,35.0,10.0,,,45.0,,,T,A,A,,45.0"))
    line(block_ms + 14600, "d", 9, nmea(f"$RCETL,,A,{'04' if i >= 2 else '03'},30,B,1"))
    # A second telegraph on another source that also reports engine 0, as on twin-screw ships: slow astern from the fifth block.
    line(block_ms + 14700, "d", 5, nmea(f"$RCETL,,A,{'12' if i >= 4 else '00'},20,B,0"))
    line(block_ms + 2000, "d", 9, nmea("$TIROT,-12.0,A"))
    line(block_ms + 2010, "d", 9, nmea("$WIMWV,045.0,R,12.0,M,A"))
    line(block_ms + 2020, "d", 9, nmea("$WIMWD,120.0,T,,,15.6,N,8.0,M"))
    line(block_ms + 2030, "d", 9, nmea("$SDDPT,23.4,0.5"))
    line(block_ms + 2035, "d", 9, nmea("$SDDBK,,f,15.2,M,,F"))
    line(block_ms + 2040, "d", 9, nmea(f"$RAEVE,{hms}.00,RA0001,SYNTHETIC OPERATION"))
    line(block_ms + 2050, "d", 7, nmea("$VDVLW,100.0,N,5.0,N"))
    alr = {1: "A,V", 3: "A,A", 4: "V,A"}.get(i)
    if alr:
        line(block_ms + 3000, "d", 9, nmea(f"$VDALR,{hms}.00,011,{alr},SYNTHETIC SENSOR LOST"))
    if i in (2, 4):
        line(block_ms + 3100, "d", 9, nmea(f"$RAALF,1,1,0,{hms}.00,A,W,{'V' if i == 2 else 'A'},,3001,1,1,0,SYNTHETIC TARGET LOST"))
    if i == 5:
        line(block_ms + 3200, "d", 9, nmea(f"$RAALF,2,1,1,{hms}.00,B,C,V,,3002,1,1,0,SYNTHETIC CAUTION"))
        line(block_ms + 3201, "d", 9, nmea("$RAALF,2,2,1,,,,,,3002,1,1,0,Check the synthetic sensor"))
        # The recorder itself in BAM mode: instance 22 is LAN sensor 5.
        line(block_ms + 3250, "d", 9, nmea(f"$VRALF,1,1,2,{hms}.00,B,C,V,,3003,22,1,0,SYNTHETIC LOST LAN"))
        # The list has numbers only: one alert that ALF names, one standard number, one of the maker's own.
        line(block_ms + 3300, "d", 9, nmea("$RAALC,01,01,01,3,,3002,1,1,,3022,1,1,SYN,900001,1,1"))
    return ("\n".join(lines) + "\n").encode("latin1")


def alarmblock(block_ms: int) -> bytes:
    """The VDR's own alert log: one state change per line. LAN sensor 5 is lost in the third block and back in the fifth."""
    from datetime import datetime, timezone
    i = (block_ms - T0 * 1000) // (BLOCK_S * 1000)
    state = {2: "I:active (Indication)", 4: "N:normal"}.get(i)
    if not state:
        return b""
    t = block_ms + 5000
    d = datetime.fromtimestamp(t / 1000, timezone.utc)
    return (f"026/10/01/{d:%H/%M/%S}/{t % 1000:03d}/{900 + i}:<1f4,1000d9,67>:10:0x8000:0x0:0x0"
            f"|Alert|SYNTHETIC VDR INPUT|412321|{state}|Indication|\n").encode("latin1")


def jpeg(ffmpeg: str, color: str, size: str = "96x60") -> bytes:
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c={color}:s={size}", "-frames:v", "1",
           "-fflags", "+bitexact", "-flags", "+bitexact", "-f", "mjpeg", "pipe:1"]
    return subprocess.run(cmd, check=True, capture_output=True).stdout


def radar(frame_ms: int | None, recv_ms: int, image: bytes, *, active: str = "yes", size: tuple[int, int] = (96, 60)) -> bytes:
    """One radar member. frame_ms None makes the "No Input" variant: MIME image/bmp, a Delay line instead of Time,
    and the uncompressed size as the declared length, while the content is still a JPEG."""
    if frame_ms is None:
        mime, text, declared = b"image/bmp", f"VDRI/1.0\r\nDelay: \r\nSource:{RADAR_SOURCE}.2\r\nLocation:{RADAR_LOCATION}\r\nActive:\r\n", size[0] * size[1] * 3
    else:
        d = datetime.fromtimestamp(frame_ms // 1000, timezone.utc)
        mime, declared = b"image/jpeg", len(image)
        text = (f"VDRI/1.0\r\nTime: {d:%a},{d:%d %b %Y %H:%M:%S}\r\nTime-ms: {frame_ms % 1000:3d}\r\n"
                f"Source:{RADAR_SOURCE}.1\r\nLocation:{RADAR_LOCATION}\r\nActive:{active}\r\n")
    head = bytes([len(mime)]) + mime + text.encode("latin1") + b"\0"
    return struct.pack("<IHHII", recv_ms // 1000, size[1], size[0], 12 + len(head), declared) + b"\0" * 4 + head + image


def refresh_checks(folder: Path):
    """Recompute the extraction check files, as if the changed extract had been made that way."""
    names = sorted(p.name for p in folder.glob("block.*"))
    (folder / "VdrCheckList.dat").write_bytes(b"".join(
        n.encode().ljust(48, b"\0") + hashlib.md5((folder / n).read_bytes()).digest() for n in names))
    (folder / "VdrCheckFile.dat").write_bytes(b"".join(hashlib.md5((folder / n).read_bytes()).digest() for n in CHECKED))


def rewrite_block(folder: Path, name: str, change):
    """Change the members of one block (change(members) edits the dict in place) and recompute the check files."""
    raw = tarfile.open(fileobj=io.BytesIO(gzip.decompress((folder / name).read_bytes())))
    members = {m.name: raw.extractfile(m).read() for m in raw.getmembers()}
    change(members)
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.GNU_FORMAT) as tar:
        for member, data in members.items():
            info = tarfile.TarInfo(member)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    (folder / name).write_bytes(gzip.compress(buf.getvalue(), mtime=0))
    refresh_checks(folder)


def attached(recv_ms: int, charts: list[tuple[str, str, str]] | None, *, text: str | None = None) -> bytes:
    """One attachedinfo<n> member (the charts in use on input n): u32 receive time, u32 flags (top bit: the input
    sends), then key=value lines. charts None makes the variant for an input that sends nothing (NoInput, flags 0);
    text replaces the lines while keeping the flag."""
    if charts is None and text is None:
        keys = ["identifier", "identifier.version"] + [f"chart.chart{i}{s}" for i in (1, 2) for s in ("", ".edition", ".update")]
        return struct.pack("<II", recv_ms // 1000, 0) + "".join(f"{k}=NoInput\r\n" for k in keys).encode("ascii")
    if text is None:
        text = "identifier=VDRI\r\nidentifier.version=1.0\r\n" + "".join(
            f"chart.chart{i}={c}\r\nchart.chart{i}.edition={e}\r\nchart.chart{i}.update={u}\r\n" for i, (c, e, u) in enumerate(charts, 1))
    return struct.pack("<II", recv_ms // 1000, 0x80000000) + text.encode("ascii")


def packed(ms: int) -> int:
    d = datetime.fromtimestamp(ms // 1000, timezone.utc)
    return d.second | d.minute << 6 | d.hour << 12 | (d.day - 1) << 17 | (d.month - 1) << 22 | (d.year - 1990) << 26


def sporadic(block_ms: int, history: dict[int, list[tuple[int, int]]] = DIGITAL_HISTORY) -> bytes:
    """Input table plus one record per input (the state carried into the block), with changes inside the block
    chained after it in an overflow area."""
    end_ms = block_ms + BLOCK_S * 1000
    # (category, type, field, address, records [(flag, ms, state)])
    entries = [(1, 502, 10, 0x100001, [(0x8000, block_ms - 600_000, None)])]
    for cid in range(1, 6):
        h = history.get(cid)
        if h:
            carried = [x for x in h if x[0] < block_ms][-1:]
            recs = [(0x8000, t, v) for t, v in carried + [x for x in h if block_ms <= x[0] < end_ms]]
        else:   # 4: configured but inactive; 5: not configured
            recs = [(0x8001 if cid == 4 else 0xC001, MS0 - 86_400_000, 0)]
        entries.append((6, 111, 1, 0x100000 + cid, recs))
    entries.append((11, 500, 10, 0x100008, [(0x8000, block_ms - 600_000, None)]))
    entries.append((12, 112, 10, 0x100001, [(0x8000, block_ms + s * 1000, 0) for s in range(BLOCK_S)]))
    for cid, (_, _, volts) in ANALOG.items():   # two readings a second, stamped in whole seconds
        raw = round(volts * 32768 / 10) & 0xFFFF
        entries.append((5, 110, 1, 0x100000 + cid, [(0x8000, block_ms + s * 500, raw) for s in range(2 * BLOCK_S)]))
    n = len(entries)
    counts = [0] * 16
    for cat, *_ in entries:
        counts[cat] += 1
    data = 96 + 16 * n
    size = lambda typ: 16 if 500 <= typ <= 503 else 20
    fixed, offsets, o = [], [], data
    for _, typ, _, _, recs in entries:
        offsets.append(o)
        o += size(typ)
    overflow, area = [], o
    links = []
    for i, (_, typ, _, _, recs) in enumerate(entries):
        chain = [offsets[i]]
        for _ in recs[1:]:
            chain.append(area)
            area += size(typ)
        links.append(chain)
    out = bytearray(area)
    struct.pack_into("<IIIII", out, 0, 0, n, packed(block_ms), 0, packed(end_ms))
    struct.pack_into("<I", out, 48, end_ms // 1000)
    struct.pack_into("<16H", out, 64, *counts)
    for i, (_, typ, field, addr, recs) in enumerate(entries):
        struct.pack_into("<HHI", out, 96 + 8 * i, typ, field, addr)
        struct.pack_into("<I", out, 96 + 8 * n + 4 * i, offsets[i])
        struct.pack_into("<I", out, 96 + 12 * n + 4 * i, offsets[i])
        for k, (flag, t, v) in enumerate(recs):
            nxt = links[i][k + 1] if k + 1 < len(recs) else 0
            at = links[i][k]
            if size(typ) == 16:
                struct.pack_into("<IHHII", out, at, nxt, i, flag, packed(t), 0x8D)
            else:
                struct.pack_into("<IHHIII", out, at, 0x40000000 | nxt, i, flag, packed(t), 0, v or 0)
    return bytes(out)


def block(block_id: int, members: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.GNU_FORMAT) as tar:
        for name, data in members.items():
            info = tarfile.TarInfo(f"{name}.{block_id}")
            info.size, info.mtime, info.mode = len(data), T0, 0o644
            tar.addfile(info, io.BytesIO(data))
    return gzip.compress(buf.getvalue(), mtime=0)


def make_extract(root: Path, *, blocks: int = 6, ffmpeg: str | None = None, audio_block_s: float = BLOCK_S,
                 config: bytes | None = None, configs: dict[int, bytes] | None = None, gz_suffix: bool = False,
                 folder: str = "SYNTHETIC_FURUNO_extract") -> dict:
    """Write a synthetic extract to root/folder and the continuous streams beside it; return what was made."""
    ffmpeg = ffmpeg or shutil.which("ffmpeg")
    assert ffmpeg, "ffmpeg is required"
    out = Path(root) / folder
    out.mkdir(parents=True, exist_ok=True)
    members, chunks, leads = {}, {}, {}
    for cid, _, active, lf, rf in CHANNELS:
        if not active:
            continue
        # Each input pair has its own encoder, started at a slightly different moment.
        member, lead = f"audio{cid - 1}", LEAD_S + 0.11 * (cid - 1)
        ticks = [round((lead + i * audio_block_s) * RATE) for i in range(blocks + 1)]
        stream = encode(ffmpeg, lead + blocks * audio_block_s + 3, lf, rf)
        leads[member] = lead
        (Path(root) / f"{folder}_{member}_continuous.ogg").write_bytes(stream)
        members[member] = str(Path(root) / f"{folder}_{member}_continuous.ogg")
        chunks[member] = cut(stream, ticks)
    images = {"radar0_0": jpeg(ffmpeg, "0x1d3557"), "radar1_1": jpeg(ffmpeg, "0x2a9d8f"), "none": jpeg(ffmpeg, "white", "80x60")}
    ids = [FIRST_ID + i for i in range(blocks)]
    times = [(T0 + i * BLOCK_S) * 1000 for i in range(blocks)]
    names, files = [], {}
    for i, (bid, t) in enumerate(zip(ids, times)):
        content = {"vdr_version": VERSION_XML, "configure": (configs or {}).get(i, config or configure())}
        for member in sorted(chunks, reverse=True):
            content[member] = chunks[member][i]["ogg"]
        content["serial"] = serial(t, n=1 + i * (3 * BLOCK_S + 1))
        content["alarmblock"] = alarmblock(t)
        # Radar 1 every block (on standby in the third); radar 2 has no input in the first block.
        frame = t + 4000 + 1000 * (i % 3) + 250
        content["radar0_0"] = radar(frame, frame + 1000, images["radar0_0"], active="standby" if i == 2 else "yes")
        content["radar1_1"] = (radar(None, t + BLOCK_S * 1000, images["none"], size=(80, 60)) if i == 0
                               else radar(t + 7000, t + 8000, images["radar1_1"]))
        content["sporadic"] = sporadic(t)
        name = f"block.{TRACK}.{bid}" + (".gz" if gz_suffix else "")
        files[name] = block(bid, content)
        names.append(name)
    files["Track.txt"] = "".join(f"{bid},{TRACK},{t // 1000}\n" for bid, t in zip(ids, times)).encode()
    files["TrackInfo.txt"] = f"{TRACK},{times[0] // 1000},{times[-1] // 1000 + BLOCK_S}\n".encode()
    files["viewerConfig.dat"] = b"synthetic viewer configuration\n"
    files["VdrCheckList.dat"] = b"".join(n.encode().ljust(48, b"\0") + hashlib.md5(files[n]).digest() for n in names)
    files["VdrCheckFile.dat"] = b"".join(hashlib.md5(files[n]).digest() for n in CHECKED)
    for name, data in files.items():
        (out / name).write_bytes(data)
    return {"folder": str(out), "block_ids": ids, "block_times_ms": times, "blocks": names, "continuous": members, "images": images,
            "chunks": {m: [{"base": c["base"], "samples": c["samples"], "true_start_ms": times[0] + (c["base"] / RATE - leads[m]) * 1000}
                           for c in cs] for m, cs in chunks.items()}}


def expected_layout(samples: list[int], times_ms: list[int], rate: int = RATE) -> list[float]:
    """The reader's rule, written independently: lay chunks end to end, then shift so no cut is after its tick."""
    cum = [0]
    for s in samples:
        cum.append(cum[-1] + s)
    bounds = [cum[k] - (times_ms[k] - times_ms[0]) * rate / 1000 for k in range(len(samples))]
    bounds.append(cum[-1] - (times_ms[-1] + BLOCK_S * 1000 - times_ms[0]) * rate / 1000)
    shift = -max(bounds)
    return [times_ms[0] + (cum[k] + shift) * 1000 / rate for k in range(len(samples))]


# ---- Per-stream export (an older FURUNO VDR) ----
# Each 15-second block is one file per content item, "<member>.<track>.<9-digit block number>": audio<n> is raw 16-bit
# little-endian mono PCM (configure Codec "1", "16bit"); radar<n> is a u32 receive time, 4 fixed bytes and a PNG; serial,
# sporadic and alarmblock are as in the packed extract. VdrCheckList.dat lists every file and VdrCheckFile.dat the three
# metadata files, each MD5 computed over the file as read in Windows text mode (stops at 0x1A, CRLF read as LF).
SPLIT_RATE = 8000
SPLIT_CHANNELS = (                     # (configure id, Input Type, active, tone Hz, amplitude)
    (1, "V1", True, 523, 0.30),
    (2, "V2", True, 659, 0.08),        # quiet: its samples never contain a 0x1A byte, so the list MD5 covers the whole file
    (3, "M1/M2", True, 440, 0.30),
    (4, "M3/M4", False, 0, 0.0),
)
SPLIT_JITTER = (-112, 64, -40, 96, -8, 24, -72)   # samples per block beyond 15 s; the recorder's blocks are not exact
RADAR_TAG = bytes([0x00, 0x04, 0x50, 0x85])     # the four bytes after the receive time, the same in every real file


def text_mode(data: bytes) -> bytes:
    """What a Windows program reading in text mode sees: everything before the first 0x1A, CRLF read as LF."""
    end = data.find(b"\x1a")
    return (data if end < 0 else data[:end]).replace(b"\r\n", b"\n")


def split_configure(channels=SPLIT_CHANNELS, *, codec: str = "1", bits: str = "16bit", rate: int = SPLIT_RATE) -> bytes:
    rows = []
    for cid, inputs, active, _, _ in channels:
        mic = inputs.startswith("M")
        params = [("Active", "true" if active else "false"), ("Brand", "SYNTHETIC"), ("Type No.(Equipment Name)", f"SYN-{cid}"),
                  ("Data Name", f"Synthetic audio {cid}"), ("Input Type", inputs), ("Sampling Data Bit", bits),
                  ("Sampling Frequency", f"{rate}Hz"), ("Codec", codec),
                  ("MIC M1/M3/M5 Position", f"Synthetic position {2 * cid - 1}" if mic else ""),
                  ("MIC M2/M4/M6 Position", f"Synthetic position {2 * cid}" if mic else ""),
                  ("Equipment Category", f"Synthetic {inputs}"), ("Note", "")]
        rows.append(f'      <channel id="{cid}" validity="true">\n' + "".join(
            f'        <parameter id="{i + 1}" name="{n}" value="{v}"/>\n' for i, (n, v) in enumerate(params)) + "      </channel>\n")
    packed_xml = configure().decode()
    start, end = packed_xml.index('  <category id="Audio">'), packed_xml.index('  <category id="Serial">')
    audio = f'  <category id="Audio">\n    <data>\n{"".join(rows)}    </data>\n  </category>\n'
    return (packed_xml[:start] + audio + packed_xml[end:]).replace("\n", "\r\n").encode()


def png(width: int, height: int, rgb: tuple[int, int, int]) -> bytes:
    import zlib

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\0" + bytes(rgb) * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def split_alarmblock(block_ms: int) -> bytes:
    """The per-stream export's alert log, fields category|item|value|result: a serial input is lost in the third block
    and acknowledged in the fourth; a microphone test passes in the second. Other blocks have an empty file."""
    i = (block_ms - T0 * 1000) // (BLOCK_S * 1000)
    rows = {1: ["MIC|MIC M1 Threshold 10|Value 300|Result OK|"], 2: ["Alarm|Serial 03CH No Connection|303|Occurrence|"],
            3: ["Alarm ACK|Alarm Ack|303|RAP|", "Alarm|Serial 03CH No Connection|303|Occurrence (ACK done)|"]}.get(i, [])
    lines = []
    for k, row in enumerate(rows):
        t = block_ms + 5000 + 100 * k
        d = datetime.fromtimestamp(t / 1000, timezone.utc)
        lines.append(f"026/10/01/{d:%H/%M/%S}/{t % 1000:03d}/{900 + i}:<1f4,1000d9,67>:10:0x8000:0x0:0x0|{row}\r\n")
    return "".join(lines).encode("latin1")


def split_radar(recv_ms: int, image: bytes) -> bytes:
    return struct.pack("<I", recv_ms // 1000) + RADAR_TAG + image


def pcm_tone(start: int, count: int, hz: int, amp: float, rate: int = SPLIT_RATE) -> bytes:
    """Samples start..start+count of one continuous tone; the low 6 bits are zero, as in the real recordings."""
    import math
    out = bytearray(2 * count)
    for i in range(count):
        t = (start + i) / rate
        v = int(amp * 32767 * math.sin(2 * math.pi * hz * t) * (0.6 + 0.4 * math.sin(2 * math.pi * 0.37 * t))) & ~63
        struct.pack_into("<h", out, 2 * i, v)
    return bytes(out)


def make_split_extract(root: Path, *, blocks: int = 5, extra_block: bool = True, config: bytes | None = None,
                       folder: str = "SYNTHETIC_FURUNO_split") -> dict:
    """Write a synthetic per-stream export to root/folder. With extra_block, one more block has files and is in
    VdrCheckList.dat but not in Track.txt, as in the real exports."""
    out = Path(root) / folder
    out.mkdir(parents=True, exist_ok=True)
    n = blocks + (1 if extra_block else 0)
    ids = [FIRST_ID + i for i in range(n)]
    times = [(T0 + i * BLOCK_S) * 1000 for i in range(n)]
    samples = [SPLIT_RATE * BLOCK_S + SPLIT_JITTER[i % len(SPLIT_JITTER)] for i in range(n)]
    config = config or split_configure()
    files, audio = {}, {}
    images = {"radar0": png(48, 32, (0x1d, 0x35, 0x57)), "radar1": png(40, 30, (0x2a, 0x9d, 0x8f))}
    for i, (bid, t) in enumerate(zip(ids, times)):
        name = lambda member: f"{member}.{TRACK}.{bid:09d}"
        for cid, _, active, hz, amp in SPLIT_CHANNELS:
            if active:
                member = f"audio{cid - 1}"
                files[name(member)] = pcm_tone(sum(samples[:i]), samples[i], hz, amp)
                if i < blocks:
                    audio.setdefault(member, []).append(name(member))
        files[name("configure")] = config
        files[name("serial")] = serial(t, n=1 + i * (3 * BLOCK_S + 1), split=True)
        files[name("alarmblock")] = split_alarmblock(t)
        files[name("sporadic")] = sporadic(t)
        files[name("radar0")] = split_radar(t + 12_000, images["radar0"])
        files[name("radar1")] = split_radar(t + 9_000, images["radar1"])
    listed = sorted(files)
    files["Track.txt"] = "".join(f"{bid:09d},{TRACK},{t // 1000}\r\n" for bid, t in zip(ids[:blocks], times[:blocks])).encode()
    files["TrackInfo.txt"] = f"{TRACK},{times[0] // 1000},{times[blocks - 1] // 1000 + BLOCK_S}\r\n".encode()
    files["VdrCheckList.dat"] = b"".join(x.encode().ljust(48, b"\0") + hashlib.md5(text_mode(files[x])).digest() for x in listed)
    files["VdrCheckFile.dat"] = b"".join(hashlib.md5(text_mode(files[x])).digest() for x in CHECKED[:3])
    for name, data in files.items():
        (out / name).write_bytes(data)
    return {"folder": str(out), "block_ids": ids[:blocks], "block_times_ms": times[:blocks], "samples": samples[:blocks],
            "extra_block": ids[blocks] if extra_block else None, "audio": audio, "images": images, "files": sorted(files)}
