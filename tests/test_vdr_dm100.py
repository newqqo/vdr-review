"""NVR-9000-style per-file exports (src/dm100.js), the MPEG-2 Layer II decoder (src/mp2.js) and the Speex decoder
(src/speex.js) on generated data."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import dm100_fixture as DX  # noqa: E402
import hldb_fixture as HX  # noqa: E402

NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")

HELPERS = """
const fs=require('fs'),path=require('path'),nodeCrypto=require('node:crypto');
global.DSP=require(SRC+'/dsp.js');
const M=require(SRC+'/mp2.js'),SP=require(SRC+'/speex.js'),V=require(SRC+'/vdr.js'),D=require(SRC+'/dm100.js'),S=require(SRC+'/stream.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
let reads=0;
function walk(dir,pre){return fs.readdirSync(dir).sort().flatMap(n=>{const p=path.join(dir,n),st=fs.statSync(p);
  return st.isDirectory()?walk(p,pre+n+'/'):[{path:pre+n,size:st.size,file:{size:st.size,
    arrayBuffer:async()=>{reads++;const b=fs.readFileSync(p);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);}}}];});}
const listed=dir=>walk(dir,'Case/').filter(e=>V.listedPath(e.path));
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const failSync=f=>{try{f();return null;}catch(e){return e.i18nKey||String(e);}};
const bytes=p=>new Uint8Array(fs.readFileSync(p));
const run=f=>f().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def mp2(tmp: Path, name: str, rate: int, bitrate: str, seconds: float, channels: int = 1, expr: str | None = None) -> Path:
    """An MPEG audio file made by FFmpeg's encoder: a tone sweep with noise, so most allocations are used."""
    expr = expr or "0.25*sin(2*PI*(300+900*t)*t)+0.08*sin(2*PI*3100*t)+0.05*(random(0)-0.5)"
    path = tmp / name
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                    f"aevalsrc={expr}|{expr}:s={rate}:d={seconds}" if channels == 2 else f"aevalsrc={expr}:s={rate}:d={seconds}",
                    "-ac", str(channels), "-c:a", "mp2", "-b:a", bitrate, "-f", "mp2", str(path)], check=True)
    return path


def ffmpeg_float(path: Path) -> list[float]:
    import array
    raw = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-c:a", "mp2float", "-f", "mp3", "-i", str(path),
                          "-f", "f32le", "-"], check=True, capture_output=True).stdout
    return array.array("f", raw)


@pytest.mark.parametrize("rate,bitrate", [(16000, "8k"), (16000, "32k"), (16000, "160k"), (22050, "64k"), (24000, "96k"), (24000, "144k")])
def test_decoder_matches_ffmpeg(tmp_path, rate, bitrate):
    path = mp2(tmp_path, "t.mp2", rate, bitrate, 3.0)
    ours = node("""run(async()=>{const r=M.decodeFloat(bytes(P),'t.mp2');const s=M.scan(bytes(P),'t.mp2');
      return {rate:s.rate,frames:s.frames,trailing:s.trailing,pcm:Array.from(r)};});""", P=str(path))
    ref = ffmpeg_float(path)
    assert ours["rate"] == rate and ours["trailing"] == 0
    assert len(ours["pcm"]) == len(ref) == ours["frames"] * 1152
    assert max(abs(a - b) for a, b in zip(ours["pcm"], ref)) < 1e-5


