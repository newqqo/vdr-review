"""A synthetic Danelec-style VDR download file (.vee) for tests and browser checks.

Every value here is generated: tones, positions, times and screens. The layout follows what src/vee.js reads (inferred
from real downloads, not from a manufacturer specification): a 512-byte preamble, then one 15-second period after
another, each a period header (marker F0 4D FC 4A, second marker 00 30 FC 4A, VDR time in Unix seconds and
microseconds at +24; 1028 bytes long), the period's screens (32-byte header, then a PNG; or a 32-byte header, a VDRI
text tag in JSON and then a JPEG or a PNG), zeros, then as in real files a block marked 3F 06 FC 4A 30 07 FC 4A (1000
bytes), the NMEA section (6F 01 FC 4A), a block marked 7F 01 FC 4A 70 01 FC 4A, the audio section (4F 01 FC 4A) and a
block marked 5F 01 FC 4A 50 01 FC 4A that ends with EF 01 FC 4A E0 01 FC 4A, each block followed by zeros. The blocks
are not read. After the last period comes a tail outside every period: zeros, stale data, zeros, a little more data.

Audio is three channels (A1..A3), each one continuous mono MPEG-2 Layer III stream (16 kHz, 24 kbit/s, 108-byte
frames of 576 samples, made by LAME through FFmpeg) cut into records of 9 frames per channel, interleaved channel by
channel, about 46 records per period. NMEA arrives on input 4 (RMC, GGA, ZDA once a second, cut into records of at
most 40 bytes), input 6 (HDT once a second) and input 0 (one AIS sentence a period, the one between periods 2 and 3
split across them); input 8 carries a line with binary bytes (skipped).

Screens: S1 and S2 are bare PNGs. S3 is an ECDIS screen (JPEG) whose tag gives Source ECDIS.1 and a time 15 s before
the period time plus its tenths (written into the next period, as observed). S4 is an X-band radar screen (PNG) on
standby whose tag has no time. Tagged text records (type 16) give the charts in use on ECDIS.1; this file writes one
only when the charts change (CHART_RECORDS; real recordings also repeat it about every 10 minutes), each with a tagged time 15 s early like S3's, and period NOT_CHARTS holds
a text record that is not a chart list (ignored). Period BAD_TAG holds a tagged record whose JSON is cut off (not
used; counted as a damaged section).

Features exercised: the sentences' UTC is 0.4 s ahead of the VDR time; from period 6 the period headers are 1 s
later (a VDR clock correction: the audio layout starts a new run and the clock check lists a step); period 8's audio
has a damaged record (read up to it; period 9 starts a new run decoded without the previous period); the blocks hold a
false NMEA candidate that passes the header check but not the record check, plus false period and audio markers that
fail the fixed header fields. Period UNKNOWN holds a record of a type the tool does not know: it and the record whose
tag is cut off are the only data the tool cannot place (counted as unrecognized).
"""
from __future__ import annotations

import json
import shutil
import struct
import subprocess
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

RATE = 16000
FRAME_SAMPLES = 576
FRAME_BYTES = 108
FRAMES_PER_RECORD = 9
RECORD_SAMPLES = FRAMES_PER_RECORD * FRAME_SAMPLES          # 0.324 s
CHANNELS = 3
TONES = {1: 440, 2: 523, 3: 659}
T0 = datetime(2026, 10, 23, 9, 59, 30, tzinfo=timezone.utc)
PERIODS = 10
PERIOD_S = 15
AUDIO_LEAD_S = 0.13            # the audio stream starts this long after the first period's start
CLOCK_STEP = (6, 1.0)          # from this period on, period headers are this many seconds later
DAMAGED = (8, 20)              # (period, record) whose header is damaged
UTC_AHEAD_S = 0.4
SOG, HDG = 8.0, 45.0
SCREEN_W, SCREEN_H = 64, 40
SCREEN_COLOURS = {0: (200, 40, 40), 1: (40, 60, 200), 3: (60, 160, 60)}
SCREEN_DS = {0: 14, 1: 42}
TAGGED_DS = {2: 88, 3: 66}       # S3 (ECDIS, JPEG) and S4 (X-band radar, PNG)
TAGGED_EARLY_S = 15              # S3's tagged time is this much before its period time plus tenths
BAD_TAG = 4                      # the period with a tagged record whose JSON is cut off
TEXT_DS = 90                     # where in its period a chart record is written
# Charts in use on ECDIS.1 (cell, edition, update), written in the period they change; the second record also has the
# issuer and comment lines some recorders add.
CHART_RECORDS = {0: [("SY100001", "3/20250101", "2/20250301"), ("SY100002", "1/20240601", "")],
                 6: [("SY100003", "5/20250201", "0/20250201")]}
