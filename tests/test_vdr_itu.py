"""Exports with one folder per minute and G.722.1 audio (src/itu.js) on generated data (itu_fixture.py).

The G.722.1 decoder (src/g7221.js) and the test encoder (tests/g7221_encoder.js) exist only locally (see build.py
OPTIONAL_MODULES). Where they are absent, as in the repository, the decoding tests check instead that every audio file
is refused with the no-decoder message; nothing is skipped."""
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
import itu_fixture as IX  # noqa: E402

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is required")
DECODER = (ROOT / "scripts" / "vdr_review" / "src" / "g7221.js").is_file()
if DECODER:
    assert IX.ENCODER.is_file(), "the local G.722.1 decoder is present without its test encoder (tests/g7221_encoder.js)"

HELPERS = """
const fs=require('fs'),path=require('path'),nodeCrypto=require('node:crypto');
global.DSP=require(SRC+'/dsp.js');
const V=require(SRC+'/vdr.js'),I=require(SRC+'/itu.js'),S=require(SRC+'/stream.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
let reads=0;
function walk(dir,pre){return fs.readdirSync(dir).sort().flatMap(n=>{const p=path.join(dir,n),st=fs.statSync(p);
  return st.isDirectory()?walk(p,pre+n+'/'):[{path:pre+n,size:st.size,file:{size:st.size,
    arrayBuffer:async()=>{reads++;const b=fs.readFileSync(p);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);}}}];});}
const listed=dir=>walk(dir,'Case/').filter(e=>V.listedPath(e.path));
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const failSync=f=>{try{f();return null;}catch(e){return e.i18nKey||String(e);}};
const run=f=>f().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    return IX.make_export(tmp_path_factory.mktemp("itu"))


def index(folder):
    return node("""run(async()=>{const r=await V.indexEntries(listed(DIR),null,{hash});
      return {itu:r.itu,skipped:r.skipped,channelInfo:r.channelInfo,files:r.ituFiles.length,
        audio:Object.fromEntries(Object.entries(r.audio).map(([k,v])=>[k,v.map(f=>({name:f.path.split('/').slice(-2).join('/'),start:f.start,stamp:f.stamp,
          codec:f.codec,rate:f.rate,samples:f.samples,frames:f.frames,erased:f.erasedBlocks,sha:!!f.sha256,prev:!!f.prev}))])),
        logs:r.logs.map(l=>[l.path.split('/').slice(-2).join('/'),l.start,l.format])};});""", DIR=made_folder(folder))


def made_folder(folder):
    return str(folder)


def test_export_is_indexed_by_minute_with_channels_settings_and_layout(made):
    r = index(made["folder"])
    x, t0 = r["itu"], made["t0"]
    assert x["minutes"] == 5 and x["files"] == {"audio": 15, "nmea": 20, "pcm_copies": 1}
    assert x["not_audio_files"] == {"A1": 1, "A2": 1, "A4": 1} and x["partly_not_audio_files"] == {"A2": 1} and x["erased_blocks"] == 10
    assert x["short_files"] == {"A1": 0, "A2": 0, "A4": 1}
    assert r["channelInfo"] == {"A1": {"kind": "Audio", "number": 1}, "A2": {"kind": "Audio", "number": 2}, "A4": {"kind": "Audio", "number": 4}}
    for ch in ("A1", "A2", "A4"):
        files = r["audio"][ch]
        assert [f["stamp"] for f in files] == [t0 + 60000 * m for m in range(4)]
        assert [f["start"] for f in files] == [t0 + 60000 * m for m in range(4)]      # 60.000 s files sit on their minutes
        assert all(f["codec"] == "g7221" and f["rate"] == 16000 and f["sha"] and not f["prev"] for f in files)
        assert [f["frames"] for f in files] == [IX.blocks_of(int(ch[1]), m) for m in range(4)]
        assert [f["samples"] for f in files] == [f["frames"] * 320 for f in files]
    assert [f["erased"] for f in r["audio"]["A2"]] == [0, 10, 0, 0]
    # The file one second short ends a run; the next file starts a new run on its own minute.
    assert [a["files"] for a in x["alignment"]["A4"]] == [3, 1] and [a["files"] for a in x["alignment"]["A1"]] == [4]
    assert all(a["max_off_s"] == 0 for runs in x["alignment"].values() for a in runs)
    assert len(r["logs"]) == 20 and r["logs"][0] == ["2026-10-23-10-00/m05.txt", t0, "itu"]
    assert r["skipped"] == ["Case/2026-10-23-10-00/1.wav"] and r["files"] == 15


def test_settings_give_serial_ports_and_microphones_and_nothing_else(made):
    r = index(made["folder"])["itu"]["config"]
    assert r["path"] == "Case/sys.ini"
    assert [(s["number"], s["name"], s["sentences"], s["off"]) for s in r["serials"]] == [
        (5, "COM1", ["GGA", "RMC", "ZDA"], False), (6, "COM2", ["HDG", "HDT"], False), (7, "COM3", ["ALR"], False), (8, "COM4", ["VDM", "VDO"], True)]
    mics = {m["input"]: (m["channel"], m["position"], m["enabled"]) for m in r["audio"]}
    assert mics[1] == (1, "Bridge centre", True) and mics[10] == (4, "VHF 1", True) and mics[7] == (0, "none", False)
    text = json.dumps(r)
    assert IX.VESSEL not in text and IX.PASSWORD not in text and "0000000" not in text


def test_nmea_lines_take_their_own_time_and_skip_other_data(made):
    r = node("""run(async()=>{const x=await V.indexEntries(listed(DIR),null,{hash}),out={};
      for (const l of x.logs.slice(0,4)) {const y=I.parseLog(new Uint8Array(await l.file.arrayBuffer()),l.start,l.path);
        out[l.path.split('/').pop()]={n:y.length,skipped:y.skipped,first:[y[0].t-l.start,y[0].port,y[0].s.slice(0,6),V.checksumOk(y[0].s)],last:y[y.length-1].t-l.start};}
      return out;});""", DIR=made["folder"])
    assert r["m05.txt"] == {"n": 180, "skipped": 1, "first": [0, "c5", "$GPRMC", True], "last": 59000}
    assert r["m06.txt"]["n"] == 60 and r["m06.txt"]["skipped"] == 0 and r["m06.txt"]["first"][1] == "c6"
    assert r["m07.txt"]["n"] == 1 and r["m07.txt"]["first"][0] == 30000
    assert r["m08.txt"]["n"] == 6 and r["m08.txt"]["first"][2] == "!AIVDM"


def test_kept_index_is_reused_and_a_changed_entry_is_read_again(made):
    r = node("""run(async()=>{
      const first=await V.indexEntries(listed(DIR),null,{hash});
      const known=new Map(first.ituFiles.map(f=>[f.path,{sha256:f.sha256,itu:f.info}]));
      reads=0; const again=await V.indexEntries(listed(DIR),null,{hash,known}); const kept=reads;
      const bad=new Map([...known].map(([p,v])=>[p,{...v,itu:{...v.itu,good:-1}}]));
      reads=0; await V.indexEntries(listed(DIR),null,{hash,known:bad});
      return {reused:again.reused,kept,reread:reads,same:JSON.stringify(again.itu.alignment)===JSON.stringify(first.itu.alignment)};});""", DIR=made["folder"])
    # Only the settings file is read again; a changed kept entry makes every file be read in full.
    # Entries of files that are not audio hold nothing to change, so those three stay reused.
    assert r == {"reused": 15, "kept": 1, "reread": 13, "same": True}


def test_wave_form_and_mixed_roots_are_checked(made, tmp_path):
    r = node("""run(async()=>({
      notWave:failSync(()=>I.parseWave(new Uint8Array(200),'x')),
      paths:[I.isRecordPath('a/2026-10-23-10-00/1.itu'),I.isRecordPath('a/2026-10-23-10-00/m05.txt'),I.isItuPath('a/2026-10-23-10-00/1.wav'),
        I.isRecordPath('a/2026-13-23-10-00/1.itu'),I.isRecordPath('a/10-00/1.itu'),I.isItuPath('a/sys.ini')],
      mixed:await fail(V.indexEntries([...listed(DIR),{path:'Case/Audio/202610231000/A1100000.dat',size:16,file:{size:16,arrayBuffer:async()=>new ArrayBuffer(16)}}],null,{hash}))}));""",
             DIR=made["folder"])
    assert r == {"notWave": "core.itu.format", "paths": [True, True, True, False, False, True], "mixed": "core.vdr.multipleRoots"}


def test_each_file_decodes_on_its_own_to_14_bits_with_odd_blocks_as_lost_frames(made):
    if not DECODER:
        r = node("""run(async()=>{const x=await V.indexEntries(listed(DIR),null,{hash}),f=x.audio.A2[1],bytes=new Uint8Array(await f.file.arrayBuffer());
          return {refused:failSync(()=>I.decode(bytes,f.path)),decoder:x.itu.decoder};});""", DIR=made["folder"])
        assert r == {"refused": "core.itu.noDecoder", "decoder": False}
        return
    r = node("""const G=require(SRC+'/g7221.js');
      run(async()=>{const x=await V.indexEntries(listed(DIR),null,{hash}),f=x.audio.A2[1],bytes=new Uint8Array(await f.file.arrayBuffer());
        const d=I.decode(bytes,f.path), w=I.parseWave(bytes,f.path);
        const frames=new Uint8Array(w.blocks*80); for(let k=0;k<w.blocks;k++) frames.set(bytes.subarray(w.dataAt+k*86+6,w.dataAt+k*86+86),k*80);
        const plain=G.decode(frames,{bitRate:32000,wordOrder:'le'}).pcm;
        let same=0,low=0; for(let i=0;i<plain.length;i++){ if(i<500*320||i>=512*320) same+=(plain[i]&~3)===d.pcm[i]?0:1; low|=d.pcm[i]&3; }
        let rms=0; for(let i=16000;i<32000;i++) rms+=d.pcm[i]**2;
        let q=0; for(let i=503*320;i<509*320;i++) q+=d.pcm[i]**2; const silent=Math.sqrt(q/1920)<20;   // the reference's lost-frame output fades to near silence
        return {frames:d.frames,erased:d.erased,errors:d.errors,differ:same,low,rms:Math.sqrt(rms/16000),silent};});""",
             DIR=made["folder"], SRC=SRC)
    assert r["frames"] == 3000 and r["erased"] == 10 and r["errors"] == 0
    assert r["differ"] == 0 and r["low"] == 0 and r["rms"] > 1000 and r["silent"]


def test_store_plays_minutes_and_lists_short_runs(made):
    if not DECODER:
        r = node("""run(async()=>{const x=await V.indexEntries(listed(DIR),null,{hash}),files=x.audio.A4;
          const store=S.createStore({audio:{A4:files},W0:files[0].start,W1:files[3].start+files[3].duration*1000});
          for(let s=0;s<store.duration;s+=60) await store.readRange('A4',s,Math.min(store.duration,s+60));
          return {bad:store.channels.A4.qa.bad.map(b=>b.reason),message:require(SRC+'/i18n_core.js').t('core.itu.noDecoder')};});""",
                 DIR=made["folder"], SRC=SRC)
        assert len(r["bad"]) == 4 and set(r["bad"]) == {r["message"]}, r
        return
    r = node("""const G=require(SRC+'/g7221.js');global.VDRG7221=G;
      run(async()=>{const x=await V.indexEntries(listed(DIR),null,{hash}),files=x.audio.A4;
        const store=S.createStore({audio:{A4:files},W0:files[0].start,W1:files[3].start+files[3].duration*1000});
        const parts=[];for(let s=0;s<store.duration;s+=60) parts.push(await store.readRange('A4',s,Math.min(store.duration,s+60)));
        const src=parts.flatMap(p=>p.sources).filter((s,i,a)=>a.findIndex(y=>y.file===s.file)===i);
        const q=store.channels.A4.qa;
        return {records:src.length,codecs:[...new Set(src.map(s=>s.codec))],g:src.map(s=>s.g7221&&s.g7221.blocks),gaps:q.gaps.length,bad:q.bad.length};});""",
             DIR=made["folder"], SRC=SRC)
    assert r["records"] == 4 and r["codecs"] == ["g7221"] and r["g"] == [3000, 3000, 2950, 3000]
    assert r["bad"] == 0 and r["gaps"] == 1        # the second missing after the short file