def test_a_file_primed_with_the_previous_frame_continues_the_stream(tmp_path):
    whole = mp2(tmp_path, "whole.mp2", 16000, "32k", 6.0).read_bytes()
    cut = 40 * 288
    (tmp_path / "a.mp2").write_bytes(whole[:cut] + b"\0\0\0\0")
    (tmp_path / "b.mp2").write_bytes(whole[cut:] + b"\0\0\0\0")
    r = node("""run(async()=>{
      const w=M.decode(bytes(W),'w').pcm, a=bytes(A), b=bytes(B), sa=M.scan(a,'a');
      const last=a.subarray(sa.offsets[sa.offsets.length-1], a.length-sa.trailing);
      const primed=M.decode(b,'b',last), alone=M.decode(b,'b');
      const from=40*1152; let same=true, firstDiff=-1, lastDiff=-1;
      for(let i=0;i<primed.pcm.length;i++){ if(primed.pcm[i]!==w[from+i]) same=false;
        if(alone.pcm[i]!==w[from+i]){ if(firstDiff<0) firstDiff=i; lastDiff=i; } }
      return {same, primed:primed.primed, firstDiff, lastDiff, trailing:sa.trailing, samples:primed.pcm.length};});""",
             W=str(tmp_path / "whole.mp2"), A=str(tmp_path / "a.mp2"), B=str(tmp_path / "b.mp2"))
    assert r["same"] and r["primed"] and r["trailing"] == 4
    # Without the previous frame only the first 16 subband slots (512 samples) can differ: the synthesis window's history.
    assert 0 <= r["firstDiff"] and r["lastDiff"] < 512


def test_mp2_maximum_allocations_crc_padding_and_short_priming_frame():
    # Original decoder outputs on synthetic maximum-width and random allocations.
    # The short frame must be zero-extended even after decoding a full file.
    values = node("""run(async()=>{
const frames=[];
let seed=1234567;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24}
for(let i=0;i<56;i++){
  const h=Buffer.from([255,245-(i&1),((1+i%14)<<4)|8|(i>>3&2),192]);
  const a=i&1?6:4, bytes=Buffer.alloc(M.header(h,0).size);
  h.copy(bytes);
  for(let j=a;j<bytes.length;j++)bytes[j]=random();
  // All bands use the maximum width. Read all three scale factors.
  if(i%3===0){bytes.fill(255,a,a+9);bytes[a+9]=224;bytes.fill(0,a+10,a+17)}
  frames.push(bytes);
}
const full=Buffer.concat([Buffer.alloc(7),...frames]).subarray(7);
const sha=pcm=>nodeCrypto.createHash('sha256').update(pcm).digest('hex');
const prime=frames[1].subarray(0,4);
const first=sha(M.decode(frames[0],'a').pcm);
const joined=sha(M.decode(full,'all',prime).pcm);
const last=sha(M.decode(frames[0],'a').pcm);
return [first,joined,last,sha(M.decode(Array.from(full),'array',prime).pcm)];
});""")
    isolated = "60ccf1536871e7e9bb637d5c22b16fa5f746135ae13177cdc75e465f37e7ffbe"
    joined = "64f0cd74e04b84a352bfcd49d6fe4cc8e43af8b753a64688379045a8cee711a6"
    assert values == [isolated, joined, isolated, joined]


def test_decoder_refuses_what_was_not_observed(tmp_path):
    good = mp2(tmp_path, "good.mp2", 16000, "32k", 1.0).read_bytes()
    (tmp_path / "garbage.mp2").write_bytes(good + bytes(40))
    (tmp_path / "cut.mp2").write_bytes(good[:-100])
    (tmp_path / "late.mp2").write_bytes(b"ID3" + good)
    mixed = good[:288 * 5] + mp2(tmp_path, "r24.mp2", 24000, "32k", 1.0).read_bytes()
    (tmp_path / "mixed.mp2").write_bytes(mixed)
    stereo = mp2(tmp_path, "stereo.mp2", 16000, "64k", 1.0, channels=2)
    mpeg1 = mp2(tmp_path, "mpeg1.mp2", 48000, "64k", 1.0)
    names = ["garbage", "cut", "late", "mixed", "stereo", "mpeg1"]
    r = node("run(async()=>Object.fromEntries(NAMES.map(n=>[n,failSync(()=>M.decode(bytes(DIR+'/'+n+'.mp2'),n))])));",
             NAMES=names, DIR=tmp_path.as_posix())
    assert r == {"garbage": "core.mp2.format", "cut": "core.mp2.format", "late": "core.mp2.format", "mixed": "core.mp2.format",
                 "stereo": "core.mp2.channels", "mpeg1": "core.mp2.format"}
    assert stereo.exists() and mpeg1.exists()


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    return DX.make_export(tmp_path_factory.mktemp("dm100"))


@pytest.fixture
def export(made, tmp_path):
    """A private copy of the synthetic export that a test may change."""
    folder = tmp_path / "copy"
    shutil.copytree(made["folder"], folder)
    return folder


