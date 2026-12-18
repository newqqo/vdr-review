"""Danelec VDR download files (.vee, src/vee.js) on generated data (vee_fixture.py)."""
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
import vee_fixture as VX  # noqa: E402

NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")

HELPERS = """
const fs=require('fs'),nodeCrypto=require('node:crypto');
global.DSP=require(SRC+'/dsp.js');
const V=require(SRC+'/vdr.js'),X=require(SRC+'/vee.js'),S=require(SRC+'/stream.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
let reads=0;
// A file whose slices count their reads, like a browser File.
function counted(blob){const wrap=b=>({size:b.size,slice:(a,z)=>wrap(b.slice(a,z)),arrayBuffer:async()=>{reads++;return b.arrayBuffer();}});return wrap(blob);}
const entry=async(p,name)=>{const b=await fs.openAsBlob(p);return {path:'Case/'+(name||'download.vee'),size:b.size,file:counted(b)};};
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const failSync=f=>{try{f();return null;}catch(e){return e.i18nKey||String(e);}};
const bytesOf=async f=>new Uint8Array(await f.arrayBuffer());
const run=f=>f().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    return VX.make_export(tmp_path_factory.mktemp("vee"))


def test_download_is_indexed_by_period_with_channels_screens_and_layout(made):
    r = node("""run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash});
      return {vee:x.vee,skipped:x.skipped,channelInfo:x.channelInfo,logs:x.logs.map(l=>[l.start,l.format,!!l.prev,!!l.sha256]),
        screens:x.screens.map(s=>[s.unit,s.start]),
        audio:Object.fromEntries(Object.entries(x.audio).map(([k,v])=>[k,v.map(f=>({start:f.start,stamp:f.stamp,frames:f.frames,samples:f.samples,
          codec:f.codec,rate:f.rate,channelId:f.channelId,broken:f.broken,prev:!!f.prev,sha:!!f.sha256,path:f.path}))]))};});""", P=made["file"])
    v, periods = r["vee"], made["periods"]
    assert (v["periods"], v["periods_used"], v["bad_periods"], v["bad_sections"]) == (10, 10, 0, 1)  # the cut-off tag
    assert (v["broken_audio_sections"], v["broken_nmea_sections"], v["without_audio"], v["without_nmea"]) == (1, 0, 0, 0)
    assert v["channels"] == ["A1", "A2", "A3"] and v["screens"] == 40 and v["screen_units"] == ["S1", "S2", "S3", "S4"]
    assert v["audio_format"] == {"codec": "MPEG-2 Layer III", "sample_rate": 16000, "frame_bytes": 108}
    assert r["channelInfo"] == {f"A{n}": {"kind": "Audio", "number": n} for n in (1, 2, 3)}
    for n, ch in enumerate(("A1", "A2", "A3")):
        files = r["audio"][ch]
        assert [f["frames"] for f in files] == [p["frames"] for p in periods]
        assert all(f["codec"] == "mp3" and f["rate"] == 16000 and f["channelId"] == n and f["sha"] for f in files)
        assert [f["stamp"] for f in files] == [p["start"] + p["first_ds"] * 100 for p in periods]
        assert max(abs(f["start"] - p["audio_start"]) for f, p in zip(files, periods)) < 1e-6
        # Decoding continues from the previous period unless that one was damaged; the layout runs are separate.
        assert [f["prev"] for f in files] == [False] + [True] * 8 + [False]
        assert [f["broken"] for f in files] == [p["broken"] for p in periods]
        assert files[0]["path"].startswith("Case/download.vee#audio@") and files[0]["path"].endswith(":" + ch)
    runs = v["alignment"]["A1"]
    assert [x["periods"] for x in runs] == [6, 3, 1] and all(x["max_off_s"] <= 0.25 for x in runs)
    assert r["logs"] == [[p["start"], "vee", k > 0, True] for k, p in enumerate(periods)]
    assert r["screens"][:4] == [["S1", periods[0]["start"] + 1400], ["S2", periods[0]["start"] + 4200],
                                ["S3", periods[0]["start"] + 8800], ["S4", periods[0]["start"] + 6600]]
    # Every byte is accounted for. The record of an unknown type and the record whose tag is cut off are the only data
    # that belongs to no known section; the preamble and the tail after the last period's last block are outside.
    u = v["unread"]
    assert (u["unrecognized"], u["unrecognized_places"], u["outside_periods"]) == (
        made["unread"]["unrecognized"], made["unread"]["places"], made["unread"]["outside"])
    assert u["read"] + u["period_head_rest_and_known_blocks"] + u["padding"] + u["outside_periods"] + u["unrecognized"] == made["bytes"]
    assert u["period_head_rest_and_known_blocks"] > 10 * 980 and u["padding"] > 0 and u["read"] > 0.9 * made["bytes"]


def test_false_markers_in_other_data_are_not_taken_for_sections(made):
    r = node("""run(async()=>{const b=new Uint8Array(fs.readFileSync(P)),out=[];X.scanChunk(b,0,b.length,out);
      const count=t=>out.filter(m=>m.tag===t).length,text=out.filter(m=>m.mime==='text/plain').length;
      return {period:count('period'),nmea:count(0x6f),audio:count(0x4f),screen:count('screen')-text,text};});""",
             P=made["file"])
    # Each period's first block has a false NMEA candidate that passes the header check (the record check rejects it
    # later); the false period and audio markers in the second block fail the fixed header fields. Four screens a period, plus the record whose tag
    # is cut off (rejected when the whole record is read); the tagged text records are found apart from the screens.
    assert r == {"period": 10, "nmea": 20, "audio": 10, "screen": 41, "text": len(VX.CHART_RECORDS) + 1}


def test_audio_is_read_up_to_a_damaged_record(made):
    k, n = VX.DAMAGED
    r = node("""run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash});const f=x.audio.A2[K];
      const s=X.parseAudioSection(await bytesOf(f.file),f.path), c=X.channelFrames(await bytesOf(f.file),1,f.path);
      const whole=X.channelFrames(await bytesOf(x.audio.A2[0].file),1,'w');
      return {records:s.records.length,broken:s.broken,frames:c.frames,frameSize:c.frameSize,rate:c.rate,first:Array.from(whole.bytes.subarray(0,4)),
        bad:failSync(()=>X.parseAudioSection(new Uint8Array(40),'z'))};});""", P=made["file"], K=k)
    assert r == {"records": n, "broken": True, "frames": n * VX.FRAMES_PER_RECORD, "frameSize": 108, "rate": 16000,
                 "first": list(made["streams"][2][:4]), "bad": "core.vee.audio"}


def test_channel_frames_are_the_channels_own_stream(made):
    r = node("""run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash}),out={};
      for (const [ch,files] of Object.entries(x.audio)) {const parts=[];
        for (const f of files.slice(0,3)) parts.push(Buffer.from(X.channelFrames(await bytesOf(f.file),f.channelId,f.path).bytes));
        out[ch]=nodeCrypto.createHash('sha256').update(Buffer.concat(parts)).digest('hex');}
      return out;});""", P=made["file"])
    import hashlib
    frames = sum(p["frames"] for p in made["periods"][:3]) * VX.FRAME_BYTES
    assert r == {f"A{ch}": hashlib.sha256(s[:frames]).hexdigest() for ch, s in made["streams"].items()}


def test_nmea_sentences_take_the_time_of_the_record_holding_their_end(made):
    p2, p3 = made["periods"][2], made["periods"][3]
    r = node("""run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash});
      const l=x.logs[3], own=await bytesOf(l.file), prev=await bytesOf(l.prev.file);
      const joined=X.parseLog(own,l.start,l.path,prev), alone=X.parseLog(own,l.start,l.path,null);
      const ais=y=>y.filter(s=>s.port==='c0').map(s=>[s.t-l.start,s.s]);
      return {joined:ais(joined),alone:ais(alone),skipped:[joined.skipped,alone.skipped],
        gps:joined.filter(s=>s.port==='c4').slice(0,3).map(s=>[s.t-l.start,s.s.slice(0,6),V.checksumOk(s.s)]),
        hdt:joined.filter(s=>s.port==='c6').length, blocks:joined.blocks,
        bad:failSync(()=>X.parseNmeaSection(new Uint8Array(30),'z'))};});""", P=made["file"])
    ais = "!" + VX.AIS + "*" + VX.checksum(VX.AIS)
    # The AIS sentence begun at the end of period 2 is joined to its end at the start of period 3 and takes that time.
    assert r["joined"] == [[0, ais], [5300 + 200, ais]]
    assert r["alone"] == [[5500, ais]] and r["skipped"] == [1, 2]     # binary line; without period 2 also the orphan end
    assert r["gps"] == [[300, "$GPRMC", True], [300, "$GPGGA", True], [300, "$GPZDA", True]]
    assert r["hdt"] == 15 and r["blocks"] == p3["nmea_records"] and r["bad"] == "core.vee.nmea"
    assert p3["start"] - p2["start"] == 15000


def test_screens_are_timed_by_the_period_and_hash_checked(made):
    r = node("""run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash});const s=x.screens[5];
      const info=X.parseScreen(await bytesOf(s.file),s.path,s.start), frame={...s,...info};
      const blob=await X.screenImage(frame,hash), png=new Uint8Array(await blob.arrayBuffer());
      const bad=await fail(X.screenImage({...frame,sha256:'0'.repeat(64)},hash));
      return {unit:info.unit,w:info.width,h:info.height,recv:info.recv-s.start,type:blob.type,sig:Array.from(png.subarray(1,4)),bytes:png.length,
        len:info.image.length,bad,wrong:failSync(()=>X.parseScreen(new Uint8Array(60),'z',0))};});""", P=made["file"])
    assert r["unit"] == "S2" and (r["w"], r["h"]) == (VX.SCREEN_W, VX.SCREEN_H) and r["recv"] == 0
    assert r["type"] == "image/png" and r["sig"] == [0x50, 0x4E, 0x47] and r["bytes"] == r["len"]
    assert r["bad"] == "core.stream.hashMismatch" and r["wrong"] == "core.vdr.screenFormat"


def test_tagged_screens_carry_their_source_time_and_image_type(made):
    r = node("""run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash});
      const out={};
      for(const s of x.screens.filter(s=>s.unit==='S3'||s.unit==='S4').slice(0,2)){
        const info=X.parseScreen(await bytesOf(s.file),s.path,s.start),blob=await X.screenImage({...s,...info},hash);
        const head=Array.from(new Uint8Array(await blob.arrayBuffer()).subarray(0,3));
        out[s.unit]={source:info.source,location:info.location,active:info.active,mime:info.mime,type:blob.type,head,w:info.width,h:info.height,
          early:info.time===null?null:s.start-info.time,offset:info.image.offset};
      }
      const one=x.screens.find(s=>s.unit==='S3'),bytes=await bytesOf(one.file);
      const far=X.parseScreen(bytes,'z',one.start+46000).time,near=X.parseScreen(bytes,'z',one.start+44000).time;
      const broken=bytes.slice();broken[33]=0x7b;
      return {...out,far,near:near!==null,broken:failSync(()=>X.parseScreen(broken,'z',one.start))};});""", P=made["file"])
    s3, s4 = r["S3"], r["S4"]
    assert (s3["source"], s3["location"], s3["active"], s3["mime"], s3["type"]) == ("ECDIS.1", "ECDIS1", "yes", "image/jpeg", "image/jpeg")
    assert s3["head"] == [0xFF, 0xD8, 0xFF] and (s3["w"], s3["h"]) == (VX.SCREEN_W, VX.SCREEN_H) and s3["offset"] > 32
    # The tagged time is 15 s before the period time plus tenths (written into the next period).
    assert s3["early"] == VX.TAGGED_EARLY_S * 1000
    assert (s4["source"], s4["location"], s4["active"], s4["mime"], s4["early"]) == ("Xband.2", "No.2", "standby", "image/png", None)
    assert s4["head"] == [0x89, 0x50, 0x4E] and (s4["w"], s4["h"]) == (VX.SCREEN_W, VX.SCREEN_H)
    # A tagged time more than 60 s from the receive time is not used; a tag that is not JSON is refused.
    assert r["far"] is None and r["near"] is True and r["broken"] == "core.vdr.screenFormat"


def test_chart_records_give_each_ecdis_screen_the_charts_in_use(made):
    r = node("""run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash});
      const records=[];for(const t of x.screenTexts)records.push(X.parseText(await bytesOf(t.file),t.path,t.start));
      const shots={S3:[],S4:[]};
      for(const s of x.screens.filter(s=>s.unit in shots)){const f=X.parseScreen(await bytesOf(s.file),s.path,s.start);
        shots[s.unit].push(X.chartsAt(records,f.source,f.time??f.recv).map(c=>c.id));}
      const one=x.screenTexts[0],bytes=await bytesOf(one.file),broken=bytes.slice();broken[33]=0x7b;
      const image=await bytesOf(x.screens.find(s=>s.unit==='S3').file);
      return {records:records.map(r=>[r.unit,r.source,r.recv-r.at,r.charts]),shots,
        broken:failSync(()=>X.parseText(broken,'z',one.start)),notScreen:failSync(()=>X.parseScreen(bytes,'z',one.start)),
        notText:failSync(()=>X.parseText(image,'z',one.start))};});""", P=made["file"])
    first, second = (VX.CHART_RECORDS[k] for k in sorted(VX.CHART_RECORDS))
    as_dict = lambda charts: [{"id": c, "edition": e, "update": u} for c, e, u in charts]
    early = VX.TAGGED_EARLY_S * 1000
    # Two chart lists, written when the charts change, and a text record that is not a chart list (no charts, not damaged).
    assert r["records"] == [["S3", "ECDIS.1", early, as_dict(first)], ["S3", "ECDIS.1", early, as_dict(second)], ["S3", "ECDIS.1", early, None]]
    # Each ECDIS screen takes the latest list at or before its time: none before the first one (its screen comes 0.2 s
    # earlier in the same period), the first list until the second, and the text record that is not a chart list changes nothing.
    ids = lambda charts: [c[0] for c in charts]
    changed = sorted(VX.CHART_RECORDS)[1]
    assert r["shots"]["S3"] == [[]] + [ids(first)] * (changed) + [ids(second)] * (VX.PERIODS - changed - 1)
    assert r["shots"]["S4"] == [[]] * VX.PERIODS
    # A text record whose tag is not JSON is refused; a text record is not a screen, and a screen is not a text record.
    assert r["broken"] == r["notScreen"] == r["notText"] == "core.vdr.screenFormat"


def test_kept_index_is_reused_and_a_changed_one_is_read_again(made):
    r = node("""run(async()=>{
      const first=await V.indexEntries([await entry(P)],null,{hash});
      const known=new Map([[first.veeFiles[0].path,{vee:first.veeFiles[0].info}]]);
      reads=0; const again=await V.indexEntries([await entry(P)],null,{hash,known}); const reused=reads;
      const info=JSON.parse(JSON.stringify(first.veeFiles[0].info)); info.periods[0].audio.frames=-1;
      reads=0; const changed=await V.indexEntries([await entry(P)],null,{hash,known:new Map([[first.veeFiles[0].path,{vee:info}]])});
      // An index kept by an earlier version (no format mark) lacks the tagged screens and is read again.
      const older=JSON.parse(JSON.stringify(first.veeFiles[0].info)); delete older.format;
      const old=await V.indexEntries([await entry(P)],null,{hash,known:new Map([[first.veeFiles[0].path,{vee:older}]])});
      // One without the counts of what is not read is read again too.
      const uncounted=JSON.parse(JSON.stringify(first.veeFiles[0].info)); delete uncounted.periods[3].unread;
      const recount=await V.indexEntries([await entry(P)],null,{hash,known:new Map([[first.veeFiles[0].path,{vee:uncounted}]])});
      return {reused:[again.vee.reused_index,reused],changed:[changed.vee.reused_index,reads>0],old:[old.vee.reused_index,old.vee.screens],
        recount:[recount.vee.reused_index,recount.vee.unread.unrecognized===first.vee.unread.unrecognized],
        same:JSON.stringify(again.vee.alignment)===JSON.stringify(first.vee.alignment)&&JSON.stringify(again.audio.A1.map(f=>f.sha256))===JSON.stringify(first.audio.A1.map(f=>f.sha256))};});""",
             P=made["file"])
    assert r == {"reused": [True, 0], "changed": [False, True], "old": [False, 40], "recount": [False, True], "same": True}


def test_bytes_between_read_sections_are_sorted_into_padding_known_blocks_and_unrecognized_data():
    r = node("""run(async()=>{
      const B=(...parts)=>Uint8Array.from(parts.flat()), Z=n=>Array(n).fill(0), D=(n,v=7)=>Array(n).fill(v);
      const M3F=[0x3f,6,0xfc,0x4a,0x30,7,0xfc,0x4a], M5F=[0x5f,1,0xfc,0x4a,0x50,1,0xfc,0x4a], END=[0xef,1,0xfc,0x4a,0xe0,1,0xfc,0x4a];
      const G=X.BLOCK_GAP, MAX=X.MAX_BLOCK, s=(b,last)=>X.sortGap(b,last);
      return {
        zeros:s(B(Z(50))),
        block:s(B(Z(10),M3F,D(30),Z(5),D(3),Z(20))),
        // A block's own zeros (shorter than BLOCK_GAP) stay inside it; a run of BLOCK_GAP zeros ends it.
        inner:s(B(M3F,D(10),Z(G-1),D(10),Z(G),D(4))),
        unknown:s(B(Z(3),D(40),Z(3))),
        twoRuns:s(B(D(5),Z(G),D(6))),
        beforeBlock:s(B(D(40),Z(2),M3F,D(2))),
        tooLong:s(B(M5F,D(MAX+100))),
        // Data after a 5F block's end: in the last period it is the file tail, elsewhere it belongs to no known section.
        endLast:s(B(M5F,D(20),END,Z(4),D(9),Z(3)),true),
        endMiddle:s(B(M5F,D(20),END,Z(4),D(9),Z(3)),false),
        // In the last period a run of BLOCK_GAP zeros starts the tail, block or not.
        tailLast:s(B(D(8),Z(G),D(9)),true)};});""")
    gap = 4096
    pad = lambda **k: {"padding": 0, "known": 0, "unknown": 0, "places": 0, "outside": 0, **k}
    assert r["zeros"] == pad(padding=50)
    assert r["block"] == pad(padding=30, known=8 + 30 + 5 + 3)
    assert r["inner"] == pad(padding=gap, known=8 + 10 + gap - 1 + 10, unknown=4, places=1)
    assert r["unknown"] == pad(padding=6, unknown=40, places=1)
    assert r["twoRuns"] == pad(padding=gap, unknown=11, places=2)
    assert r["beforeBlock"] == pad(padding=2, unknown=40, places=1, known=10)
    assert r["tooLong"] == pad(known=64 * 1024, unknown=8 + 100, places=1)
    assert r["endLast"] == pad(known=8 + 20 + 8, outside=4 + 9 + 3)
    assert r["endMiddle"] == pad(known=8 + 20 + 8, padding=4 + 3, unknown=9, places=1)
    assert r["tailLast"] == pad(unknown=8, places=1, outside=gap + 9)


def test_verification_groups_adjacent_periods_and_retries_only_original_ranges(made):
    got = node("""
