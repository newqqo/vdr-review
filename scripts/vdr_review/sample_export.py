"""A small synthetic VDR export that anyone can download to try the tool without a recording of their own.

Everything is generated: the voices are formant-synthesised babble with no words, and the ship, the three AIS
targets, the radar and ECDIS pictures, the alarm and every time are made up. The date is in 2030, the MMSIs use
the unassigned country code 200, and the position is an arbitrary patch of open sea. The layout is the per-stream
export of an older FURUNO VDR (16-bit PCM, so no audio encoder is needed), the same layout furuno_fixture.py writes
for the tests. Every run writes the same bytes, so a release can never change a published sample by accident.

    python scripts/vdr_review/sample_export.py --zip output/vdr-review-sample.zip
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import struct
import sys
import zipfile
import zlib
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import furuno_fixture as FX  # noqa: E402

ZIP_NAME = "vdr-review-sample.zip"
ZIP_ROOT = "vdr-review-sample"
FOLDER = "SYNTHETIC_SAMPLE_FURUNO"       # the folder to choose in the tool
RATE, BLOCK_S, BLOCKS = FX.SPLIT_RATE, 15, 8
T0 = 1_893_484_800                       # 2030-01-01 08:00:00 UTC
FIRST_ID, TRACK = 1, 1
ZIP_TIME = (2030, 1, 1, 0, 0, 0)
START = (20.5, 135.5)                    # own ship at T0: open ocean, hundreds of miles from any port
NM_DEG = 1 / 60                          # one nautical mile in degrees of latitude

# Audio inputs: (configure id, Input Type, active, Data Name, positions)
AUDIO = ((1, "V1", True, "Synthetic VHF 1", ("", "")),
         (2, "M1/M2", True, "Synthetic bridge microphones", ("Synthetic wheelhouse center", "Synthetic bridge wing")),
         (3, "M3/M4", False, "Synthetic spare microphones", ("", "")))
# Other inputs listed in the configuration: (category, id, Data Name, Equipment Category)
INPUTS = (("Serial", 1, "Synthetic GPS", "Serial"), ("Serial", 2, "Synthetic gyro", "Serial"),
          ("Serial", 3, "Synthetic AIS", "Serial"), ("Serial", 4, "Synthetic echo sounder", "Serial"),
          ("Serial", 5, "Synthetic anemometer", "Serial"), ("Sensor", 5, "Synthetic steering", "Sensor(LAN)"),
          ("Sensor", 6, "Synthetic engine telegraph", "Sensor(LAN)"), ("Sensor", 7, "Synthetic alert management", "Sensor(LAN)"),
          ("ImageRecordSetting", 1, "SYNTHETIC RADAR", ""), ("ImageRecordSetting", 2, "SYNTHETIC ECDIS", ""))
# Speech: (channel member, start s, length s, voice pitch Hz)
SPEECH = {
    "audio0": ((10.0, 3.6, 125), (14.5, 2.4, 170), (24.0, 3.0, 125), (50.0, 3.2, 105), (54.0, 2.0, 125), (88.0, 3.4, 170)),
    "audio1": ((2.0, 2.2, 115), (6.5, 1.4, 190), (18.5, 2.8, 115), (31.0, 1.6, 190), (36.0, 2.4, 115), (39.5, 1.2, 140),
               (44.0, 2.0, 115), (46.8, 1.0, 140), (58.0, 3.0, 190), (70.0, 1.8, 115), (82.0, 2.5, 140), (97.0, 2.2, 115),
               (100.5, 1.2, 140), (110.0, 2.6, 190)),
}
# Own AIS type 5. The invented IMO field deliberately has no valid ship check digit.
OWN_MMSI, OWN_NAME, OWN_IMO = 200000100, "SYNTHETIC OWN SHIP", 9000000
# AIS targets: (MMSI, name, call sign, bearing deg and range nm from own ship at T0, course, speed kn, status, length, beam).
# All pass within 3 km, so the tool offers each of them as the other vessel.
TARGETS = ((200000101, "SYNTHETIC ALPHA", "SYN0101", 80, 1.6, 290, 10.0, 0, 120, 20),
           (200000102, "SYNTHETIC BRAVO", "SYN0102", 40, 1.2, 45, 6.0, 0, 90, 15),
           (200000103, "SYNTHETIC CHARLIE", "SYN0103", 330, 1.4, 200, 0.0, 1, 180, 30))

# Not vessels: a buoy and a base station (MMSI, bearing deg and range nm from own ship at T0), and one safety message.
BUOY = (992000201, "SYNTHETIC BUOY 1", 10, 0.9)
BASE_STATION = (2000202, 300, 1.8)
SAFETY_TEXT = "SYNTHETIC SAFETY MESSAGE"

# A 5x7 bitmap font for the labels on the generated screens.
GLYPHS = {
    "A": "01110 10001 10001 11111 10001 10001 10001", "B": "11110 10001 10001 11110 10001 10001 11110",
    "C": "01110 10001 10000 10000 10000 10001 01110", "D": "11110 10001 10001 10001 10001 10001 11110",
    "E": "11111 10000 10000 11110 10000 10000 11111", "F": "11111 10000 10000 11110 10000 10000 10000",
    "G": "01110 10001 10000 10111 10001 10001 01111", "H": "10001 10001 10001 11111 10001 10001 10001",
    "I": "01110 00100 00100 00100 00100 00100 01110", "J": "00111 00010 00010 00010 00010 10010 01100",
    "K": "10001 10010 10100 11000 10100 10010 10001", "L": "10000 10000 10000 10000 10000 10000 11111",
    "M": "10001 11011 10101 10101 10001 10001 10001", "N": "10001 10001 11001 10101 10011 10001 10001",
    "O": "01110 10001 10001 10001 10001 10001 01110", "P": "11110 10001 10001 11110 10000 10000 10000",
    "Q": "01110 10001 10001 10001 10101 10010 01101", "R": "11110 10001 10001 11110 10100 10010 10001",
    "S": "01111 10000 10000 01110 00001 00001 11110", "T": "11111 00100 00100 00100 00100 00100 00100",
    "U": "10001 10001 10001 10001 10001 10001 01110", "V": "10001 10001 10001 10001 10001 01010 00100",
    "W": "10001 10001 10001 10101 10101 10101 01010", "X": "10001 10001 01010 00100 01010 10001 10001",
    "Y": "10001 10001 01010 00100 00100 00100 00100", "Z": "11111 00001 00010 00100 01000 10000 11111",
    "0": "01110 10001 10011 10101 11001 10001 01110", "1": "00100 01100 00100 00100 00100 00100 01110",
    "2": "01110 10001 00001 00010 00100 01000 11111", "3": "11111 00010 00100 00010 00001 10001 01110",
    "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110",
    "6": "00110 01000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 01000 01000 01000",
    "8": "01110 10001 10001 01110 10001 10001 01110", "9": "01110 10001 10001 01111 00001 00010 01100",
    ":": "00000 01100 01100 00000 01100 01100 00000", ".": "00000 00000 00000 00000 00000 01100 01100",
    "-": "00000 00000 00000 11111 00000 00000 00000", "/": "00001 00010 00010 00100 01000 01000 10000",
    " ": "00000 00000 00000 00000 00000 00000 00000",
}


# --- The scenario -------------------------------------------------------------------------------------------------

def own_state(s: float) -> dict:
    """Own ship s seconds after T0: 045 at 12 kn on autopilot; hand steering from 38 s, starboard 15 from 40 s,
    turning at 35 deg/min to 080; full ahead to half ahead at 45 s (answered at 46.5 s), slowing to 9 kn by 105 s."""
    if s < 40:
        heading, rudder, rot = 45.0, 0.0, 0.0
    elif s < 100:
        heading, rudder, rot = 45.0 + (s - 40) * 35 / 60, (15.0 if s < 95 else -5.0), 35.0
    else:
        heading, rudder, rot = 80.0, 0.0, 0.0
    speed = 12.0 if s < 45 else max(9.0, 12.0 - (s - 45) * 3 / 60)
    rpm = 95.0 if s < 45 else max(70.0, 95.0 - (s - 45) * 5)
    lat, lon = _own_position(s)
    return {"lat": lat, "lon": lon, "heading": heading, "cog": heading, "sog": speed, "rudder": rudder, "rot": rot,
            "rpm": rpm, "mode": "S" if s < 38 else "M", "telegraph": "04" if s < 46.5 else "03", "depth": 4850.0 - 0.4 * s}


_TRACK: list[tuple[float, float]] = []


def _own_position(s: float) -> tuple[float, float]:
    """Dead reckoning in 0.1 s steps from START; looked up, not recomputed."""
    if not _TRACK:
        lat, lon = START
        for k in range(int((BLOCKS * BLOCK_S + 30) * 10) + 1):
            _TRACK.append((lat, lon))
            t = k / 10
            heading = 45.0 if t < 40 else 45.0 + (t - 40) * 35 / 60 if t < 100 else 80.0
            speed = 12.0 if t < 45 else max(9.0, 12.0 - (t - 45) * 3 / 60)
            lat, lon = _move(lat, lon, heading, speed * 0.1 / 3600)
    k = max(0, min(len(_TRACK) - 1, int(round(s * 10))))
    return _TRACK[k]


def _move(lat: float, lon: float, course: float, nm: float) -> tuple[float, float]:
    rad = math.radians(course)
    return lat + nm * NM_DEG * math.cos(rad), lon + nm * NM_DEG * math.sin(rad) / math.cos(math.radians(lat))


def target_state(target: tuple, s: float) -> tuple[float, float]:
    _, _, _, bearing, rng, course, speed, *_ = target
    lat, lon = _move(*START, bearing, rng)
    return _move(lat, lon, course, speed * s / 3600)


# --- NMEA and AIS ---------------------------------------------------------------------------------------------------

def _ddmm(value: float, lat: bool) -> str:
    deg = int(abs(value))
    return (f"{deg:02d}" if lat else f"{deg:03d}") + f"{(abs(value) - deg) * 60:07.4f}"


def _bits(value: int, width: int) -> str:
    return format(value & ((1 << width) - 1), f"0{width}b")


def _text(value: str, chars: int) -> str:
    out = ""
    for ch in value.upper().ljust(chars, "@")[:chars]:
        code = ord(ch)
        out += _bits(code - 64 if code >= 64 else code, 6)
    return out


def _armor(bits: str) -> tuple[str, int]:
    fill = -len(bits) % 6
    bits += "0" * fill
    return "".join(chr(v + 48 if v < 40 else v + 56) for v in (int(bits[i:i + 6], 2) for i in range(0, len(bits), 6))), fill


def ais_position(target: tuple, s: float) -> str:
    """Message type 1 (or 3 at anchor), as one !AIVDM sentence."""
    mmsi, status, course, speed = target[0], target[7], target[5], target[6]
    lat, lon = target_state(target, s)
    second = int(T0 + s) % 60
    bits = (_bits(3 if status == 1 else 1, 6) + _bits(0, 2) + _bits(mmsi, 30) + _bits(status, 4) + _bits(0, 8)
            + _bits(round(speed * 10), 10) + _bits(1, 1) + _bits(round(lon * 600000), 28) + _bits(round(lat * 600000), 27)
            + _bits(round(course * 10), 12) + _bits(round(course) % 360, 9) + _bits(second, 6) + _bits(0, 2) + _bits(0, 3)
            + _bits(0, 1) + _bits(0, 19))
    payload, fill = _armor(bits)
    return FX.nmea(f"!AIVDM,1,1,,A,{payload},{fill}")


def ais_static(target: tuple | None, seq: int) -> list[str]:
    """Message type 5 in two sentences, !AIVDO for own ship and !AIVDM for traffic."""
    if target is None:
        kind, mmsi, name, call, length, beam, imo = "VDO", OWN_MMSI, OWN_NAME, "SYN0100", 0, 0, OWN_IMO
    else:
        kind, mmsi, name, call, length, beam, imo = "VDM", target[0], target[1], target[2], target[8], target[9], 0
    bits = (_bits(5, 6) + _bits(0, 2) + _bits(mmsi, 30) + _bits(0, 2) + _bits(imo, 30) + _text(call, 7) + _text(name, 20)
            + _bits(70, 8) + _bits(length * 2 // 3, 9) + _bits(length - length * 2 // 3, 9) + _bits(beam // 2, 6)
            + _bits(beam - beam // 2, 6) + _bits(1, 4) + _bits(1, 4) + _bits(2, 5) + _bits(12, 5) + _bits(0, 6)
            + _bits(85, 8) + _text("SYNTHETIC PORT", 20) + _bits(0, 1) + _bits(0, 1))
    payload, fill = _armor(bits)
    return [FX.nmea(f"!AI{kind},2,1,{seq},A,{payload[:60]},0"), FX.nmea(f"!AI{kind},2,2,{seq},A,{payload[60:]},{fill}")]


def ais_buoy() -> str:
    """Message type 21: a floating special mark on its position."""
    mmsi, name, bearing, rng = BUOY
    lat, lon = _move(*START, bearing, rng)
    bits = (_bits(21, 6) + _bits(0, 2) + _bits(mmsi, 30) + _bits(30, 5) + _text(name, 20) + _bits(1, 1) + _bits(round(lon * 600000), 28)
            + _bits(round(lat * 600000), 27) + _bits(0, 30) + _bits(1, 4) + _bits(4, 6) + _bits(0, 13))
    payload, fill = _armor(bits)
    return FX.nmea(f"!AIVDM,1,1,,A,{payload},{fill}")


def ais_base(s: float) -> str:
    """Message type 4: a base station's position and UTC."""
    mmsi, bearing, rng = BASE_STATION
    lat, lon = _move(*START, bearing, rng)
    d = datetime.fromtimestamp(T0 + s, timezone.utc)
    bits = (_bits(4, 6) + _bits(0, 2) + _bits(mmsi, 30) + _bits(d.year, 14) + _bits(d.month, 4) + _bits(d.day, 5) + _bits(d.hour, 5)
            + _bits(d.minute, 6) + _bits(d.second, 6) + _bits(1, 1) + _bits(round(lon * 600000), 28) + _bits(round(lat * 600000), 27)
            + _bits(7, 4) + _bits(0, 30))
    payload, fill = _armor(bits)
    return FX.nmea(f"!AIVDM,1,1,,A,{payload},{fill}")


