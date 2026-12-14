"""The Speex decoder (src/speex.js), a port of the libspeex 1.2.1 floating-point decoder, on generated frames.

No libspeex build is used here. The port is checked against FFmpeg's native Speex decoder with FFmpeg's known departures
from libspeex (FFMPEG_DEPARTURES, as text replacements on the port) switched into a copy: the copy must then match FFmpeg
to one 16-bit step, so whatever still differs in the unmodified port is exactly those departures. The unmodified port
must keep FFmpeg's lengths and stay closely correlated with it, and a file decoded after the previous file must
reproduce the continuous decode. Frames are seeded random bits at speech-like levels (dm100_fixture.speex_stream).
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import dm100_fixture as DX  # noqa: E402

SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")

# FFmpeg's libavcodec/speexdec.c departs from libspeex 1.2.1 here (each as replacements on src/speex.js). If the port
# is edited, a replacement that no longer applies fails the test instead of passing silently.
FFMPEG_DEPARTURES = {
    # LSP to LPC with the C library cosine instead of libspeex's polynomial cosine
    'cos': [["xf[i] = spxCos(freq[i]);", "xf[i] = f32(Math.cos(freq[i]));"]],
    # LSP scales exactly 1/256, 1/512, 1/1024 instead of libspeex's rounded constants
    'lspdiv': [["0.0039062 *", "0.00390625 *"], ["0.0019531 *", "0.001953125 *"], ["0.00097656 *", "0.0009765625 *"]],
    # the wideband low band uses the narrowband output high-pass filter
    'hp': [["st.isWideband ? 3 : 1", "1"]],
    # comfort noise without libspeex's sqrt(12) factor
    'rand': [["return f32(3.4642 * std * f32(randFloat[0] - 1.5));", "return f32(f32(randFloat[0] - 1.5) * std);"]],
    # a null narrowband frame keeps the previous LSPs
    'first': [["    st.first = 1;\n    iirMem16(xb, EXC, st.lpc", "    iirMem16(xb, EXC, st.lpc"]],
    # no wideband DTX noise
    'dtx': [["if (nb.dtx) {", "if (false) {"]],
    # the high band takes the low band's excitation energy from coded frames only
    'excrms': [["    st.piGain[sub] = piG;", "    st.piGain[sub] = piG; (st.excRmsFf || (st.excRmsFf = new Float32Array(4)))[sub] = computeRms(xb, EXC + NB_SUB * sub, NB_SUB);"], ["for (let i = 0; i < 4; i++) st.lowExcRms[i] = computeRms(nb.excBuf, EXC + NB_SUB * i, NB_SUB);", "for (let i = 0; i < 4; i++) st.lowExcRms[i] = nb.excRmsFf ? nb.excRmsFf[i] : 0;"]],
    # every LSP is clamped, not only the first and last
    'clip': [["  if (lsp[0] < margin) lsp[0] = margin;\n  if (lsp[len - 1] > Math.PI - margin) lsp[len - 1] = Math.PI - margin;\n", "  { const hi = f32(Math.PI - margin); for (let i = 0; i < len; i++) { if (lsp[i] < margin) lsp[i] = margin; else if (lsp[i] > hi) lsp[i] = hi; } }\n"]],
    # the enhancer does not zero a negative correlation
    'corr': [["  if (corr0 < 0) corr0 = 0;\n  if (corr1 < 0) corr1 = 0;\n", ""]],
    # single-precision literals, evaluation order and an 8-term inner product
    'float': [["  for (let i = 0; i < len; i += 4) {\n    let part = f32(x[xo + i] * y[yo + i]);\n    part = f32(part + f32(x[xo + i + 1] * y[yo + i + 1]));\n    part = f32(part + f32(x[xo + i + 2] * y[yo + i + 2]));\n    part = f32(part + f32(x[xo + i + 3] * y[yo + i + 3]));", "  for (let i = 0; i < len; i += 8) {\n    let part = 0;\n    for (let k = 0; k < 8; k++) part = f32(part + f32(x[xo + i + k] * y[yo + i + k]));"], ["return f32(Math.sqrt(0.1 + f32(sum / len)));", "return f32(Math.sqrt(f32(f32(0.1) + f32(sum / len))));"], ["const olGain = f32(Math.exp(unpack(r, 5) / 3.5));", "const olGain = f32(Math.exp(f32(unpack(r, 5) / 3.5)));"], ["olPitchCoef = f32(0.066667 * unpack(r, 4));", "olPitchCoef = f32(f32(0.066667) * unpack(r, 4));"], ["const tmp = f32(Math.abs(gain[1]) + (g0 > 0 ? g0 : -0.5 * g0) + (g2 > 0 ? g2 : -0.5 * g2));", "const tmp = f32(f32(Math.abs(gain[1]) + (g0 > 0 ? g0 : -0.5 * g0)) + (g2 > 0 ? g2 : -0.5 * g2));"], ["tmp > 0.6 * bestPitchGain", "tmp > f32(f32(0.6) * bestPitchGain)"], ["0.67 * tmp > bestPitchGain", "f32(f32(0.67) * tmp) > bestPitchGain"], ["        const s2 = f32(f32(k1 * innov[i]) - f32(k2 * st.vocM2));\n        const v = f32(s1 + s2);", "        const v = f32(f32(s1 + f32(k1 * innov[i])) - f32(k2 * st.vocM2));"], ["c1 = f32(0.4 * combGain + 0.07); c2 = f32(0.5 + 1.72 * (c1 - 0.07));", "c1 = f32(f32(f32(0.4) * combGain) + f32(0.07)); c2 = f32(f32(0.5) + f32(f32(1.72) * f32(c1 - f32(0.07))));"], ["gain0 = f32(0.7 * f32(g1 * gg1)); gain1 = f32(0.3 * f32(g2 * gg2));", "gain0 = f32(f32(f32(0.7) * g1) * gg1); gain1 = f32(f32(f32(0.3) * g2) * gg2);"], ["gain0 = f32(0.6 * f32(g1 * gg1)); gain1 = f32(0.6 * f32(g2 * gg2));", "gain0 = f32(f32(f32(0.6) * g1) * gg1); gain1 = f32(f32(f32(0.6) * g2) * gg2);"], ["out[oo + i] = exc[eo + i] + f32(f32(gain0 * iexc[i]) + f32(gain1 * iexc[i + nsf]));", "out[oo + i] = f32(exc[eo + i] + f32(gain0 * iexc[i])) + f32(gain1 * iexc[i + nsf]);"], ["const filterRatio = f32((nb.piGain[sub] + 0.01) / (rh + 0.01));", "const filterRatio = f32(f32(nb.piGain[sub] + f32(0.01)) / f32(rh + f32(0.01)));"], ["const gc = f32(0.87360 * GC_BOUND[unpack(r, 4)]);", "const gc = f32(f32(0.87360) * GC_BOUND[unpack(r, 4)]);"]],
}

RUN = """
const fs=require('fs');
const load=(file)=>{ delete require.cache[require.resolve(file)]; return require(file); };
const read=(p)=>new Uint8Array(fs.readFileSync(p));
const pcm16=(p)=>{ const b=fs.readFileSync(p); return new Int16Array(b.buffer,b.byteOffset,b.length/2); };
const compare=(a,b)=>{ let max=0,n=0,xy=0,xx=0,yy=0; for(let i=0;i<a.length;i++){ const d=Math.abs(a[i]-b[i]); if(d)n++; max=Math.max(max,d); xy+=a[i]*b[i]; xx+=a[i]*a[i]; yy+=b[i]*b[i]; }
  return {max,n,corr:+(xy/Math.sqrt(xx*yy)).toFixed(4),rms:Math.round(Math.sqrt(xx/a.length))}; };
