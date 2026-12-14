"""The MPEG audio Layer III decoder (src/mp3.js, a mono port of minimp3) on streams made by FFmpeg's libmp3lame.

Each stream is decoded by mp3.js and by FFmpeg on the same frames and compared sample by sample. Against FFmpeg's float
decoder (mp3float) the float outputs differ by well under half a 16-bit step, so the 16-bit outputs differ by at most
one step, and only at rounding ties. The signal mixes speech-like bursts, silence, noise with clicks and a sweep, so the
bit reservoir runs full (main_data_begin 255, or 511 for MPEG-1) and libmp3lame writes start, short and stop blocks.
libmp3lame writes neither CRCs nor mixed blocks, so streams are also repacked here: the same granules in CRC-protected
frames of a higher bit rate, and with every short granule turned into a mixed one.
"""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")

SPEECH = ("if(lt(t,3),0.4*pow(sin(2*PI*3*t),2)*(sin(2*PI*(300+200*sin(2*PI*0.5*t))*t)+0.5*sin(2*PI*1700*t)"
          "+0.6*(random(0)-0.5)),if(lt(t,4.5),0,if(lt(t,7),0.5*(random(1)-0.5)+if(lt(mod(t,0.25),0.003),0.9,0),"
          "if(lt(t,8),0,0.3*sin(2*PI*(200+1500*(t-8))*(t-8))+0.2*(random(2)-0.5)*gt(sin(2*PI*2*t),0.7)))))")
STREAMS = {                      # name: sampling rate, bit rate
    "lsf16": (16000, "24k"),     # the observed VDR stream: header ff f3 38 c4, 108-byte frames of 576 samples
    "lsf16_32": (16000, "32k"),
    "lsf22": (22050, "32k"),
    "lsf24": (24000, "32k"),
    "mpeg1_32": (32000, "32k"),
    "mpeg25_8": (8000, "8k"),
}

RUN = """
const fs=require('fs');
const M=require(SRC+'/mp3.js');
const read=(p)=>new Uint8Array(fs.readFileSync(p));
const pcm16=(p)=>{ const b=fs.readFileSync(p); return new Int16Array(b.buffer,b.byteOffset,b.length/2); };
const f32=(p)=>{ const b=fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length)); };
const compare=(a,b)=>{ let max=0,n=0; for(let i=0;i<Math.max(a.length,b.length);i++){ const d=Math.abs(a[i]-b[i]); if(d) n++; if(!(d<=max)) max=d; } return {max,n,len:[a.length,b.length]}; };
const err=(f)=>{ try { f(); return null; } catch(e) { return e.i18nKey||String(e); } };
"""


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};" for k, v in values.items())
    out = subprocess.run([NODE, "-e", prelude + RUN + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout.strip().splitlines()[-1])


def lame(path: Path, rate: int, bitrate: str, channels: int = 1, seconds: float = 10.0) -> Path:
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"aevalsrc='{SPEECH}':s={rate}:d={seconds}",
                    "-ac", str(channels), "-c:a", "libmp3lame", "-b:a", bitrate, "-write_xing", "0", "-id3v2_version", "0",
                    "-f", "mp3", str(path)], check=True)
    return path


def ffmpeg(src: Path, dst: Path, codec: str = "mp3float", fmt: str = "s16le", check_crc: bool = False) -> str:
    crc = ["-err_detect", "crccheck+explode"] if check_crc else []
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", *crc, "-c:a", codec, "-f", "mp3", "-i", str(src),
                    "-f", fmt, str(dst)], check=True)
    return dst.as_posix()


# --- Layer III side information, for checking what the streams contain and for repacking them (mono only) ---
BITRATES = {True: (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),
            False: (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)}
RATES = {3: (44100, 48000, 32000), 2: (22050, 24000, 16000), 0: (11025, 12000, 8000)}
MPEG1_SLEN1 = (0, 0, 0, 0, 3, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4)