def ais_safety() -> str:
    """Message type 14: a safety message to all, from the base station."""
    payload, fill = _armor(_bits(14, 6) + _bits(0, 2) + _bits(BASE_STATION[0], 30) + _bits(0, 2) + _text(SAFETY_TEXT, len(SAFETY_TEXT)))
    return FX.nmea(f"!AIVDM,1,1,,A,{payload},{fill}")


def serial(block: int, first_line: int) -> tuple[bytes, int]:
    """The serial member of one block: each line carries its UTC receive time, as in the real exports. Serial
    inputs are written as tags 0x40 + n, LAN sensors as their own number."""
    block_ms = (T0 + block * BLOCK_S) * 1000
    rows: list[tuple[int, str, int, str]] = []

    def add(ms: int, tag: str, port: int, text: str) -> None:
        if block_ms <= ms < block_ms + BLOCK_S * 1000:
            rows.append((ms, tag, port, text))

    for sec in range(block * BLOCK_S, (block + 1) * BLOCK_S):
        ms, st = (T0 + sec) * 1000, own_state(sec)
        d = datetime.fromtimestamp(T0 + sec, timezone.utc)
        add(ms + 120, "c", 1, FX.nmea(f"$GPRMC,{d:%H%M%S}.00,A,{_ddmm(st['lat'], True)},N,{_ddmm(st['lon'], False)},E,"
                                     f"{st['sog']:.1f},{st['cog']:.1f},{d:%d%m%y},,,A"))
        add(ms + 140, "c", 1, FX.nmea(f"$GPZDA,{d:%H%M%S}.00,{d:%d},{d:%m},{d:%Y},00,00"))
        add(ms + 160, "c", 2, FX.nmea(f"$HEHDT,{st['heading']:.1f},T"))
        add(ms + 170, "c", 2, FX.nmea(f"$HEROT,{st['rot']:.1f},A"))
        add(ms + 200, "d", 5, FX.nmea(f"$AGRSA,{st['rudder']:.1f},A,,V"))
        add(ms + 210, "d", 5, FX.nmea(f"$AGHTD,V,{abs(st['rudder']):.1f},{'R' if st['rudder'] >= 0 else 'L'},{st['mode']},N,35.0,10.0,,,"
                                     f"45.0,,,T,A,A,,{st['heading']:.1f}"))
        add(ms + 220, "d", 6, FX.nmea(f"$ERRPM,S,1,{st['rpm']:.1f},100.0,A"))
        if sec % 5 == 0:
            add(ms + 230, "d", 6, FX.nmea(f"$RCETL,,A,{st['telegraph']},30,B,1"))
            add(ms + 300, "c", 4, FX.nmea(f"$SDDPT,{st['depth']:.1f},0.5"))
            add(ms + 320, "c", 5, FX.nmea(f"$WIMWV,{(120 - st['heading']) % 360:05.1f},R,12.0,M,A"))
        for k, target in enumerate(TARGETS):
            every = 30 if target[7] == 1 else 6
            if (sec + 2 * k) % every == 0:
                add(ms + 400 + 50 * k, "c", 3, ais_position(target, sec))
            if sec in (3 + 4 * k, 63 + 4 * k):
                for n, line in enumerate(ais_static(target, k + 1)):
                    add(ms + 600 + 10 * n, "c", 3, line)
        if sec % 10 == 5:
            add(ms + 700, "c", 3, ais_base(sec))
    for n, line in enumerate(ais_static(None, 0)):
        add((T0 + 1) * 1000 + 600 + 10 * n, "c", 3, line)
    add((T0 + 4) * 1000 + 750, "c", 3, ais_buoy())
    add((T0 + 112) * 1000 + 750, "c", 3, ais_safety())
    # The engine telegraph order at 45 s and its answer-back 1.5 s later; a CPA alarm raised, acknowledged, cleared.
    add((T0 + 45) * 1000 + 50, "d", 6, FX.nmea("$RCETL,,O,03,30,B,1"))
    add((T0 + 46) * 1000 + 550, "d", 6, FX.nmea("$RCETL,,A,03,30,B,1"))
    for sec, state in ((34, "A,V"), (41, "A,A"), (56, "A,A"), (71, "A,A"), (86, "A,A"), (104, "V,A")):
        hms = datetime.fromtimestamp(T0 + sec, timezone.utc).strftime("%H%M%S")
        add((T0 + sec) * 1000 + 700, "d", 7, FX.nmea(f"$RAALR,{hms}.00,031,{state},SYNTHETIC CPA TCPA ALARM"))
    lines, n = [], first_line
    for ms, tag, port, text in sorted(rows):
        d = datetime.fromtimestamp(ms / 1000, timezone.utc)
        raw = port + 0x40 if tag == "c" else port
        lines.append(f"001/10/01/{d:%H/%M/%S}/{ms % 1000:03d}/{n:06d}:<{tag}9,{0x100000 + raw:x},1>:10:0:0:0"
                     f"|{d:%d/%m/%Y %H:%M:%S}.{ms % 1000:03d} {text}")
        n += 1
    return ("\n".join(lines) + "\n").encode("latin1"), n