run(async()=>{
 const assert=require('node:assert/strict');
 const group=fs.readFileSync(P),blob=new Blob(Array(4).fill(group));
 async function load(mode){
  let calls=0,total=0,windows=0;
  const file={size:blob.size,slice(a,z){
   const b=blob.slice(a,z);
   return {size:b.size,async arrayBuffer(){
    total+=b.size;calls++;
    if(calls>1&&b.size>512*1024){
     assert.ok(b.size<=2*1024**2);windows++;
     if(mode==='fail'||mode==='fatal')throw Error('wide range');
     if(mode==='short')return new ArrayBuffer(0);
    }
    if(mode==='fatal'&&calls>1&&b.size===48)throw Error('original range');
    return b.arrayBuffer();
   }};
  }};
  const progress=[],x=await V.indexEntries([{file,size:blob.size,path:'s.vee'}],
   (...pair)=>progress.push(pair),{hash});
  return {calls,total,windows,data:[x.vee,x.veeFiles,progress]};
 }
 const best=await load('ok'),retry=await load('fail'),short=await load('short');
 assert.deepEqual(best.data,retry.data);assert.deepEqual(short.data,best.data);
 for(const p of best.data[1][0].info.periods)
  for(const s of [p.audio,p.nmea,...p.screens,...p.texts])
   assert.equal(s.sha256,await hash(await blob.slice(s.at,s.end).arrayBuffer()));
 return {bounded:best.total<=2*blob.size,calls:best.calls,windows:best.windows,
   direct:retry.calls>300,message:await fail(load('fatal')),periods:best.data[0].periods};
});
""", P=made["file"])
    assert got["periods"] == 40 and got["windows"] >= 3
    assert got["bounded"] and got["calls"] <= 6 and got["direct"]
    assert got["message"] == "Error: original range"


def test_other_recordings_beside_a_download_file_are_refused(made, tmp_path):
    r = node("""run(async()=>({two:await fail(V.indexEntries([await entry(P,'a.vee'),await entry(P,'b.vee')],null,{hash})),
      mixed:await fail(V.indexEntries([await entry(P),{path:'Case/Audio/202610231000/A1100000.dat',size:16,file:{size:16,arrayBuffer:async()=>new ArrayBuffer(16)}}],null,{hash})),
      listed:[V.listedPath('x/y.vee'),V.recognizedPath('x/Y.VEE'),V.recognizedPath('x/._y.vee')]}));""", P=made["file"])
    assert r == {"two": "core.vdr.multipleRoots", "mixed": "core.vdr.multipleRoots", "listed": [True, True, False]}


def test_store_decodes_each_period_after_the_previous_periods_frames(made, tmp_path):
    for ch, s in made["streams"].items():
        (tmp_path / f"stream{ch}.mp3").write_bytes(s)
    r = node("""const M=require(SRC+'/mp3.js');global.VDRMp3=M;global.VDRVee=X;
      run(async()=>{const x=await V.indexEntries([await entry(P)],null,{hash}),out={};
      for (const ch of ['A1','A3']) {
        const files=x.audio[ch], last=files[files.length-1];
        const store=S.createStore({audio:{[ch]:files},W0:files[0].start,W1:last.start+last.duration*1000});
        const whole=M.decode(new Uint8Array(fs.readFileSync(TMP+'/stream'+ch.slice(1)+'.mp3')),'w').pcm;
        const parts=[];for(let s=0;s<store.duration;s+=60) parts.push(await store.readRange(ch,s,Math.min(store.duration,s+60)));
        const pcm=Int16Array.from(parts.flatMap(y=>Array.from(y.pcm)));
        const files_out=[];
        for (const [k,f] of files.entries()) {
          const at=Math.round((f.start-files[0].start)*16000/1000), first=FIRST[k]*576;
          let diffs=0, early=0;
          for (let i=0;i<f.samples && at+i<pcm.length;i++) { const d=Math.abs(pcm[at+i]-whole[first+i]); if (i<(f.prev?1152:8*576)) early=Math.max(early,d); else if (d>1) diffs++; }
          files_out.push([diffs,early]);
        }
        const sources=parts.flatMap(y=>y.sources).filter((s,i,a)=>a.findIndex(z=>z.file===s.file)===i);
        out[ch]={files:files_out,primed:sources.map(s=>!!(s.vee&&s.vee.previous_period_frames)),bad:store.channels[ch].qa.bad.length};
      }
      // A changed previous period stops the decode, like a changed period itself.
      const files=x.audio.A1, original=files[0].file;
      files[0].file={size:original.size,slice:original.slice,arrayBuffer:async()=>{const b=new Uint8Array(await original.arrayBuffer());b[300]^=1;return b.buffer;}};
      const store=S.createStore({audio:{A1:files.slice(1,2)},W0:files[1].start,W1:files[1].start+1000});
      out.changedPrevious=await fail(store.readRange('A1',0,1));
      return out;});""", P=made["file"], TMP=tmp_path.as_posix(), SRC=SRC, FIRST=[p["first_frame"] for p in made["periods"]])
    for ch in ("A1", "A3"):
        c = r[ch]
        assert c["bad"] == 0 and all(d == 0 for d, _ in c["files"]), (ch, str(c["files"]))
        # Periods that continue the previous one match the continuous decode from their first sample; the period after
        # the damaged one starts without the bit reservoir and the overlap, so only its first 8 frames may differ.
        assert all(e <= 1 for k, (_, e) in enumerate(c["files"]) if k not in (0, 9)), (ch, c["files"])
        assert c["primed"] == [False] + [True] * 8 + [False], (ch, c["primed"])
    assert r["changedPrevious"] == "core.stream.hashMismatch"


def test_a_download_file_dropped_on_its_own_is_read_by_its_bare_name(made):
    """A dropped .vee file has no folder in its path (#59); two of them are listed as two recordings (#57)."""
    r = node("""run(async()=>{const one=await entry(P);one.path='download.vee';
      const two=[one,{...one,path:'second.vee'}];
      const x=await V.indexEntries([one],null,{hash}),found=await V.findSources(two);
      return {channels:Object.keys(x.audio).sort(),periods:x.vee.periods,files:[...new Set(Object.values(x.audio).flat().map(f=>f.path.split('#')[0]))],
        found:found.map(s=>[s.format,s.file,s.audio]),picked:V.sourceEntries(two,found,found[1]).map(e=>e.path)};});""", P=made["file"])
    assert r["channels"] == ["A1", "A2", "A3"] and r["periods"] == 10 and r["files"] == ["download.vee"]
    assert r["found"] == [["vee", "download.vee", 1], ["vee", "second.vee", 1]] and r["picked"] == ["second.vee"]