def frame_size(h) -> int:
    mpeg1 = (h[1] >> 3) & 3 == 3
    rate = RATES[(h[1] >> 3) & 3][(h[2] >> 2) & 3]
    return (1152 if mpeg1 else 576) * 125 * BITRATES[mpeg1][h[2] >> 4] // rate + ((h[2] >> 1) & 1)


def bits(data: bytes) -> str:
    return "".join(f"{b:08b}" for b in data)


def parse(data: bytes) -> list[dict]:
    """Per frame: header, side-information bits, main_data_begin and per granule its fields and main-data bits."""
    frames, payload, o = [], bytearray(), 0
    while o < len(data):
        h = data[o:o + 4]
        mpeg1, start = (h[1] >> 3) & 3 == 3, o + 4 + (0 if h[1] & 1 else 2)
        side = bits(data[start:start + (17 if mpeg1 else 9)])
        frames.append({"header": h, "side": side, "mpeg1": mpeg1, "start": len(payload), "mdb": int(side[:9 if mpeg1 else 8], 2)})
        payload += data[start + len(side) // 8:o + frame_size(h)]
        o += frame_size(h)
    main = bits(payload)
    for f in frames:
        pos, p, f["granules"] = (f["start"] - f["mdb"]) * 8, 18 if f["mpeg1"] else 9, []
        for _ in range(2 if f["mpeg1"] else 1):
            part23, q = int(f["side"][p:p + 12], 2), p + 29 + (4 if f["mpeg1"] else 9)     # q: window_switching_flag
            switch = f["side"][q] == "1"
            f["granules"].append({"at": p, "sfc": int(f["side"][p + 29:q], 2), "block_type": int(f["side"][q + 1:q + 3], 2) if switch else 0,
                                  "mixed": switch and f["side"][q + 3] == "1", "mixed_bit": q + 3, "bits": main[pos:pos + part23]})
            pos += part23
            p = q + 23 + (3 if f["mpeg1"] else 2)
    return frames


def crc16(data: bytes) -> int:
    """The Layer III CRC: x^16 + x^15 + x^2 + 1 from 0xffff over header bytes 2-3 and the side information."""
    crc = 0xFFFF
    for byte in data:
        for i in range(7, -1, -1):
            crc = ((crc << 1) & 0xFFFF) ^ (0x8005 if ((crc >> 15) ^ (byte >> i)) & 1 else 0)
    return crc


def repack(data: bytes, bitrate_index: int, crc: bool = False, mixed: bool = False) -> tuple[bytes, int]:
    """The same granules in frames of another (higher) bit rate, CRC-protected if asked, laid out again with the bit
    reservoir. mixed turns each short granule into a mixed one by dropping the scale factors the mixed layout lacks:
    MPEG-1 keeps 8 of the 9 slen1 values of short bands 0-2 as long bands 0-7, MPEG-2 keeps 6 of the 9 values of its
    first partition as long bands 0-5. Returns the stream and the number of granules made mixed."""
    frames, made = parse(data), 0
    mpeg1 = frames[0]["mpeg1"]
    head = bytearray(frames[0]["header"])
    head[1] = (head[1] & 0xFE) | (0 if crc else 1)
    head[2] = (head[2] & 0x0D) | (bitrate_index << 4)                                    # no padding
    side_len, (mdb_bits, max_mdb) = (17 if mpeg1 else 9), ((9, 511) if mpeg1 else (8, 255))
    cap = frame_size(head) - 4 - (2 if crc else 0) - side_len
    main, placed, end = ["0"] * (len(frames) * cap * 8), [], 0
    for k, f in enumerate(frames):
        side, data_bits = list(f["side"]), ""
        for g in f["granules"]:
            b = g["bits"]
            if mixed and g["block_type"] == 2 and not g["mixed"]:
                if mpeg1:
                    n = MPEG1_SLEN1[g["sfc"]]
                    b = b[:8 * n] + b[9 * n:]
                else:
                    sfc = g["sfc"]
                    n = (sfc >> 4) // 5 if sfc < 400 else ((sfc - 400) >> 2) // 5 if sfc < 500 else (sfc - 500) // 3
                    b = b[:6 * n] + b[9 * n:]
                side[g["mixed_bit"]] = "1"
                side[g["at"]:g["at"] + 12] = f"{len(b):012b}"
                made += 1
            data_bits += b
        start = max(end, k * cap - max_mdb)
        end = start + (len(data_bits) + 7) // 8
        assert start <= k * cap and end <= (k + 1) * cap, "the new bit rate is too low for this stream"
        main[start * 8:start * 8 + len(data_bits)] = data_bits
        side[:mdb_bits] = f"{k * cap - start:0{mdb_bits}b}"
        placed.append(int("".join(side), 2).to_bytes(side_len, "big"))
    out, main = bytearray(), "".join(main)
    for k, side in enumerate(placed):
        out += head + (crc16(bytes(head[2:4]) + side).to_bytes(2, "big") if crc else b"") + side
        out += int(main[k * cap * 8:(k + 1) * cap * 8], 2).to_bytes(cap, "big")
    return bytes(out), made


@pytest.fixture(scope="module")
def streams(tmp_path_factory):
    folder = tmp_path_factory.mktemp("mp3")
    return {name: lame(folder / f"{name}.mp3", rate, bitrate) for name, (rate, bitrate) in STREAMS.items()}


@pytest.mark.parametrize("name", STREAMS)
def test_decoder_matches_ffmpeg(streams, name, tmp_path):
    path = streams[name]
    frames = parse(path.read_bytes())
    types = {g["block_type"] for f in frames for g in f["granules"]}
    mpeg1 = frames[0]["mpeg1"]
    # what the comparison covers: the full reservoir and every block type but mixed
    assert types == {0, 1, 2, 3} and max(f["mdb"] for f in frames) >= (500 if mpeg1 else 255)
    r = node("""const b=read(P),s=M.scan(b,'s'),r=M.decode(b,'s'),x=M.decodeFloat(b,'s'),y=f32(FLOAT);
let fmax=0; for(let i=0;i<y.length;i++) fmax=Math.max(fmax,Math.abs(x[i]-y[i])*32768);
console.log(JSON.stringify({scan:{rate:s.rate,frames:s.frames,spf:s.samplesPerFrame,samples:s.samples,trailing:s.trailing},
  len:r.pcm.length,frames:r.frames,missing:r.missing,primed:r.primed,s16:compare(r.pcm,pcm16(S16)),fixed:compare(r.pcm,pcm16(FIXED)),fmax,
  floatLen:[x.length,y.length]}));""", SRC=SRC, P=path.as_posix(), S16=ffmpeg(path, tmp_path / "f.pcm"),
             FLOAT=ffmpeg(path, tmp_path / "f.f32", fmt="f32le"), FIXED=ffmpeg(path, tmp_path / "x.pcm", codec="mp3"))
    rate, n = STREAMS[name][0], len(frames)
    spf = 1152 if mpeg1 else 576
    assert r["scan"] == {"rate": rate, "frames": n, "spf": spf, "samples": n * spf, "trailing": 0}
    # FFmpeg puts frame n at samples [n * spf, (n + 1) * spf) too: no delay is trimmed from raw frames
    assert r["len"] == r["s16"]["len"][1] == n * spf and r["floatLen"] == [n * spf, n * spf]
    assert r["missing"] == 0 and r["primed"] is False and r["frames"] == n
    # float outputs differ by less than half a step, so 16-bit ones by one step at most, at rounding ties (~0.5 %)
    assert r["fmax"] < 0.5 and r["s16"]["max"] <= 1 and r["s16"]["n"] < 0.01 * r["len"], r
    # FFmpeg's fixed-point decoder rounds differently in its synthesis: one step on about a fifth of the samples
    assert r["fixed"]["max"] <= 1 and r["fixed"]["n"] < 0.3 * r["len"], r


@pytest.mark.parametrize("name,bitrate_index", [("lsf16", 4), ("lsf22", 5), ("mpeg1_32", 3)])
def test_crc_frames_and_mixed_blocks(streams, name, bitrate_index, tmp_path):
    data = streams[name].read_bytes()
    with_crc, _ = repack(data, bitrate_index, crc=True)
    mixed, made = repack(data, bitrate_index, crc=True, mixed=True)
    (tmp_path / "crc.mp3").write_bytes(with_crc)
    (tmp_path / "mixed.mp3").write_bytes(mixed)
    assert made > 10 and parse(mixed)[0]["header"][1] & 1 == 0
    r = node("""const o=M.decode(read(ORIG),'o').pcm,c=M.decode(read(CRC),'c').pcm,m=M.decode(read(MIXED),'m').pcm;
console.log(JSON.stringify({crcHeader:M.header(read(CRC),0),same:compare(c,o),crc:compare(c,pcm16(CRC_FF)),mixed:compare(m,pcm16(MIXED_FF)),
  mixedVsOriginal:compare(m,o)}));""", SRC=SRC, ORIG=streams[name].as_posix(), CRC=(tmp_path / "crc.mp3").as_posix(),
             MIXED=(tmp_path / "mixed.mp3").as_posix(),
             # FFmpeg checks every CRC here and stops at a wrong one
             CRC_FF=ffmpeg(tmp_path / "crc.mp3", tmp_path / "crc.pcm", check_crc=True),
             MIXED_FF=ffmpeg(tmp_path / "mixed.mp3", tmp_path / "mixed.pcm", check_crc=True))
    assert r["crcHeader"]["crc"] is True and r["crcHeader"]["mono"] is True
    assert r["same"]["max"] == 0 and r["same"]["len"][0] == r["same"]["len"][1]
    assert r["crc"]["max"] <= 1 and r["crc"]["len"][0] == r["crc"]["len"][1]
    # mixed blocks decode to other audio, the same in both decoders
    assert r["mixed"]["max"] <= 1 and r["mixed"]["len"][0] == r["mixed"]["len"][1] and r["mixedVsOriginal"]["max"] > 100


@pytest.mark.parametrize("name", STREAMS)
def test_primed_decode_reproduces_the_continuous_decode(streams, name):
    # Cut before every frame k: frames [k, k + 4) decoded after P earlier frames against the continuous decode.
    r = node("""const b=read(P),s=M.scan(b,'s'),all=M.decode(b,'s').pcm,N=s.samplesPerFrame,n=s.frames,offs=s.offsets.concat([b.length]);
const bound=M.primeFrames(M.header(b,0)),bad={};
for(const P of [0,bound-1,bound]){ let cnt=0;
  for(let k=1;k+4<=n;k++){ const q=Math.min(P,k),r=M.decode(b.subarray(offs[k],offs[k+4]),'c',q?b.subarray(offs[k-q],offs[k]):null);
    if(r.primed!==q>0) cnt+=1000; if(compare(r.pcm,all.subarray(k*N,(k+4)*N)).max) cnt++; }
  bad[P]=cnt; }
const tails=[1,37,n>>1,n-9].map(k=>{ const q=Math.min(bound,k),r=M.decode(b.subarray(offs[k]),'t',b.subarray(offs[k-q],offs[k]));
  return compare(r.pcm,all.subarray(k*N)).max+r.missing; });
console.log(JSON.stringify({bound,bad,tails,PRIME_FRAMES:M.PRIME_FRAMES}));""", SRC=SRC, P=streams[name].as_posix())
    bound, bad = r["bound"], r["bad"]
    # primeFrames frames are enough at every cut, and one fewer is not: these streams use the whole reservoir
    assert bad[str(bound)] == 0 and bad[str(bound - 1)] > 0 and bad["0"] > bad[str(bound - 1)], r
    assert r["tails"] == [0, 0, 0, 0]
    assert r["PRIME_FRAMES"] == 5
    if name == "lsf16":
        assert bound == 5


def test_a_cold_start_inside_the_stream_decodes_like_ffmpeg(streams, tmp_path):
    data = streams["lsf16"].read_bytes()
    frames = parse(data)
    k = next(i for i, f in enumerate(frames) if i > 50 and f["mdb"] > 200)
    (tmp_path / "cut.mp3").write_bytes(data[k * 108:])
    r = node("""const x=M.decode(read(CUT),'c');console.log(JSON.stringify({missing:x.missing,ff:compare(x.pcm,pcm16(FF))}));""",
             SRC=SRC, CUT=(tmp_path / "cut.mp3").as_posix(), FF=ffmpeg(tmp_path / "cut.mp3", tmp_path / "cut.pcm"))
    # the granules whose main data lies before the cut are silence in both decoders, then the decoders agree
    assert r["missing"] >= 1 and r["ff"]["max"] <= 1 and r["ff"]["len"][0] == r["ff"]["len"][1], r


def test_refuses_what_is_not_back_to_back_mono_layer_iii_frames(streams, tmp_path):
    good = streams["lsf16"].read_bytes()
    stereo = lame(tmp_path / "stereo.mp3", 16000, "24k", channels=2).read_bytes()
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:r=16000:d=1",
                    "-c:a", "mp2", "-b:a", "32k", "-f", "mp2", str(tmp_path / "l2.mp2")], check=True)
    free = bytearray(good)
    free[2] &= 0x0F
    cases = {
        "garbage": bytes(range(256)) * 8, "zeros": bytes(1000), "empty": b"", "stereo": stereo,
        "stereoFrame": good[:108 * 20] + stereo[:108] + good[108 * 20:], "cut": good[:-10], "tail": good + b"\xff\xf3\x38",
        "late": b"\0" + good, "layer2": (tmp_path / "l2.mp2").read_bytes(), "free": bytes(free),
        "rates": good[:108 * 10] + streams["lsf22"].read_bytes(),
    }
    for name, data in cases.items():
        (tmp_path / f"{name}.bin").write_bytes(data)
    r = node("""const out={};
for(const n of NAMES){ const b=read(DIR+'/'+n+'.bin'),h=M.header(b,0); out[n]=[err(()=>M.scan(b,n)),err(()=>M.decode(b,n)),h&&h.mono]; }
const g=read(GOOD).subarray(0,1080),other=read(OTHER),o=M.scan(other,'o').offsets;
out.primeOtherRate=M.decode(g,'g',other.subarray(0,o[5])).primed;
out.primeGarbage=err(()=>M.decode(g,'g',read(DIR+'/garbage.bin')));
out.observed=M.header(Uint8Array.of(0xff,0xf3,0x38,0xc4),0);
console.log(JSON.stringify(out));""", SRC=SRC, NAMES=list(cases), DIR=tmp_path.as_posix(), GOOD=streams["lsf16"].as_posix(),
             OTHER=streams["lsf24"].as_posix())
    fmt, ch = "core.mp3.format", "core.mp3.channels"
    expected = {"garbage": fmt, "zeros": fmt, "empty": fmt, "stereo": ch, "stereoFrame": ch, "cut": fmt, "tail": fmt,
                "late": fmt, "layer2": fmt, "free": fmt, "rates": fmt}
    assert {n: r[n][:2] for n in cases} == {n: [e, e] for n, e in expected.items()}
    assert r["stereo"][2] is False and r["free"][2] is None
    assert r["primeOtherRate"] is False and r["primeGarbage"] == fmt
    assert r["observed"] == {"version": 2, "rate": 16000, "bitrate": 24000, "samples": 576, "size": 108, "mono": True, "crc": False}


def test_an_hour_decodes_in_a_few_seconds(streams):
    r = node("""const one=read(P),frames=3600*16000/576,b=new Uint8Array(frames*108);
for(let o=0;o<b.length;o+=one.length) b.set(one.subarray(0,Math.min(one.length,b.length-o)),o);
const t=process.hrtime.bigint(),x=M.decode(b,'h'),s=Number(process.hrtime.bigint()-t)/1e9;
console.log(JSON.stringify({seconds:s,samples:x.pcm.length,missing:x.missing}));""", SRC=SRC, P=streams["lsf16"].as_posix())
    assert r["samples"] == 3600 * 16000 and r["missing"] == 0
    assert r["seconds"] < 10, r                                       # about 2 s on a desktop
