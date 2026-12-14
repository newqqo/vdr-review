"""A synthetic Danelec-style VDR download file (.vee) for tests and browser checks.

Every value here is generated: tones, positions, times and screens. The layout follows what src/vee.js reads (inferred
from real downloads, not from a manufacturer specification): a 512-byte preamble, then one 15-second period after
another, each a period header (marker F0 4D FC 4A, second marker 00 30 FC 4A, VDR time in Unix seconds and
microseconds at +24), the period's screens (32-byte header, then a PNG), and sections tagged xx 01 FC 4A: 0x60, NMEA
(0x6F), 0x7F, audio (0x4F) and 0xBF, of which only NMEA and audio are read.

Audio is three channels (A1..A3), each one continuous mono MPEG-2 Layer III stream (16 kHz, 24 kbit/s, 108-byte
frames of 576 samples, made by LAME through FFmpeg) cut into records of 9 frames per channel, interleaved channel by
channel, about 46 records per period. NMEA arrives on input 4 (RMC, GGA, ZDA once a second, cut into records of at
most 40 bytes), input 6 (HDT once a second) and input 0 (one AIS sentence a period, the one between periods 2 and 3
split across them); input 8 carries a line with binary bytes (skipped).

Features exercised: the sentences' UTC is 0.4 s ahead of the VDR time; from period 6 the period headers are 1 s
later (a VDR clock correction: the audio layout starts a new run and the clock check lists a step); period 8's audio
has a damaged record (read up to it; period 9 starts a new run decoded without the previous period); filler sections
hold a false NMEA candidate that passes the header check but not the record check, plus false period and audio
markers that fail the fixed header fields.
"""
from __future__ import annotations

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
SCREEN_COLOURS = {0: (200, 40, 40), 1: (40, 60, 200)}
SCREEN_DS = {0: 14, 1: 42}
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


def filler(tag: int, k: int) -> bytes:
    """A section that is not read. 0x60 holds a false NMEA candidate (passes the header check, not the records);
    0x7F a false period marker and a false audio marker (fail the fixed header fields)."""
    body = bytearray(b"\x5A" * 96)
    if tag == 0x60:
        fake = bytes((0x6F, 1, 0xFC, 0x4A)) + struct.pack("<IIIII", 0, 0, 40, 0, 2) + bytes(40)
        body = bytearray(b"\x5A" * 64) + fake + bytearray(b"\x5A" * 64)
    elif tag == 0x7F:
        body[8:16] = bytes((0xF0, 0x4D, 0xFC, 0x4A, 1, 2, 3, 4))
        body[40:60] = bytes((0x4F, 1, 0xFC, 0x4A)) + struct.pack("<IIII", 7, 0, 64, 5)
    elif tag == 0xBF:
        text = f"$PMTMR,{k},SYNTHETIC\r\n".encode("ascii")
        body = bytearray(struct.pack("<HH", k, len(text)) + text)
    return section(tag, bytes(body), struct.pack("<II", len(body), k))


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
    for k, js in enumerate(per):
        start_ms = period_start(k).timestamp() * 1000
        data += period_header(k)
        for unit in SCREEN_DS:
            data += screen(unit, k)
        data += filler(0x60, k)
        nmea_at = len(data)
        data += nmea_section(k)
        data += filler(0x7F, k)
        audio_at = len(data)
        sec, readable = audio_section(k, js, streams)
        data += sec
        data += filler(0xBF, k)
        periods.append({"start": start_ms, "first_ds": record_ds(js[0]), "first_frame": js[0] * FRAMES_PER_RECORD,
                        "frames": readable * FRAMES_PER_RECORD, "broken": readable < len(js), "audio_at": audio_at, "nmea_at": nmea_at,
                        "nmea_records": len(nmea_records(k))})
    path = folder / NAME
    path.write_bytes(bytes(data))
    stamps = [p["start"] + p["first_ds"] * 100 for p in periods]
    layout = expected_layout(stamps, [p["frames"] * FRAME_SAMPLES for p in periods], [p["broken"] for p in periods])
    for p, w in zip(periods, layout):
        p.update(w)
    return {"folder": str(folder), "file": str(path), "periods": periods, "streams": streams, "bytes": len(data)}


if __name__ == "__main__":
    import json
    import sys
    made = make_export(Path(sys.argv[1] if len(sys.argv) > 1 else "output"))
    print(json.dumps({k: v for k, v in made.items() if k != "streams"}, indent=1, default=str))