def configure() -> bytes:
    def channel(cid: int, params: list[tuple[str, str]]) -> str:
        return (f'      <channel id="{cid}" validity="true">\n'
                + "".join(f'        <parameter id="{i + 1}" name="{n}" value="{v}"/>\n' for i, (n, v) in enumerate(params))
                + "      </channel>\n")

    def section(cat: str, body: str) -> str:
        return f'  <category id="{cat}">\n    <data>\n{body}    </data>\n  </category>\n'
    audio = "".join(channel(cid, [("Active", "true" if active else "false"), ("Brand", "SYNTHETIC"),
                                  ("Type No.(Equipment Name)", f"SYN-{cid}"), ("Data Name", name), ("Input Type", inputs),
                                  ("Sampling Data Bit", "16bit"), ("Sampling Frequency", f"{RATE}Hz"), ("Codec", "1"),
                                  ("MIC M1/M3/M5 Position", where[0]), ("MIC M2/M4/M6 Position", where[1]),
                                  ("Equipment Category", f"Synthetic {inputs}"), ("Note", "")])
                    for cid, inputs, active, name, where in AUDIO)
    other: dict[str, str] = {}
    for cat, cid, name, category in INPUTS:
        params = [("Active", "true"), ("Brand", "SYNTHETIC"), ("Type No.(Equipment Name)", f"SYN-{cat[:3].upper()}{cid}"),
                  ("Data Name", name), ("Equipment Category", category)] + ([("No", name)] if cat == "ImageRecordSetting" else [])
        other[cat] = other.get(cat, "") + channel(cid, params)
    vessel = channel(1, [("Vessel Name", OWN_NAME)])
    xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<config>\n' + section("Sensor", other["Sensor"])
           + section("ImageRecordSetting", other["ImageRecordSetting"]) + section("Audio", audio)
           + section("Serial", other["Serial"]) + section("Vessel", vessel) + "</config>\n")
    return xml.replace("\n", "\r\n").encode()


