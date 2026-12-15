"""The G.722.1 decoder (src/g7221.js) on generated frames.

The decoder was written from the text of ITU-T Recommendation G.722.1 (05/2005) and its numeric tables, without the
reference code; tests/g7221_encoder.js is the test-only encoder written with it. Here generated signals go through
both: they must come back at the codec's delay of one frame, the same for both word orders. Lost frames repeat the
previous frame's coefficients once and are near silence after that (zero coefficients, which leave only the
transform's fixed rounding offsets, as in the reference decoder); a frame whose unused bits are not all ones is flagged.
"""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src" / "g7221.js").as_posix()
ENC = (ROOT / "tests" / "g7221_encoder.js").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is required")

RUN = """
const G=require(SRC),E=require(ENC);
const N=48000;
const clip=(x)=>Math.max(-32768,Math.min(32767,Math.round(x)));
const sine=(f,a)=>(i)=>a*Math.sin(2*Math.PI*f*i/16000);
let seed=12345; const rnd=()=>{ seed=(Math.imul(seed,1103515245)+12345)>>>0; return seed/4294967296-0.5; };
const SIGNALS={
  tones:Int16Array.from({length:N},(_,i)=>clip(sine(440,8000)(i)+sine(1250,4000)(i))),
  high:Int16Array.from({length:N},(_,i)=>clip(sine(5200,6000)(i))),
  sweep:Int16Array.from({length:N},(_,i)=>{ const t=i/16000; return clip(9000*Math.sin(2*Math.PI*(100*t+1100*t*t))); }),
  quiet:Int16Array.from({length:N},(_,i)=>clip(sine(700,60)(i)))
};
const err=(f)=>{ try { f(); return null; } catch(e) { return e.name; } };
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
// SNR of the decoded signal against the input delayed by one frame (320 samples), skipping 0.1 s at both ends.
const snr=(x,y)=>{ let e=0,p=0; for(let i=1600;i<x.length-1600;i++){ e+=(y[i+320]-x[i])**2; p+=x[i]*x[i]; } return 10*Math.log10(p/e); };
"""


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};" for k, v in values.items())
    out = subprocess.run([NODE, "-e", prelude + RUN + code], capture_output=True, text=True, encoding="utf-8")
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout.strip().splitlines()[-1])


@pytest.mark.parametrize("rate", [24000, 32000])
def test_generated_signals_come_back_after_one_frame(rate):
    r = node("""const out={};
for(const [name,x] of Object.entries(SIGNALS)){
  const f=E.encode(x,{bitRate:RATE}),d=G.decode(f,{bitRate:RATE});
  out[name]={bytes:f.length,frames:d.frames,samples:d.pcm.length,errors:d.errors,snr:+snr(x,d.pcm).toFixed(2)};
}
console.log(JSON.stringify(out));""", SRC=SRC, ENC=ENC, RATE=rate)
    for name, v in r.items():
        assert v["bytes"] == 150 * rate // 400 and v["frames"] == 150 and v["samples"] == 48000 and v["errors"] == 0, (name, v)
    assert r["tones"]["snr"] > 20 and r["high"]["snr"] > 20 and r["sweep"]["snr"] > 15, r
    assert r["quiet"]["snr"] > 10, r


def test_word_orders_and_options():
    r = node("""const f=E.encode(SIGNALS.tones,{bitRate:32000,wordOrder:'le'}),swapped=new Uint8Array(f.length);
for(let i=0;i<f.length;i+=2){ swapped[i]=f[i+1]; swapped[i+1]=f[i]; }
const le=G.decode(f,{bitRate:32000,wordOrder:'le'}),be=G.decode(swapped,{bitRate:32000,wordOrder:'be'});
const wrong=G.decode(f,{bitRate:32000,wordOrder:'be'});
const d=G.decoder({bitRate:24000});
console.log(JSON.stringify({same:same(le.pcm,be.pcm),errors:[le.errors,be.errors],wrongErrors:wrong.errors,
  frameBytes:[d.frameBytes,G.decoder().frameBytes],defaultOrder:same(G.decode(swapped).pcm,be.pcm),
  rate:err(()=>G.decoder({bitRate:16000})),order:err(()=>G.decoder({wordOrder:'x'})),
  short:err(()=>d.frame(new Uint8Array(59))),tail:G.decode(new Uint8Array(f.subarray(0,170))).frames}));""", SRC=SRC, ENC=ENC)
    assert r["same"] and r["errors"] == [0, 0] and r["wrongErrors"] > 50
    assert r["frameBytes"] == [60, 80] and r["defaultOrder"]
    assert r["rate"] == r["order"] == r["short"] == "RangeError" and r["tail"] == 2


def test_lost_frames_repeat_the_previous_frame_once_then_go_near_silent():
    r = node("""const f=E.encode(SIGNALS.tones,{bitRate:32000}),d=G.decoder({bitRate:32000}),out=[],flags=[];
for(let k=0;k<40;k++){ const lost=k>=30&&k<34; const y=d.frame(f,k*80,lost); out.push(Array.from(y)); flags.push(d.flag); }
const rms=(a)=>Math.sqrt(a.reduce((s,v)=>s+v*v,0)/a.length);
console.log(JSON.stringify({rms:out.slice(29,36).map(a=>Math.round(rms(a))),flags:flags.slice(28,36),fixed:same(out[32],out[33])}));""", SRC=SRC, ENC=ENC)
    # Frame 30 repeats frame 29's coefficients; frame 31 is the overlap of that repeat only; 32 and 33 decode zero
    # coefficients, which leave the same small fixed pattern of rounding offsets.
    assert r["rms"][1] > 2000 and r["rms"][2] > 0 and r["rms"][3] < 20 and r["rms"][4] < 20 and r["fixed"], r
    assert r["rms"][6] > 2000, r
    assert r["flags"] == [0, 0, 1, 1, 1, 1, 0, 0], r


def test_unused_bits_that_are_not_ones_flag_the_frame():
    # A quiet frame leaves bits unused, which the encoder sets to one; clearing the last one must flag the frame
    # while decoding it the same way.
    r = node("""const f=E.encode(SIGNALS.quiet,{bitRate:32000}),k=40,good=f.slice(k*80,k*80+80),bad=good.slice();
bad[78]&=0xFE;   // the last bit of the frame: low bit of the last word, stored high byte first
const a=G.decoder({bitRate:32000}),b=G.decoder({bitRate:32000});
const ya=Array.from(a.frame(good)),yb=Array.from(b.frame(bad));
const random=new Uint8Array(80*200); let s=7; for(let i=0;i<random.length;i++){ s=(Math.imul(s,1103515245)+12345)>>>0; random[i]=s>>>24; }
const x=G.decode(random),y=G.decode(random);
console.log(JSON.stringify({flags:[a.flag,b.flag],same:same(ya,yb),randomErrors:x.errors,deterministic:same(x.pcm,y.pcm)}));""",
             SRC=SRC, ENC=ENC)
    assert r["flags"] == [0, 1] and r["same"], r
    assert r["randomErrors"] > 100 and r["deterministic"], r
