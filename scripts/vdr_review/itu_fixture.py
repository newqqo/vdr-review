"""A synthetic export with one folder per minute and G.722.1 audio (.itu), for tests and browser checks.

Every value here is generated: tones, positions, times and the settings file (its [sys] section names a synthetic
vessel and password only, and must never be shown). The layout follows what src/itu.js reads (inferred from one real
export of unknown make): <root>/<yyyy-mm-dd-hh-mm>/N.itu (RIFF WAVE, format tag 0x7221, 16 kHz mono, 32 kbit/s,
86-byte blocks: 00 7D 00 00 00 50 then an 80-byte frame), mNN.txt NMEA per serial port ('"yyyy-mm-dd-hh-mm-ss sentence"'
lines, time to the second, 5 s behind the sentences' UTC, with a run of binary bytes inside m05), an occasional
N.wav PCM copy, and <root>/sys.ini.

Features exercised: channels 1, 2 and 4; channel 4's file of minute 2 is one second short (the next file starts a new
run); minute 4's files are counting numbers from the first byte (not audio, not used); channel 2's file of minute 1
has 10 blocks with another header (played as silence). Frames come from tests/g7221_encoder.js (the test-only
encoder written with src/g7221.js), which needs node.
"""
from __future__ import annotations

import json
import shutil
import struct
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ENCODER = ROOT / "tests" / "g7221_encoder.js"
RATE, FRAME_SAMPLES, FRAME_BYTES, BLOCK = 16000, 320, 80, 86
BLOCK_HEAD = bytes.fromhex("007d00000050")
T0 = datetime(2026, 10, 23, 10, 0, tzinfo=timezone.utc)
MINUTES = 5
CHANNELS = (1, 2, 4)
TONES = {1: 440, 2: 523, 4: 659}
SHORT = (4, 2)                 # (channel, minute) one second short
PATTERN_MINUTE = 4             # every channel's file is counting numbers
ODD_BLOCKS = (2, 1, range(500, 510))   # (channel, minute, blocks) with another header
PCM_COPY = (1, 0)
CLOCK_BEHIND_S = 5
SHORE_BEHIND_S = 1             # against the shore station the recorder is only 1 s behind: the GPS sentences are off
STATION = 2000301
SOG, HDG = 8.0, 45.0
VESSEL, PASSWORD = "SYNTHETIC TEST VESSEL", "synthetic-secret"
POSITIONS = {1: "Bridge centre", 2: "Port wing", 3: "Stbd wing", 4: "Chart table", 5: "Bridge aft", 6: "Conning", 10: "VHF 1", 11: "VHF 2", 12: "VHF 3"}
MIC_CHANNEL = {1: 1, 2: 1, 3: 1, 4: 2, 5: 2, 6: 2, 7: 0, 10: 4, 11: 4, 12: 4}
AIS = "AIVDM,1,1,,A,15M67FC000G?ufbE`FepT@3n00Sa,0"


def checksum(body: str) -> str:
    x = 0
    for ch in body:
        x ^= ord(ch)
    return f"{x:02X}"


def sentence(body: str, lead: str = "$") -> str:
    return f"{lead}{body}*{checksum(body)}"


def blocks_of(ch: int, minute: int) -> int:
    return 2950 if (ch, minute) == SHORT else 3000


def frames_for(ch: int, total: int) -> bytes:
    """`total` G.722.1 frames (low byte first) of the channel's tone."""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node is required to encode the G.722.1 frames")
    code = (f"const E=require({json.dumps(ENCODER.as_posix())});const n={total * FRAME_SAMPLES},x=new Int16Array(n);"
            f"for(let i=0;i<n;i++){{const t=i/{RATE};x[i]=Math.round(9000*Math.sin(2*Math.PI*{TONES[ch]}*t)*(0.55+0.45*Math.sin(2*Math.PI*0.37*t)));}}"
            "process.stdout.write(Buffer.from(E.encode(x,{bitRate:32000,wordOrder:'le'})));")
    data = subprocess.run([node, "-e", code], check=True, capture_output=True).stdout
    if len(data) != total * FRAME_BYTES:
        raise RuntimeError("unexpected frame count from the test encoder")
    return data


