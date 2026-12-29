"""Synthetic NVR-9000-style per-file exports for tests and browser checks.

Every value here is generated: tones, positions, equipment names, file times and the settings file (its identity
attributes name a synthetic vessel and engineer only). The layout follows what src/dm100.js reads:
<root>/<YYYYMMDD>/<hh>/<kind>/<yymmdd,hhmmss,kind,sequence.ext>, one group of files per recording period:
A1..A3 .spx (mono MPEG-2 Layer II, 16 kHz, 32 kbit/s, whole frames and 4 trailing bytes), DD .dat (NMEA in blocks:
"Recv Data!" with binary bytes, "Time : yyyy-mm-dd hh:mm:ss.mmm", then "CH<port>:sentence" lines) and R1/R2 .zip
(screen captures: one gzip member holding a 16-bit BMP, then 4 unknown bytes and the capture's milliseconds as a
little-endian 32-bit number). Settings (CF .xml, declared gb2312), a status report (OP .xml) and a .log sit elsewhere.

make_speex_export writes the other observed variant (an NSR NVR-9000): A1..A3 .spx are raw Speex wideband frames
(no Ogg; narrowband submode 5 + wideband submode 2 = 412 bits padded to 52 bytes, 20 ms each) filled with seeded
random bits after the mode headers (every bit pattern is a legal frame in a fixed mode, and FFmpeg decodes the same frames for comparison),
A4 files are all 0 bytes, NMEA sits in "Data" folders as "TIME:yyyy-mm-dd hh:mm:ss UTC" blocks of "COM<port>:sentence"
lines, and the UTF-8 settings keep serial ports under CheckList/DAU and audio inputs with a channel number but no type.

Real exports use 5-minute files. These are 20-second files, so the whole recording fits in one 120-second read,
with the same features: each channel is one continuous MPEG stream cut at frame boundaries into files slightly
longer than the name step (278 frames = 20.016 s per 20 s), one channel cuts two files at other frames, the clock
is corrected by 5 s later on (a new run), the recording crosses an hour folder, and one screen file ends with a
millisecond value over 999 (not shown, listed as an error).
"""
from __future__ import annotations

import gzip
import random
import shutil
import struct
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

RATE = 16000
FRAME_SAMPLES = 1152
FRAME_BYTES = 288            # 32 kbit/s at 16 kHz, no padding
TRAILING = b"\0\0\0\0"
T0 = datetime(2026, 10, 23, 9, 59, 20, tzinfo=timezone.utc)
# Seconds after T0 written in each period's file names. The fifth follows a 5-second clock correction.
NAME_OFFSETS_S = (0, 20, 40, 60, 85)
FRAMES = {1: (278, 278, 278, 278, 278), 2: (278, 278, 276, 280, 278), 3: (278, 278, 278, 278, 278)}
TONES = {1: 440, 2: 523, 3: 659}
SOG, HDG = 8.0, 45.0
# Standard serial ports in the settings file (com = the CH number in the NMEA file).
SERIALS = ((3, "Synthetic GPS", "Synthetic Co", "GPS-1"), (5, "Synthetic gyro", "Synthetic Co", "GY-2"),
           (7, "Synthetic AIS", "Synthetic Co", "AIS-3"))
# Audio inputs: (mic, configtype, position, enabled). The first position is written in GB2312 like the real file.
AUDIO = ((1, "MIC", "驾驶台", True), (2, "MIC", "Port wing", True), (9, "VHF", "1", True), (10, "VHF", "2", False))
VESSEL, ENGINEER = "SYNTHETIC TEST VESSEL", "SYNTHETIC ENGINEER"
SCREEN_W, SCREEN_H = 160, 100
SCREEN_COLOURS = {"R1": (31, 4, 4), "R2": (4, 8, 31)}
BAD_SCREEN = ("R2", 3)     # (unit, period index): its millisecond field is 1500


def screen_ms(unit: str, k: int) -> int:
    return 1500 if (unit, k) == BAD_SCREEN else (50 + 137 * k + (300 if unit == "R2" else 0)) % 1000


def bmp(unit: str, k: int) -> bytes:
    """A 16-bit (5-5-5) bottom-up BMP: the unit's colour with a white bar whose height marks the period."""
    r, g, b = SCREEN_COLOURS[unit]
    body = bytearray()
    for y in range(SCREEN_H):
        for x in range(SCREEN_W):
            body += struct.pack("<H", 0x7FFF if x < 20 and y < 10 * (k + 1) else (r << 10) | (g << 5) | b)
    head = struct.pack("<2sIHHI", b"BM", 54 + len(body), 0, 0, 54)
    info = struct.pack("<IiiHHIIiiII", 40, SCREEN_W, SCREEN_H, 1, 16, 0, len(body), 2835, 2835, 0, 0)
    return head + info + bytes(body)