def index(folder):
    return node("""run(async()=>{const r=await V.indexEntries(listed(DIR),null,{hash});
  return {dm100:r.dm100,skipped:r.skipped,unread:(r.unread||[]).map(f=>[f.path.split('/').pop(),f.error.i18nKey]),channelInfo:r.channelInfo,files:r.dm100Files.length,screens:r.screens.map(s=>[s.unit,s.start]),
    audio:Object.fromEntries(Object.entries(r.audio).map(([k,v])=>[k,v.map(f=>({name:f.name,start:f.start,codec:f.codec,rate:f.rate,samples:f.samples,
      prev:f.prev?f.prev.name:null,lastFrame:f.lastFrame,frameSize:f.frameSize,trailing:f.trailing,sha:!!f.sha256}))])),
    logs:r.logs.map(l=>({name:l.name,start:l.start,format:l.format}))};});""", DIR=str(folder))


def index_error(folder):
    return node("run(async()=>fail(V.indexEntries(listed(DIR),null,{hash})));", DIR=str(folder))


def test_export_is_indexed_with_alignment_continuity_and_settings(made):
    r = index(made["folder"])
    d = r["dm100"]
    assert d["periods"] == 5 and d["files"] == {"audio": 15, "nmea": 5, "screens": 10, "settings": 2} and d["trailing_bytes"] == [4]
    assert r["channelInfo"] == {f"A{n}": {"kind": "Audio", "number": n} for n in range(1, 4)}
    assert r["files"] == 20
    for ch in (1, 2, 3):
        truth = sorted((v for v in made["files"].values() if v["channel"] == ch), key=lambda v: v["index"])
        got = r["audio"][f"A{ch}"]
        assert [f["samples"] for f in got] == [v["samples"] for v in truth]
        assert all(f["codec"] == "mp2" and f["rate"] == 16000 and f["sha"] and f["trailing"] == 4 and f["frameSize"] == 288 for f in got)
        assert [f["lastFrame"] for f in got] == [(v["frames"] - 1) * 288 for v in truth]
        lay = HX.expected_layout([v["name_ms"] for v in truth], [v["samples"] for v in truth], rate=16000)
        assert [round(f["start"], 3) for f in got] == [round(x["start"], 3) for x in lay]
        # Files of one run continue the previous file's stream; the file after the clock correction starts a new run.
        assert [f["prev"] for f in got] == [None, got[0]["name"], got[1]["name"], got[2]["name"], None]
        assert [x["files"] for x in d["alignment"][f"A{ch}"]] == [4, 1]
    c = d["config"]
    # The settings file in force when recording started: the later of the two, both older than the recording.
    assert c["path"].endswith("/Sys/Cfg/CF/261022,095920,CF,2.xml") and c["files"] == 2
    assert c["serials"] == [{"port": f"c{n}", "number": n, "name": name, "equipment": f"{m} {model}"} for n, name, m, model in DX.SERIALS]
    assert c["audio"] == [{"input": m, "type": t, "position": p, "enabled": e, "channel": None} for m, t, p, e in DX.AUDIO]
    text = json.dumps(r, ensure_ascii=False)
    assert DX.VESSEL not in text and DX.ENGINEER not in text and "SYNTHETIC COMPANY" not in text and "0000000" not in text
    assert sorted(Path(p).name.split(",")[2] for p in r["skipped"]) == ["CF", "LOG", "OP"]
    assert r["screens"] == [[u, name_ms] for name_ms in sorted({v["name_ms"] for v in made["files"].values()}) for u in ("R1", "R2")]
    assert [l["format"] for l in r["logs"]] == ["dm100"] * 5