def alarmblock(block: int) -> bytes:
    """The VDR's own log: the daily microphone test passes in the first block; the other blocks have an empty file."""
    if block:
        return b""
    ms = (T0 + 5) * 1000
    d = datetime.fromtimestamp(ms / 1000, timezone.utc)
    return (f"026/10/01/{d:%H/%M/%S}/{ms % 1000:03d}/901:<1f4,1000d9,67>:10:0x8000:0x0:0x0"
            "|MIC|MIC M1 Threshold 10|Value 300|Result OK|\r\n").encode("latin1")


# --- Audio ----------------------------------------------------------------------------------------------------------

VOWELS = ((730, 1090, 2440), (270, 2290, 3010), (300, 870, 2240), (530, 1840, 2480), (570, 840, 2410), (440, 1020, 2240))


def _babble(rng: random.Random, seconds: float, pitch: float) -> list[float]:
    """Syllables of a pulse train through three formant resonators: speech-like rhythm and timbre, no words."""
    n, out, i, phase = int(seconds * RATE), [], 0, 0.0
    while i < n:
        length, gap = int(rng.uniform(0.12, 0.26) * RATE), int(rng.choice((0.03, 0.05, 0.05, 0.09, 0.16)) * RATE)
        formants = [(f * rng.uniform(0.93, 1.07), bw) for f, bw in zip(rng.choice(VOWELS), (90, 110, 160))]
        coeffs = []
        for f, bw in formants:
            r = math.exp(-math.pi * bw / RATE)
            coeffs.append((2 * r * math.cos(2 * math.pi * f / RATE), -r * r, (1 - r) * 3.0))
        state = [[0.0, 0.0] for _ in coeffs]
        f0 = pitch * (1.12 - 0.22 * i / n) * rng.uniform(0.95, 1.05)
        burst = int(rng.choice((0, 0.02, 0.03)) * RATE)
        for k in range(min(length, n - i)):
            env = min(1.0, k / (0.02 * RATE), (length - k) / (0.04 * RATE))
            phase += f0 / RATE
            x = 1.0 if phase >= 1.0 else 0.0
            phase -= int(phase)
            if k < burst:
                x += rng.uniform(-0.35, 0.35)
            y = 0.0
            for (a1, a2, g), s in zip(coeffs, state):
                v = g * x + a1 * s[0] + a2 * s[1]
                s[1], s[0] = s[0], v
                y += v
            out.append(y * env)
        out.extend([0.0] * min(gap, max(0, n - i - length)))
        i += length + gap
    peak = max(1e-9, max(abs(v) for v in out))
    return [v / peak for v in out[:n]]


