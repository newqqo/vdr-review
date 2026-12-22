"""Synthetic HLD-B exports for tests and browser checks.

Every value here is generated: tones, positions, equipment names, file times and the settings file (its
[General] section names a synthetic vessel only). The layout follows what src/hldb.js reads: one folder per hour
(YYYYMMDDhh), in it one group of files per recording period named by its start time (YYYYMMDDhhmmss):
<stamp>_1..4.ogg (one mono Ogg Vorbis stream per mixer output), <stamp>.dat (NMEA lines "mm:ss.ss;S<port>;sentence"),
<stamp>_n.hlv (screens: H.264 pictures in the HLDV container), <stamp>.ini (settings) and per folder a digest.txt
(md5sum of every file). The screens wrap the synthetic test stream tests/fixtures/h264_basic.h264.b64 (10 pictures of
128x96, one slice each, every 2 seconds from one second after the file name); one screen file's digest.txt entry is wrong.

Real exports use 5-minute files at 22.05 kHz. These are 20-second files at 11.025 kHz, so the whole recording
fits in one 120-second read, with the same features: the sound card runs slightly fast (each file is 30 samples
longer than 20 s), one name is written a second late, the clock is corrected by 5 s later on (a new run), the
recording crosses an hour folder, and one NMEA file holds a line from the next hour.
"""
from __future__ import annotations

import base64
import hashlib
import shutil
import struct
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

RATE = 11025
FILE_SAMPLES = 20 * RATE + 30
T0 = datetime(2026, 10, 23, 9, 59, 20, tzinfo=timezone.utc)
# Seconds after T0 written in each file name. The third is a second late; the fifth follows a 5-second clock correction.
NAME_OFFSETS_S = (0, 20, 41, 60, 85)
TONES = {1: 440, 2: 523, 3: 659, 4: 784}
EMPTY = (2, 1)          # (channel, file index): a 0-byte file whose digest.txt entry is the empty-file MD5
DAMAGED = (3, 3)        # this file's digest.txt entry is a different MD5 (as if it changed after recording)
SOG, HDG = 8.0, 45.0
HLV_DAMAGED = (4, 2)   # this screen file's digest.txt entry is a different MD5
H264 = Path(__file__).resolve().parents[2] / "tests" / "fixtures"
HLV_STEP_MS = 2000
SERIALS = ((1, "Synthetic GPS", "RMC,GGA"), (2, "Synthetic gyro", "HDT"), (3, "Synthetic AIS", "*"), (4, "Synthetic TELEGRAPH", "XDR"), (5, "Synthetic watch alarm", "*"))
LINES = ("Synthetic bridge mic 1", "Synthetic bridge mic 2", "Synthetic wing mic", "Synthetic VHF 1")
# The sensor map: (channel, keys). Contacts and converter counts arrive in $VRXDR on S1; the last two are not used.
SENSORS = (
    (4, {"Name": "Synthetic NFU port", "Source": "S1_XDR0101", "Type": "DI", "Format": "PUSHED/RELEASED"}),
    (5, {"Name": "Synthetic panel fault", "Source": "S1_XDR0102", "Type": "DI", "Format": ""}),
    (6, {"Name": "Synthetic shaft rotation speed", "Source": "S1_XDR0201", "Type": "AI", "Unit": "R/MIN", "Curve": "1000,0;2000,100;3000,180;"}),
    (7, {"Name": "Synthetic heading", "Source": "S2_HDT", "Type": "SR", "Unit": "DEG"}),
    (8, {"Name": "Synthetic spare", "Source": "S1_XDR0109", "Type": "DI", "Format": "ON/OFF"}),
)
NFU_S = (30, 50)       # seconds after T0 between which the first contact is closed
BELL_S = (32, 35)      # seconds after T0 at which the order and then the answer go from stop to half astern
WATCH_S = 40           # seconds after T0 at which the watch alarm goes into standby
EMPTY_MD5 = hashlib.md5(b"").hexdigest()


def stamp(t: datetime) -> str:
    return t.strftime("%Y%m%d%H%M%S")


def checksum(body: str) -> str:
    x = 0
    for ch in body:
        x ^= ord(ch)
    return f"{x:02X}"


def sentence(body: str) -> str:
    return f"${body}*{checksum(body)}"


def encode(ffmpeg: str, hz: int, samples: int, phase_s: float) -> bytes:
    """One mono Ogg Vorbis file of exactly `samples` samples: a tone with a slow amplitude envelope."""
    expr = f"0.3*sin(2*PI*{hz}*(t+{phase_s}))*(0.55+0.45*sin(2*PI*0.37*(t+{phase_s})))"
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", f"aevalsrc={expr}:s={RATE}:d={samples / RATE + 1}",
           "-af", f"atrim=end_sample={samples}", "-ac", "1", "-c:a", "libvorbis", "-q:a", "2",
           "-fflags", "+bitexact", "-flags:a", "+bitexact", "-f", "ogg", "pipe:1"]
    return subprocess.run(cmd, check=True, capture_output=True).stdout