def test_nmea_blocks_take_the_time_line_above_them(made):
    dd = sorted(Path(made["vdr"]).rglob("*,DD,*.dat"))
    r = node("""run(async()=>P.map(p=>{const x=V.parseLog(bytes(p),0,{format:'dm100',path:p});
      return {n:x.length,skipped:x.skipped,blocks:x.blocks,first:x[0],ports:[...new Set(x.map(y=>y.port))].sort(),
        xdr:x.filter(y=>y.port==='c6').map(y=>y.s),last:x[x.length-1].t};}));""", P=[str(p) for p in dd])
    t0 = int(DX.T0.timestamp() * 1000)
    for k, x in enumerate(r):
        named = t0 + DX.NAME_OFFSETS_S[k] * 1000
        assert x["n"] == 62 and x["skipped"] == 1 and x["blocks"] == 40
        assert x["first"]["t"] == named + 50 and x["first"]["port"] == "c3" and x["first"]["s"].startswith("$GPRMC,")
        assert x["ports"] == ["c3", "c5", "c6", "c7"] and x["xdr"] == ["$ECXDR,C,21.5,°C,AIR*00"]
        assert x["last"] == named + 50 + 19000


def test_rudder_indicator_sentences_are_kept_without_their_binary_end(tmp_path):
    def line(text, raw, add=0):
        body = text.encode("ascii") + b"," + raw
        return b"CH18:$" + body + b"*" + (sum(body) + add).to_bytes(2, "big") + b"\r\n"
    log = tmp_path / "log.dat"
    log.write_bytes(b"Time : 2031-02-03 04:05:06.700\r\n" + line("LDXA+07.5", b"\x01\xfe") + line("LDXA-31.0", b"\x2a\x2a")
                    + line("LDXA+08.0", b"\x01\x02", 1) + line("LDXB+09.0", b"\x01\x02") + b"CH18:$LDXA+10.0,\r\n")
    r = node("run(async()=>{const x=V.parseLog(bytes(P),0,{format:'dm100',path:P});return {rows:x.map(y=>[y.port,y.s]),skipped:x.skipped};});", P=str(log))
    # A wrong sum or another sentence is skipped; a line that ends early has no binary end and stays as it is.
    assert r == {"rows": [["c18", "$LDXA+07.5"], ["c18", "$LDXA-31.0"], ["c18", "$LDXA+10.0,"]], "skipped": 2}


def test_screen_captures_are_timed_to_the_millisecond_and_decoded_on_demand(made, tmp_path):
    shots = sorted(Path(made["vdr"]).rglob("*,R?,*.zip"))
    bad = tmp_path / "bad"
    bad.mkdir()
    flipped = bytearray(shots[0].read_bytes())
    flipped[40] ^= 0xFF
    (bad / "deflate.zip").write_bytes(bytes(flipped))
    r = node("""run(async()=>{
      const out=[];
      const frameOf=async(b,path)=>({...D.parseScreen(b,path),path,file:{arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.length)},sha256:await hash(b)});
      for (const [p,path] of P) {
        const b=bytes(p);
        let frame; try { frame=await frameOf(b,path); } catch(e) { out.push({error:e.i18nKey}); continue; }
        const blob=await D.screenImage(frame,hash), img=new Uint8Array(await blob.arrayBuffer());
        const changed=await fail(D.screenImage({...frame,sha256:'0'.repeat(64)},hash));
        out.push({recv:frame.recv,time:frame.time,unit:frame.unit,length:frame.image.length,size:b.length,type:blob.type,
          bm:String.fromCharCode(img[0],img[1]),width:img[18]|img[19]<<8,bpp:img[28],bytes:img.length,changed});
      }
      // The same file with one byte of its compressed image changed: the trailer still parses, the gzip check fails.
      const broken=bytes(BAD), first=await frameOf(broken,P[0][1]);
      return {out,corrupt:await fail(D.screenImage(first,hash))};});""", P=[[str(p), "Case/VDR/" + p.relative_to(made["vdr"]).as_posix()] for p in shots],
             BAD=str(bad / "deflate.zip"))
    assert r["corrupt"] == "core.vdr.screenFormat"
    r = r["out"]
    for p, x in zip(shots, r):
        unit = p.name.split(",")[2]
        k = sorted({v["name_ms"] for v in made["files"].values()}).index(int(DX.datetime.strptime(p.name[:13], "%y%m%d,%H%M%S").replace(tzinfo=DX.timezone.utc).timestamp() * 1000))
        if (unit, k) == DX.BAD_SCREEN:
            assert x == {"error": "core.vdr.screenFormat"}
            continue
        named = int(DX.T0.timestamp() * 1000) + DX.NAME_OFFSETS_S[k] * 1000
        assert x["recv"] == named + DX.screen_ms(unit, k) and x["time"] is None and x["unit"] == unit and x["length"] == x["size"] - 8
        assert x["type"] == "image/bmp" and x["bm"] == "BM" and x["width"] == DX.SCREEN_W and x["bpp"] == 16 and x["bytes"] == len(DX.bmp(unit, k))
        assert x["changed"] == "core.stream.hashMismatch"