def screen(unit: str, k: int) -> bytes:
    return gzip.compress(bmp(unit, k), mtime=0) + struct.pack("<II", 0x5A5A0000 + k, screen_ms(unit, k))


def checksum(body: str) -> str:
    x = 0
    for ch in body:
        x ^= ord(ch)
    return f"{x:02X}"


def sentence(body: str) -> str:
    return f"${body}*{checksum(body)}"


def encode(ffmpeg: str, hz: int, frames: int) -> bytes:
    """One continuous mono MPEG-2 Layer II stream of exactly `frames` frames: a tone with a slow amplitude envelope."""
    samples = frames * FRAME_SAMPLES
    expr = f"0.3*sin(2*PI*{hz}*t)*(0.55+0.45*sin(2*PI*0.37*t))"
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", f"aevalsrc={expr}:s={RATE}:d={samples / RATE + 1}",
           "-af", f"atrim=end_sample={samples}", "-ac", "1", "-c:a", "mp2", "-b:a", "32k",
           "-fflags", "+bitexact", "-flags:a", "+bitexact", "-f", "mp2", "pipe:1"]
    data = subprocess.run(cmd, check=True, capture_output=True).stdout
    if len(data) != frames * FRAME_BYTES or data[:4] != bytes.fromhex("fff548c4"):
        raise RuntimeError("unexpected MPEG stream from ffmpeg")
    return data


def name(t: datetime, kind: str, seq: int, ext: str) -> str:
    return f"{t:%y%m%d},{t:%H%M%S},{kind},{seq}.{ext}"


def nmea(start: datetime, seconds: int) -> bytes:
    """A block every 0.5 s (VDR clock, 50 ms after the named second): RMC and GGA on CH03 and HDT on CH05 once a
    second (their UTC 1 s ahead of the VDR clock), one AIS line on CH07, one line with binary bytes on CH18 (skipped),
    one XDR line with an 8-bit degree sign on CH06 (kept) and a line outside the CH form (ignored)."""
    out = bytearray()
    for k in range(seconds * 2):
        t = start + timedelta(milliseconds=50 + 500 * k)
        out += b"\r\nRecv Data!" + bytes([0x12, 0x00, 0x05, 0x80, 0x0d, 0x7f]) + b"\r\n"
        out += f"Time : {t:%Y-%m-%d %H:%M:%S}.{t.microsecond // 1000:03d}\r\n".encode("ascii")
        if k % 2 == 0:
            u = t + timedelta(seconds=1)
            hhmmss = u.strftime("%H%M%S")
            out += ("CH03:" + sentence(f"GPRMC,{hhmmss}.00,A,2500.000,N,12130.000,E,{SOG:.1f},{HDG:.1f},231026,,,A") + "\r\n").encode("ascii")
            out += ("CH03:" + sentence(f"GPGGA,{hhmmss}.00,2500.000,N,12130.000,E,1,08,1.0,10.0,M,,M,,") + "\r\n").encode("ascii")
            out += ("CH05:" + sentence(f"HEHDT,{HDG:.1f},T") + "\r\n").encode("ascii")
        if k == 1:
            ais = "AIVDM,1,1,,A,15M67FC000G?ufbE`FepT@3n00Sa,0"
            out += f"CH07:!{ais}*{checksum(ais)}\r\n".encode("ascii")
            out += b"CH18:$LDXA+\x01\x02\x03,0\r\n"
            out += b"CH06:$ECXDR,C,21.5,\xb0C,AIR*00\r\n"
            out += b"not a log line\r\n"
    return bytes(out)


def settings() -> bytes:
    serials = "".join(f'   <Serial com="{c}" baud="4800" data="8" stop="1" parity="0" type="nmea" name="{n}" manufacturer="{m}" model="{mo}" symbol="--"/>\n'
                      for c, n, m, mo in SERIALS)
    audio = "".join(f'   <Value mic="{m}" enable="{int(e)}" configtype="{t}" position="{p}" volume="5"><AudioMic/></Value>\n' for m, t, p, e in AUDIO)
    text = ('<?xml version="1.0" encoding="gb2312"?>\n'
            f'<VDRConfig imo="0000000" name="{VESSEL}" flagstate="XX" engineerName="{ENGINEER}" company="SYNTHETIC COMPANY" version="1">\n'
            ' <CheckList>\n  <Standard>\n' + serials + '  </Standard>\n'
            '  <NonStandard>\n   <Value channel="1" name="Synthetic engine" description="rpm" unit="rpm"/>\n  </NonStandard>\n </CheckList>\n'
            ' <Media>\n  <Audio ip="0.0.0.0" device="x" port="0">\n' + audio + '  </Audio>\n </Media>\n</VDRConfig>\n')
    return text.encode("gb2312")