def nmea(start: datetime, seconds: int) -> bytes:
    """Every second: RMC, GGA and the sensor readings (XDR) on S1, HDT on S2, the telegraph as position codes on S4 and one state of the
    watch alarm on S5; one AIS line on S3; one unreadable line. A file that starts
    in minute 59 also holds a line from minute 00, which belongs to the next hour."""
    lines = []
    for k in range(seconds):
        t = start + timedelta(seconds=k)
        hhmmss, mmss = t.strftime("%H%M%S"), t.strftime("%M:%S") + ".25"
        lines.append(f"{mmss};S1;" + sentence(f"GPRMC,{hhmmss}.00,A,2500.000,N,12130.000,E,{SOG:.1f},{HDG:.1f},231026,,,A"))
        lines.append(f"{mmss};S1;" + sentence(f"GPGGA,{hhmmss}.00,2500.000,N,12130.000,E,1,08,1.0,10.0,M,,M,,"))
        lines.append(f"{mmss};S2;" + sentence(f"HEHDT,{HDG:.1f},T"))
        nfu = int(NFU_S[0] <= (t - T0).total_seconds() < NFU_S[1])
        lines.append(f"{mmss};S1;" + sentence(f"VRXDR,S,{nfu},,0101,S,0,,0102,G,1500,,0201"))
        since = (t - T0).total_seconds()
        order, answer = ("13" if since >= s else "00" for s in BELL_S)
        lines.append(f"{mmss};S4;" + sentence(f"AYXDR,A,{order},,1,A,1,{answer},,2,A,0,0,,3"))
        lines.append(f"{mmss};S5;" + sentence(f"AYXDR,A,TEST STANDBY,,{int(since >= WATCH_S)}"))
    ais = "AIVDM,1,1,,A,15M67FC000G?ufbE`FepT@3n00Sa,0"
    lines.append(start.strftime("%M:%S") + f".50;S3;!{ais}*{checksum(ais)}")
    lines.append("not a log line")
    if start.minute == 59:
        lines.append("00:00.75;S2;" + sentence(f"HEHDT,{HDG:.1f},T"))
    return ("\r\n".join(lines) + "\r\n").encode("ascii")


def annexb_nals(data: bytes) -> list[bytes]:
    """NAL units of an Annex B stream (start codes removed, trailing zero bytes dropped)."""
    starts, i = [], 0
    while (i := data.find(b"\x00\x00\x01", i)) >= 0:
        starts.append(i + 3)
        i += 3
    return [data[a:(b - 3 if b is not None else len(data))].rstrip(b"\x00") for a, b in zip(starts, starts[1:] + [None])]