NOT_CHARTS = 8                   # the period whose text record is not a chart list
UNKNOWN = 5                      # the period with a record of an unknown type (2,000 bytes after a 32-byte head)
UNKNOWN_BYTES = 2000
TAIL = 6000                      # zeros after the last period, then a little data and more zeros
AIS = "AIVDM,1,1,,A,15M67FC000G?ufbE`FepT@3n00Sa,0"
NAME = "synthetic_download.vee"


def checksum(body: str) -> str:
    x = 0
    for ch in body:
        x ^= ord(ch)
    return f"{x:02X}"


def sentence(body: str, lead: str = "$") -> bytes:
    return f"{lead}{body}*{checksum(body)}\r\n".encode("ascii")


def png(unit: int, k: int) -> bytes:
    """An RGB PNG in the unit's colour with a white bar whose width marks the period."""
    r, g, b = SCREEN_COLOURS[unit]
    rows = b"".join(b"\0" + b"".join(bytes((255, 255, 255)) if x < 4 * (k + 1) and y < 8 else bytes((r, g, b)) for x in range(SCREEN_W))
                    for y in range(SCREEN_H))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", SCREEN_W, SCREEN_H, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def encode(ffmpeg: str, hz: int, frames: int) -> bytes:
    """One continuous mono MPEG-2 Layer III stream of exactly `frames` frames: a tone with a slow envelope and a little noise."""
    seconds = frames * FRAME_SAMPLES / RATE + 1
    expr = f"0.3*sin(2*PI*{hz}*t)*(0.55+0.45*sin(2*PI*0.37*t))+0.02*(random(0)-0.5)"
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", f"aevalsrc={expr}:s={RATE}:d={seconds}",
           "-ac", "1", "-c:a", "libmp3lame", "-b:a", "24k", "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3", "pipe:1"]
    data = subprocess.run(cmd, check=True, capture_output=True).stdout
    if len(data) < frames * FRAME_BYTES or data[:2] != b"\xff\xf3":
        raise RuntimeError("unexpected MPEG stream from ffmpeg")
    data = data[:frames * FRAME_BYTES]
    if any(data[i:i + 4] != data[:4] for i in range(0, len(data), FRAME_BYTES)):
        raise RuntimeError("frames of different headers from ffmpeg")
    return data


def period_start(k: int) -> datetime:
    """Period k's start in VDR time (as written in its header)."""
    return T0 + timedelta(seconds=PERIOD_S * k + (CLOCK_STEP[1] if k >= CLOCK_STEP[0] else 0))