def channel_audio(member: str) -> list[int]:
    """The whole recording of one channel, as 16-bit samples with the low 6 bits zero, as in the real files."""
    rng = random.Random(member)
    total = BLOCKS * BLOCK_S * RATE
    vhf = member == "audio0"
    pcm = [0.0] * total
    for k in range(total):            # bridge: engine hum and room noise; VHF: an almost silent closed squelch
        t = k / RATE
        pcm[k] = (rng.gauss(0, 0.0015) if vhf else
                  0.006 * math.sin(2 * math.pi * 49 * t) + 0.003 * math.sin(2 * math.pi * 98 * t) + rng.gauss(0, 0.003))
    for start, length, pitch in SPEECH[member]:
        voice, at = _babble(rng, length, pitch), int(start * RATE)
        if vhf:                       # band-limited, with carrier hiss and a squelch tail
            lo = hi = prev = 0.0
            for k, v in enumerate(voice):
                hi, prev = 0.86 * (hi + v - prev), v
                lo += 0.55 * (hi - lo)
                voice[k] = 0.5 * lo + rng.gauss(0, 0.02)
            voice += [rng.gauss(0, 0.08) * (1 - j / (0.2 * RATE)) for j in range(int(0.2 * RATE))]
        else:
            voice = [0.7 * v for v in voice]
        for k, v in enumerate(voice):
            if at + k < total:
                pcm[at + k] += v
    return [max(-32768, min(32767, int(v * 32767))) & ~63 for v in pcm]