def make_export(out: Path, ffmpeg: str | None = None) -> dict:
    """Write the export to out/fixture_dm100/VDR. Returns the folder and the per-file truth used by the checks."""
    ffmpeg = ffmpeg or shutil.which("ffmpeg")
    root = Path(out) / "fixture_dm100"
    if root.exists():
        shutil.rmtree(root)
    vdr = root / "VDR"
    files: dict[str, dict] = {}
    streams = {ch: encode(ffmpeg, hz, sum(FRAMES[ch])) for ch, hz in TONES.items()}
    seq = 0
    for k, off in enumerate(NAME_OFFSETS_S):
        t = T0 + timedelta(seconds=off)
        hour = vdr / t.strftime("%Y%m%d") / t.strftime("%H")
        for ch in TONES:
            first = sum(FRAMES[ch][:k])
            data = streams[ch][first * FRAME_BYTES:(first + FRAMES[ch][k]) * FRAME_BYTES] + TRAILING
            seq += 1
            rel = Path(t.strftime("%Y%m%d"), t.strftime("%H"), f"A{ch}", name(t, f"A{ch}", seq, "spx"))
            (vdr / rel).parent.mkdir(parents=True, exist_ok=True)
            (vdr / rel).write_bytes(data)
            files[rel.as_posix()] = {"channel": ch, "index": k, "name_ms": int(t.timestamp() * 1000), "frames": FRAMES[ch][k],
                                     "first_frame": first, "samples": FRAMES[ch][k] * FRAME_SAMPLES}
        seq += 1
        (hour / "DD").mkdir(parents=True, exist_ok=True)
        (hour / "DD" / name(t, "DD", seq, "dat")).write_bytes(nmea(t, 20))
        for r in ("R1", "R2"):
            (hour / r).mkdir(parents=True, exist_ok=True)
            (hour / r / name(t, r, seq, "zip")).write_bytes(screen(r, k))
    cfg = vdr / "Sys" / "Cfg"
    for kind in ("CF", "OP"):
        (cfg / kind).mkdir(parents=True, exist_ok=True)
    (cfg / "CF" / name(T0 - timedelta(days=30), "CF", 1, "xml")).write_bytes(settings())
    (cfg / "CF" / name(T0 - timedelta(days=1), "CF", 2, "xml")).write_bytes(settings())
    (cfg / "OP" / name(T0, "OP", 1, "xml")).write_bytes(b'<?xml version="1.0"?>\n<VDRReport><Power state="1"/></VDRReport>\n')
    (cfg / name(T0, "LOG", 1, "log")).write_bytes(b"synthetic log\r\n")
    return {"folder": str(root), "vdr": str(vdr), "files": files, "rate": RATE, "streams": {ch: s for ch, s in streams.items()}}


# ---- Speex variant (NSR NVR-9000) ----
SPX_FRAME_BYTES = 52                                   # NB submode 5 (300 bits) + WB submode 2 (112 bits), padded "0111"
SPX_FRAME_SAMPLES = 320                                # 20 ms at 16 kHz
SPX_FRAMES = {1: (1000, 1000, 1000, 1000, 1000), 2: (1001, 1003, 996, 1000, 1000), 3: (1000, 1000, 1000, 1000, 1000)}
SPX_SERIALS = ((3, "Synthetic GPS", "Synthetic Co", "GPS-1"), (5, "Synthetic gyro", "Synthetic Co", "GY-2"))
# Audio inputs: (mic, channel or None, position). No configtype or enable attribute, as in the observed file.
SPX_AUDIO = ((1, 1, "Bridge port"), (2, 1, "Bridge stbd"), (5, None, "Wing"), (9, 4, "VHF"))
SERIAL_NO = "SYNTHETIC-SERIAL-0"