def records() -> list[list[int]]:
    """For each period, the indexes of the audio records (in stream order) whose start falls in it."""
    out, j = [[] for _ in range(PERIODS)], 0
    while True:
        t = AUDIO_LEAD_S + j * RECORD_SAMPLES / RATE
        k = int(t // PERIOD_S)
        if k >= PERIODS:
            return out
        out[k].append(j)
        j += 1


def record_ds(j: int) -> int:
    t = AUDIO_LEAD_S + j * RECORD_SAMPLES / RATE
    return int(round((t % PERIOD_S) * 10 * 1000)) // 1000


def section(tag: int, body: bytes, head: bytes) -> bytes:
    return bytes((tag, 1, 0xFC, 0x4A)) + head + body


def nmea_records(k: int) -> list[tuple[int, int, bytes]]:
    """(input, tenth of a second in the period, bytes) for period k, in time order."""
    out: list[tuple[int, int, bytes]] = []
    # The true time of the period's start: the clock correction moves the header, not the world.
    true0 = T0 + timedelta(seconds=PERIOD_S * k)
    if k == 3:
        out.append((0, 0, sentence(AIS, "!")[18:]))             # the rest of the AIS sentence begun in period 2
    for s in range(PERIOD_S):
        ds = s * 10 + 3
        u = true0 + timedelta(seconds=s + 0.3 + UTC_AHEAD_S)
        hhmmss = f"{u:%H%M%S}.{u.microsecond // 10000:02d}"
        burst = (sentence(f"GPRMC,{hhmmss},A,2500.000,N,12130.000,E,{SOG:.1f},{HDG:.1f},{u:%d%m%y},,,A")
                 + sentence(f"GPGGA,{hhmmss},2500.000,N,12130.000,E,1,08,1.0,10.0,M,,M,,")
                 + sentence(f"GPZDA,{hhmmss},{u:%d},{u:%m},{u:%Y},00,00"))
        for i in range(0, len(burst), 40):
            out.append((4, ds, burst[i:i + 40]))
        out.append((6, ds + 1, sentence(f"HEHDT,{HDG:.1f},T")))
        if s == 5:
            out.append((0, ds + 2, sentence(AIS, "!") if k != 2 else b""))
            out.append((8, ds + 2, b"$PXYZ,\x01\x02\x03,0\r\n"))
    if k == 2:
        out.append((0, 149, sentence(AIS, "!")[:18]))           # begun here, finished in period 3
    return [x for x in out if x[2]]


def nmea_section(k: int) -> bytes:
    recs = nmea_records(k)
    body = b"".join(struct.pack("<BBH", port, 4 + len(b), ds) + b for port, ds, b in recs)
    return section(0x6F, body, struct.pack("<IIIII", 0x700 + k, 0x800, len(body), 0, len(recs)))


def audio_section(k: int, js: list[int], streams: dict[int, bytes]) -> tuple[bytes, int]:
    """Period k's audio section and how many of its records are readable."""
    body, readable = bytearray(), len(js)
    for n, j in enumerate(js):
        frames = bytearray()
        for f in range(FRAMES_PER_RECORD):
            for ch in range(1, CHANNELS + 1):
                at = (j * FRAMES_PER_RECORD + f) * FRAME_BYTES
                frames += streams[ch][at:at + FRAME_BYTES]
        damaged = (k, n) == DAMAGED
        if damaged:
            readable = n
        body += struct.pack("<IHHIB", 0, record_ds(j), 22 if damaged else 21, len(frames), CHANNELS) + bytes((0x10, 0x32, 0x54, 0xFF))
        body += struct.pack("<I", 123456 + round(j * RECORD_SAMPLES / RATE * 100)) + frames
    return section(0x4F, bytes(body), struct.pack("<IIII", 0, 0, len(body), 5)), readable


BLOCKS = {0x3F: (0x3F, 0x06, 0x30, 0x07), 0x7F: (0x7F, 0x01, 0x70, 0x01), 0x5F: (0x5F, 0x01, 0x50, 0x01)}


def block(kind: int, k: int) -> tuple[bytes, int]:
    """A block that is not read, marked as in real files, and how many of its bytes come before the zeros that end it.
    0x3F (1000 bytes, after the screens) holds a false NMEA candidate (passes the header check, not the records);
    0x7F (after NMEA) a false period marker and a false audio marker (fail the fixed header fields); 0x5F (after the
    audio) a status line."""
    a, b, c, d = BLOCKS[kind]
    mark = bytes((a, b, 0xFC, 0x4A, c, d, 0xFC, 0x4A))
    body = bytearray(b"\x5A" * 96)
    if kind == 0x3F:
        fake = bytes((0x6F, 1, 0xFC, 0x4A)) + struct.pack("<IIIII", 0, 0, 40, 0, 2) + bytes(40)
        body = bytearray(b"\x5A" * 64) + fake + bytearray(b"\x5A" * 64)
    elif kind == 0x7F:
        body[8:16] = bytes((0xF0, 0x4D, 0xFC, 0x4A, 1, 2, 3, 4))
        body[40:60] = bytes((0x4F, 1, 0xFC, 0x4A)) + struct.pack("<IIII", 7, 0, 64, 5)
    else:
        text = f"$PMTMR,{k},SYNTHETIC\r\n".encode("ascii")
        body = bytearray(struct.pack("<HH", k + 1, len(text)) + text + bytes((0xEF, 0x01, 0xFC, 0x4A, 0xE0, 0x01, 0xFC, 0x4A)))
    used = len(mark) + len(body)
    return mark + bytes(body) + bytes(1000 - used if kind == 0x3F else 440), used


def unknown_record() -> bytes:
    """A record whose 32-byte head looks like a screen's but names a type the tool does not know."""
    payload = bytes(i % 251 + 1 for i in range(UNKNOWN_BYTES))
    return struct.pack("<HHIIIIIII", 77, 36, 36 + len(payload), 5, 21, 0, len(payload), 0, 0xFFFFFFFF) + payload


def period_header(k: int) -> bytes:
    t = period_start(k)
    secs, us = int(t.timestamp()), t.microsecond
    head = bytearray(1028)
    head[0:8] = bytes((0xF0, 0x4D, 0xFC, 0x4A, 0x00, 0x30, 0xFC, 0x4A))
    head[24:40] = struct.pack("<IIII", secs, us, secs + 45, us)
    return bytes(head)


def screen(unit: int, k: int) -> bytes:
    image = png(unit, k)
    pad = (-len(image)) % 4
    return struct.pack("<HHIIIIIII", SCREEN_DS[unit], 36, 36 + len(image) + pad, unit, 13, 0, len(image), 0, 0xFFFFFFFF) + image + bytes(pad)


def jpeg(ffmpeg: str) -> bytes:
    """A small baseline JPEG in one colour."""
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c=0x30A0C0:s={SCREEN_W}x{SCREEN_H}:d=1",
           "-frames:v", "1", "-pix_fmt", "yuvj420p", "-f", "mjpeg", "pipe:1"]
    data = subprocess.run(cmd, check=True, capture_output=True).stdout
    if data[:3] != b"\xff\xd8\xff" or data[-2:] != b"\xff\xd9":
        raise RuntimeError("unexpected JPEG from ffmpeg")
    return data