# --- Screens --------------------------------------------------------------------------------------------------------

class Canvas:
    def __init__(self, width: int, height: int, rgb: tuple[int, int, int]):
        self.w, self.h, self.px = width, height, bytearray(bytes(rgb) * (width * height))

    def dot(self, x: int, y: int, rgb) -> None:
        if 0 <= x < self.w and 0 <= y < self.h:
            i = 3 * (y * self.w + x)
            self.px[i:i + 3] = bytes(rgb)

    def disc(self, cx: float, cy: float, r: float, rgb) -> None:
        for y in range(max(0, int(cy - r)), min(self.h, int(cy + r) + 1)):
            half = math.sqrt(max(0.0, r * r - (y - cy) ** 2))
            x0, x1 = max(0, int(cx - half)), min(self.w - 1, int(cx + half))
            if x1 >= x0:
                self.px[3 * (y * self.w + x0):3 * (y * self.w + x1 + 1)] = bytes(rgb) * (x1 - x0 + 1)

    def ring(self, cx: float, cy: float, r: float, rgb) -> None:
        for k in range(int(2 * math.pi * r) + 1):
            a = k / r
            self.dot(int(round(cx + r * math.cos(a))), int(round(cy + r * math.sin(a))), rgb)

    def line(self, x0: float, y0: float, x1: float, y1: float, rgb) -> None:
        steps = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
        for k in range(steps + 1):
            self.dot(int(round(x0 + (x1 - x0) * k / steps)), int(round(y0 + (y1 - y0) * k / steps)), rgb)

    def text(self, x: int, y: int, value: str, rgb, scale: int = 2) -> None:
        for n, ch in enumerate(value.upper()):
            for row, bits in enumerate(GLYPHS.get(ch, GLYPHS[" "]).split()):
                for col, bit in enumerate(bits):
                    if bit == "1":
                        for dy in range(scale):
                            for dx in range(scale):
                                self.dot(x + n * 6 * scale + col * scale + dx, y + row * scale + dy, rgb)

    def png(self) -> bytes:
        def chunk(kind: bytes, data: bytes) -> bytes:
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
        stride = 3 * self.w
        raw = b"".join(b"\0" + bytes(self.px[y * stride:(y + 1) * stride]) for y in range(self.h))
        return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", self.w, self.h, 8, 2, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def _offset_nm(lat: float, lon: float, lat0: float, lon0: float) -> tuple[float, float]:
    return (lon - lon0) * 60 * math.cos(math.radians(lat0)), (lat - lat0) * 60


def radar_picture(s: float) -> bytes:
    """North-up PPI, 3 nm range, own ship in the center."""
    c, size, radius, scale = Canvas(480, 480, (6, 10, 16)), 480, 224, 224 / 3
    cx = cy = size / 2
    rng = random.Random(f"radar{s}")
    c.disc(cx, cy, radius, (0, 26, 18))
    for nm in (1, 2, 3):
        c.ring(cx, cy, nm * scale, (0, 96, 60))
    own = own_state(s)
    a = math.radians(own["heading"])
    c.line(cx, cy, cx + radius * math.sin(a), cy - radius * math.cos(a), (170, 220, 170))
    for _ in range(260):                  # sea clutter near the ship
        r, b = abs(rng.gauss(0, 0.35)) * scale, rng.uniform(0, 2 * math.pi)
        c.dot(int(cx + r * math.sin(b)), int(cy - r * math.cos(b)), (40, 150, 70))
    for target in TARGETS:
        for back in (24, 18, 12, 6, 0):   # a short afterglow trail
            lat, lon = target_state(target, max(0.0, s - back))
            o = own_state(max(0.0, s - back))
            dx, dy = _offset_nm(lat, lon, o["lat"], o["lon"])
            if math.hypot(dx, dy) < 2.95:
                c.disc(cx + dx * scale, cy - dy * scale, 4 if back == 0 else 2, (240, 200, 60) if back == 0 else (90, 110, 40))
    c.disc(cx, cy, 3, (220, 240, 220))
    hms = datetime.fromtimestamp(T0 + s, timezone.utc).strftime("%H:%M:%S")
    c.text(8, 8, "SYNTHETIC RADAR", (240, 200, 60))
    c.text(8, 28, "NOT REAL DATA", (240, 120, 90))
    c.text(8, 452, "RANGE 3 NM", (150, 200, 150))
    c.text(300, 8, f"HDG {own['heading']:05.1f}", (150, 200, 150))
    c.text(300, 452, f"{hms} UTC", (150, 200, 150))
    return c.png()