def wave(frames: bytes, odd: range | None = None) -> bytes:
    body = bytearray()
    for k in range(len(frames) // FRAME_BYTES):
        body += (bytes.fromhex("0102030405") + b"\x06" if odd and k in odd else BLOCK_HEAD) + frames[k * FRAME_BYTES:(k + 1) * FRAME_BYTES]
    fmt = struct.pack("<HHIIHHHH", 0x7221, 1, RATE, 4000, BLOCK, 0, 0, 0)
    return b"RIFF" + struct.pack("<I", 4 + 8 + len(fmt) + 8 + len(body)) + b"WAVE" + b"fmt " + struct.pack("<I", len(fmt)) + fmt + b"data" + struct.pack("<I", len(body)) + bytes(body)


def pattern(size: int, start: int) -> bytes:
    return b"".join(struct.pack("<H", (start + i) & 0xFFFF) for i in range(size // 2))


def station(utc: datetime) -> str:
    """AIS message 4: a base station's UTC, taken directly (synchronization state 0), without a position."""
    parts = ((4, 6), (0, 2), (STATION, 30), (utc.year, 14), (utc.month, 4), (utc.day, 5), (utc.hour, 5), (utc.minute, 6), (utc.second, 6),
             (0, 1), (181 * 600000, 28), (91 * 600000, 27), (7, 4), (0, 30))
    bits = "".join(f"{value:0{width}b}" for value, width in parts)
    codes = (int(bits[i:i + 6], 2) for i in range(0, len(bits), 6))
    return sentence("AIVDM,1,1,,A," + "".join(chr(c + (48 if c < 40 else 56)) for c in codes) + ",0", "!")


def nmea(minute: datetime, port: int) -> bytes:
    lines = []
    for s in range(60):
        t = minute + timedelta(seconds=s)
        u = t + timedelta(seconds=CLOCK_BEHIND_S)
        hhmmss = f"{u:%H%M%S}.00"
        if port == 5:
            lines += [sentence(f"GPRMC,{hhmmss},A,2500.000,N,12130.000,E,{SOG:.1f},{HDG:.1f},{u:%d%m%y},,,A"),
                      sentence(f"GPGGA,{hhmmss},2500.000,N,12130.000,E,1,08,1.0,10.0,M,,M,,"),
                      sentence(f"GPZDA,{hhmmss},{u:%d},{u:%m},{u:%Y},00,00")]
        elif port == 6:
            lines.append(sentence(f"GNHDT,{HDG:.1f},T"))
        elif port == 7 and s == 30:
            lines.append(sentence(f"BNALR,{hhmmss},001,A,V,Synthetic alarm"))
        elif port == 8 and s % 10 == 3:
            lines.append(sentence(AIS, "!"))
        elif port == 8 and s % 30 == 5:
            lines.append(station(t + timedelta(seconds=SHORE_BEHIND_S)))
        out = [f'"{t:%Y-%m-%d-%H-%M-%S} {x}"' for x in lines]
        lines = []
        yield from out
    if port == 5:
        yield bytes(range(14, 40)).decode("latin1")          # binary data inside the file: skipped


def settings() -> bytes:
    out = ["[sys]", "first=1", f"shipname={VESSEL}", "imoid=0000000", f"password={PASSWORD}", "softver=SYN 1.0", ""]
    for n, (comid, ids, use) in enumerate(((5, "GGA,RMC,ZDA", 1), (6, "HDG,HDT", 1), (7, "ALR", 1), (8, "VDM,VDO", 0)), 1):
        out += [f"[com{n}]", f"comid={comid}", "comset=4800,n,8,1", f"id={ids}", "a_time=30", f"bln_use={use}", ""]
    for m in range(1, 13):
        ch = MIC_CHANNEL.get(m, 0)
        out += [f"[mic{m}]", f"blnuse={int(ch > 0)}", f"testif={int(0 < ch < 4)}", f"ch={ch}", f"position={POSITIONS.get(m, 'none')}", ""]
    out += ["[keyname]", "key1=abc", "[setting]", f"user={VESSEL}", f"pass={PASSWORD}"]
    return "\r\n".join(out).encode("ascii")


def make_export(out: Path) -> dict:
    """Write out/fixture_itu/Export. Returns the folder and the truth used by the checks."""
    root = out / "fixture_itu" / "Export"
    if root.exists():
        shutil.rmtree(root)
    root.mkdir(parents=True)
    (root / "sys.ini").write_bytes(settings())
    (root / "EVENTS.txt").write_text("synthetic event list\r\n", encoding="ascii")
    files: dict[str, dict] = {}
    streams = {ch: frames_for(ch, sum(blocks_of(ch, m) for m in range(MINUTES) if m != PATTERN_MINUTE)) for ch in CHANNELS}
    used = {ch: 0 for ch in CHANNELS}
    for m in range(MINUTES):
        t = T0 + timedelta(minutes=m)
        folder = root / f"{t:%Y-%m-%d-%H-%M}"
        folder.mkdir()
        for ch in CHANNELS:
            path = folder / f"{ch}.itu"
            if m == PATTERN_MINUTE:
                path.write_bytes(pattern(258048, 0x90 + 7 * ch))
                files[str(path)] = {"channel": ch, "minute": m, "audio": False}
                continue
            n = blocks_of(ch, m)
            frames = streams[ch][used[ch] * FRAME_BYTES:(used[ch] + n) * FRAME_BYTES]
            odd = ODD_BLOCKS[2] if (ch, m) == ODD_BLOCKS[:2] else None
            path.write_bytes(wave(frames, odd))
            files[str(path)] = {"channel": ch, "minute": m, "audio": True, "blocks": n, "first_frame": used[ch], "odd": len(odd or ())}
            used[ch] += n
            if (ch, m) == PCM_COPY:
                (folder / f"{ch}.wav").write_bytes(b"RIFF" + bytes(44) + bytes(64))
        for port in (5, 6, 7, 8):
            text = "\r\n".join(nmea(t, port)) + "\r\n"
            (folder / f"m{port:02d}.txt").write_bytes(text.encode("latin1"))
    return {"folder": str(root), "files": files, "streams": streams, "encoded": ENCODER.is_file() and bool(shutil.which("node")),
            "t0": int(T0.timestamp() * 1000)}


if __name__ == "__main__":
    import sys
    made = make_export(Path(sys.argv[1] if len(sys.argv) > 1 else "output"))
    print(json.dumps({k: v for k, v in made.items() if k != "streams"}, indent=1))