def tagged(unit: int, kind: int, ds: int, meta: bytes, image: bytes) -> bytes:
    """A screen record with a text tag: head (type, tag length + image length, tag length, 0), the tag, then the image."""
    body = meta + image
    pad = (-len(body)) % 4
    return struct.pack("<HHIIIIIII", ds, 36, 36 + len(body) + pad, unit, kind, 0, len(body), len(meta), 0) + body + bytes(pad)


def tag(fields: dict) -> bytes:
    return json.dumps(fields, separators=(",", ":")).replace("/", "\\/").encode("ascii") + b"\n"


def chart_text(charts: list[tuple[str, str, str]], extra: bool = False) -> bytes:
    lines = ["identifier=VDRI", "identifier.version=1.0"]
    for i, (cell, edition, update) in enumerate(charts, 1):
        lines += [f"chart.chart{i}={cell}", f"chart.chart{i}.edition={edition}", f"chart.chart{i}.update={update}"]
        if extra:
            lines += [f"chart.chart{i}.issuer=SY", f"chart.chart{i}.comment=synthetic"]
    return ("\r\n".join(lines) + "\r\n").encode("ascii")


def stamp(k: int, ds: int) -> dict:
    t = period_start(k) + timedelta(seconds=ds / 10 - TAGGED_EARLY_S)
    return {"Time": t.strftime("%a, %d %b %Y %H:%M:%S"), "Time-ms": f"{t.microsecond // 1000:03d}"}


def tagged_screens(k: int, ecdis_jpeg: bytes) -> bytes:
    head = {"ndp_status_text_version": "VDRI/1.0"}
    ecdis = tag({"ndp_type_name": "image/jpeg", **head, **stamp(k, TAGGED_DS[2]), "Source": "ECDIS.1", "Location": "ECDIS1", "Active": "yes",
                 "ndp_image_type": "3"})
    radar = tag({"ndp_type_name": "image/png", **head, "Delay": "15023", "Source": "Xband.2", "Location": "No.2", "Active": "standby",
                 "ndp_image_type": "13"})
    out = tagged(2, 3, TAGGED_DS[2], ecdis, ecdis_jpeg)
    if k in CHART_RECORDS or k == NOT_CHARTS:
        text = tag({"ndp_type_name": "text/plain", **head, **stamp(k, TEXT_DS), "Source": "ECDIS.1", "Location": "ECDIS1", "ndp_image_type": "16"})
        body = chart_text(CHART_RECORDS[k], extra=k > 0) if k in CHART_RECORDS else b"identification: synthetic\r\n"
        out += tagged(2, 16, TEXT_DS, text, body)
    out += tagged(3, 13, TAGGED_DS[3], radar, png(3, k))
    if k == BAD_TAG:
        out += tagged(4, 13, 120, BAD_META, png(3, k))
    return out