def _stable_pitch_gains() -> list[int]:
    """Entries of the narrowband 3-tap pitch gain codebook (taken from src/speex.js) whose taps sum below 0.9, so the
    long-term predictor stays stable and random frames decode at speech-like levels instead of overloading."""
    import base64
    import re
    src = (Path(__file__).parent / "src" / "speex.js").read_text(encoding="utf-8")
    table = [b - 256 if b > 127 else b for b in base64.b64decode(re.search(r"gain_cdbk_nb: '([^']+)'", src).group(1))]
    gains = [[0.015625 * table[i * 4 + k] + 0.5 for k in range(3)] for i in range(len(table) // 4)]
    return [i for i, g in enumerate(gains) if sum(g) < 0.9 and min(g) > -0.2]


def speex_frame(rng: random.Random, stable: list[int], wideband: bool = True) -> bytes:
    """One wideband frame as one byte-aligned packet, like the observed files: NB header 0 + submode 5 (0101), random
    LSP bits, a global gain index of 8-14 and per subframe a random pitch, a stable pitch gain entry and random
    innovation (300 bits); WB header 1 + submode 2 (010) and 108 random bits (412 bits); then libspeex's terminator
    padding 0111. Without wideband, the narrowband layer alone padded to 38 bytes."""
    r = lambda n: "".join(rng.choice("01") for _ in range(n))
    bits = "00101" + r(30) + format(8 + rng.randrange(7), "05b")
    bits += "".join(r(7) + format(rng.choice(stable), "07b") + r(51) for _ in range(4))
    bits += ("1010" + r(108) if wideband else "") + "0111"
    assert len(bits) % 8 == 0
    return int(bits, 2).to_bytes(len(bits) // 8, "big")


def speex_stream(ch: int, frames: int, wideband: bool = True) -> list[bytes]:
    rng, stable = random.Random(1000 + ch), _stable_pitch_gains()
    return [speex_frame(rng, stable, wideband) for _ in range(frames)]


_CRC = []
for _i in range(256):
    _r = _i << 24
    for _ in range(8):
        _r = ((_r << 1) ^ 0x04C11DB7) & 0xFFFFFFFF if _r & 0x80000000 else (_r << 1) & 0xFFFFFFFF
    _CRC.append(_r)


def _ogg_page(packets: list[bytes], granule: int, seq: int, flags: int) -> bytes:
    segs = []
    for pkt in packets:
        n = len(pkt)
        while n >= 255:
            segs.append(255)
            n -= 255
        segs.append(n)
    head = b"OggS" + struct.pack("<BBqIII", 0, flags, granule, 1, seq, 0) + bytes([len(segs)]) + bytes(segs)
    body = b"".join(packets)
    crc = 0
    for x in head + body:
        crc = ((crc << 8) & 0xFFFFFFFF) ^ _CRC[((crc >> 24) ^ x) & 0xFF]
    return head[:22] + struct.pack("<I", crc) + head[26:] + body


def ogg_speex(frames: list[bytes], rate: int = 16000, mode: int = 1, frame_samples: int = 320) -> bytes:
    """Wrap whole-byte Speex frames, one per packet, in an Ogg Speex stream for FFmpeg (checks only)."""
    header = (b"Speex   " + b"1.2.1".ljust(20, b"\0") + struct.pack("<8i", 1, 80, rate, mode, 4, 1, -1, frame_samples)
              + struct.pack("<5i", 0, 1, 0, 0, 0))
    pages = [_ogg_page([header], 0, 0, 2), _ogg_page([struct.pack("<I", 9) + b"synthetic" + struct.pack("<I", 0)], 0, 1, 0)]
    granule = 0
    for i in range(0, len(frames), 50):
        chunk = frames[i:i + 50]
        granule += frame_samples * len(chunk)
        pages.append(_ogg_page(chunk, granule, 2 + i // 50, 4 if i + 50 >= len(frames) else 0))
    return b"".join(pages)


def ffmpeg_speex(frames: list[bytes], ffmpeg: str | None = None, wideband: bool = True) -> bytes:
    """FFmpeg's decode of the frames as 16-bit little-endian PCM."""
    cmd = [ffmpeg or shutil.which("ffmpeg"), "-hide_banner", "-loglevel", "error", "-f", "ogg", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "pipe:1"]
    ogg = ogg_speex(frames) if wideband else ogg_speex(frames, rate=8000, mode=0, frame_samples=160)
    return subprocess.run(cmd, input=ogg, check=True, capture_output=True).stdout


def nmea_seconds(start: datetime, seconds: int) -> bytes:
    """Two blocks a second, each headed by the whole-second VDR time: RMC and ZDA on COM03 and HDT on COM05 in the first
    block (their UTC 1 s ahead; the ZDA date 1024 weeks early, like a GPS receiver after a week-number rollover), one AIS
    line on COM05 and a COM line that is not a sentence (skipped) in the second."""
    out = bytearray()
    for k in range(seconds * 2):
        t = start + timedelta(milliseconds=500 * k)
        out += f"\r\nTIME:{t:%Y-%m-%d %H:%M:%S} UTC\r\n".encode("ascii")
        if k % 2 == 0:
            hhmmss = (t + timedelta(seconds=1)).strftime("%H%M%S")
            out += ("COM03:" + sentence(f"GPRMC,{hhmmss}.00,A,2500.000,N,12130.000,E,{SOG:.1f},{HDG:.1f},231026,,,A") + "\r\n").encode("ascii")
            z = t + timedelta(seconds=1) - timedelta(weeks=1024)
            out += ("COM03:" + sentence(f"GPZDA,{hhmmss}.00,{z:%d},{z:%m},{z:%Y},00,00") + "\r\n").encode("ascii")
            out += ("COM05:" + sentence(f"HEHDT,{HDG:.1f},T") + "\r\n").encode("ascii")
        else:
            ais = "AIVDM,1,1,,A,15M67FC000G?ufbE`FepT@3n00Sa,0"
            out += f"COM05:!{ais}*{checksum(ais)}\r\n".encode("ascii")
            if k == 1:
                out += b"COM06:\xa7\xa8\xa9.1\r\n"
    return bytes(out)


def speex_settings() -> bytes:
    audio = "".join(f'   <Value mic="{m}"' + (f' channel="{c}"' if c else "") + f' position="{p}" volume="5"/>\n' for m, c, p in SPX_AUDIO)
    serials = "".join(f'   <Serial com="{c}" baud="4800" crc="1" name="{n}" manufacturer="{m}" model="{mo}" symbol="--" timeout="5" version="1"/>\n'
                      for c, n, m, mo in SPX_SERIALS)
    text = ('<?xml version="1.0" encoding="utf-8"?>\n<VDRConfig xmlns:xsd="x" xmlns:xsi="y">\n'
            f' <AIS imo="0000000" name="{VESSEL}" flagstate="XX" refnumber="0"/>\n'
            ' <CheckList>\n  <Audio device="x" ip="0.0.0.0" port="0">\n' + audio + '  </Audio>\n'
            '  <DAU device="x" ip="0.0.0.0" port="0">\n' + serials + '  </DAU>\n  <Door/>\n </CheckList>\n'
            f' <UTC com="3" ip="0.0.0.0"/>\n <Version serialNo="{SERIAL_NO}" software="1.0" hardware="1.0"/>\n</VDRConfig>\n')
    return text.encode("utf-8")


def make_speex_export(out: Path) -> dict:
    """Write the Speex variant to out/fixture_dm100_speex/VDR. Returns the folder and the per-file truth."""
    root = Path(out) / "fixture_dm100_speex"
    if root.exists():
        shutil.rmtree(root)
    vdr = root / "VDR"
    files: dict[str, dict] = {}
    streams = {ch: speex_stream(ch, sum(SPX_FRAMES[ch])) for ch in SPX_FRAMES}
    seq = 7000000
    for k, off in enumerate(NAME_OFFSETS_S):
        t = T0 + timedelta(seconds=off)
        hour = vdr / t.strftime("%Y%m%d") / t.strftime("%H")
        for ch in (1, 2, 3, 4):
            rel = Path(t.strftime("%Y%m%d"), t.strftime("%H"), f"A{ch}", name(t, f"A{ch}", seq, "spx"))
            (vdr / rel).parent.mkdir(parents=True, exist_ok=True)
            if ch == 4:
                (vdr / rel).write_bytes(b"")
                continue
            first = sum(SPX_FRAMES[ch][:k])
            (vdr / rel).write_bytes(b"".join(streams[ch][first:first + SPX_FRAMES[ch][k]]))
            files[rel.as_posix()] = {"channel": ch, "index": k, "name_ms": int(t.timestamp() * 1000), "frames": SPX_FRAMES[ch][k],
                                     "first_frame": first, "samples": SPX_FRAMES[ch][k] * SPX_FRAME_SAMPLES}
        (hour / "Data").mkdir(parents=True, exist_ok=True)
        (hour / "Data" / name(t, "DD", seq, "dat")).write_bytes(nmea_seconds(t, 20))
    for kind, folder in (("CF", "config"), ("OP", "report")):
        (vdr / folder).mkdir(parents=True, exist_ok=True)
    (vdr / "config" / name(T0 - timedelta(days=2), "CF", seq, "xml")).write_bytes(speex_settings())
    (vdr / "config" / name(T0 - timedelta(days=1), "CF", seq, "xml")).write_bytes(b"")
    (vdr / "report" / name(T0, "OP", seq, "xml")).write_bytes(b'<?xml version="1.0"?>\n<VDRReport><Power state="1"/></VDRReport>\n')
    return {"folder": str(root), "vdr": str(vdr), "files": files, "rate": 16000, "streams": streams}