"""


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};" for k, v in values.items())
    out = subprocess.run([NODE, "-e", RUN + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout.strip().splitlines()[-1])


def variant(tmp_path: Path) -> Path:
    """A copy of the port with every FFmpeg departure applied."""
    src = (Path(SRC) / "speex.js").read_text(encoding="utf-8").replace("require('./i18n_core.js')", f"require('{SRC}/i18n_core.js')")
    for name, pairs in FFMPEG_DEPARTURES.items():
        for old, new in pairs:
            assert old in src, (name, old[:60])
            src = src.replace(old, new)
    out = tmp_path / "speex_ffmpeg_departures.js"
    out.write_text(src, encoding="utf-8")
    return out


@pytest.fixture(scope="module", params=[True, False], ids=["wideband", "narrowband"])
def stream(request, tmp_path_factory):
    folder = tmp_path_factory.mktemp("spx")
    frames = DX.speex_stream(7, 600, wideband=request.param)
    (folder / "s.spx").write_bytes(b"".join(frames))
    (folder / "ff.pcm").write_bytes(DX.ffmpeg_speex(frames, wideband=request.param))
    return {"dir": folder, "frames": frames, "wideband": request.param}


def test_the_port_with_ffmpegs_departures_matches_ffmpeg(stream, tmp_path):
    r = node("""const V=load(VAR),S=load(SRC+'/speex.js'),b=read(DIR+'/s.spx'),ff=pcm16(DIR+'/ff.pcm');