BAD_META = b'{"Source":"ECDIS.2",\n'


def expected_layout(stamps: list[float], samples: list[int], broken: list[bool], spread_s: float = 0.5, rate: int = RATE) -> list[dict]:
    """The layout src/vee.js should give: runs laid end to end by samples, a new run where the deviations from the
    period times would spread more than spread_s or after a damaged period, each run centred on its deviations."""
    runs: list[list[int]] = [[]]
    def spread(r):
        cum, b = 0, []
        for i in r:
            b.append(cum - (stamps[i] - stamps[r[0]]) * rate / 1000)
            cum += samples[i]
        return max(b) - min(b), b
    for i in range(len(stamps)):
        r = runs[-1]
        if r and (broken[r[-1]] or spread(r + [i])[0] > spread_s * rate):
            runs.append([])
        runs[-1].append(i)
    out = []
    for r in runs:
        _, b = spread(r)
        pos, cum = -(min(b) + max(b)) / 2, 0
        for i in r:
            out.append({"audio_start": stamps[r[0]] + (pos + cum) * 1000 / rate, "run": runs.index(r), "first_in_run": i == r[0]})
            cum += samples[i]
    return out


def make_export(out: Path, ffmpeg: str | None = None) -> dict:
    """Write out/fixture_vee/<NAME>. Returns the file and the truth used by the checks."""
    ffmpeg = ffmpeg or shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is required")
    per = records()
    total = sum(len(js) for js in per)
    streams = {ch: encode(ffmpeg, hz, total * FRAMES_PER_RECORD) for ch, hz in TONES.items()}
    folder = out / "fixture_vee"
    folder.mkdir(parents=True, exist_ok=True)
    data = bytearray(b"SYNTHETIC VEE TEST FILE".ljust(512, b"\0"))
    periods = []
    ecdis_jpeg = jpeg(ffmpeg)
    for k, js in enumerate(per):
        start_ms = period_start(k).timestamp() * 1000
        data += period_header(k)
        for unit in SCREEN_DS:
            data += screen(unit, k)
        data += tagged_screens(k, ecdis_jpeg)
        if k == UNKNOWN:
            data += unknown_record()
        data += bytes(100) + block(0x3F, k)[0]
        nmea_at = len(data)
        data += nmea_section(k)
        data += block(0x7F, k)[0]
        audio_at = len(data)
        sec, readable = audio_section(k, js, streams)
        data += sec
        last_block_used = len(data) + block(0x5F, k)[1]
        data += block(0x5F, k)[0]
        periods.append({"start": start_ms, "first_ds": record_ds(js[0]), "first_frame": js[0] * FRAMES_PER_RECORD,
                        "frames": readable * FRAMES_PER_RECORD, "broken": readable < len(js), "audio_at": audio_at, "nmea_at": nmea_at,
                        "nmea_records": len(nmea_records(k))})
    data += bytes(100) + bytes(i % 250 + 1 for i in range(3000)) + bytes(TAIL) + bytes((0x00, 0xF0, 0xFC, 0x4A)) + bytes(range(1, 61)) + bytes(2000)
    path = folder / NAME
    path.write_bytes(bytes(data))
    # What the tool cannot place: the record of an unknown type and the record whose tag is cut off (without padding);
    # outside every period: the preamble and everything after the last block's data.
    bad_len = 32 + len(BAD_META) + len(png(3, BAD_TAG))
    unread = {"unrecognized": 32 + UNKNOWN_BYTES + bad_len, "places": 2, "outside": 512 + len(data) - last_block_used}
    stamps = [p["start"] + p["first_ds"] * 100 for p in periods]
    layout = expected_layout(stamps, [p["frames"] * FRAME_SAMPLES for p in periods], [p["broken"] for p in periods])
    for p, w in zip(periods, layout):
        p.update(w)
    return {"folder": str(folder), "file": str(path), "periods": periods, "streams": streams, "bytes": len(data), "unread": unread}


if __name__ == "__main__":
    import json
    import sys
    made = make_export(Path(sys.argv[1] if len(sys.argv) > 1 else "output"))
    print(json.dumps({k: v for k, v in made.items() if k != "streams"}, indent=1, default=str))