def test_paths_need_the_date_hour_and_kind_folders():
    r = node("""run(async()=>[
      'X/VDR/20261023/09/A1/261023,095920,A1,1.spx','X/VDR/20261023/10/A1/261023,095920,A1,1.spx',
      'X/VDR/20261024/09/A1/261023,095920,A1,1.spx','X/VDR/20261023/09/DD/261023,095920,DD,4.dat',
      'X/VDR/20261023/09/R1/261023,095920,R1,4.zip','X/VDR/Sys/CF/261023,095920,CF,1.xml','X/VDR/20261023/09/A1/._261023,095920,A1,1.spx',
      'X/VDR/20261023/09/A1/261023,095960,A1,1.spx','X/VDR/20261023/09/A1/261023,095920,A1,1.wav'
    ].map(p=>[D.isRecordPath(p),D.isDm100Path(p),V.recognizedPath(p),V.listedPath(p)]));""")
    assert r == [[True, True, True, True], [False, False, False, False], [False, False, False, False], [True, True, True, True],
                 [False, True, False, True], [False, True, False, True], [False, False, False, False],
                 [False, False, False, False], [False, False, False, False]]


def test_other_makers_roots_and_codecs_are_refused(export, tmp_path):
    vdr = export / "VDR"
    # A second export root in the same selection.
    other = export / "Other" / "20261023" / "09" / "A1"
    other.mkdir(parents=True)
    shutil.copy(next(vdr.rglob("*,A1,1.spx")), other / "261023,095920,A1,1.spx")
    assert index_error(export) == "core.vdr.multipleRoots"
    shutil.rmtree(export / "Other")
    # Another maker's recording next to it.
    jrc = export / "Log" / "202610230959"
    jrc.mkdir(parents=True)
    (jrc / "L1095920.log").write_bytes(b"x")
    assert index_error(export) == "core.vdr.multipleRoots"
    shutil.rmtree(export / "Log")
    hl = export / "2026102309"
    hl.mkdir()
    (hl / "20261023095920_1.ogg").write_bytes(b"OggS")
    assert index_error(export) == "core.vdr.multipleRoots"
    shutil.rmtree(hl)
    # A recording that is neither MPEG nor whole Speex frames in one mode: named and left out, the others are used.
    spx = next(vdr.rglob("*,A2,6.spx"))
    original = spx.read_bytes()
    spx.write_bytes(b"\x1e\x87\x05" + bytes(500))
    r = index(export)
    assert r["unread"] == [[spx.name, "core.dm100.codec"]] and spx.name not in [f["name"] for f in r["audio"]["A2"]]
    # One file at another sample rate.
    spx.write_bytes(mp2(tmp_path, "r22.mp2", 22050, "32k", 1.0).read_bytes())
    assert index_error(export) == "core.dm100.mixedRate"
    spx.write_bytes(original)
    r = index(export)
    assert r["dm100"]["periods"] == 5 and r["unread"] == []


def test_kept_index_is_reused_and_records_still_hash_on_decode(made):
    r = node("""run(async()=>{
      const first=await V.indexEntries(listed(DIR),null,{hash});
      const known=new Map(first.dm100Files.map(f=>[f.path,{sha256:f.sha256,dm100:f.info}]));
      reads=0; const again=await V.indexEntries(listed(DIR),null,{hash,known});
      return {reused:again.reused,reads,same:JSON.stringify(again.dm100.alignment)===JSON.stringify(first.dm100.alignment),
        bad:[await fail(V.indexEntries(listed(DIR),null,{hash,known:new Map([...known].map(([p,v])=>[p,{...v,dm100:{...v.dm100,samples:-1}}]))})).then(x=>x)]};});""",
             DIR=made["folder"])
    # Only the settings file is read again; a tampered kept entry is read in full instead.
    assert r["reused"] == 20 and r["reads"] == 1 and r["same"] and r["bad"] == [None]