def ecdis_picture(s: float) -> bytes:
    """A plain north-up chart view of the whole area with the own track and the AIS targets."""
    w, h = 560, 400
    c = Canvas(w, h, (196, 222, 240))
    lat0, lon0, span = START[0] + 0.0125, START[1] + 0.0063, 0.062   # center and degrees of longitude across
    sx = w / span
    sy = sx / math.cos(math.radians(lat0))

    def xy(lat: float, lon: float) -> tuple[float, float]:
        return w / 2 + (lon - lon0) * sx, h / 2 - (lat - lat0) * sy
    for k in range(-3, 4):                # graticule every 0.01 deg
        x, _ = xy(lat0, round(lon0, 2) + k * 0.01)
        c.line(x, 0, x, h - 1, (170, 200, 222))
        _, y = xy(round(lat0, 2) + k * 0.01, lon0)
        c.line(0, y, w - 1, y, (170, 200, 222))
    c.disc(*xy(START[0] + 0.018, START[1] - 0.009), 22, (226, 214, 160))       # a made-up chart feature
    prev = None
    for k in range(0, int(s * 10) + 1, 20):
        p = xy(*_own_position(k / 10))
        if prev:
            c.line(*prev, *p, (170, 40, 40))
        prev = p
    for target in TARGETS:
        lat, lon = target_state(target, s)
        x, y = xy(lat, lon)
        a = math.radians(target[5])
        c.disc(x, y, 4, (20, 20, 20))
        if target[6]:
            c.line(x, y, x + 24 * math.sin(a), y - 24 * math.cos(a), (20, 20, 20))
    own = own_state(s)
    x, y = xy(own["lat"], own["lon"])
    a = math.radians(own["heading"])
    c.disc(x, y, 5, (170, 40, 40))
    c.line(x, y, x + 30 * math.sin(a), y - 30 * math.cos(a), (170, 40, 40))
    hms = datetime.fromtimestamp(T0 + s, timezone.utc).strftime("%H:%M:%S")
    c.text(8, 8, "SYNTHETIC ECDIS - NOT FOR NAVIGATION", (60, 60, 60))
    c.text(8, 376, f"{hms} UTC", (60, 60, 60))
    return c.png()


# --- Writing --------------------------------------------------------------------------------------------------------

_FILES: dict[str, bytes] = {}


def files() -> dict[str, bytes]:
    """Every file of the export folder, by name (computed once per process)."""
    if _FILES:
        return dict(_FILES)
    audio = {member: channel_audio(member) for member in SPEECH}
    out, first_line, per = {}, 1, BLOCK_S * RATE
    ids = [FIRST_ID + b for b in range(BLOCKS)]
    for b, bid in enumerate(ids):
        name = lambda member: f"{member}.{TRACK}.{bid:09d}"
        block_ms = (T0 + b * BLOCK_S) * 1000
        for member, samples in audio.items():
            out[name(member)] = struct.pack(f"<{per}h", *samples[b * per:(b + 1) * per])
        out[name("configure")] = configure()
        out[name("serial")], first_line = serial(b, first_line)
        out[name("alarmblock")] = alarmblock(b)
        out[name("radar0")] = FX.split_radar(block_ms + 12_000, radar_picture(b * BLOCK_S + 12))
        out[name("radar1")] = FX.split_radar(block_ms + 9_000, ecdis_picture(b * BLOCK_S + 9))
    listed = sorted(out)
    out["Track.txt"] = "".join(f"{bid:09d},{TRACK},{T0 + b * BLOCK_S}\r\n" for b, bid in enumerate(ids)).encode()
    out["TrackInfo.txt"] = f"{TRACK},{T0},{T0 + BLOCKS * BLOCK_S}\r\n".encode()
    out["VdrCheckList.dat"] = b"".join(x.encode().ljust(48, b"\0") + hashlib.md5(FX.text_mode(out[x])).digest() for x in listed)
    out["VdrCheckFile.dat"] = b"".join(hashlib.md5(FX.text_mode(out[x])).digest() for x in FX.CHECKED[:3])
    _FILES.update(out)
    return dict(out)