const v=V.decode(b,'s').pcm,p=S.decode(b,'s').pcm;
console.log(JSON.stringify({len:[v.length,p.length,ff.length],emulated:compare(v,ff),port:compare(p,ff)}));""",
             VAR=variant(tmp_path).as_posix(), SRC=SRC, DIR=stream["dir"].as_posix())
    n = 600 * (320 if stream["wideband"] else 160)
    assert r["len"] == [n, n, n]
    # With FFmpeg's departures switched in, only single-precision cosine rounding is left.
    assert r["emulated"]["max"] <= 1, r
    # The port itself follows libspeex: the same signal, but not FFmpeg's samples (mainly its wideband high-pass).
    assert r["port"]["corr"] > 0.95 and r["port"]["max"] > 1 and 100 < r["port"]["rms"] < 3000, r


def test_a_file_decoded_after_the_previous_file_reproduces_the_continuous_decode(stream):
    size = len(stream["frames"][0])
    r = node("""const S=load(SRC+'/speex.js'),b=read(DIR+'/s.spx'),all=S.decode(b,'s').pcm,n=all.length/600,out=[];
for(const cut of [1,49,50,51,300,599]){
  const first=b.subarray(0,cut*SIZE),second=b.subarray(cut*SIZE),tail=all.subarray(cut*n);
  const primed=S.decode(second,'b',first),fresh=S.decode(second,'b',null);
  let settle=-1,exact=-1; for(let i=0;i<fresh.pcm.length;i++){ const d=Math.abs(fresh.pcm[i]-tail[i]); if(d>1) settle=Math.floor(i/n); if(d) exact=Math.floor(i/n); }
  out.push({cut,primed:primed.primed,max:compare(primed.pcm,tail).max,fresh:fresh.primed,settle,exact});
}
console.log(JSON.stringify(out));""", SRC=SRC, DIR=stream["dir"].as_posix(), SIZE=size)
    for x in r:
        assert x["primed"] is True and x["max"] <= 1 and x["fresh"] is False, x
        # Without the previous file the decoder starts cold: within one step after a few frames (verify_dm100 allows 40),
        # though a 1-step difference can last longer (here up to about 130 frames) before the outputs are identical.
        assert x["settle"] < 10 and x["exact"] < 200, x


def test_scan_counts_frames_and_refuses_what_is_not_whole_speex_frames(stream):
    size, n = len(stream["frames"][0]), len(stream["frames"])
    mode = "5/2" if stream["wideband"] else "5"
    r = node("""const S=load(SRC+'/speex.js'),b=read(DIR+'/s.spx');
const pick=(x)=>({wideband:x.wideband,rate:x.rate,frames:x.frames,samples:x.samples,submodes:x.submodes,trailingBits:x.trailingBits});
const err=(f)=>{ try { f(); return null; } catch(e) { return e.i18nKey||e.message; } };
const bad=b.slice(); bad[SIZE-1]=0x0f;          // padding that is not 0 then 1s
console.log(JSON.stringify({whole:pick(S.scan(b,'s')),cut:pick(S.scan(b.subarray(0,b.length-7),'s')),
  zeros:err(()=>S.scan(new Uint8Array(4000),'z')),empty:err(()=>S.scan(new Uint8Array(0),'e')),padding:err(()=>S.scan(bad,'p')),
  decodeCut:err(()=>S.decode(b.subarray(0,b.length-7),'c'))}));""", SRC=SRC, DIR=stream["dir"].as_posix(), SIZE=size)
    rate, per = (16000, 320) if stream["wideband"] else (8000, 160)
    assert r["whole"] == {"wideband": stream["wideband"], "rate": rate, "frames": n, "samples": n * per, "submodes": {mode: n}, "trailingBits": 0}
    assert r["cut"]["frames"] == n - 1 and r["cut"]["trailingBits"] > 0
    assert r["zeros"] == r["empty"] == r["padding"] == "core.speex.format"