def test_store_decodes_each_file_after_the_previous_files_last_frame(made, tmp_path):
    for k, v in made["streams"].items():
        (tmp_path / f"stream{k}.mp2").write_bytes(v)
    r = node("""run(async()=>{
      const x=await V.indexEntries(listed(DIR),null,{hash}), out={};
      for (const ch of ['A1','A2']) {
        const files=x.audio[ch], store=S.createStore({audio:{[ch]:files},W0:files[0].start,W1:files[3].start+files[3].duration*1000});
        const whole=M.decode(bytes(TMP+'/stream'+ch.slice(1)+'.mp2'),'w').pcm;
        const r=[];
        for (let s=0;s<store.duration;s+=100) r.push(await store.readRange(ch,s,Math.min(store.duration,s+100)));
        const pcm=Int16Array.from(r.flatMap(y=>Array.from(y.pcm)));
        let first=0, diffs=0;
        for (let k=0;k<4;k++) {
          const at=Math.round((files[k].start-files[0].start)*16000/1000);
          for (let i=0;i<files[k].samples && at+i<pcm.length;i++) if (pcm[at+i]!==whole[first+i]) diffs++;
          first+=files[k].samples;
        }
        const sources=r.flatMap(y=>y.sources).filter((s,i,a)=>a.findIndex(z=>z.file===s.file)===i);
        out[ch]={diffs,samples:pcm.length,prev:sources.map(s=>s.mp2.previous_file_frame&&s.mp2.previous_file_frame.split('/').pop()),
          gaps:store.channels[ch].qa.gaps.length,bad:store.channels[ch].qa.bad.length};
      }
      // A changed previous file stops the decode, like a changed file itself.
      const files=x.audio.A1, original=files[0].file.arrayBuffer;
      files[0].file.arrayBuffer=async()=>{const b=new Uint8Array(await original());b[100]^=1;return b.buffer;};
      const store=S.createStore({audio:{A1:files.slice(1,2)},W0:files[1].start,W1:files[1].start+1000});
      out.changedPrevious=await fail(store.readRange('A1',0,1));
      return out;});""", DIR=made["folder"], TMP=tmp_path.as_posix())
    for ch in ("A1", "A2"):
        c = r[ch]
        assert c["diffs"] == 0 and c["gaps"] == 0 and c["bad"] == 0, (ch, c)
        names = sorted((p for p, v in made["files"].items() if v["channel"] == int(ch[1]) and v["index"] < 3), key=lambda p: made["files"][p]["index"])
        assert c["prev"] == [None] + [Path(p).name for p in names[:2]] + [Path(names[2]).name], (ch, c["prev"])
    assert r["changedPrevious"] == "core.stream.hashMismatch"


# ---- Speex variant (NSR NVR-9000) ----

@pytest.fixture(scope="module")
def made_speex(tmp_path_factory):
    return DX.make_speex_export(tmp_path_factory.mktemp("dm100spx"))