README = """VDR Audio Review: synthetic sample
==================================

Everything here was generated by a program so that you can try the tool without a VDR export of your own:
the voices are synthetic babble with no words, and the ship, the three AIS targets (MMSIs with the unassigned
country code 200), the radar and ECDIS pictures, the alarm and the date (1 January 2030) are made up. The
position is an arbitrary patch of open sea. The folder has the layout of a per-stream export of an older
FURUNO VDR (16-bit PCM audio); it is not a recording from any real VDR.

To try it:
1. Extract this ZIP completely.
2. Open the tool in Chrome or Edge: https://newqqo.github.io/vdr-review/ or the offline HTML file.
3. Press "Choose VDR folder", choose the folder SYNTHETIC_SAMPLE_FURUNO, then press "Load recording".
   The browser calls this an upload, but the files never leave your computer.
4. Press the ship name at the top for the time range and the sample's fictional MMSI and IMO number.
5. Play, open "Radar / ECDIS screens", "Events" and "Data check", and type a few lines in the typing box.

The two minutes (08:00 to 08:02 UTC; the tool shows your computer's time zone) contain: a VHF channel and a
bridge microphone channel; the own ship on autopilot at 045 deg, 12 kn, switching to hand steering and turning
to starboard to 080 deg; the engine telegraph from full ahead to half ahead; a CPA/TCPA alarm raised,
acknowledged and cleared; three AIS targets, one at anchor; an AIS buoy, a base station and a safety message.


VDR 核聽工具：合成範例
======================

這裡的內容全部由程式產生，讓沒有 VDR 匯出檔的人也能試用：聲音是沒有字詞的合成語音，本船、三艘 AIS 目標
（MMSI 用未分配的國家代碼 200）、雷達與 ECDIS 畫面、警報與日期（2030 年 1 月 1 日）都是虛構的，位置是任意一片
開闊海域。資料夾的格式是 FURUNO 較舊機型的分檔匯出（16 位元 PCM 錄音），不是任何真實 VDR 的紀錄。

試用方式：
1. 完整解壓縮這個 ZIP。
2. 用 Chrome 或 Edge 開啟工具：https://newqqo.github.io/vdr-review/ 或離線版 HTML。
3. 按「選擇 VDR 資料夾」，選 SYNTHETIC_SAMPLE_FURUNO 資料夾，再按「開始載入」。瀏覽器顯示的「上傳」只是
   授權讀取，檔案不會離開電腦。
4. 按上方船名，查看載入時段與範例裡虛構的 MMSI 和 IMO 編號。
5. 播放，開啟「雷達／電子海圖（ECDIS）」、「事件」與「資料檢核」，並在打字框輸入幾句試試。

這兩分鐘（UTC 08:00～08:02，工具依電腦的時區顯示，臺灣是 16:00～16:02）包含：VHF 與駕駛台麥克風兩個聲道；
本船以自動舵 045 度、12 節航行，改手操舵並右轉到 080 度；俥鐘由全速前進改為半速前進；CPA/TCPA 警報發生、
認可、解除；三艘 AIS 目標，其中一艘錨泊；一個 AIS 浮標、一座岸台與一則安全訊息。
"""


def write_folder(root: Path) -> Path:
    """Write the export folder under root (for the browser check); returns the folder to choose."""
    folder = Path(root) / FOLDER
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in files().items():
        (folder / name).write_bytes(data)
    return folder


def write_zip(path: Path) -> dict:
    """Write the downloadable ZIP: README.txt and the export folder under one top folder, with fixed times and
    attributes so that every platform writes the same bytes. Reads it back before returning."""
    content = {f"{ZIP_ROOT}/README.txt": README.replace("\n", "\r\n").encode("utf-8-sig")}
    content.update({f"{ZIP_ROOT}/{FOLDER}/{name}": data for name, data in sorted(files().items())})
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in content.items():
            entry = zipfile.ZipInfo(name, date_time=ZIP_TIME)
            entry.compress_type, entry.external_attr, entry.create_system = zipfile.ZIP_DEFLATED, 0o644 << 16, 3
            zf.writestr(entry, data, compresslevel=9)
    with zipfile.ZipFile(path) as archive:
        if archive.namelist() != list(content) or archive.testzip() is not None:
            raise ValueError("sample ZIP does not read back")
        if any(archive.read(name) != data for name, data in content.items()):
            raise ValueError("sample ZIP content differs")
    data = path.read_bytes()
    return {"zip": str(path), "files": len(content), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--zip", type=Path, help="write the downloadable ZIP here")
    parser.add_argument("--folder", type=Path, help="write the export folder under this directory")
    args = parser.parse_args(argv)
    if not args.zip and not args.folder:
        parser.error("give --zip, --folder or both")
    result = {}
    if args.folder:
        result["folder"] = str(write_folder(args.folder))
    if args.zip:
        result.update(write_zip(args.zip))
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