def hlv_stamp(ms: int) -> bytes:
    t = datetime.fromtimestamp(ms // 1000, timezone.utc)
    return (t.strftime("%Y%m%d%H%M%S") + "." + str(ms % 1000 // 100)).encode("ascii")


def hlv(stream: bytes, first_ms: int) -> tuple[bytes, list[int]]:
    """An .hlv file as observed: 32-byte header ('HLDV', 197121, the first picture's time at 12), then per NAL unit
    a record (length, FF FF FF FF, counter, picture counter, 78 56 34 12, NAL), and after each picture except the
    last the next picture's time and a u32."""
    out = bytearray(b"HLDV" + struct.pack("<II", 197121, 0) + hlv_stamp(first_ms) + bytes(4))
    nals, times, pictures = annexb_nals(stream), [], 0
    count = sum(1 for n in nals if n[0] & 31 in (1, 5))
    for k, nal in enumerate(nals):
        out += struct.pack("<I", len(nal) + 12) + b"\xff" * 4 + struct.pack("<II", k * 65536, pictures * 1000) + b"\x78\x56\x34\x12" + nal
        if nal[0] & 31 in (1, 5):
            times.append(first_ms + pictures * HLV_STEP_MS)
            pictures += 1
            if pictures < count:
                out += hlv_stamp(first_ms + pictures * HLV_STEP_MS) + struct.pack("<I", 0)
    return bytes(out), times


def settings() -> bytes:
    text = ["[General]", "VesselName=SYNTHETIC TEST VESSEL", "IMOVesselID=0000000", "MMSI=000000000", "",
            "[Audio]", "Device1=Synthetic mixer A", "Device2=Synthetic mixer B"]
    text += [f"Line{i}={name},0,4000,100" for i, name in enumerate(LINES, 1)]
    text += ["", "[Serials]"]
    text += [f"S{n}={name};4800,8N1;{sent};1.0" for n, name, sent in SERIALS]
    for n, keys in SENSORS:
        text += ["", f"[Channel-{n}]"] + [f"{k}={v}" for k, v in keys.items()]
    return ("\r\n".join(text) + "\r\n").encode("ascii")


def make_export(out: Path, ffmpeg: str | None = None) -> dict:
    """Write the export to out/fixture_hldb/VDR. Returns the folder and the per-file truth used by the checks."""
    ffmpeg = ffmpeg or shutil.which("ffmpeg")
    root = Path(out) / "fixture_hldb"
    if root.exists():
        shutil.rmtree(root)
    vdr = root / "VDR"
    files: dict[str, dict] = {}
    screens: dict[str, dict] = {}
    stream = base64.b64decode((H264 / "h264_basic.h264.b64").read_bytes())
    folders: dict[Path, list[str]] = {}
    for k, off in enumerate(NAME_OFFSETS_S):
        t = T0 + timedelta(seconds=off)
        folder = vdr / t.strftime("%Y%m%d%H")
        folder.mkdir(parents=True, exist_ok=True)
        names = folders.setdefault(folder, [])
        s = stamp(t)
        for ch, hz in TONES.items():
            name = f"{s}_{ch}.ogg"
            data = b"" if (ch, k) == EMPTY else encode(ffmpeg, hz, FILE_SAMPLES, k * 20)
            (folder / name).write_bytes(data)
            names.append(name)
            files[f"{folder.name}/{name}"] = {"channel": ch, "index": k, "name_ms": int(t.timestamp() * 1000),
                                              "samples": 0 if not data else FILE_SAMPLES}
            screen = f"{s}_{ch}.hlv"
            data, times = hlv(stream, int(t.timestamp() * 1000) + 1000)
            (folder / screen).write_bytes(data)
            names.append(screen)
            screens[f"{folder.name}/{screen}"] = {"channel": ch, "index": k, "times": times, "damaged": (ch, k) == HLV_DAMAGED}
        dat = f"{s}.dat"
        (folder / dat).write_bytes(nmea(t, 20))
        names.append(dat)
        ini = f"{s}.ini"
        (folder / ini).write_bytes(settings())
        names.append(ini)
    for folder, names in folders.items():
        rows = []
        for name in sorted(names):
            md5 = hashlib.md5((folder / name).read_bytes()).hexdigest()
            ch_k = next(((v["channel"], v["index"]) for p, v in files.items() if p == f"{folder.name}/{name}"), None)
            if ch_k == DAMAGED or screens.get(f"{folder.name}/{name}", {}).get("damaged"):
                md5 = hashlib.md5(b"recorded content").hexdigest()
            rows.append(f"{md5}  {name}")
        (folder / "digest.txt").write_bytes(("\n".join(rows) + "\n").encode("ascii"))
        # A macOS sidecar file, as found in one real export: ignored.
        (folder / ("._" + sorted(names)[0])).write_bytes(b"\0\5\26\7" + bytes(28))
    return {"folder": str(root), "vdr": str(vdr), "files": files, "screens": screens, "rate": RATE, "file_samples": FILE_SAMPLES,
            "empty": EMPTY, "damaged": DAMAGED, "empty_md5": EMPTY_MD5}


def expected_layout(name_ms: list[int], samples: list[int], rate: int = RATE, max_spread_s: float = 2.0) -> list[dict]:
    """The start (ms) of each file, as src/hldb.js lays a channel out: runs end to end by sample count, each run
    centred on the middle of its named seconds; a new run where the spread of name offsets would exceed 2 s."""
    def bounds(run):
        cum, out = 0, []
        for i in run:
            out.append(cum - (name_ms[i] - name_ms[run[0]]) * rate / 1000)
            cum += samples[i]
        return out
    runs, run = [], []
    for i in range(len(name_ms)):
        b = bounds(run + [i]) if run else [0]
        if run and max(b) - min(b) > max_spread_s * rate:
            runs.append(run)
            run = []
        run.append(i)
    runs.append(run)
    starts = [None] * len(name_ms)
    for run in runs:
        b = bounds(run)
        pos, cum = rate / 2 - (min(b) + max(b)) / 2, 0
        for i in run:
            starts[i] = name_ms[run[0]] + (pos + cum) * 1000 / rate
            cum += samples[i]
    return [{"start": s, "run": next(r for r, x in enumerate(runs) if i in x)} for i, s in enumerate(starts)]