def test_speex_export_is_indexed_with_its_empty_channel_settings_and_data_lines(made_speex):
    r = index(made_speex["folder"])
    d = r["dm100"]
    assert d["periods"] == 5 and d["files"] == {"audio": 20, "nmea": 5, "screens": 0, "settings": 2}
    assert d["codecs"] == ["speex"] and len(d["speex_modes"]) == 1 and d["speex_modes"][0].endswith(" 52 bytes"), d["speex_modes"]
    # A4 is 0 bytes in every period: not a channel, counted instead. MPEG trailing bytes do not apply.
    assert d["empty_audio"] == {"A4": 5} and sorted(r["audio"]) == ["A1", "A2", "A3"] and d["trailing_bytes"] == []
    for ch in ("A1", "A2", "A3"):
        files = r["audio"][ch]
        want = [made_speex["files"][p] for p in sorted((p for p, v in made_speex["files"].items() if v["channel"] == int(ch[1])), key=lambda p: made_speex["files"][p]["index"])]
        assert [f["samples"] for f in files] == [w["samples"] for w in want] and all(f["codec"] == "speex" and f["rate"] == 16000 for f in files)
        assert [f["prev"] is not None for f in files] == [False, True, True, True, False]
        assert [a["files"] for a in d["alignment"][ch]] == [4, 1]
    # Settings: serial ports under CheckList/DAU, audio inputs with the file's own channel numbers and no enable state;
    # the empty settings file is not chosen; the AIS section (vessel identity) and the serial number are never read.
    c = d["config"]
    assert c["path"].endswith("261021,095920,CF,7000000.xml") and c["files"] == 2
    assert [(x["port"], x["name"], x["equipment"]) for x in c["serials"]] == [("c3", "Synthetic GPS", "Synthetic Co GPS-1"), ("c5", "Synthetic gyro", "Synthetic Co GY-2")]
    assert [(x["input"], x["type"], x["position"], x["enabled"], x["channel"]) for x in c["audio"]] == [
        (1, "", "Bridge port", None, 1), (2, "", "Bridge stbd", None, 1), (5, "", "Wing", None, None), (9, "", "VHF", None, 4)]
    text = json.dumps(r, ensure_ascii=False)
    assert DX.VESSEL not in text and DX.SERIAL_NO not in text
    assert [l["format"] for l in r["logs"]] == ["dm100"] * 5


def test_speex_export_data_lines_take_the_whole_second_time_line_above_them(made_speex):
    path = sorted(Path(made_speex["vdr"]).rglob("*,DD,*.dat"))[0]
    r = node("""const x=D.parseLog(bytes(P),0,'p');console.log(JSON.stringify({n:x.length,skipped:x.skipped,blocks:x.blocks,
      ports:[...new Set(x.map(y=>y.port))],first:x.slice(0,3).map(y=>[y.t,y.port,y.s.slice(0,6)])}));""", P=str(path))
    t0 = int(DX.T0.timestamp() * 1000)
    assert r["n"] == 80 and r["skipped"] == 1 and r["blocks"] == 40 and r["ports"] == ["c3", "c5"]
    assert r["first"] == [[t0, "c3", "$GPRMC"], [t0, "c3", "$GPZDA"], [t0, "c5", "$HEHDT"]]


def test_speex_recordings_that_are_not_whole_frames_in_one_mode_are_named_and_left_out(made_speex, tmp_path):
    folder = tmp_path / "copy"
    shutil.copytree(made_speex["folder"], folder)
    spx = sorted((folder / "VDR").rglob("*,A2,*.spx"))[1]
    original = spx.read_bytes()
    for bad in (original[:-7],                                    # cut inside the last frame
                original[:520] + bytes(52) + original[572:],     # one frame of another mode
                bytes(range(256)) * 200):                         # not Speex frames at all
        spx.write_bytes(bad)
        r = index(folder)
        assert r["unread"] == [[spx.name, "core.dm100.codec"]] and [len(r["audio"][ch]) for ch in ("A1", "A2", "A3")] == [5, 4, 5]
        # The file after the gap does not go on from the one before it.
        assert [f["prev"] is not None for f in r["audio"]["A2"]] == [False, False, True, False]
    spx.write_bytes(original)
    r = index(folder)
    assert r["dm100"]["periods"] == 5 and r["unread"] == []
    for path in (folder / "VDR").rglob("*.spx"):
        path.write_bytes(path.read_bytes()[:11])
    assert index_error(folder) == "core.dm100.codec", "nothing but unreadable files is refused"


def test_speex_kept_index_is_reused(made_speex):
    r = node("""run(async()=>{
      const first=await V.indexEntries(listed(DIR),null,{hash});
      const known=new Map(first.dm100Files.map(f=>[f.path,{sha256:f.sha256,dm100:f.info}]));
      reads=0; const again=await V.indexEntries(listed(DIR),null,{hash,known});
      return {reused:again.reused,reads,same:JSON.stringify(again.dm100)===JSON.stringify(first.dm100)};});""", DIR=made_speex["folder"])
    # 15 recordings, 5 empty recordings and 5 NMEA files are kept; only the chosen settings file is read again.
    assert r == {"reused": 25, "reads": 1, "same": True}
