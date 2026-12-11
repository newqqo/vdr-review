"""Synthetic FURUNO VR-7000 Live Player "Furuno Format" extracts for tests and browser checks.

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
    ("ImageRecordSetting", 1, True, "Radar1", ""),
    ("ImageRecordSetting", 2, True, "Radar2", ""),
)
HIDDEN = "SYNTHETIC HIDDEN VESSEL NAME"   # in the Vessel category, which the tool must not show
STATUS = {"Safety: FIRE": ("Closed", "Opened"), "Safety: WATER-INGRESS": ("Alarm", "Normal")}   # Active Status(1)/(0)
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
                  ("Data Name", name), ("Equipment Category", category)] + ([("No", name)] if cat == "ImageRecordSetting" else [])
        if cat == "Digital" and category in STATUS:
            params += [("Active Status(1)", STATUS[category][0]), ("Active Status(0)", STATUS[category][1])]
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


def serial(block_ms: int, *, n: int = 1) -> bytes:
    """Per second: RMC on serial 1, HDT on serial 2, rudder RSA on LAN sensor 5; once per block an ETL on
    LAN sensor 9, which the configuration does not list. Each line carries its own UTC receive time."""
    from datetime import datetime, timezone
    lines = []

    def line(t, tag, port, text):
        nonlocal n
        d = datetime.fromtimestamp(t / 1000, timezone.utc)
        prefix = f"001/10/01/{d:%H/%M/%S}/{t % 1000:03d}/{n:06d}:<{tag}9,{0x100000 + port:x},1>:10:0:0:0"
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
    return ("\n".join(lines) + "\n").encode("latin1")


def alarmblock(block_ms: int) -> bytes:
    """The VDR's own alert log: one state change per line. An input is lost in the third block and back in the fifth."""
    from datetime import datetime, timezone
    i = (block_ms - T0 * 1000) // (BLOCK_S * 1000)
    state = {2: "I:active (Indication)", 4: "N:normal"}.get(i)
    if not state:
        return b""
    t = block_ms + 5000
    d = datetime.fromtimestamp(t / 1000, timezone.utc)
    return (f"026/10/01/{d:%H/%M/%S}/{t % 1000:03d}/{900 + i}:<1f4,1000d9,67>:10:0x8000:0x0:0x0"
            f"|Alert|SYNTHETIC VDR INPUT|900001,1|{state}|Indication|\n").encode("latin1")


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


def expected_layout(samples: list[int], times_ms: list[int]) -> list[float]:
    """The reader's rule, written independently: lay chunks end to end, then shift so no cut is after its tick."""
    cum = [0]
    for s in samples:
        cum.append(cum[-1] + s)
    bounds = [cum[k] - (times_ms[k] - times_ms[0]) * RATE / 1000 for k in range(len(samples))]
    bounds.append(cum[-1] - (times_ms[-1] + BLOCK_S * 1000 - times_ms[0]) * RATE / 1000)
    shift = -max(bounds)
    return [times_ms[0] + (cum[k] + shift) * 1000 / RATE for k in range(len(samples))]
