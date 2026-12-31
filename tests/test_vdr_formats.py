"""Synthetic format guards only; these tests do not certify JRC model support."""
import csv
import io
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")

HELPERS = """
function adts(rate=16000, channels=1, profile=2) {
  const index={16000:8,8000:11,12000:9}[rate];
  return Uint8Array.from([0xff,0xf1,((profile-1)<<6)|(index<<2)|(channels>>2),
    (channels&3)<<6,1,0x1f,0xfc,0]);
}
function aac({channel='A1',stamp='2026102309123456',payload=adts()}={}) {
  const b=new Uint8Array(80+payload.length), view=new DataView(b.buffer);
  b.set(Buffer.from('VoyageDtRec '+stamp));
  b.set([0xff,0xff,channel[0]==='A'?1:2,0],44);
  view.setUint32(48,payload.length,false); b.set(Buffer.from(stamp),52);
  b.set(Buffer.from(channel),68); b.set(payload,72); b.set([0,0,13,10,0,0,13,10],b.length-8);
  return b;
}
function g726(length=315000) {
  const b=new Uint8Array(length+34); b.set(Buffer.from('VoyageDtRec ~'));
  new DataView(b.buffer).setUint32(26,length+2,false); b.set([13,10],30); b.set([13,10],b.length-2);
  return b;
}
function entry(path,bytes) { return {path,size:bytes.length,file:{size:bytes.length,arrayBuffer:async()=>bytes.slice().buffer}}; }
function failure(fn) { try { fn(); return null; } catch(e) { return e.message; } }
async function failureAsync(fn) { try { await fn(); return null; } catch(e) { return e.message; } }
"""


def run_node(code):
    result = subprocess.run(
        [NODE, "-e", f"const V=require('{SRC}/vdr.js');\n{HELPERS}\n{code}"],
        check=True, capture_output=True, text=True, encoding="utf-8",
    )
    return json.loads(result.stdout)


def test_aac_container_uses_record_timestamp_and_keeps_payload():
    result = run_node("""
const source=aac(), r=V.readAudioRecord(source,'A1');
console.log(JSON.stringify({codec:r.codec,channel:r.channel,rate:r.rate,frames:r.frames,
  samples:r.samples,duration:r.duration,start:r.start,stamp:r.recordedTimestamp,
  payload:[...r.payload],unmodified:source.length===88}));
""")
    assert result == {
        "codec": "aac", "channel": "A1", "rate": 16000, "frames": 1,
        "samples": 1024, "duration": .064, "start": 1792746754560,
        "stamp": "2026102309123456", "payload": [255, 241, 96, 64, 1, 31, 252, 0],
        "unmodified": True,
    }


def test_aac_vhf_rate_and_multiple_frame_duration():
    result = run_node("""
const p=new Uint8Array([...adts(8000),...adts(8000)]),r=V.readAudioRecord(aac({channel:'C2',payload:p}),'C2');
console.log(JSON.stringify({rate:r.rate,frames:r.frames,samples:r.samples,duration:r.duration}));
""")
    assert result == {"rate": 8000, "frames": 2, "samples": 2048, "duration": .256}


def test_adts_header_offsets_and_mixed_separators_on_long_records():
    result = run_node(r"""
(async()=>{
  const payload=new Uint8Array(235*8);
  for(let i=0;i<235;i++)payload.set(adts(),8*i);
  const raw=aac({payload}), rec=V.readAudioRecord(raw,'A1');
  const paths=['Audio/202610230900/A1_00.dat','s\\audio/202610230900\\A1_02.dat',
    's/AUDIO\\202610230900/a1_03.DAT','s\\LOG/202610230900\\L0120000.log'];
  const index=await V.indexEntries(paths.slice(1,3).map(p=>entry(p,raw)));
  const errors=[];
  for(let n=1;n<=6;n++){
    const bad=aac({payload:payload.slice(0,234*8+n)});
    try{V.readAudioRecord(bad,'A1')}catch(e){errors.push([e.i18nKey,e.i18nParams.position])}
  }
  console.log(JSON.stringify({paths:paths.map(V.recognizedPath),frames:rec.frames,
    hex:rec.headerHex===Buffer.from(raw.subarray(0,72)).toString('hex'),errors,
    index:index.audio.A1.map(f=>[f.folder,f.frames])}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result == {
        "paths": [True] * 4, "frames": 235, "hex": True,
        "errors": [["core.vdr.adtsHeader", 1872]] * 6, "index": [["202610230900", 235]] * 2,
    }


@pytest.mark.parametrize("mutation", [
    "b=b.slice(0,-1)",
    "b[48]=1",
    "b[b.length-1]=0",
    "b[27]=49",  # container timestamps disagree
    "b[69]=50",  # recorded A2 disagrees with expected A1
    "b[46]=2",  # VHF record type with microphone channel
    "b[70]=1",
    "b[74]=(b[74]&0xc3)|(9<<2)",  # unobserved MIC 12 kHz
    "b[75]=0x80",  # two channels rather than mono
    "b[77]=0xff",  # impossible ADTS length
    "b[78]|=1",  # multiple raw data blocks
    "b[74]&=0x3f",  # unvalidated AAC Main profile, not LC
    "b[72]=0xfe",
])
def test_aac_rejects_truncation_inconsistent_metadata_and_unknown_layout(mutation):
    result = run_node(f"""
let b=aac(); {mutation};
console.log(JSON.stringify({{error:failure(()=>V.readAudioRecord(b,'A1'))}}));
""")
    assert result["error"]


@pytest.mark.parametrize("stamp", [
    "2026023009123456", "2026102324123456", "2026102309603456", "2026102309126056",
])
def test_aac_dates_are_rejected_instead_of_normalized(stamp):
    result = run_node(f"console.log(JSON.stringify({{error:failure(()=>V.readAudioRecord(aac({{stamp:'{stamp}'}}),'A1'))}}));")
    assert "日期或時間無效" in result["error"]


def test_g726_strict_channel_rate_and_minute_length_not_length_voting():
    result = run_node("""
const mic=V.readAudioRecord(g726(),'A1'),vhf=V.readAudioRecord(g726(180000),'C1');
console.log(JSON.stringify({mic:[mic.codec,mic.rate,mic.duration,mic.samples],vhf:[vhf.rate,vhf.duration],
  errors:[()=>V.readAudioRecord(g726(360000),'A1'),()=>V.readAudioRecord(g726(180000),'A1'),
    ()=>V.readAudioRecord(g726(),'C1'),()=>V.readAudioRecord(g726(314999),'A1'),
    ()=>V.readAudioRecord(g726(),'A0'),()=>V.readAudioRecord(g726()),
    ()=>V.readAudioRecord(new Uint8Array(20),'A1')].map(f=>failure(f))}));
""")
    assert result["mic"] == ["g726", 14000, 60, 840000]
    assert result["vhf"] == [8000, 60]
    assert all(result["errors"])


def test_g726_payload_is_not_mistaken_for_aac_marker():
    result = run_node("""
const b=g726();b[44]=255;b[45]=255;
console.log(JSON.stringify({codec:V.readAudioRecord(b,'A1').codec}));
""")
    assert result == {"codec": "g726"}


def test_async_index_supports_both_layouts_without_using_aac_folder_time():
    result = run_node("""
(async()=>{
  const modern=await V.indexEntries([entry('Ship/Internal_Storage/audio/202610221200/A1_record.dat',aac())]);
  const old=await V.indexEntries([entry('Ship/Audio/202610230900/A1123456.dat',g726()),
    {path:'Ship/Log/202610230900/L0120000.log'}, {path:'Ship/readme.txt'}]);
  const a=modern.audio.A1[0], b=old.audio.A1[0];
  console.log(JSON.stringify({modern:[a.start,a.codec,a.rate,a.duration,a.frames],
    old:[b.start,b.codec,b.rate,b.duration],logs:old.logs.length,skipped:old.skipped}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result["modern"] == [1792746754560, "aac", 16000, .064, 1]
    assert result["old"] == [1792746754560, "g726", 14000, 60]
    assert result["logs"] == 1 and result["skipped"] == ["Ship/readme.txt"]


def test_aac_path_detection_and_metadata_share_the_exact_last_component():
    result = run_node(r"""
(async()=>{
 const folder='200001010000',prefix='T/Internal_storage\\AuDiO/'+folder;
 const paths=['A1_.dat','A1_/clip.dat','A1_\\clip.dat','A1_x\r.dat','A1_y\n.dat',
   'A1_x\u2028.dat','A1_x\u2029.dat','A1_.dat.dat','A1_ .DaT','a1_聲音.dat'].map(p=>prefix+'/'+p);
 const records=paths.map(path=>entry(path,aac()));
 records.push(entry('T\\audio\\'+folder+'\\A1_more.DAT',aac()),entry('T/init/vdrinfo.dat',Uint8Array.of(1)));
 const index=await V.indexEntries(records);
 const noRoot=await V.indexEntries([entry('audio/'+folder+'/A1_.dat.dat',aac())]);
 const bad=await failureAsync(()=>V.indexEntries([records.at(-2),entry('T/audio/200002300000/A1_x.dat',aac())]));
 console.log(JSON.stringify({recognised:paths.map(p=>V.recognizedPath(p)),
   names:index.audio.A1.map(f=>f.name).sort(),folders:index.audio.A1.map(f=>f.folder),config:index.config.path,
   noRoot:noRoot.audio.A1[0].name,bad}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result["recognised"] == [False] * 7 + [True] * 3
    assert result["names"] == sorted(["A1_.dat.dat", "A1_ .DaT", "a1_聲音.dat", "A1_more.DAT"])
    assert result["folders"] == ["200001010000"] * 4
    assert result["config"] == "T/init/vdrinfo.dat"
    assert result["noRoot"] == "A1_.dat.dat"
    assert "200002300000" in result["bad"]


def test_async_index_rejects_mixed_roots_bad_lengths_and_mislabelled_containers():
    result = run_node("""
(async()=>{
  const mixed=await failureAsync(()=>V.indexEntries([
    entry('Ship1/Audio/202610230900/A1123456.dat',g726()),
    entry('Ship2/Internal_Storage/audio/202610230900/A1_record.dat',aac())]));
  const size=await failureAsync(()=>V.indexEntries([entry('Ship/Audio/202610230900/A1123456.dat',g726(360000))]));
  const mismatch=await failureAsync(()=>V.indexEntries([entry('Ship/Internal_Storage/audio/202610230900/A2_record.dat',aac())]));
  const layout=await failureAsync(()=>V.indexEntries([entry('Ship/Internal_Storage/audio/202610230900/A1_record.dat',g726())]));
  console.log(JSON.stringify({mixed,size,mismatch,layout}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert "多份 VDR" in result["mixed"]
    assert "60 秒" in result["size"]
    assert "聲道" in result["mismatch"]
    assert "容器不符" in result["layout"]


@pytest.mark.parametrize("path", [
    "S/Audio/202602300900/A1123456.dat", "S/Audio/202610232400/A1123456.dat",
    "S/Audio/202610230960/A1123456.dat", "S/Audio/202610230900/A1603456.dat",
    "S/Audio/202610230900/A1126056.dat", "S/Log/202602300900/L0120000.log",
])
def test_legacy_path_dates_are_rejected_instead_of_normalized(path):
    result = run_node(f"console.log(JSON.stringify({{error:failure(()=>V.classify([{{path:'{path}'}}]))}}));")
    assert result["error"]


def test_audio_run_boundaries_match_the_full_spread_at_each_prefix():
    result = run_node("const src=" + json.dumps(SRC) + ";\n" + r"""
const assert=require('node:assert/strict');
let seed=42,checked=0;
const rand=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0);
for(const kind of ['hldb','itu','vee']){
 const api=require(src+'/'+kind+'.js'),named=kind==='hldb',clock=named?'nameT':'stamp';
 const limit=named?2:.5,step=named?300:kind==='itu'?60:15,rate=named?22050:16000;
 function file(i){
   const t=Date.UTC(2000,0,1)+i*step*1000;
   return {name:'f'+i,nameT:t,stamp:t,period:t,samples:step*rate};
 }
 function check(files){
   const bounds=run=>{
     let n=0;
     const diffs=run.map(f=>{const d=n-(f[clock]-run[0][clock])*rate/1000;n+=f.samples;return d});
     return [Math.min(...diffs),Math.max(...diffs)];
   };
   const groups=[];
   for(const f of files){
     const prev=groups.at(-1)||[],[a,b]=bounds([...prev,f]);
     if(!prev.length||(kind==='vee'&&prev.at(-1).broken)||b-a>limit*rate)groups.push([f]);
     else prev.push(f);
   }
   const actual=api.layoutChannel(files,rate);
   assert.equal(actual.length,groups.length);
   groups.forEach((run,i)=>{
     const [a,b]=bounds(run),off=named?rate/2-(a+b)/2:-(a+b)/2;
     let n=0;
     for(const f of run){assert.equal(f.start,run[0][clock]+(off+n)*1000/rate);n+=f.samples}
     assert.equal(actual[i].files??actual[i].periods,run.length);
     assert.equal(actual[i].offset_s,+(off/rate).toFixed(4));
     assert.equal(actual[i].max_off_s,+((b-a)/2/rate).toFixed(4));
   });
   checked++;
 }
 check([]);
 for(const sign of [-1,1])for(const extra of [-1,0,1]){
   const first=file(0);first.samples+=sign*(rate*limit+extra);
   check([first,file(1),{...file(2),broken:true},file(3)]);
 }
 for(let k=0;k<80;k++){
   check(Array.from({length:50},(_,i)=>{
     const f=file(i);f[clock]+=(rand()%201-100)+(rand()%19===0?4000:0);
     f.samples+=rand()%501-250;f.broken=rand()%17===0;
     return f;
   }));
 }
 let reads=0;
 const long=Array.from({length:3600},(_,i)=>({...file(i),get samples(){reads++;return step*rate}}));
 assert.equal(api.layoutChannel(long,rate).length,1);
 assert.ok(reads<=4*long.length);
}
console.log(checked);
""")
    assert result == 261


def test_navigation_drops_invalid_status_ranges_and_nonfinite_values():
    result = run_node("""
const sentences=[
 '$GPGGA,091234,2230.0,N,12015.0,E,0,08,1,0,M,0,M,,',
 '$GNGNS,091234,2230.0,N,12015.0,E,NN,08,1,0,0,,',
 '$GPRMC,091234,V,2230.0,N,12015.0,E,5,40,231026,,,A',
 '$GPRMC,091234,A,2230.0,N,12015.0,E,5,40,231026,,,N',
 '$GPVTG,40,T,,M,5,N,,K,N', '$VRTHS,60,V', '$VRHDT,360.1,T',
 '$VRHDT,Infinity,T', '$VRHDT,NaN,T', '$VRVBW,4,0,V,0,0,V',
 '$GPGGA,091234,2261.0,N,12015.0,E,1,08,1,0,M,0,M,,',
 '$GPGGA,091234,2230.0,Q,12015.0,E,1,08,1,0,M,0,M,,',
 '$GPGGA,091234,9130.0,N,12015.0,E,1,08,1,0,M,0,M,,',
 '$GPRMC,091234,A,2230.0,N,18115.0,E,-1,361,231026,,,A',
 '$GPZDA,091234,30,02,2026,00,00', '$VRHDT,60,T*ZZ'];
const bad=V.navSeries(sentences.map((s,i)=>({t:i*1000,s})));
const good=V.navSeries([
 {t:0,s:'$GPGGA,091234,2230.0,N,12015.0,E,1,08,1,0,M,0,M,,'},
 {t:0,s:'$VRTHS,60,A'}, {t:0,s:'$GPVTG,40,T,,M,5,N,,K,A'},
 {t:0,s:'$VRVBW,-2,0,A,0,0,V'}, {t:Infinity,s:'$VRHDT,80,T'}]);
const pts=(n)=>Object.fromEntries(Object.entries(n.points).map(([k,p])=>[k,[Array.from(p.t),Array.from(p.v)]]));
console.log(JSON.stringify({bad:{series:bad.series,zdaOffsets:bad.zdaOffsets,points:pts(bad)},good:{series:good.series,zdaOffsets:good.zdaOffsets,points:pts(good)}}));
""")
    empty = {"hdg": [[], []], "cog": [[], []], "sog": [[], []], "stw": [[], []]}
    assert result["bad"] == {"series": [], "zdaOffsets": [], "points": empty}
    assert result["good"] == {"series": [{"utc": 0, "lat": 22.5, "lon": 120.25,
                                            "hdg": 60, "cog": 40, "sog": 5, "stw": -2}],
                               "zdaOffsets": [],
                               "points": {"hdg": [[0], [60]], "cog": [[0], [40]], "sog": [[0], [5]], "stw": [[0], [-2]]}}


def test_value_at_play_position_is_the_last_one_received_never_a_later_one():
    # A turning ship: heading sentences 10 times a second, out of order on input. The per-second series keeps the last one
    # in each second (for charts); the play-position value must be the last one received at or before that moment.
    result = run_node("""
const recs=[];
for(let i=0;i<40;i++)recs.push({t:1000000+i*100,s:'$HEHDT,'+(80-i*0.1).toFixed(1)+',T'});
recs.push({t:1010000,s:'$GPVTG,40,T,,M,5,N,,K,A'});
recs.reverse();
const n=V.navSeries(recs), at=(k,ms)=>V.navAt(n,k,ms);
console.log(JSON.stringify({second:n.series.find(o=>o.utc===1001).hdg,
  exact:at('hdg',1001250), before:at('hdg',999999), old:at('hdg',1005999), older:at('hdg',1009999),
  sog:at('sog',1012000), early:at('sog',1007000), none:at('cog',1003000), missing:at('stw',1001000)}));
""")
    assert result["second"] == 79            # last in record order (input was reversed)
    assert result["exact"] == [78.8, 0]       # the sample at 1001.2 s, not a later one
    assert result["before"] is None           # no look-ahead even one millisecond before a report
    assert result["old"] == [76.1, -2]        # 2.1 s old: whole seconds
    assert result["older"] is None            # more than 6 s without a sentence
    assert result["sog"] == [5, -2] and result["early"] is None
    assert result["none"] is None and result["missing"] is None



def test_hull_heading_uses_the_nearest_report_on_either_side_but_the_panel_never_looks_ahead():
    # Heading every 8 s, 300 ms past the second. The hull model interpolates between reports anyway, so a report
    # up to 3 s either way may serve it; the ship-state panel keeps the past-only rule.
    result = run_node("""
const recs=[];for(let k=0;k<20;k++)recs.push({t:1000000+k*8000+300,s:'$HEHDT,'+(90+k)+'.0,T'});
const n=V.navSeries(recs),near=ms=>V.navNearestAt(n,'hdg',ms,3000)?.value??null;
const covered=[];for(let s=1000;s<=1150;s++)if(near(s*1000)!=null)covered.push(s);
let gaps=0;for(let i=1;i<covered.length;i++)if(covered[i]-covered[i-1]>5)gaps++;
console.log(JSON.stringify({before:near(1003000),after:near(1006000),tie:V.navNearestAt({points:{hdg:{t:[0,2000],v:[1,2]}}},'hdg',1000,3000).value,
 far:near(1004400),panel:V.navSampleAt(n,'hdg',1007800,2000),gaps,first:covered[0],missing:V.navNearestAt(n,'cog',1000000,3000)}));
""")
    assert result["before"] == 90 and result["after"] == 91   # 2.7 s after 1000.3 s; 2.3 s before 1008.3 s
    assert result["tie"] == 1                                 # equal distance: the earlier report
    assert result["far"] is None                              # 3.9 s from the nearest report
    assert result["panel"] is None                            # the panel still never uses the report 0.5 s ahead
    assert result["gaps"] == 0 and result["first"] == 1000
    assert result["missing"] is None



def test_parallel_reads_keep_input_order_stay_bounded_and_stop_starting_after_an_error():
    result = run_node("""
(async()=>{
 let active=0,peak=0;const started=[];
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),progress=[];
 const out=await V.mapLimit([5,1,4,2,3,0,6,7,8,9],3,async(x,i)=>{started.push(i);active++;peak=Math.max(peak,active);await wait(x*3);active--;return x*10;},(d,t)=>progress.push(d+'/'+t));
 const seen=[];let error='';
 try{await V.mapLimit([0,1,2,3,4,5,6,7,8,9],2,async x=>{seen.push(x);await wait(2);if(x===1)throw new Error('bad '+x);return x;});}catch(e){error=e.message;}
 await wait(30);
 console.log(JSON.stringify({out,peak,progress:progress.at(-1),count:progress.length,error,seen:seen.length,limit:V.READ_CONCURRENCY,empty:await V.mapLimit([],4,async()=>1)}));
})();
""")
    assert result["out"] == [50, 10, 40, 20, 30, 0, 60, 70, 80, 90]
    assert result["peak"] == 3 and result["progress"] == "10/10" and result["count"] == 10
    assert result["error"] == "bad 1" and result["seen"] <= 4     # no new item starts after the failure
    assert result["limit"] == 8 and result["empty"] == []


def test_prefetch_bounds_ready_and_running_files_and_surfaces_the_first_source_error():
    result = run_node(r"""
(async()=>{
 const limit=V.READ_CONCURRENCY,entries=Array.from({length:40},(_,i)=>i);
 async function check(size){
  let n=0,peak=0;
  const seen=[],fn=async k=>{peak=Math.max(peak,++n);if(!k)await new Promise(r=>setTimeout(r,5));return k;};
  for await(const {item,result} of V.orderedReads(entries,fn,()=>size)){
   if(item!==result)throw Error('wrong item');
   seen.push(item);n--;
  }
  return [peak,seen.every((x,k)=>x===k),seen.length];
 }
 const started=[],seen=[];let error;
 async function fail(i){
  started.push(i);
  if(i===1){await new Promise(r=>setTimeout(r,10));throw Error('first');}
  if(i===2)throw Error('later');
  return i;
 }
 try{for await(const r of V.orderedReads(entries,fail,()=>1))seen.push(r.item);}
 catch(e){error=e.message;}
 console.log(JSON.stringify({small:await check(1),big:await check(6*2**20),huge:await check(2**25),
  unknown:await check(),error,seen,bounded:started.length<=limit}));
})();
""")
    assert result == {"small": [8, True, 40], "big": [2, True, 40], "huge": [1, True, 40],
                      "unknown": [1, True, 40], "error": "first", "seen": [0], "bounded": True}


def test_sentence_checks_are_shared_only_with_the_summary_of_the_same_input():
    result = run_node(r"""
const assert=require('node:assert/strict');
const texts=['$GPRMC,000000,A,0100,N,00100,E,3,7,010100,,,A','$GPHDT,7,T',
 '$GPROT,0.12,A','$GPRSA,1,A,1,A','!AIVDM,1,1,,A,100000@'+'0'.repeat(21)+',0',
 '$GPZDA,120000,01,01,2000','$ABCDE,,','$S,1','$A1234567,1','!12345,',
 '$A,1,B,1','$A*,124','$A\x81B12,1','$Z1234*98','$1X2,3,','$DTDTM,W84,,,,,,,W84'];
const records=[];
for(const port of [1,'1','number:1',null,undefined,0,'c1','c01']){
  for(const s of texts){
    let check=0;
    for(let k=1;k<s.length;k++)check^=s.charCodeAt(k);
    const hex=n=>n.toString(16).padStart(2,'0');
    for(const end of ['', '*'+hex(check), '*'+hex(check^1), '*xx']){
      records.push({port,t:records.length%11,s:s+end}, {port,t:NaN,s},{port,t:13,s:null});
    }
  }
}
const checks=new Uint8Array(records.length);
for(const fn of ['navSeries','decodeAis','conningSeries'])
 assert.deepStrictEqual(V[fn](records,null,checks),V[fn](records));
const actual=V.streamSummary(records,null,checks);
assert.deepStrictEqual(actual,V.streamSummary(records));
assert.ok(checks.includes(0)&&checks.includes(1)&&checks.includes(2));
assert.equal(V.sourceIndex(records).length,7);
assert.equal(actual.length,7);
assert.ok(actual.every(x=>x.bad_checksum>0));
const g=actual.find(x=>x.port===1).types;
console.log(JSON.stringify(g.map(t=>t[0]).sort()));
""")
    assert result == sorted(["GPRMC", "GPHDT", "GPROT", "GPRSA", "AIVDM", "GPZDA", "ABCDE",
                             "S", "A1234567", "12345", "A", "Z1234", "1X2", "DTDTM"])


def test_task_boundaries_preserve_navigation_order_and_multipart_state():
    result = run_node(r"""
const assert=require('node:assert/strict');
let t=0;
global.performance={now:()=>t+=10};
const lines=['$GPHDT,34.5,T','$GPZDA,120000,01,01,2000','$GPROT,2.1,A','$GPALR,120001,4,A,V,synthetic'];
const recs=Array.from({length:10000},(_,k)=>({t:Math.floor(k/5)%800,port:k%8,s:lines[k%4]}));
const p='100000@'+'0'.repeat(21);
recs[2046]={t:1000,port:2,s:'!AIVDO,2,1,1,A,'+p.slice(0,7)+',0'};
recs[2047]={t:1001,port:2,s:'!AIVDO,2,2,1,A,'+p.slice(7)+',0'};
(async()=>{
 let ran=0;
 for(const method of ['navSeries','decodeAis','conningSeries','sourceIndex','streamSummary']){
  const sync=V[method](recs);
  let pauses=0;
  const parsed=await V[method](recs,async()=>{pauses++;await Promise.resolve()});
  assert.ok(pauses>0);
  assert.deepEqual(parsed,sync);
  assert.equal(JSON.stringify(parsed),JSON.stringify(sync));
  if(method==='decodeAis')assert.equal(parsed.ownFixes.length,1);
  if(method==='sourceIndex'){
   const expected=recs.filter(r=>r.port===2).sort((a,b)=>a.t-b.t);
   const raw=parsed.find(g=>g.port===2);
   assert.deepEqual(raw.t,expected.map(r=>r.t));assert.deepEqual(raw.s,expected.map(r=>r.s));
  }
  ran++;
 }
 console.log(JSON.stringify(ran));
})();
""")
    assert result == 5


def test_ais_unavailable_speed_course_heading_stay_null_not_normal_values():
    result = run_node("""
let b='0'.repeat(168);
function set(at,n,v) { b=b.slice(0,at)+v.toString(2).padStart(n,'0')+b.slice(at+n); }
set(0,6,1);set(8,30,999000001);set(50,10,1023);set(61,28,Math.round(120.25*600000));
set(89,27,Math.round(22.5*600000));set(116,12,3600);set(128,9,511);
let payload='';for(let i=0;i<b.length;i+=6){let n=parseInt(b.slice(i,i+6),2);payload+=String.fromCharCode(n+48+(n>39?8:0));}
const r=V.decodeAis([{t:0,s:'!AIVDM,1,1,,A,'+payload+',0'},
  {t:Infinity,s:'!AIVDM,1,1,,A,'+payload+',0'}, {t:0,s:'!AIVDM,1,1,,A,INVALID~,0'}]);
console.log(JSON.stringify(r));
""")
    assert result["positions"] == {"999000001": [[0, 22.5, 120.25, None, None, None, False]]}


def test_ais_reads_signed_fields_and_unaligned_static_text_in_reassembled_messages():
    result = run_node(r"""
const assert=require('node:assert/strict');
function payload(values,size){
 const bits=new Uint8Array(size);
 for(const [at,n,v] of values)for(let i=0;i<n;i++)bits[at+i]=(v>>>(n-i-1))&1;
 let body='';
 for(let i=0;i<size;i+=6){
  let v=0;for(let k=0;k<6;k++)v=2*v+(bits[i+k]||0);
  body+=String.fromCharCode((v<40?48:56)+v);
 }
 return body;
}
let n=0;
for(const type of [1,2,3,18,19]){
 for(let k=0;k<200;k++){
  const id=k+1,lon=k*999979-100000000,lat=50000000-500009*k,d=type<4?0:4;
  const body=payload([[0,6,type],[8,30,id],[50-d,10,1000-k],[61-d,28,lon],
   [89-d,27,lat],[116-d,12,3400-k],[128-d,9,350-k]],168);
  const out=V.decodeAis([{t:k,s:'!AIVDO,1,1,,A,'+body+',0'}]);
  assert.deepEqual(out.positions[id],[[k,lat/6e5,lon/6e5,(1000-k)/10,(3400-k)/10,350-k,true]]);
  assert.equal(out.ownMmsi,String(id));n++;
 }
}
// The last fragment, including its four fill bits, arrives before the second.
const body=payload([[0,6,5],[8,30,3],[70,6,23],[76,6,25],[112,6,24],[118,6,26],
 [240,9,477],[249,9,28],[258,6,55],[264,6,60]],422);
const pieces=[body.slice(0,4),body.slice(4,20),body.slice(20)];
const out=V.decodeAis([1,3,2].map((i,k)=>({t:k,s:'!AIVDM,3,'+i+',2,A,'+pieces[i-1]+','+(i===3?4:0)})));
console.log(JSON.stringify({n,d:out.statics[3]}));
""")
    assert result == {"n": 1000, "d": {"name": "XZ", "callsign": "WY", "A": 477,
                                       "B": 28, "C": 55, "D": 60, "own": False}}


def test_log_bytes_are_not_transcoded_and_invalid_checksum_suffixes_stay_invalid():
    result = run_node(r"""
const bytes=Uint8Array.from([255,255,0,50,0,8,36,128,131,159,255,13,10]);
const [{s,t,port}]=V.parseLog(bytes,1000);
const inputs=['$AB*03','$AB*3','$AB*X3','$AB*03!','$AB*03\r','$Z*5a','$Z*5A','$X*58*42','$AB'];
console.log(JSON.stringify({s:[...s].map(x=>x.charCodeAt(0)),t,port,valid:inputs.map(V.checksumOk)}));
""")
    assert result == {"s": [36, 128, 131, 159, 255], "t": 1250, "port": 8,
                      "valid": [True, False, False, False, False, True, True, False, True]}


STAMPED_LOG = """
// Layout observed on L_ log files: a 44-byte container header, then records of
// FF FF, 01 00, 4-byte sentence length, 16-digit UTC time, 2-byte port, 6 unused bytes,
// the sentence with CRLF, and 00 00 CR LF; the file ends with one more 00 00 CR LF.
function stampedLog(lines,{stamp='2026102309000000',port=3}={}) {
  const parts=[],text=s=>Buffer.from(s,'latin1');
  lines.forEach((line,i)=>{
    const body=text(line+'\\r\\n'),head=new Uint8Array(32),view=new DataView(head.buffer);
    head.set([0xff,0xff,1,0]);view.setUint32(4,body.length,false);
    head.set(text(stamp.slice(0,14)+String(i+1).padStart(2,'0')),8);view.setUint16(24,port,false);
    parts.push(head,body,Uint8Array.from([0,0,13,10]));
  });
  const records=Buffer.concat(parts),b=new Uint8Array(48+records.length),view=new DataView(b.buffer);
  b.set(text('VoyageDtRec '+stamp));b.set([1,0],28);view.setUint32(32,records.length,false);b.set([13,10],42);
  b.set(records,44);b.set([0,0,13,10],b.length-4);
  return b;
}
function key(fn) { try { fn(); return null; } catch(e) { return e.i18nKey || e.message; } }
"""


def test_stamped_log_records_keep_their_own_utc_time_port_and_sentence():
    result = run_node(STAMPED_LOG + """
let bits='0'.repeat(168);
function set(at,n,v) { bits=bits.slice(0,at)+v.toString(2).padStart(n,'0')+bits.slice(at+n); }
set(0,6,1);set(8,30,999000001);set(50,10,55);set(61,28,Math.round(120.26*600000));set(89,27,Math.round(22.51*600000));
set(116,12,730);set(128,9,73);
let payload='';for(let i=0;i<bits.length;i+=6){const n=parseInt(bits.slice(i,i+6),2);payload+=String.fromCharCode(n+48+(n>39?8:0));}
const log=stampedLog(['$GPGGA,090000.00,2230.0000,N,12015.0000,E,1,08,1.0,5.0,M,,M,,','$HEHDT,84.2,T','!AIVDM,1,1,,A,'+payload+',0']);
const recs=V.parseLog(log,0,{format:'stamped',path:'L_000000.log'});
console.log(JSON.stringify({recs,nav:V.navSeries(recs).series,ais:V.decodeAis(recs).positions}));
""")
    assert [(r["t"], r["port"]) for r in result["recs"]] == [
        (1792746000010, 3), (1792746000020, 3), (1792746000030, 3)]
    assert result["recs"][1]["s"] == "$HEHDT,84.2,T"
    assert result["nav"] == [{"utc": 1792746000, "lat": 22.5, "lon": 120.25, "hdg": 84.2}]
    assert result["ais"] == {"999000001": [[1792746000030, 22.51, 120.26, 5.5, 73, 73, False]]}


def test_stamped_utc_validates_each_digit_and_cached_day_for_logs_and_events():
    result = run_node(STAMPED_LOG + r"""
const assert=require('node:assert/strict');
const log=stampedLog(['$HEHDT,1,T']);
const evt=Buffer.alloc(84);
evt.write('VoyageDtRec ');evt[28]=9;evt.writeUInt16BE(0x0d0a,42);
evt.writeUInt32BE(0xffff0100,44);evt.writeUInt32BE(8,48);evt.writeUInt32BE(0x0d0a,80);
function read(stamp,t){
  log.set(Buffer.from(stamp),52);
  evt.write(stamp,52);
  const events=()=>V.parseJrcEvents(evt,'event000.evt').records[0].t;
  const logs=()=>V.parseLog(log,0,{format:'stamped',path:'L.log'})[0].t;
  if(t!=null){
    evt.write(stamp,12);
    assert.equal(logs(),t);assert.equal(events(),t);
  }else{
    for(const f of [logs,events])assert.throws(f,e=>e.i18nParams.position===44);
  }
}
for(const t of [Date.UTC(1000,0,1),-10,0,10,Date.UTC(2000,1,29,23,59,59,990),Date.UTC(9999,11,31,23,59,59,990)]){
  const s=new Date(t).toISOString().replace(/\D/g,'').slice(0,16);
  read(s,t);
  for(let i=0;i<16;i++)for(const c of ['/',':','\0'])read(s.slice(0,i)+c+s.slice(i+1));
  read(s,t);
}
for(const s of ['2001022900000000','1900022900000000','2000130100000000',
  '2000022924000000','2000022923600000','2000022923596000','0999123100000000'])read(s);
read('2000022923595999',Date.UTC(2000,1,29,23,59,59,990));
console.log(JSON.stringify(true));
""")
    assert result is True


def test_index_reads_stamped_logs_from_the_internal_storage_layout():
    result = run_node(STAMPED_LOG + """
(async()=>{
  const modern=await V.indexEntries([entry('Ship/Internal_Storage/audio/202610230900/A1_record.dat',aac()),
    entry('Ship/Internal_Storage/log/202610230900/L_120000.log',stampedLog(['$HEHDT,1,T']))]);
  const old=V.classify([{path:'Ship/Log/202610230900/L0120000.log'}]);
  console.log(JSON.stringify({modern:modern.logs.map(l=>[l.start,l.format]),unsupported:modern.unsupportedLogs,
    old:old.logs.map(l=>[l.start,l.format])}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result["modern"] == [[1792746720000, "stamped"]] and result["unsupported"] == []
    assert result["old"] == [[1792746720000, "offset"]]


def test_stamped_log_stops_on_framing_it_does_not_recognize_instead_of_guessing():
    result = run_node(STAMPED_LOG + """
const good=stampedLog(['$HEHDT,1,T','$HEHDT,2,T']),cut=(b,f)=>{const c=b.slice();f(c);return c;};
const cases={
  ok:good,
  magic:cut(good,b=>b[0]=0x57),
  total:cut(good,b=>new DataView(b.buffer).setUint32(32,1,false)),
  marker:cut(good,b=>b[44]=0),
  length:cut(good,b=>new DataView(b.buffer).setUint32(48,3,false)),
  stamp:cut(good,b=>b.set(Buffer.from('2026023009000001'),52)),
  suffix:cut(good,b=>b[44+32+12]=1),
  trailer:cut(good,b=>b[b.length-1]=0),
  truncated:good.slice(0,good.length-10),
};
const out={};for(const [k,b] of Object.entries(cases))out[k]=key(()=>V.parseLog(b,0,{format:'stamped',path:'L_000000.log'}).length);
console.log(JSON.stringify(out));
""")
    assert result.pop("ok") is None
    assert set(result.values()) == {"core.vdr.logFormat"}, result


def test_index_reports_progress_while_reading_aac_records():
    # Reading thousands of records from a disc takes minutes; the page needs a count to show.
    result = run_node("""
(async()=>{
  const seen=[];
  const entries=[0,1,2].map(i=>entry('Ship/Internal_Storage/audio/202610230900/A1_'+i+'.dat',aac({stamp:'20261023090'+i+'00000'})));
  await V.indexEntries(entries,(done,total)=>seen.push([done,total]));
  console.log(JSON.stringify(seen));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result == [[1, 3], [2, 3], [3, 3]]


def test_conning_values_follow_iec_61162_1_fields_and_keep_only_valid_readings():
    r = run_node("""
const nm=s=>{let c=0;for(const ch of s.slice(1))c^=ch.charCodeAt(0);return s+'*'+c.toString(16).toUpperCase().padStart(2,'0');};
const recs=[
 [9000,'$AGRSA,-3.5,A,,V'], [1000,'$AGRSA,2.0,A,2.5,A'], [2000,'$AGRSA,9.0,V,,V'], [3000,'$AGROR,-10.0,A,,V,P'],
 [4000,'$AGHTD,V,4.0,L,S,N,35.0,10.0,,,77.5,,,T,A,A,,77.0'], [4100,'$AGHTD,V,,,Q,,,,,,,,,,,,,'],
 [5000,'$RCETL,,A,13,20,C,2'], [5100,'$RCETL,,X,13,20,C,2'], [5200,'$RCTRC,1,,V,5.5,D,,B,C'], [5300,'$RCTRD,1,80,P,,V,270'],
 [6000,'$TIROT,25.0,A'], [6100,'$TIROT,30.0,V'], [6200,'$WIMWV,045,R,12.5,M,A'], [6300,'$WIMWV,050,T,9,N,V'],
 [6400,'$WIMWD,120,T,,,15.6,N,8.0,M'], [6500,'$SDDPT,23.4,0.5'], [6600,'$SDDBT,,f,21.0,M,,F'], [6610,'$SDDBK,,f,14.2,M,,F'], [6620,'$SDDBS,,f,28.6,M,,F'],
 [6630,'$SDDBK,,f,,M,,F'], [6700,'$PFEC,GPatt,1,2,3']]
 .map(([t,s])=>({t,port:'d9',s:nm(s)}));
recs.push({t:7000,port:'d9',s:'$TIROT,40.0,A*00'});
const c=V.conningSeries(recs).values;
console.log(JSON.stringify(c));
""")
    pick = lambda xs, *keys: [{k: x[k] for k in keys} for x in xs]
    # Starboard (or single) rudder first; status V readings are dropped; output is in time order.
    assert pick(r["rudder"], "t", "stbd", "portSide") == [{"t": 1000, "stbd": 2, "portSide": 2.5}, {"t": 9000, "stbd": -3.5, "portSide": None}]
    assert pick(r["order"], "stbd", "loc") == [{"stbd": -10, "loc": "P"}]
    # HTD: steering mode, commanded rudder (L = port, negative) and heading to steer; an unknown mode is dropped.
    assert pick(r["steer"], "mode", "rudder", "heading") == [{"mode": "S", "rudder": -4, "heading": 77.5}]
    assert pick(r["telegraph"], "order", "lever", "sub", "loc", "engine") == [{"order": "A", "lever": "13", "sub": "20", "loc": "C", "engine": 2}]
    assert pick(r["thruster"], "kind", "n", "pitch", "pitchUnit", "rpm", "rpmUnit", "az", "loc") == [
        {"kind": "order", "n": 1, "pitch": 5.5, "pitchUnit": "D", "rpm": None, "rpmUnit": "", "az": None, "loc": "B"},
        {"kind": "response", "n": 1, "pitch": None, "pitchUnit": "", "rpm": 80, "rpmUnit": "P", "az": 270, "loc": ""}]
    # Invalid status and a bad checksum are ignored; proprietary sentences are not read.
    assert pick(r["rot"], "t", "rot") == [{"t": 6000, "rot": 25}]
    assert pick(r["wind"], "ref", "angle", "speed", "unit") == [{"ref": "R", "angle": 45, "speed": 12.5, "unit": "M"}, {"ref": "N", "angle": 120, "speed": 8, "unit": "M"}]
    # Each depth keeps its reference: below the transducer (DPT, DBT), keel (DBK) or surface (DBS); a blank value is dropped.
    assert pick(r["depth"], "m", "offset", "ref") == [{"m": 23.4, "offset": 0.5, "ref": "T"}, {"m": 21, "offset": None, "ref": "T"},
                                                      {"m": 14.2, "offset": None, "ref": "K"}, {"m": 28.6, "offset": None, "ref": "S"}]


def test_conning_events_list_changes_and_alerts_already_active_when_first_seen():
    r = run_node("""
const at=(t,s,port='d9')=>({t,port,s});
const recs=[
 at(0,'$RCETL,,A,03,30,B,0'), at(10,'$RCETL,,A,03,30,B,0'), at(20,'$RCETL,,A,03,30,C,0'), at(30,'$RCETL,,A,04,30,B,0'), at(40,'$RCETL,,O,04,30,B,0'),
 at(50,'$AGHTD,V,,,M,,,,,,,,,T,,,,1.0'), at(60,'$AGHTD,V,,,M,,,,,,,,,T,,,,1.0'), at(70,'$AGHTD,V,,,S,N,,,,,10.0,,,T,A,A,,1.0'),
 at(100,'$BNALR,,000,V,V,quiet'), at(110,'$VDALR,010000.00,011,A,V,LOST INPUT'), at(120,'$VDALR,010001.00,011,A,V,LOST INPUT'),
 at(130,'$VDALR,010002.00,011,A,A,LOST INPUT'), at(140,'$VDALR,010003.00,011,V,A,LOST INPUT'), at(150,'$VDALR,010003.00,011,V,A,LOST INPUT','d10'),
 at(200,'$RAALF,1,1,0,010000.00,A,W,N,,3001,1,1,0,TARGET LOST'), at(210,'$RAALF,1,1,0,010001.00,A,W,V,,3001,1,2,0,TARGET LOST'),
 at(220,'$RAALF,2,1,1,010002.00,B,C,A,,3002,2,1,0,SENSOR CAUTION'), at(220,'$RAALF,2,2,1,,,,,,3002,2,1,0,Check the sensor'),
 at(300,'$ERALA,,,,,,,,COMMUNICATION OK'), at(310,'$ERALA,,,,,,,,COMMUNICATION OK'), at(320,'$ERALA,010000,SG,PU,01,010,H,V,PUMP'),
 at(400,'$ERFIR,S,FD,99,,999,,V,A,'), at(410,'$ERFIR,E,010000,FD,01,,005,A,V,SMOKE'), at(420,'$ERWAT,S,BI,,07,,,V,'), at(430,'$ERWAT,S,BI,,07,,H,V,'),
 at(500,'$RAEVE,010000.00,RA0011,OPERATION'), at(40000,'$RAEVE,010040.00,RA0011,OPERATION'), at(101000,'$RAEVE,010141.00,RA0011,OPERATION'),
 at(101500,'$RAEVE,010141.00,RA0012,OPERATION'), at(97000,'$PFEC,GPxfr,1'), at(110000,'$VREVE,A,ZZZ,V,000,001_TEST_ITEM_-ONE-'), at(110010,'$VREVE,A,ZZZ,V,001,002_TEST_ITEM_-TWO-'), at(98000,'$VDALR,010003.00,011,A,V,LOST INPUT*00')];
const ev=V.conningSeries(recs.reverse()).events.map(e=>{const o={t:e.t,kind:e.kind};
 for(const k of ['order','loc','lever','mode','cond','ack','state','text','more','count','where','prev','port','talker'])if(e[k]!==undefined)o[k]=e[k];return o;});
console.log(JSON.stringify(ev));
""")
    by = lambda kind: [e for e in r if e["kind"] == kind]
    # Telegraph: the first reading and each change per order/answer stream, the position in control included; repeats are not events.
    # Some telegraphs send only when operated, so the first reading can be the first order.
    assert [(e["t"], e["order"], e["loc"], (e["prev"] or {}).get("lever"), e["lever"]) for e in by("etl")] == [
        (0, "A", "B", None, "03"), (20, "A", "C", "03", "03"), (30, "A", "B", "03", "04"), (40, "O", "B", None, "04")]
    assert [(e["t"], e["prev"]["mode"], e["mode"]) for e in by("steer")] == [(70, "M", "S")]
    # ALR: a quiet alert is not listed when first seen; an active one is; then each change, per source.
    assert [(e["t"], e["port"], e["prev"], e["cond"] + e["ack"]) for e in by("alr")] == [
        (110, "d9", None, "AV"), (130, "d9", {"cond": "A", "ack": "V"}, "AA"), (140, "d9", {"cond": "A", "ack": "A"}, "VA")]
    # ALF: normal when first seen is not listed; the second sentence's text is attached to its alert.
    assert [(e["t"], e["prev"], e["state"], e["text"], e["more"]) for e in by("alf")] == [
        (210, {"state": "N", "priority": "W"}, "V", "TARGET LOST", ""), (220, None, "A", "SENSOR CAUTION", "Check the sensor")]
    assert [(e["t"], e["cond"], e["text"]) for e in by("ala")] == [(320, "H", "PUMP")]
    # FIR/WAT: condition, acknowledgement and text are the last three fields, with or without the time field.
    assert [(e["t"], e["cond"], e["ack"], e["where"], e["text"]) for e in by("fir")] == [(410, "A", "V", "FD 01 005", "SMOKE")]
    assert [(e["t"], e["prev"], e["cond"]) for e in by("wat")] == [(430, {"cond": "", "ack": "V"}, "H")]
    # EVE: repeats within 60 s of the previous one merge into one row with a count; a gap or another code starts a row.
    # One device adds an item number and a name after the text: two items at the same moment are two events.
    assert [(e["t"], e["count"]) for e in by("eve")] == [(500, 2), (101000, 1), (101500, 1), (110000, 1), (110010, 1)]
    assert [e["text"] for e in by("eve")][2:] == ["OPERATION", "V 000 001_TEST_ITEM_-ONE-", "V 001 002_TEST_ITEM_-TWO-"]
    assert r == sorted(r, key=lambda e: e["t"]) and all(e["talker"] for e in r)


def test_stream_uses_name_the_conning_and_alert_sentences():
    r = run_node("console.log(JSON.stringify(['AGRSA','RCETL','RCTRD','TIROT','WIMWD','SDDPT','SDDBK','SDDBS','RAALF','ERFIR','RAEVE','VDVLW','PFEC'].map(t=>V.sentenceUses(t))));")
    assert r == [["steering"], ["telegraph"], ["thruster"], ["rot"], ["wind"], ["depth"], ["depth"], ["depth"], ["alerts"], ["alerts"], ["events"], [], []]


SCREEN = """
// Layout observed on JCY-1900 Internal_Storage/visual files (synthetic content): the log container with 02 00 and a
// record count, then a PNG record (01), a description record (02: image/png, VDRI/1.0, Time, Time-ms, Source,
// Location) and an attached-information record (03), each FF FF, type, 00, length, 16-digit UTC time, unit, 2 bytes.
function png(width=4,height=3) {
  const b=Buffer.alloc(33);Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(b);b.writeUInt32BE(13,8);b.write('IHDR',12,'latin1');
  b.writeUInt32BE(width,16);b.writeUInt32BE(height,20);return b;
}
// empty: the type 2 and 3 records carry nothing (length 0, time field "0" then NULs, or all NULs), as observed on R1/R2/E1 units.
function screenFile({slot='2026102309000000',recv='2026102309001650',unit='D1',image=png(),time='Fri,23 Oct 2026 09:00:00',ms='005',
  source='Xband.1',location='No.1',charts=[],declared=null,count=3,skip=[],empty=false,emptyStamps=['0'+'\\0'.repeat(15),'\\0'.repeat(16)]}={}) {
  const text=s=>Buffer.from(s,'latin1'),parts=[];
  const record=(type,body,stamp=recv,sub=[0,0])=>{const head=Buffer.alloc(28);head.set([0xff,0xff,type,0]);head.writeUInt32BE(body.length,4);
    head.write(stamp,8,'latin1');head.write(unit,24,'latin1');head.set(sub,26);parts.push(head,body,Buffer.from([0,0,13,10]));};
  const vdri=text('VDRI/1.0\\r\\n'+(time?'Time: '+time+'\\r\\nTime-ms:'+ms+'\\r\\n':'')+'Source: '+source+'\\r\\nLocation: '+location+'\\r\\n');
  const mime=text('image/png\\0'),desc=Buffer.alloc(13);desc.writeUInt32BE(13+mime.length+vdri.length,0);desc.writeUInt32BE(declared??image.length,4);
  desc.set([0,0,1,1,mime.length],8);
  if(!skip.includes(1))record(1,image,recv,[+unit[1],0]);
  if(empty){record(2,Buffer.alloc(0),emptyStamps[0]);record(3,Buffer.alloc(0),emptyStamps[1]);}
  if(!empty&&!skip.includes(2))record(2,Buffer.concat([desc,mime,vdri]));
  if(!empty&&!skip.includes(3))record(3,text('identifier=VDRI\\r\\nidentifier.version=1.0\\r\\n'+charts.map((c,i)=>'chart.chart'+(i+1)+'='+c[0]+'\\r\\nchart.chart'+(i+1)+'.edition='+c[1]+'\\r\\nchart.chart'+(i+1)+'.update='+c[2]+'\\r\\n').join('')),'2026102308595000');
  const records=Buffer.concat(parts),b=Buffer.alloc(48+records.length);
  b.write('VoyageDtRec '+slot,0,'latin1');b.set([2,0,0,count],28);b.writeUInt32BE(records.length,32);b.set([13,10],42);records.copy(b,44);b.set([0,0,13,10],b.length-4);
  return new Uint8Array(b);
}
function key(fn) { try { fn(); return null; } catch(e) { return e.i18nKey || e.message; } }
"""


def test_screen_files_are_listed_and_indexed_but_do_not_change_the_recording_identity_inputs():
    result = run_node(SCREEN + """
const paths=['Ship/Internal_Storage/visual/202610230900/D1_001500_X.dat','Ship/Internal_Storage/visual/202610230900/D4_000000_E.dat',
  'Ship/Internal_Storage/visual/202610230900/C_000000.dat','Ship/Internal_Storage/visual/notadate/D1_000000_X.dat','Ship/Internal_Storage/visual/202610230900/D1_006000_X.dat'];
const cls=V.classify(paths.map(path=>({path,file:null,size:1})));
console.log(JSON.stringify({listed:paths.map(V.listedPath),recognized:paths.map(V.recognizedPath),
  screens:cls.screens.map(s=>[s.unit,s.band,s.start,s.name]),skipped:cls.skipped}));""")
    assert result["listed"] == [True, True, False, False, True] and result["recognized"] == [False] * 5
    # Second 60 is not a time, so that file is only listed as another file.
    t0 = 1792746000000   # 2026-10-23 09:00 UTC
    assert result["screens"] == [["D4", "E", t0, "D4_000000_E.dat"], ["D1", "X", t0 + 15000, "D1_001500_X.dat"]]
    assert result["skipped"] == [p for p in ["Ship/Internal_Storage/visual/202610230900/C_000000.dat", "Ship/Internal_Storage/visual/notadate/D1_000000_X.dat",
                                             "Ship/Internal_Storage/visual/202610230900/D1_006000_X.dat"]]


def test_screen_file_gives_image_range_times_source_and_charts():
    result = run_node(SCREEN + """
const b=screenFile({unit:'D4',source:'ECDIS.2',location:'No.4',charts:[['SY000001','43','7'],['SY000002','2','0']]}),r=V.parseScreen(b,'x','D4');
const noTime=V.parseScreen(screenFile({time:'Fri,23 Foo 2026 09:00:00'}),'x');
console.log(JSON.stringify({...r,png:Array.from(b.subarray(r.image.offset,r.image.offset+8)),noTime:noTime.time}));""")
    t0 = 1792746000000
    assert result["unit"] == "D4" and result["start"] == t0 and result["recv"] == t0 + 16500 and result["time"] == t0 + 5
    assert result["source"] == "ECDIS.2" and result["location"] == "No.4" and [result["width"], result["height"]] == [4, 3]
    assert result["image"] == {"offset": 72, "length": 33} and result["png"] == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
    assert result["charts"] == [{"id": "SY000001", "edition": "43", "update": "7"}, {"id": "SY000002", "edition": "2", "update": "0"}]
    assert result["noTime"] is None   # an unreadable image time is left empty, not guessed


def test_screen_files_that_differ_from_the_observed_layout_are_refused():
    result = run_node(SCREEN + """
const k=(o,unit)=>key(()=>V.parseScreen(screenFile(o),'x',unit));
const cut=screenFile();const notPng=screenFile({image:Buffer.from('JFIF'.repeat(10))});
console.log(JSON.stringify({ok:k({}),otherUnit:k({},'D2'),declared:k({declared:99}),noImage:k({skip:[1],count:2}),count:k({count:4}),
  truncated:key(()=>V.parseScreen(cut.subarray(0,cut.length-1),'x')),notPng:key(()=>V.parseScreen(notPng,'x')),
  log:key(()=>{const b=screenFile();b[28]=1;V.parseScreen(b,'x');})}));""")
    bad = "core.vdr.screenFormat"
    assert result == {"ok": None, "otherUnit": bad, "declared": bad, "noImage": bad, "count": bad, "truncated": bad, "notPng": bad, "log": bad}


def test_screen_image_is_read_again_and_checked_against_the_hash_taken_at_load():
    result = run_node(SCREEN + """
const crypto=require('crypto'),digest=async buf=>crypto.createHash('sha256').update(Buffer.from(buf)).digest('hex');
(async()=>{
  const b=screenFile(),r=V.parseScreen(b,'x','D1'),file={arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.length)};
  const frame={...r,path:'x',file,sha256:await digest(file.arrayBuffer ? await file.arrayBuffer() : null)};
  const blob=await V.screenImage(frame,digest),bytes=new Uint8Array(await blob.arrayBuffer());
  let changed=null;try{await V.screenImage({...frame,sha256:'0'.repeat(64)},digest);}catch(e){changed=e.i18nKey;}
  console.log(JSON.stringify({type:blob.type,length:bytes.length,head:Array.from(bytes.subarray(0,4)),changed}));
})();""")
    assert result == {"type": "image/png", "length": 33, "head": [0x89, 0x50, 0x4E, 0x47], "changed": "core.stream.hashMismatch"}


def test_reopened_radar_reuses_the_index_but_reads_the_new_file_on_display():
    result = run_node(SCREEN + "const Sources=require('" + SRC + "/sources.js');\n" + """
const digest=async buf=>require('node:crypto').createHash('sha256').update(new Uint8Array(buf)).digest('hex');
const path='Ship/Internal_Storage/visual/202610230900/D1_001500_X.dat',from=Date.UTC(2026,9,23,9);
let reads=0;
async function open(bytes,kept) {
  const file={size:bytes.length,lastModified:from,arrayBuffer:async()=>{reads++;return bytes.slice().buffer}};
  const files=V.classify([{file,path,size:file.size}]).screens;
  const {screens,read}=await Sources.screens({files,texts:[],from,to:from+60000,kept,sha256:digest,progress(){}});
  const frame=screens.frames[0];
  return {read,frame,stats:[screens.reused,reads,frame.file===file,frame.time,frame.sha256===read[path].sha256]};
}
(async()=>{
  const first=await open(screenFile(),null);
  const again=await open(screenFile(),structuredClone(first.read));
  const image=await V.screenImage(again.frame,digest),afterDisplay=reads;
  // The stored digest must still be checked if an image was replaced with one of the same size and date.
  const changed=await open(screenFile({ms:'006'}),structuredClone(again.read));
  let refused;
  try { await V.screenImage(changed.frame,digest); } catch(e) { refused=e.i18nKey; }
  console.log(JSON.stringify({first:first.stats,again:again.stats,afterDisplay,type:image.type,refused}));
})();""")
    assert result == {"first": [0, 1, True, 1792746000005, True], "again": [1, 1, True, 1792746000005, True],
                      "afterDisplay": 2, "type": "image/png", "refused": "core.stream.hashMismatch"}


def test_screen_units_named_r_and_e_without_description_are_placed_by_receive_time_only():
    result = run_node(SCREEN + """
const paths=['Ship/Internal_Storage/visual/202610230900/R1_000000_S.dat','Ship/Internal_Storage/visual/202610230900/E1_001500_E.dat'];
const cls=V.classify(paths.map(path=>({path,file:null,size:1})));
const r=V.parseScreen(screenFile({unit:'R2',empty:true}),'x','R2'),z=V.parseScreen(screenFile({unit:'E1',empty:true,emptyStamps:['\\0'.repeat(16),'\\0'.repeat(16)]}),'x');
console.log(JSON.stringify({screens:cls.screens.map(s=>[s.unit,s.band]),listed:paths.map(V.listedPath),unit:r.unit,recv:r.recv,time:r.time,source:r.source,charts:r.charts,zeros:z.unit,
  realStamp:key(()=>V.parseScreen(screenFile({empty:true,emptyStamps:['2026102309001650','\\0'.repeat(16)]}),'x')),
  lowercase:key(()=>V.parseScreen(screenFile({unit:'r1',empty:true}),'x'))}));""")
    t0 = 1792746000000
    assert result["screens"] == [["R1", "S"], ["E1", "E"]] and result["listed"] == [True, True]
    # No image time, source or charts: the frame can only be placed by the VDR receive time.
    assert result["unit"] == "R2" and result["recv"] == t0 + 16500 and result["time"] is None and result["source"] == "" and result["charts"] == []
    assert result["zeros"] == "E1"
    # An empty description that still carries a real time, or a unit name outside the observed pattern, is refused.
    assert result["realStamp"] == "core.vdr.screenFormat" and result["lowercase"] == "core.vdr.screenFormat"


JRC_CONFIG = """
// Layout observed on JCY-1900 Internal_Storage/init/vdrinfo.dat (synthetic content): the log container with 08 00 and a record
// count, then one FF FF 01 00 record per packed settings file: name[32] and path[64] NUL-padded, then the file itself.
function jrcConfig(files,{count=null,kind=8}={}) {
  const parts=[];
  for(const [name,text] of files){const content=Buffer.from(text,'utf8'),body=Buffer.alloc(96+content.length);
    body.write(name,0,'latin1');body.write('/conf/'+name,32,'latin1');content.copy(body,96);
    const head=Buffer.alloc(28);head.set([0xff,0xff,1,0]);head.writeUInt32BE(body.length,4);head.write('2026102309000000',8,'latin1');head.set([1,2,0,0],24);
    parts.push(head,body,Buffer.from([0,0,13,10]));}
  const records=Buffer.concat(parts),b=Buffer.alloc(48+records.length);
  b.write('VoyageDtRec 2026102309000000',0,'latin1');b.set([kind,0,0,count??files.length],28);b.writeUInt32BE(records.length,32);b.set([13,10],42);
  records.copy(b,44);b.set([0,0,13,10],b.length-4);return new Uint8Array(b);
}
const mic=(n,location,comment='')=>({ArbChNo:n,Comment:comment,Location:location,Manufacturer:'',MicType:'',Model:'',SerialNo:''});
const sensor=(id,equipment,model)=>({Comment:'',Equipment:equipment,Manufacturer:'',Model:model,SensorId:id,SerialNo:'',Version:''});
const FILES=[
  ['vdr_audio_static.conf',JSON.stringify({'00000502':{1:{ArbChNo:1,AudioChId:'M1'},2:{ArbChNo:2,AudioChId:'M2'},13:{ArbChNo:13,AudioChId:'V1'}},'00000503':{1:{ArbTrackNo:1,AudioTrackId:'A1'}}})],
  ['vdr_audio_setup.conf',JSON.stringify({'00000504':{1:{ArbChNo:1,Enabled:true},2:{ArbChNo:2,Enabled:false},13:{ArbChNo:13,Enabled:true}},'00000505':{1:mic(1,'Centre console'),13:mic(13,'Bridge','Ch 16')}})],
  ['vdr_sensor_setup.conf',JSON.stringify({'00000202':{a:{Enabled:true,SensorId:'00000005'},b:{Enabled:false,SensorId:'00000101'}},
    '00000204':{a:sensor('00000005','Gyro Compass','GC-1'),b:sensor('00000101','Spare',''),c:sensor('00000006','','')}})],
  ['vdr_system_setup.conf',JSON.stringify({'00000101':{a:{VesselName:'SYNTHETIC SHIP'}}})]];
"""


def test_jrc_settings_file_gives_input_positions_and_sensor_names_only():
    result = run_node(SCREEN + JRC_CONFIG + """
const r=V.parseJrcConfig(jrcConfig(FILES),'x');
const paths=['Ship/Internal_Storage/init/vdrinfo.dat','Ship/Internal_Storage/log/202610230900/L_000000.log','Other/Internal_Storage/init/vdrinfo.dat'];
const one=V.classify(paths.slice(0,2).map(path=>({path,file:null,size:1}))),two=V.classify(paths.map(path=>({path,file:null,size:1})));
console.log(JSON.stringify({r,text:JSON.stringify(r),listed:paths.map(V.listedPath),recognized:V.recognizedPath(paths[0]),
  config:one.config&&one.config.path,skipped:one.skipped,otherRoot:two.config&&two.config.path,otherSkipped:two.skipped,
  count:key(()=>V.parseJrcConfig(jrcConfig(FILES,{count:5}),'x')),kind:key(()=>V.parseJrcConfig(jrcConfig(FILES,{kind:2}),'x')),
  json:key(()=>V.parseJrcConfig(jrcConfig([['vdr_audio_setup.conf','{not json']]),'x')),
  cut:key(()=>{const b=jrcConfig(FILES);V.parseJrcConfig(b.subarray(0,b.length-1),'x');})}));""")
    r = result["r"]
    assert r["inputs"] == {"M1": {"enabled": True, "location": "Centre console", "comment": ""},
                           "M2": {"enabled": False, "location": "", "comment": ""},
                           "V1": {"enabled": True, "location": "Bridge", "comment": "Ch 16"}}
    # The sensor id is the port number in the stamped logs; entries without a name are left out.
    assert r["sensors"] == [{"id": 5, "enabled": True, "equipment": "Gyro Compass", "model": "GC-1", "comment": ""},
                            {"id": 257, "enabled": False, "equipment": "Spare", "model": "", "comment": ""}]
    # The system settings (where vessel identity is kept) are never read.
    assert "SYNTHETIC" not in result["text"]
    # Opened but not part of the recording identity; only the settings file of the same recording is used.
    assert result["listed"] == [True, True, True] and result["recognized"] is False
    assert result["config"] == "Ship/Internal_Storage/init/vdrinfo.dat" and result["skipped"] == []
    assert result["otherRoot"] == "Ship/Internal_Storage/init/vdrinfo.dat" and result["otherSkipped"] == ["Other/Internal_Storage/init/vdrinfo.dat"]
    bad = "core.vdr.configFormat"
    assert [result[k] for k in ("count", "kind", "json", "cut")] == [bad] * 4



JRC_EVENTS = """
// Layout observed on JCY-1900 Internal_Storage/event/event###.evt (synthetic content): "VoyageDtRec " and the first record's time,
// 09 at byte 28 and CRLF at 42; then 40-byte records FF FF 01 00, 00 00 00 08, 16-digit UTC time, 4 zero bytes, category, code,
// parameter, 00 00 0D 0A. A full file ends with one more 00 00 0D 0A.
function jrcEvents(records,{full=false,kind=9,head=null}={}) {
  const b=Buffer.alloc(44+records.length*40+(full?4:0));
  b.write('VoyageDtRec '+(head||records[0]?.[0]||'2026102309000000'),0,'latin1');b[28]=kind;b.set([13,10],42);
  records.forEach(([stamp,cat,code,param],i)=>{const o=44+i*40;b.set([0xff,0xff,1,0,0,0,0,8],o);b.write(stamp,o+8,'latin1');
    b.writeUInt16BE(cat,o+28);b.writeUInt16BE(code,o+30);b.writeUInt32BE(param,o+32);b.set([0,0,13,10],o+36);});
  if(full)b.set([0,0,13,10],b.length-4);return new Uint8Array(b);
}
"""


def test_jrc_event_log_is_read_only_in_the_observed_layout_and_kept_out_of_the_recording_identity():
    result = run_node(SCREEN + JRC_EVENTS + """
const recs=[['2026102309000000',1,3,0x2007],['2026102309000150',5,1,0x40007]];
const r=V.parseJrcEvents(jrcEvents(recs,{full:true}),'x');
const paths=['Ship/Internal_Storage/event/event000.evt','Ship/Internal_Storage/event/npf.log','Ship/Internal_Storage/log/202610230900/L_000000.log','Other/Internal_Storage/event/event001.evt'];
const one=V.classify(paths.slice(0,3).map(path=>({path,file:null,size:1}))),two=V.classify(paths.map(path=>({path,file:null,size:1})));
const broken=(patch)=>key(()=>{const b=jrcEvents(recs);patch(b);V.parseJrcEvents(b,'x');});
console.log(JSON.stringify({r,open:V.parseJrcEvents(jrcEvents(recs),'x').records.length,listed:paths.map(V.listedPath),recognized:V.recognizedPath(paths[0]),
  events:one.events.map(e=>e.path),skipped:one.skipped,otherEvents:two.events.map(e=>e.path),otherSkipped:two.skipped,
  kind:key(()=>V.parseJrcEvents(jrcEvents(recs,{kind:8}),'x')),head:key(()=>V.parseJrcEvents(jrcEvents(recs,{head:'2026102309000001'}),'x')),
  cut:key(()=>{const b=jrcEvents(recs,{full:true});V.parseJrcEvents(b.subarray(0,b.length-1),'x');}),
  marker:broken(b=>{b[44]=0;}),size:broken(b=>{b[51]=9;}),time:broken(b=>{b.set(Buffer.from('2026023009000000'),52);}),
  tail:broken(b=>{b[44+39]=0;})}));""")
    assert result["r"] == {"records": [{"t": 1792746000000, "cat": 1, "code": 3, "param": 0x2007},
                                       {"t": 1792746001500, "cat": 5, "code": 1, "param": 0x40007}]}
    # A file still being written has no closing 00 00 0D 0A.
    assert result["open"] == 2
    # Opened but not part of the recording identity; only the event log of the same recording is used, npf.log is not read.
    assert result["listed"] == [True, False, True, True] and result["recognized"] is False
    assert result["events"] == ["Ship/Internal_Storage/event/event000.evt"] and result["skipped"] == ["Ship/Internal_Storage/event/npf.log"]
    assert result["otherEvents"] == ["Ship/Internal_Storage/event/event000.evt"]
    assert sorted(result["otherSkipped"]) == ["Other/Internal_Storage/event/event001.evt", "Ship/Internal_Storage/event/npf.log"]
    bad = "core.vdr.eventFormat"
    assert [result[k] for k in ("kind", "head", "cut", "marker", "size", "time", "tail")] == [bad] * 7


def test_jrc_event_log_meanings_follow_writing_order_and_report_what_was_already_failing_at_the_start():
    result = run_node(JRC_EVENTS + """
// Older file: the VDR starts with its clock unset (an unconfigured input is marked lost), then MIC 3 passes and later fails its self-test.
const older=jrcEvents([['2000010100000100',1,0x43,0x2003],['2000010100000200',1,3,0x2102],['2026102200000000',5,1,0x30003],
  ['2026102212000000',5,1,0x40003],['2026102212000001',1,3,0x2003]],{full:true});
// Newer file: input 14 lost before the window; inside it a retest, screen D4 stops and resumes, an unknown record, MIC 3 passes, ECDIS lost.
const newer=jrcEvents([['2026102301000000',1,3,0x210e],['2026102309100000',5,1,0x40003],['2026102309200000',1,4,0x5024],
  ['2026102309250000',1,0x44,0x5024],['2026102309300000',6,1,0x10000],['2026102309400000',5,1,0x30003],['2026102309400001',1,0x43,0x2003],
  ['2026102309500000',1,3,0x5053],['2026102311000000',1,0x43,0x210e]]);
const files=[V.parseJrcEvents(newer,'n'),V.parseJrcEvents(older,'o')];
const W0=Date.UTC(2026,9,23,9),W1=Date.UTC(2026,9,23,10),log=V.jrcEventLog(files,W0,W1);
const brief=(x)=>[x.kind,x.subject||x.unit||'',x.number||0,x.state];
const m=(cat,code,param)=>brief(V.jrcEventMeaning({cat,code,param}));
console.log(JSON.stringify({records:log.records,
  open:log.open.map(o=>[...brief(o),new Date(o.since).toISOString()]),
  rows:log.rows.map(r=>[new Date(r.t).toISOString().slice(11,19),...brief(r),r.prev]),
  meanings:[m(1,3,0x5051),m(1,0x43,0x5052),m(1,3,0x5290),m(1,4,0x5810),m(1,2,0x2001),m(5,1,0x50001),m(5,1,0x30000),m(1,0x44,0x5026),
    m(1,3,0x2118),m(1,3,0x21a0),m(1,3,0x200d),m(1,0x44,0x0551),m(2,2,0x20001),m(2,1,0),m(2,1,5)]}));""")
    assert result["records"] == 14
    # Writing order across files, not file names: the VDR's own clears at start-up count, a later pass ends a failure.
    assert result["open"] == [
        ["alert", "input", 2, "raised", "2000-01-01T00:00:02.000Z"],
        ["micTest", "", 3, "fail", "2026-10-22T12:00:00.000Z"],
        ["alert", "mic", 3, "raised", "2026-10-22T12:00:00.010Z"],
        ["alert", "input", 14, "raised", "2026-10-23T01:00:00.000Z"]]
    assert result["rows"] == [
        ["09:10:00", "micTest", "", 3, "fail", "fail"],
        ["09:20:00", "screen", "D4", 0, "stopped", None],
        ["09:25:00", "screen", "D4", 0, "resumed", "stopped"],
        ["09:30:00", "unknown", "", 0, None, None],
        ["09:40:00", "micTest", "", 3, "pass", "fail"],
        ["09:40:00", "alert", "mic", 3, "cleared", "raised"],
        ["09:50:00", "alert", "ecdis", 0, "raised", None]]
    # Matched to the manual's alert list: 5051/5052 are the S- and X-band radars. Code 04 is the manual's information level, so an
    # unmatched one is still information; microphones run 1-12 and serial channels 1-24, anything beyond stays an unnamed alert.
    # Codes that were not matched to anything stay uninterpreted.
    assert result["meanings"] == [["alert", "sband", 0, "raised"], ["alert", "xband", 0, "cleared"], ["alert", "other", 0, "raised"],
                                  ["info", "other", 0, "raised"], ["unknown", "", 0, None], ["unknown", "", 0, None], ["unknown", "", 0, None],
                                  ["screen", "D6", 0, "resumed"], ["alert", "input", 24, "raised"], ["alert", "other", 0, "raised"],
                                  ["alert", "other", 0, "raised"], ["info", "other", 0, "cleared"],
                                  ["power", "", 0, "off"], ["power", "", 0, "on"], ["unknown", "", 0, None]]


def test_jrc_restarts_mark_the_start_up_burst_and_carry_the_time_the_vdr_was_off():
    result = run_node(JRC_EVENTS + """
// Input 5 lost, then a shutdown; two minutes later the start-up burst (clears, an undecoded record, the start, a screen marked lost),
// a later record 20 s after the burst, and finally a start with no shutdown record before it.
const recs=[['2026102309000000',1,3,0x2105],['2026102309100000',2,2,0x20001],
  ['2026102309120000',1,0x43,0x2105],['2026102309120010',1,0x43,0x2106],['2026102309120020',7,1,1],['2026102309120350',2,1,0],
  ['2026102309120400',1,4,0x5021],['2026102309122400',1,3,0x2105],['2026102309400000',2,1,0]];
const log=V.jrcEventLog([V.parseJrcEvents(jrcEvents(recs),'x')],Date.UTC(2026,9,23,9),Date.UTC(2026,9,23,10));
console.log(JSON.stringify(log.rows.map(r=>[new Date(r.t).toISOString().slice(11,21),r.kind,r.state,r.prev,
  r.prevSince==null?null:new Date(r.prevSince).toISOString().slice(11,19),r.boot==null?null:new Date(r.boot).toISOString().slice(11,21)])));""")
    start = "09:12:03.5"
    assert result == [
        ["09:00:00.0", "alert", "raised", None, None, None],
        ["09:10:00.0", "power", "off", None, None, None],
        # The burst around the start record (records no more than 15 s apart) points at it; the start carries the shutdown time.
        ["09:12:00.0", "alert", "cleared", "raised", "09:00:00", start],
        ["09:12:00.1", "alert", "cleared", None, None, start],
        ["09:12:00.2", "unknown", None, None, None, start],
        [start, "power", "on", "off", "09:10:00", None],
        ["09:12:04.0", "screen", "stopped", None, None, start],
        ["09:12:24.0", "alert", "raised", "cleared", "09:12:00", None],
        # A start straight after a start: no shutdown record in between.
        ["09:40:00.0", "power", "on", "on", "09:12:03", None]]


JRC_CHECK = """
// Layout observed on JCY-1900 Internal_Storage/test/<time>/OP_<time>.dat (synthetic content): the settings container with 06 00 and a
// record count, then FF FF <type> 00, length, 16-digit UTC time, a 4-byte item, the payload and 00 00 0D 0A.
function jrcCheck(records,{kind=6,count=null,stamp='2026102309300000'}={}) {
  const parts=[];
  for(const [type,id,payload,t] of records){const head=Buffer.alloc(28);head.set([0xff,0xff,type,0]);head.writeUInt32BE(payload.length,4);
    head.write(t||stamp,8,'latin1');Buffer.from(id).copy(head,24);parts.push(head,Buffer.from(payload),Buffer.from([0,0,13,10]));}
  const body=Buffer.concat(parts),b=Buffer.alloc(48+body.length);
  b.write('VoyageDtRec '+stamp,0,'latin1');b[28]=kind;b.writeUInt16BE(count??records.length,30);b.writeUInt32BE(body.length,32);b.set([13,10],42);
  body.copy(b,44);b.set([0,0,13,10],b.length-4);return new Uint8Array(b);
}
const item=(v)=>[v,0,0,0,0,0,0,0];
const summary=()=>{const p=Buffer.alloc(168);p.writeUInt32LE(3,0);p.write('2026102309290000',8,'latin1');p.writeUInt32LE(1,24);p.write('2026102309291000',32,'latin1');
  p.write('2026102309295000',144,'latin1');p.writeUInt32LE(1,160);return p;};
const medium=()=>{const p=Buffer.alloc(16);p.writeUInt32LE(1,0);p.writeUInt32BE(1000,4);p.writeUInt32BE(480,8);p.writeUInt32BE(0xffffffff,12);return p;};
const CHECK=[[1,[0,0,0,0],summary()],[2,[0,5,0,0],item(1),'2026102309280000'],[3,'D1\\0\\0',item(1)],[4,'M1\\0\\0',item(1)],[5,'V1\\0\\0',item(2)],
  [6,'M1\\0\\0',item(1)],[7,[1,1,0,0],medium()],[9,[0,0,0,0],[1,2,3,4]]];
"""


def test_jrc_data_check_files_give_the_saved_judgments_and_stay_out_of_the_recording_identity():
    result = run_node(SCREEN + JRC_CHECK + """
const r=V.parseJrcCheck(jrcCheck(CHECK),'x');
const dir='Ship/Internal_Storage/test/2026102309300000/';
const paths=[dir+'OP_2026102309300000.dat',dir+'OP_2026102309300000.end',dir+'LOG_0005_2026102309300000.dat',dir+'OP_2026102309300001.dat',
  'Ship/Internal_Storage/log/202610230900/L_000000.log','Other/Internal_Storage/test/2026102309300000/OP_2026102309300000.dat'];
const one=V.classify(paths.slice(0,5).map(path=>({path,file:null,size:1}))),two=V.classify(paths.map(path=>({path,file:null,size:1})));
const broken=(patch)=>key(()=>{const b=jrcCheck(CHECK);patch(b);V.parseJrcCheck(b,'x');});
console.log(JSON.stringify({r,listed:paths.map(V.listedPath),recognized:V.recognizedPath(paths[0]),checks:one.checks.map(c=>c.path),skipped:one.skipped,
  otherSkipped:two.skipped.filter(p=>p.startsWith('Other')),
  kind:key(()=>V.parseJrcCheck(jrcCheck(CHECK,{kind:8}),'x')),count:key(()=>V.parseJrcCheck(jrcCheck(CHECK,{count:3}),'x')),
  cut:key(()=>{const b=jrcCheck(CHECK);V.parseJrcCheck(b.subarray(0,b.length-1),'x');}),
  marker:broken(b=>{b[44]=0;}),port:broken(b=>{b[44+28+168+4+24+3]=1;}),unit:broken(b=>{b[44+2*(28+4)+168+8+24]=0x64;})}));""")
    t = lambda s: 1792746000000 + s * 1000
    assert result["r"]["t"] == t(1800) and result["r"]["other"] == 1
    # The summary keeps each category's code and last judgment time; categories never judged have code 0 and no time.
    assert result["r"]["summary"] == {"sensor": {"result": 3, "t": t(1740)}, "image": {"result": 1, "t": t(1750)},
                                      "audio": {"result": 0, "t": None}, "micTest": {"result": 0, "t": None}, "medium": {"result": 1, "t": t(1790)}}
    assert result["r"]["items"] == [
        {"kind": "sensor", "id": 5, "t": t(1680), "result": 1}, {"kind": "image", "id": "D1", "t": t(1800), "result": 1},
        {"kind": "mic", "id": "M1", "t": t(1800), "result": 1}, {"kind": "vhf", "id": "V1", "t": t(1800), "result": 2},
        {"kind": "micTest", "id": "M1", "t": t(1800), "result": 1},
        # Media hours are kept in tenths: 100 h recorded against 48 h required.
        {"kind": "medium", "id": 0x101, "t": t(1800), "result": 1, "recorded": 100, "required": 48}]
    # Opened but not part of the recording identity; only OP_<time>.dat in its own time folder of the same recording is read.
    assert result["listed"] == [True, False, False, False, True, True] and result["recognized"] is False
    assert result["checks"] == [paths_0 := "Ship/Internal_Storage/test/2026102309300000/OP_2026102309300000.dat"]
    assert sorted(result["skipped"]) == sorted(["Ship/Internal_Storage/test/2026102309300000/OP_2026102309300000.end",
                                                "Ship/Internal_Storage/test/2026102309300000/LOG_0005_2026102309300000.dat",
                                                "Ship/Internal_Storage/test/2026102309300000/OP_2026102309300001.dat"])
    assert result["otherSkipped"] == ["Other/Internal_Storage/test/2026102309300000/OP_2026102309300000.dat"] and paths_0
    bad = "core.vdr.checkFormat"
    assert [result[k] for k in ("kind", "count", "cut", "marker", "port", "unit")] == [bad] * 6


def test_jrc_software_dates_and_version_sentences_never_carry_accounts_or_serial_numbers():
    result = run_node(SCREEN + JRC_CONFIG + """
const dynamic={'00000102':{'SoftDate.MCB':{Key:'SoftDate.MCB',Value:'2020010203040500'},'SoftDate.DAU1':{Key:'SoftDate.DAU1',Value:''},
  'Model.FixedCapBeacon':{Key:'Model.FixedCapBeacon',Value:'SYNTHETIC-BEACON'}},
  '00000103':{a:{AuthorityId:1,ConnectionIf:0,LoginAllowed:true,Password:'SYNTHETIC-PW',UserId:'u1',UserName:'SYNTHETIC USER'}}};
const r=V.parseJrcConfig(jrcConfig([...FILES,['vdr_system_dynamic.conf',JSON.stringify(dynamic)]]),'x');
const recs=[{t:1,port:19,s:'$PJRCL,VR,1,SYN-01,0,01.00,00.01,A,X0000000000*00'},{t:2,port:19,s:'$PJRCL,VR,1,SYN-01,0,01.00,00.01,A,X0000000000*00'},
  {t:3,port:19,s:'$PJRCL,VR,9,A,A,A,A*00'},{t:4,port:3,s:'$PJRCL,VR,1,SYNTHETIC,0,1,2,A,X0000000000*00'}];
const v=V.jrcVersionSentences(recs);
console.log(JSON.stringify({software:r.software,text:JSON.stringify(r),v,vtext:JSON.stringify(v)}));""")
    # Only SoftDate.<unit> entries with a 16-digit time; empty dates, other keys and the accounts in the same file are not read.
    assert result["software"] == [{"unit": "MCB", "date": 1577934245000}]
    assert "SYNTHETIC" not in result["text"] and "u1" not in result["text"]
    # Model and the two version fields only; the serial number in the last field is never kept.
    assert result["v"] == [{"port": 19, "model": "SYN-01", "versions": ["01.00", "00.01"]}] and "X000" not in result["vtext"]


OLD_SCREEN = """
// Layout observed on JCY-1800 Visual/YYYYMMDDhh00/R_mmsscc.dat files (synthetic content): the 32-byte header of the G.726 minute
// files ("VoyageDtRec ", then year - 1900, month, day, hour, minute, second at bytes 12-17, big-endian length at 26 = file length - 32,
// CRLF at 30), then one whole PNG and a CRLF.
const IEND=Buffer.from([0,0,0,0,0x49,0x45,0x4e,0x44,0xae,0x42,0x60,0x82]);
function oldScreen({when=[126,10,23,9,0,15],image=Buffer.concat([png(),IEND]),declared=null}={}) {
  const b=Buffer.alloc(32+image.length+2);b.write('VoyageDtRec ',0,'latin1');b.set(when,12);b.set([0xb1,0,0x30,0],18);
  b.writeUInt32BE(declared??image.length+2,26);b.set([13,10],30);image.copy(b,32);b.set([13,10],b.length-2);return new Uint8Array(b);
}
"""


def test_jcy_1800_radar_screens_are_whole_pngs_placed_by_the_time_the_vdr_stored_them():
    result = run_node(SCREEN + OLD_SCREEN + """
const crypto=require('crypto'),digest=async buf=>crypto.createHash('sha256').update(Buffer.from(buf)).digest('hex');
(async()=>{
  const paths=['Ship/Visual/202610230900/R_001500.dat','Ship/Visual/202610230900/R_604800.dat','Ship/Visual/202610230900/X_001500.dat','Ship/Visual/notadate/R_001500.dat'];
  const cls=V.classify(paths.map(path=>({path,file:null,size:1}))),s=cls.screens[0],b=oldScreen(),r=V.parseOldScreen(b,'x',s.start);
  const file={arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.length)};
  const frame={...r,legacy:true,path:'x',file,sha256:await digest(await file.arrayBuffer())};
  const blob=await V.screenImage(frame,digest),img=new Uint8Array(await blob.arrayBuffer());
  const k=(o)=>key(()=>V.parseOldScreen(oldScreen(o),'x',s.start));
  console.log(JSON.stringify({screens:cls.screens.map(x=>[x.unit,x.band,x.legacy,x.start,x.name]),skipped:cls.skipped,listed:paths.map(V.listedPath),recognized:paths.map(V.recognizedPath),
    r:{start:r.start,recv:r.recv,time:r.time,source:r.source,charts:r.charts,image:r.image,width:r.width,height:r.height},
    png:{type:blob.type,length:img.length,head:Array.from(img.subarray(0,4))},
    otherSecond:k({when:[126,10,23,9,0,16]}),otherDay:k({when:[126,10,24,9,0,15]}),otherYear:k({when:[125,10,23,9,0,15]}),
    declared:k({declared:5}),notPng:k({image:Buffer.from('JFIF'.repeat(12))}),
    noEnd:k({image:Buffer.concat([png(),Buffer.alloc(12)])}),truncated:key(()=>V.parseOldScreen(b.subarray(0,b.length-1),'x',s.start)),
    changed:await V.screenImage({...frame,sha256:'0'.repeat(64)},digest).then(()=>null,e=>e.i18nKey)}));
})();""")
    t0 = 1792746000000   # 2026-10-23 09:00 UTC
    assert result["screens"] == [["R1", "", True, t0 + 15000, "R_001500.dat"]]
    assert result["skipped"] == ["Ship/Visual/202610230900/R_604800.dat", "Ship/Visual/202610230900/X_001500.dat", "Ship/Visual/notadate/R_001500.dat"]
    # Opened but never part of the recording identity.
    assert result["listed"] == [True, True, False, False] and result["recognized"] == [False] * 4
    # No image time, source or charts in the file: the frame is placed by the stored time only.
    assert result["r"] == {"start": t0 + 15000, "recv": t0 + 15000, "time": None, "source": "", "charts": [],
                           "image": {"offset": 32, "length": 45}, "width": 4, "height": 3}
    assert result["png"] == {"type": "image/png", "length": 45, "head": [0x89, 0x50, 0x4E, 0x47]}
    # A header time (year included) that differs from the folder and file name, a wrong length, or anything but one whole PNG is refused.
    bad = "core.vdr.screenFormat"
    assert [result[k] for k in ("otherSecond", "otherDay", "otherYear", "declared", "notPng", "noEnd", "truncated")] == [bad] * 7
    assert result["changed"] == "core.stream.hashMismatch"


SYSINFO = """
// Layout observed on JCY-1800 Init/SysInfo.dat (synthetic content): 199936 bytes starting with the model name; microphone types
// ('0' none, '1' indoor, '2' waterproof) every 2 bytes from 0x980 and positions every 32 bytes from 0x992; VHF 1-3 flags every 2 bytes
// from 0xB20 and 0x40-byte entries from 0xB26 (model first); NMEA inputs CH01-CH32 every 0x1C0 bytes from 0xFBF with the enabled flag
// at +1 ('0' off, '1' on; one real GPS input carried '3' with live data, so anything but '0' counts as on), 12 sentence slots of 8 bytes
// at +0x41, the equipment name at +0x121 and the model at +0x141; then the NSK heading (CH33) and
// speed (CH34) entries of 0x80 bytes with the flag at +1, the name at +3 and the model at +0x23.
function sysInfo({model='JCY-1800 MCB-02',length=199936,
  mics=[['1','BRIDGE CENTRE'],['1','CHART TABLE'],['0',''],['2','PORT WING'],['0',''],['0',''],['0',''],['0',''],['0','']],
  vhf=[['1','VHF-1'],['1','VHF-2'],['0','']],nsk=[['1','Gyro','GY-1'],['0','','']],
  inputs={0:['3','GPS','GP-1',['??GGA','??VTG']],1:['1','AIS','AIS-1',['??VDM']],3:['0','Echo sounder','ES-1',['??DPT']],15:['1','Spare','',['?????']]}}={}) {
  const b=Buffer.alloc(length,0xff);b.fill(0,0,16);b.write(model,0,'latin1');
  b.write('SYNTHETIC SHIP',0x100,'latin1');   // stands for the identity fields, which are never read
  mics.forEach(([type,place],i)=>{b.write(type,0x980+2*i,'latin1');b[0x981+2*i]=0;b.fill(0,0x992+32*i,0x992+32*(i+1));b.write(place,0x992+32*i,'latin1');});
  for(let k=0;k<32;k++){const a=0xfbf+0x1c0*k,[flag='0',name='',eq='',sentences=[]]=inputs[k]||[];
    b.fill(0,a,a+0x1c0);b.write(flag,a+1,'latin1');sentences.forEach((x,j)=>b.write(x,a+0x41+8*j,'latin1'));
    b.write(name,a+0x121,'latin1');b.write(eq,a+0x141,'latin1');}
  vhf.forEach(([flag,m],i)=>{b.write(flag,0xb20+2*i,'latin1');b[0xb21+2*i]=0;b.fill(0,0xb26+0x40*i,0xb26+0x40*(i+1));b.write(m,0xb26+0x40*i,'latin1');});
  nsk.forEach(([flag,name,m],j)=>{const a=0xfbf+0x1c0*32+0x80*j;b.fill(0,a,a+0x80);b.write(flag,a+1,'latin1');b.write(name,a+3,'latin1');b.write(m,a+0x23,'latin1');});
  return new Uint8Array(b);
}
"""


def test_jcy_1800_settings_give_microphone_positions_and_nmea_input_names_only():
    result = run_node(SCREEN + SYSINFO + """
const r=V.parseJrcConfig(sysInfo(),'x');
const paths=['Ship/Init/SysInfo.dat','Ship/Init/Status.dat','Ship/Log/202610230900/L0000000.log'];
const cls=V.classify(paths.map(path=>({path,file:null,size:1})));
const k=(o,patch)=>key(()=>{const b=sysInfo(o);if(patch)patch(b);V.parseJrcConfig(b,'x');});
console.log(JSON.stringify({r,text:JSON.stringify(r),config:cls.config&&cls.config.path,skipped:cls.skipped,listed:paths.map(V.listedPath),
  recognized:V.recognizedPath(paths[0]),m1850:V.parseJrcConfig(sysInfo({model:'JCY-1850 MCB-02'}),'x').model,
  length:k({length:199935}),micType:k({},b=>{b[0x980]=0x37;}),place:k({},b=>{b[0x992+5]=7;}),padding:k({},b=>{b[0x992+31]=0x41;}),
  flag:k({},b=>{b[0xfbf+1]=0x32;}),sentence:k({inputs:{0:['1','GPS','GP-1',['GGA']]}}),otherModel:k({model:'JCY-1900 MCB-02'}),
  vhfFlag:k({},b=>{b[0xb20]=0x32;}),nskFlag:k({},b=>{b[0xfbf+0x1c0*32+1]=0xff;})}));""")
    r = result["r"]
    off = {"enabled": False, "location": "", "comment": ""}
    assert r["model"] == "JCY-1800" and result["m1850"] == "JCY-1850"
    assert r["inputs"] == {"M1": {"enabled": True, "location": "BRIDGE CENTRE", "comment": ""}, "M2": {"enabled": True, "location": "CHART TABLE", "comment": ""},
                           "M3": off, "M4": {"enabled": True, "location": "PORT WING", "comment": ""}, **{f"M{n}": off for n in range(5, 10)},
                           "V1": {**off, "enabled": True, "model": "VHF-1"}, "V2": {**off, "enabled": True, "model": "VHF-2"}, "V3": {**off, "model": ""}}
    # Gyro and speed log signals converted by the VDR (NSK, CH33 and CH34) have no port number in the settings.
    assert r["nsk"] == [{"channel": 33, "kind": "heading", "sentence": "HDT", "enabled": True, "equipment": "Gyro", "model": "GY-1"},
                        {"channel": 34, "kind": "speed", "sentence": "VBW", "enabled": False, "equipment": "", "model": ""}]
    # The input number is the port number in the logs; inputs without a name or model are left out.
    assert r["sensors"] == [{"id": 0, "enabled": True, "equipment": "GPS", "model": "GP-1", "comment": "", "sentences": ["GGA", "VTG"]},
                            {"id": 1, "enabled": True, "equipment": "AIS", "model": "AIS-1", "comment": "", "sentences": ["VDM"]},
                            {"id": 3, "enabled": False, "equipment": "Echo sounder", "model": "ES-1", "comment": "", "sentences": ["DPT"]},
                            # Observed "?????" slot: any sentence.
                            {"id": 15, "enabled": True, "equipment": "Spare", "model": "", "comment": "", "sentences": ["???"]}]
    assert "SYNTHETIC" not in result["text"]
    assert result["config"] == "Ship/Init/SysInfo.dat" and result["skipped"] == ["Ship/Init/Status.dat"]
    assert result["listed"] == [True, False, True] and result["recognized"] is False
    bad = "core.vdr.configFormat"
    assert [result[k] for k in ("length", "micType", "place", "padding", "flag", "sentence", "otherModel", "vhfFlag", "nskFlag")] == [bad] * 9


def test_vdr_converted_heading_and_speed_are_matched_to_a_port_only_when_one_port_carries_them_alone():
    result = run_node("""
const recs=[{port:770,s:'$VRHDT,105.8,T*00'},{port:770,s:'$VRHDT,105.9,T*00'},{port:0,s:'$VRHDT,1.0,T*00'},
  {port:771,s:'$VRVBW,8.8,,A,,,V*00'},{port:800,s:'$VRVBW,8.7,,A,,,V*00'},{port:801,s:'$VRHDT,2.0,T*00'},{port:801,s:'$GPHDT,2.0,T*00'}];
console.log(JSON.stringify({heading:V.vrPort(recs,'HDT'),speed:V.vrPort(recs,'VBW'),other:V.vrPort(recs,'GGA')}));""")
    # Port 0 is an NMEA input (CH01) and port 801 also carries another talker, so only 770 counts; two VBW ports leave it unnamed.
    assert result == {"heading": 770, "speed": None, "other": None}

def test_active_alert_count_follows_every_report_and_marks_alerts_not_repeated_for_ten_minutes():
    r = run_node("""
const at=(t,s,port)=>({t,port,s});
const recs=[at(5000,'$IIALA,000000,SG,PU,01,001,N,,Power fail',3),
 at(50000,'$FRFIR,E,000000,FD,00,000,011,A,V,Smoke',19), at(60000,'$FRFIR,E,000000,FD,00,000,011,V,V,Smoke',19),
 at(100000,'$BNALR,,001,A,V,Setmode',12), at(110000,'$BNALR,,000,V,V,C1=OFF',12), at(1500000,'$BNALR,,000,V,V,C1=OFF',12),
 at(200000,'$VRALF,1,1,0,,B,W,V,,3016,4,2,0,Lost ECDIS',65535), at(900000,'$VRALF,1,1,1,,B,W,N,,3016,4,2,0,Lost ECDIS',65535)];
for(const t of [0,300000,600000,900000,1200000])recs.push(at(t,'$VRALA,000000,PC,PC,13,999,H,,ECC',19));
// The recording goes on all the time: a silence is one of the alert.
for(let t=0;t<1500000;t+=50000)recs.push(at(t,'$ZZMTW,20,C',1));
const c=V.conningSeries(recs);
console.log(JSON.stringify({alerts:c.alerts.map(a=>[a.t,a.n,a.stale]),minutes:V.ALERT_STALE_MS/60000}));
""")
    assert r["minutes"] == 10
    # The ALA repeated every 5 min stays active and fresh until 10 min after its last report; the BNWAS alert sent once
    # is marked from 10 min after it; the ALF was not repeated for 11 min before it went normal; normal ones never count.
    assert r["alerts"] == [[0, 1, 0], [50000, 2, 0], [60000, 1, 0], [100000, 2, 0], [200000, 3, 0],
                           [700000, 3, 1], [800000, 3, 2], [900000, 2, 1], [1800000, 2, 2]]


def test_engine_speed_propulsion_demand_doors_alert_lists_and_text_follow_iec_61162_1_fields():
    r = run_node("""
const at=(t,s,port=10)=>({t,port,s});
const recs=[
 at(0,'$RCRPM,E,0,109.9,,A'), at(10,'$RCRPM,S,2,-45.0,-20.0,A'), at(20,'$RCRPM,E,0,111.0,,V'), at(30,'$RCRPM,X,0,1.0,,A'),
 at(40,'$RCPRC,,V,110.3,R,,V,,0'), at(50,'$RCPRC,-35.5,A,,V,60.0,D,C,1'), at(60,'$RCPRC,,V,,V,,V,B,0'),
 at(100,'$VRDOR,E,A,WT,,000,021,O,,021_Hold_hatch',19), at(110,'$VRDOR,E,A,WT,,000,022,C,,022_Passage',19),
 at(120,'$VRDOR,E,A,WT,,000,021,O,,021_Hold_hatch',19), at(130,'$VRDOR,E,A,WT,,000,021,C,O,021_Hold_hatch',19),
 at(200,'$VRALC,01,01,93,2,,3016,11,2,,3003,14,6',65535), at(210,'$VRALC,01,01,94,2,,3003,14,6,,3016,11,2',65535),
 at(220,'$VRALC,02,01,95,1,,3003,14,6',65535), at(221,'$VRALC,02,02,95,1,,3016,4,2',65535),
 at(225,'$VRALC,01,01,95,2,,3003,14,7,,3016,4,29',65535), at(230,'$VRALC,02,02,96,1,,3999,1,1',65535), at(240,'$VRALC,01,01,97,0',65535), at(250,'$VRALC,01,01,98,3,,3003,14,6',65535),
 at(300,'$AITXT,01,01,21,AIS:external DGNSS in use',1), at(30000,'$AITXT,01,01,21,AIS:external DGNSS in use',1), at(100000,'$AITXT,01,01,21,AIS:external DGNSS in use',1)];
const c=V.conningSeries(recs);
const ev=c.events.map(e=>{const o={t:e.t,kind:e.kind};for(const k of ['cond','ack','where','text','list','prev','count','tag'])if(e[k]!==undefined)o[k]=e[k];return o;});
console.log(JSON.stringify({rpm:c.values.rpm,prc:c.values.prc,ev,uses:['RCRPM','RCPRC','VRDOR','VRALC','AITXT'].map(t=>V.sentenceUses(t))}));
""")
    pick = lambda xs, *keys: [{k: x[k] for k in keys} for x in xs]
    # RPM: engine or shaft, its number, signed speed and pitch; status V and unknown sources are dropped.
    assert pick(r["rpm"], "t", "source", "n", "rpm", "pitch") == [
        {"t": 0, "source": "E", "n": 0, "rpm": 109.9, "pitch": None}, {"t": 10, "source": "S", "n": 2, "rpm": -45, "pitch": -20}]
    # PRC: lever only when its status is A; rpm and pitch demands only with a valid mode; a sentence with nothing valid is dropped.
    assert pick(r["prc"], "t", "n", "lever", "rpm", "rpmUnit", "pitch", "pitchUnit", "loc") == [
        {"t": 40, "n": 0, "lever": None, "rpm": 110.3, "rpmUnit": "R", "pitch": None, "pitchUnit": "", "loc": ""},
        {"t": 50, "n": 1, "lever": -35.5, "rpm": None, "rpmUnit": "", "pitch": 60, "pitchUnit": "D", "loc": "C"}]
    by = lambda kind: [e for e in r["ev"] if e["kind"] == kind]
    # DOR: an open door is listed when first seen, a closed one is not; then each change of status or switch setting.
    assert [(e["t"], e["prev"], e["cond"], e["ack"], e["text"]) for e in by("dor")] == [
        (100, None, "O", "", "021_Hold_hatch"), (130, {"cond": "O", "ack": ""}, "C", "O", "021_Hold_hatch")]
    # ALC: the list is compared in sorted order once all its sentences are in; a broken sequence or count is ignored,
    # and so is a new revision of the same alerts (at 225), which some equipment sends every second.
    assert [(e["t"], e["prev"] and e["prev"]["list"], e["list"]) for e in by("alc")] == [
        (200, None, ["3003/14", "3016/11"]), (221, ["3003/14", "3016/11"], ["3003/14", "3016/4"]),
        (240, ["3003/14", "3016/4"], [])]
    # TXT: repeats within 60 s of the previous one merge into one row with a count.
    assert [(e["t"], e["tag"], e["text"], e["count"]) for e in by("txt")] == [(300, "21", "AIS:external DGNSS in use", 2), (100000, "21", "AIS:external DGNSS in use", 1)]
    assert r["uses"] == [["rpm"], ["propulsion"], ["doors"], ["alerts"], ["events"]]


def test_aac_only_root_excludes_foreign_config_event_and_check_without_reading_them():
    got = run_node("""
(async()=>{
  const audio=entry('A/Internal_Storage/audio/202610230900/A1_record.dat',aac());
  const sidecars=['init/vdrinfo.dat','event/event000.evt','test/2026102309300000/OP_2026102309300000.dat'];
  const extras=root=>sidecars.map(p=>entry(root+'/Internal_Storage/'+p,Uint8Array.of(0)));
  const outside=extras('B'), inside=extras('A');
  const one=await V.indexEntries([audio,...outside]);
  const both=await V.indexEntries([...outside,audio,...inside]);
  console.log(JSON.stringify([one.config,one.events.length,one.checks.length,one.outsideRoot.sort(),
    both.config.path,both.events[0].path,both.checks[0].path,both.skipped.sort()]));
})();
""")
    paths = ['init/vdrinfo.dat', 'event/event000.evt', 'test/2026102309300000/OP_2026102309300000.dat']
    foreign = sorted('B/Internal_Storage/' + p for p in paths)
    assert got == [None, 0, 0, foreign, *('A/Internal_Storage/' + p for p in paths), foreign]


def test_window_filter_precedes_event_grouping_and_reapplies_clock_correction():
    got = run_node("""
const e=V.conningSeries([
  {t:-1000,s:'$RAEVE,123456,001,TEST'}, {t:100,s:'$RAEVE,123457,001,TEST'},
  {t:1000,s:'$RATXT,01,01,001,TEST'}, {t:12000,s:'$RATXT,01,01,001,TEST'},
  {t:40,s:'$VDALR,000000,004,A,V,TEST'}, {t:2500,s:'$VDALR,000002,004,V,V,TEST'}
]);
const by=offset=>V.eventsInWindow(e.rawEvents,offset,offset+2048).map(r=>[r.kind,r.t,r.count]);
console.log(JSON.stringify([by(0),by(1000),by(0),e.events.filter(r=>r.count).map(r=>r.count)]));
""")
    assert got[0] == got[2] == [["alr", 40, None], ["eve", 100, 1], ["txt", 1000, 1]]
    assert got[1] == [["txt", 1000, 1], ["alr", 2500, None]]
    assert got[3] == [2, 2]


def test_time_only_notes_are_stamped_once_and_marked_notes_follow_audio_across_time_zones():
    got = run_node("""
const R=require('""" + SRC + """/review_state.js');
const start=Date.UTC(2026,0,1,15,30), end=start+14*3600000;
const first=R.eventNotes('12:30:10.125 SYNTHETIC',start,end,8*3600,0);
const again=R.eventNotes(first.text,start,end,0,0);
const stamped=R.noteStamp(start+46810125,8*3600);
const corrected=R.eventNotes('@'+stamped+' SYNTHETIC',start+2300,end+2300,0,2300);
const ambiguous=R.eventNotes('23:59:00 SYNTHETIC',start,start+26*3600000,8*3600,0);
console.log(JSON.stringify({first,again,diff:again.rows[0].t-start,corrected:corrected.rows[0].t-start,ambiguous}));
""")
    assert got["first"] == got["again"]
    assert got["first"]["text"] == "2026-01-02T12:30:10.125+08:00 SYNTHETIC"
    assert got["diff"] == 46810125
    assert got["corrected"] == 46812425
    assert got["ambiguous"]["rows"] == [] and got["ambiguous"]["unresolved"] == [1]


def test_shortest_longitude_interpolation_and_split_across_date_line():
    got = run_node("""
const D=require('""" + SRC + """/dsp.js');
const p=[[0,2,179.99995],[1000,3,-179.99995]];
console.log(JSON.stringify([D.interp(p,500,1500),D.trackLines(p.map(x=>x.slice(1))),
 D.interp(p,1000,100),D.interp(p,500,100)]));
""")
    assert abs(got[0][1]) == pytest.approx(180) and got[0][0] == 2.5
    assert got[1] == [[[2, 179.99995]], [[3, -179.99995]]]
    assert got[2][:2] == [3, -179.99995] and got[3] is None


def app_section(start, stop, name="app.js"):
    # The main screen is split into app.js and its view modules (view_*.js, export_wav.js).
    app = (Path(SRC) / name).read_text(encoding="utf-8")
    begin = app.index(start)
    return app[begin:app.index(stop, begin)]


# The rows of the conning panel and the texts of the ship state, from the modules of the page.
CONNING = "const {rows:conningRows,panelRows,value:conningValue}=require('" + SRC + "/view_conning.js').rowsOf(S.conning.values,{tr,sourceLabel});\n"
SHIP = "const {stateOf,reportInfo,reportStamp}=require('" + SRC + "/view_ship.js');\n"


def test_sequence_csv_distinguishes_audio_time_across_midnight_and_ignores_filters_for_handoff():
    script = "const SRC=" + json.dumps(SRC) + ";\n" + r"""
const VDRI18n=require(SRC+'/i18n_app.js'), VDRNotes=require(SRC+'/view_notes.js'), VDRHeard=require(SRC+'/heard.js'), VDRSpeakers=require(SRC+'/speakers.js'), VDRReport=require(SRC+'/report.js');
const tr=(k,p)=>VDRI18n.t('appui.'+k,p), {dateTime:fmtDTAt}=require(SRC+'/view_util.js'), fmtDT=ms=>fmtDTAt(ms,TZ);
const TZ=0, W0=Date.parse('2026-01-02T00:00:01.657Z'), OFS=-2.3, OFS_BASIS='  =SYNTHETIC()';
const tz=()=>TZ, ofs=()=>OFS, ofsBasis=()=>OFS_BASIS;
const start=W0-2300, reviewStart=()=>start,reviewEnd=()=>start+60000;
const noteInput={value:['@2026-01-02T00:00:02.157Z A1 mark','2026-01-01T23:59:59.908Z fixed',
                         '23:59:59.979 +SYNTHETIC()','25:61:00 invalid'].join('\n')};
const $=()=>noteInput,text=()=>{}, localStorage={getItem:()=>null};
noteInput.classList={toggle(){}};noteInput.addEventListener=()=>{};
const eventRows=[{t:start+633,kind:'steer',port:'d5',talker:'HE'},
                 {t:start+664,kind:'vdr',id:'01',instance:'02'}];
const eventCells=e=>[e.kind,'synthetic','left → ','right'],digitalText=()=>['synthetic','','closed → ','open'];
const digitalRows=[{time:start+710,id:5}], digital={rows:()=>digitalRows,text:()=>digitalText};
const standing=[], jrcRows=[{t:start,origin:'jrcPrior',source:'@event.evt',cells:()=>['prior','','','old']}];
const cues=[{start:.558,spk:'-SYNTHETIC',text:' =SUM(1,2)\n"synthetic"',st:3}];
const editor=()=>({state:()=>({A1:cues})});
"""
    script += "const notes=VDRNotes.create({$,text,fmtDT,W0,W1:W0+60000,tz,ofs,reviewStart,reviewEnd}), noteMarkers=notes.marks;\n"
    script += app_section("const sourceOf =", "const STATE =", "view_events.js")
    script += app_section("const SEQ_GROUPS =", "function seqHTML(", "view_events.js")
    script += app_section("function sequenceCsv(", "function exportSeq(", "view_events.js")
    script += """
notes.read();
seqOff.add('cue');seqOff.add('note');seqOffset=500;seqRows=buildSeq();filterSeq();
const visible=sequenceCsv(seqShown);
// Add one cue after the previous render. The handoff must not depend on an old DOM snapshot.
cues.push({start:1.5,spk:'test',text:'SYNTHETIC NEW',st:1});
const all={};
for(const locale of ['zh-TW','en','ja','zh-CN']){
 VDRI18n.setLocale(locale);all[locale]=investigationEventsCsv();
}
console.log(JSON.stringify({all,visible,seqOffset,hidden:[...seqOff],n:seqShown.length}));
"""
    # Keep the multi-locale fixture off the Windows command line.
    result = json.loads(subprocess.run([NODE, "-"], input=script, capture_output=True, check=True,
                                       encoding="utf-8", timeout=30).stdout)
    assert result["n"] == 4 and result["hidden"] == ["cue", "note"] and result["seqOffset"] == 500
    assert len(list(csv.reader(io.StringIO(result["visible"])))) == 5
    for locale, time_source, bell in (("zh-TW", "時間來源", ["持續（秒）", "變化前最後收到（UTC+0）"]), ("en", "Time source", ["Duration (s)", "Last received before the change (UTC+0)"]),
                                      ("ja", "時刻の出所", ["継続（秒）", "変化前の最終受信（UTC+0）"]), ("zh-CN", "时间来源", ["持续（秒）", "变化前最后收到（UTC+0）"])):
        data = result["all"][locale]
        assert not data.startswith("\ufeff") and "appui." not in data
        header, *rows = csv.reader(io.StringIO(data))
        # What a telegraph has besides stands at the end, so that the columns before it stay where they are.
        assert len(header) == 14 and header[8] == time_source and header[12:] == bell
        assert len(rows) == 9 and all(len(r) == 14 and r[12] == r[13] == "" for r in rows)
        assert [r[6] for r in rows] == sorted(r[6] for r in rows)
        assert rows[-1][3] == "SYNTHETIC NEW"
    header, prior, mark, fixed, cue, manual, nmea, alarm, digital, last = csv.reader(io.StringIO(result["all"]["en"]))
    assert header[:2] == ["Date/time (UTC+0)", "Type"]
    assert prior[8:10] == ["JRC state already active at window start", "'@event.evt"]
    assert mark[6:11] == ["2026-01-01T23:59:59.857Z", "2026-01-02T00:00:02.157Z",
                          "Note anchored to audio", "Note line 1", "-2.3"]
    assert fixed[6] == "2026-01-01T23:59:59.908Z" and fixed[8] == "Note at a fixed time"
    assert cue[6:11] == ["2026-01-01T23:59:59.915Z", "2026-01-02T00:00:02.215Z", "Audio cue start", "A1", "-2.3"]
    assert cue[3] == "' =SUM(1,2)\n\"synthetic\"" and cue[11] == "'  =SYNTHETIC()"
    assert manual[3] == "'+SYNTHETIC()"
    assert nmea[4:6] == ["left", "right"] and nmea[9] == "HEHTD (d5)"
    assert alarm[9] == "FURUNO 01 02" and digital[9] == "Digital 5"
    for item in (prior, fixed, manual, nmea, alarm, digital):
        assert item[7] == item[10] == item[11] == ""


def test_event_sequence_reuses_instrument_rows_only_for_the_same_window():
    code = "const SRC=" + json.dumps(SRC) + """,VDRHeard=require(SRC+'/heard.js'),VDRSpeakers=require(SRC+'/speakers.js');
const assert=require('node:assert/strict'),localStorage={getItem:()=>null};
let OFS=0,markers=[],digitalRows=[],jrcRows=[],eventRows=[];
const standing=[],reviewStart=()=>W0;
const tr=k=>k,VDRI18n={t:tr},eventCells=e=>[e.text,'','',''],digitalText=e=>[e.id,'','',''];
const sourceOf=e=>e.talker,W0=10000,cues={},editor=()=>({state:()=>cues});
const ofs=()=>OFS,noteMarkers=()=>markers,digital={rows:()=>digitalRows,text:()=>digitalText};
""" + app_section("const SEQ_GROUPS =", "function seqHTML(", "view_events.js") + """
function read(){return buildSeq().map(r=>[r.t,r.origin,seqCells(r)[0]])}
assert.deepEqual(read(),[]);
const instrument=(t,text)=>({t,text,kind:'steer'});
eventRows=[instrument(10100,'x'),instrument(9999,'z'),instrument(10100,'y'),instrument(NaN,'skip')];
jrcRows=[{t:10100,origin:'jrcLog',cells:()=>['j1','','','']}];
digitalRows=[{time:10100,id:'d1'}];
let original=[[9999,'nmea','z'],[10100,'nmea','x'],[10100,'nmea','y'],[10100,'jrcLog','j1'],[10100,'digital','d1']];
assert.deepEqual(read(),original);
markers=[[null,null,'note',{t:10100,line:1}]];
cues.C1=[{start:0.1002,text:'x'}];cues.A2=[{start:0.0999,text:'test'},{start:-3,spk:'T'}];
assert.deepEqual(read(),[[7000,'cue','A2 T'],...original,[10100,'cue','A2'],[10100,'cue','C1'],[10100,'fixedNote','seq.noteItem']]);
cues.A2[0].text='';cues.C1[0].spk='Z';cues.C1[0].start=-1;OFS=1;
assert.deepEqual(read(),[[8000,'cue','A2 T'],original[0],[10000,'cue','C1 Z'],...original.slice(1),[10100,'fixedNote','seq.noteItem']]);
cues.A2=[];cues.C1=[];markers=[];digitalRows=[{time:9950,id:'d2'}];
assert.deepEqual(read(),[[9950,'digital','d2'],...original.slice(0,4)]);
jrcRows=[];
assert.deepEqual(read(),[[9950,'digital','d2'],...original.slice(0,3)]);
eventRows=[instrument(9950,'w')];
assert.deepEqual(read(),[[9950,'nmea','w'],[9950,'digital','d2']]);
console.log('ok');
"""
    result = subprocess.run([NODE, "-"], input=code, capture_output=True, check=True, encoding="utf-8")
    assert result.stdout.strip() == "ok"


def test_sentence_ship_state_and_csv_use_exact_receipt_cutoff_with_sources():
    script = """
const VDR=V, T0=0, OFS=0, ofs=()=>OFS, {queryMs}=require('""" + SRC + """/view_util.js');
const tr=(k,p)=>p?.value??p?.label??k, sourceLabel=p=>'input'+p;
const records=[
 {t:0,port:11,s:'$HEHDT,120,T'}, {t:0,port:12,s:'$IIRSA,1,A,,V'},
 {t:30,port:11,s:'$HEHDT,130,T'}, {t:30,port:12,s:'$IIRSA,9,A,,V'},
 {t:40,port:13,s:'$VDALR,000000,004,A,V,TEST'},
 {t:900,port:14,s:'$GPGGA,091234,2230.0,N,12015.0,E,1,08,1,0,M,0,M,,'},
 {t:4000,port:14,s:'$GPVTG,40,T,,M,5,N,,K,A'}
];
const nav=VDR.navSeries(records),ownReports=nav.fixes,ownAge=10000,S={conning:VDR.conningSeries(records)};
"""
    script += CONNING + SHIP + """
const shipState=stateOf({tr,sourceLabel,queryMs,nav,ownReports,ownAge,alerts:S.conning.alerts,conningRows,conningValue}).columns(T0,ofs);
console.log(JSON.stringify([shipState.headers(), ...[0,.029,.03,.039,.04,.899,.9,3.999,4].map(t=>shipState.at(t))]));
"""
    headers, zero, before, after, alert_before, alert, nofix, fix, slow, speed = run_node(script)
    assert len(headers) == len(zero)
    assert zero[:6] == before[:6] == ["—", "120.0°", "—", "—", "1.0°", "0"]
    assert after[:6] == alert_before[:6] == ["—", "130.0°", "—", "—", "9.0°", "0"]
    assert alert[5] == "1" and nofix[0] == "—" and fix[0].startswith("22°30.000")
    assert slow[2:4] == ["—", "—"] and speed[2:4] == ["40.0°", "5.0 kn"]
    assert "input11 HEHDT" in before[7] and "00:00:00.000Z" in before[7] and "0.029 s" in before[7]


def test_a_line_outside_the_time_that_was_read_has_no_state_of_the_ship():
    script = """
const VDR=V, {queryMs}=require('""" + SRC + """/view_util.js');
const tr=(k,p)=>p?.value??p?.label??k, sourceLabel=p=>'input'+p;
const records=[{t:0,port:12,s:'$IIRSA,1,A,,V'},{t:40,port:13,s:'$VDALR,000000,004,A,V,TEST'}];
const nav=VDR.navSeries(records),S={conning:VDR.conningSeries(records)};
"""
    script += CONNING + SHIP + """
const at=scope=>{const state=stateOf({tr,sourceLabel,queryMs,nav,ownReports:[],ownAge:10000,alerts:S.conning.alerts,conningRows,conningValue,scope}).columns(0,()=>0);return [-3600,.05,3600].map(t=>state.at(t).slice(4));};
console.log(JSON.stringify([at([-1000,1000]),at(undefined)]));
"""
    (before, inside, after), whole = run_node(script)
    # Rudder, alarms and where the rudder is from. An hour before and after, nothing was read: neither "no alarm" nor the last angle.
    assert before[:2] == after[:2] == ["—", "—"] and before[-1] == after[-1] == "—"
    assert inside[:2] == whole[1][:2] == ["1.0°", "1"] and whole[0][1] == "0" and whole[2][0].startswith("1.0°")


def test_instrument_receipt_dates_match_time_clip_boundaries_and_extended_years():
    script = SHIP + r"""
let seed=1;
const random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
const dates=[-0,-.999,.999,0,Date.UTC(2000,1,29),Date.UTC(2100,2,1),Date.UTC(10000,0,1),8.64e15,-8.64e15];
for(let i=0;i<10000;i++)dates.push((random()-.5)*1e13,Math.floor(random()*2e8-1e8)*86400000);
const result=fn=>{try{return fn()}catch(e){return e.name+':'+e.message}};
for(const base of dates)for(const step of [-1.25,-1,-.001,0,.99,1,1.5,61009.5,86399999.99]){
 const ms=base+step;
 if(result(()=>new Date(ms).toISOString())!==result(()=>reportStamp(ms)))throw Error(String(ms));
}
console.log(true);
"""
    assert run_node(script) is True


def test_conning_preserves_quiet_inputs_and_independent_order_answer_times():
    script = """
const tr=(k,p)=>k==='conn.orderAnswer'?p.order+' / '+p.answer:k==='conn.age'?p.seconds+'s':p?.value??k;
const sourceLabel=p=>'input'+p;
const base={t:0,port:1,engine:0,n:1,source:'S',order:'O',lever:'01',kind:'order',rpm:19,rpmUnit:'R'};
const busy=Array.from({length:2200},(_,i)=>({...base,t:1+i,port:2,n:2,rpm:44}));
const S={conning:{values:{
 telegraph:[base,...busy,{...base,t:150000,order:'A',lever:'02'}],
 rpm:[base,...busy,{...base,t:150001,rpm:88}],thruster:[base,...busy],
 prc:[{...base,lever:55},...busy],wind:[{t:0,ref:'T',angle:11,speed:8,unit:'N'},
 ...busy.map(x=>({...x,ref:'R',angle:2,speed:2,unit:'M'}))]
}}};
"""
    script += CONNING + SHIP + """
const atTime=(key,ms)=>conningValue(conningRows.find(row=>row.key===key),ms);
const when=150000, pair=atTime('telegraph1|0',when);
console.log(JSON.stringify({prior:atTime('telegraph1|0',when-1).text,current:pair.text,
 sources:reportInfo(pair.report,when,{tr,sourceLabel}),rpm:atTime('rpm1|S|1',when).text,later:atTime('rpm1|S|1',when+1).text,
 early:atTime('rpm1|S|1',-1),thruster:atTime('thruster1',when).text,prc:atTime('prc1|1',when).text,
 wind:atTime('wind',when).text}));
"""
    result = run_node(script)
    assert result["prior"].endswith(" / —") and result["current"].endswith(" / conn.lever.c02")
    assert "150s" in result["current"] and "input1" in result["sources"]
    assert "00:00:00.000Z" in result["sources"] and "00:02:30.000Z" in result["sources"]
    assert result["early"] is None and result["rpm"] == "19.0 rpm" and result["later"] == "88.0 rpm"
    assert "19 rpm" in result["thruster"] and "55%" in result["prc"]
    assert "conn.wind.T" in result["wind"] and "conn.wind.R" in result["wind"]


def test_an_order_equal_to_its_answer_stands_once_on_screen_and_in_full_in_the_export():
    script = """
const tr=(k,p)=>k==='conn.orderAnswer'?p.order+' / '+p.answer:k==='conn.orderAnswerSame'?'both '+p.value:k==='conn.earlierAnswer'?p.order+' / earlier '+p.answer:p?.value??k;
const sourceLabel=p=>'input'+p;
const base={t:0,port:1,engine:0,order:'O',lever:'01'};
const S={conning:{values:{telegraph:[base,{...base,t:2000,order:'A',lever:'02'},{...base,t:4000,order:'A'},{...base,t:6000,order:'A',lever:''},{...base,t:7000,order:'A',lever:'02'},{...base,t:8000}]}}};
"""
    script += CONNING + """
console.log(JSON.stringify([1000,2500,4500,6000,8100].map(ms=>{const v=conningValue(conningRows[0],ms);return [v.text,v.shown,v.together||v.text];})));
"""
    # Full CSV, on-screen wording, copied table. Only the screen marks missing or earlier reports.
    waiting, differ, same, blank, earlier = run_node(script)
    assert waiting == ["conn.lever.c01 / —", "conn.lever.c01 / conn.noRecord", "conn.lever.c01 / —"]
    assert blank == ["conn.lever.c01 / —"] * 3  # a report with an empty lever field did arrive
    assert differ == ["conn.lever.c01 / conn.lever.c02"] * 3
    assert same == ["conn.lever.c01 / conn.lever.c01", "both conn.lever.c01", "both conn.lever.c01"]
    assert earlier == [differ[0], "conn.lever.c01 / earlier conn.lever.c02", differ[0]]


def test_two_rudder_inputs_are_both_shown_with_their_source_and_never_alternate():
    script = """
const tr=(k,p)=>k==='conn.at'?p.value+' @'+p.place:k==='conn.age'?p.seconds+'s':p?.value??k;
const sourceLabel=p=>'input'+p;
// Input 3 repeats the same value; input 22 follows the rudder and stops after 4 s. Their reports interleave.
const rudder=[];
for(let i=0;i<40;i++){rudder.push({t:i*1000,port:3,tag:'AGRSA',stbd:-0.4,portSide:null});if(i<5)rudder.push({t:i*1000+500,port:22,tag:'YXRSA',stbd:-5*i,portSide:null});}
const S={conning:{values:{rudder}}};
"""
    script += CONNING + SHIP + """
const row=conningRows.find(r=>r.key==='rudder'), text=ms=>conningValue(row,ms)?.text;
console.log(JSON.stringify({before:text(-1)??null,first:text(400),both:[3400,3600,4000,4600].map(text),old:text(39000),
 sources:reportInfo(conningValue(row,3600).report,3600,{tr,sourceLabel}),panel:panelRows.map(r=>[r.label(),conningValue(r,4600).text])}));
"""
    r = run_node(script)
    assert r["before"] is None and r["first"] == "0.4° @input3"
    # Whichever input reported last, both values stay in the same place.
    assert r["both"] == ["0.4° @input3 · 10.0° @input22", "0.4° @input3 · 15.0° @input22",
                         "0.4° @input3 · 15.0° @input22", "0.4° @input3 · 20.0° @input22"]
    assert r["old"] == "0.4° @input3 · 20.0° @input22 35s"
    assert "input3 AGRSA" in r["sources"] and "input22 YXRSA" in r["sources"] and "00:00:03.500Z" in r["sources"]
    assert [text for _, text in r["panel"]] == ["0.4°", "20.0°"]


def test_ais_candidates_respect_selected_source_and_recompute_after_clock_shift():
    script = """
const ownM=null, LISTED=3000, SHIPS=/./, nobodys=new WeakSet(), {aisTrack,windowTrack,closest,plausible,nearestPass,MILE}=require('""" + SRC + """/view_vessels.js');
const own=[[1000,0,179.9998],[2000,0,179.9998]], aisSources={}, osel={value:''}, cands=[];
const ais={positions:{A:[[12000,0,20]],B:[[1100,0,20]]}};
const S={csv:{tracks:{A:[[1000,0,-179.99927]],B:[[1100,0,-179.99927]]}}};
let mode='vdr-first', clock=0;
const $=id=>({value:mode}), esc=x=>x, candidateLabels=()=>{}, reviewStart=()=>clock,reviewEnd=()=>clock+4000;
"""
    script += app_section("function heardIn(", "/**\n * The vessel views of one loaded window.", "view_vessels.js")
    script += app_section("let listed = ", "function candidateLabels()", "view_vessels.js")
    script += """
function choose(value){mode=value;refreshCandidates();return cands.map(([k,d])=>[k,Math.round(d)]);}
const auto=choose('vdr-first'), vdr=choose('vdr'), csv=choose('gatehouse');
clock=2000;
const shifted=choose('gatehouse');
// A vessel saved with the case stays chosen until its AIS file is added again.
osel.value='B';S.csv=null;const waiting=choose('vdr-first'),kept=osel.value;
console.log(JSON.stringify([auto,vdr,csv,shifted,waiting,cands[0][1],kept]));
"""
    auto, vdr, csv, shifted, waiting, distance, kept = run_node(script)
    assert auto == [["A", 103]] and vdr == []
    assert csv == [["A", 103], ["B", 103]] and shifted == []
    assert waiting == [["B", 0]] and distance is None and kept == "B"


def test_prefetch_does_not_let_a_size_hint_override_the_read_or_an_earlier_error():
    result = run_node(r"""
(async()=>{
 const size=k=>{if (k===1)throw Error('metadata');return 1};
 const seen=[];
 let first;
 try {
  for await(const e of V.orderedReads([0,1],async k=>{throw Error('read '+k)},size))seen.push(e.item);
 } catch(e){first=e.message}
 for await(const e of V.orderedReads([0,1,2],async k=>k+5,size))seen.push(e.result);
 console.log(JSON.stringify({first,seen}));
})();
""")
    assert result == {"first": "read 0", "seen": [5, 6, 7]}


def test_conning_lists_speed_log_components_distance_logs_and_instrument_headings():
    code = """
const sourceLabel=String, tr=(k,p)=>JSON.stringify(p);
const input=[];
function add(type,f,valid=true) {
 const body=['ZZ'+type,...f].join(','), check=[...body].reduce((x,c)=>x^c.charCodeAt(0),0);
 input.push({port:'c9',t:100+input.length,s:'$'+body+'*'+(valid?check:check^1).toString(16).padStart(2,'0')});
}
add('VBW',[1,2,'A',3,-4,'V',-5,'V',6,'A']);
add('VBW',[8,-2,'V',-3,4,'A',5,'A',-6,'V']);
add('VBW',[1,2,'V',3,4,'V',5,'V',6,'V']);
const counters=[11,'N',1,'N',12,'N',2,'N'];
add('VLW',counters);add('VLW',counters.slice(0,4));add('VLW',[...counters.slice(0,7),'K']);
add('VLW',counters,false);add('VLW',[-1,...counters.slice(1)]);
add('VHW',[12,'T',34,'M',6,'N',11,'K']);
const control=Array(17).fill('');control[3]='S';control[9]=8;control[12]='M';control[16]=19;
add('HTD',control);
const S={conning:V.conningSeries(input)}, o=V.streamSummary(input)[0];
"""
    code += CONNING + """
const CV=S.conning.values,row=key=>conningRows.find(r=>r.key.startsWith(key));
console.log(JSON.stringify({speed:CV.speedLog.map(x=>[x.water,x.ground]),distance:CV.distanceLog,
 headings:CV.instrumentHeading.map(x=>[x.type,x.ref,x.heading]),control:CV.steer[0].heading,
 map:V.navSeries(input).points.hdg.t.length, logs:o.distance_logs, bad:o.bad_checksum,
 detail:conningValue(row('speedLog'),101).report.t, future:conningValue(row('distanceLog'),102),
 headingRows:conningRows.filter(r=>r.key.startsWith('instrumentHeading')).length,uses:o.uses}));
"""
    obj = run_node(code)
    # Each reference frame keeps its own validity flag; invalid components are blank, not zero.
    assert obj["speed"] == [[[1, 2, None], [None, None, 6]], [[None, None, 5], [-3, 4, None]]]
    # Only the extended VLW with four counters in nautical miles and a valid checksum is listed.
    assert len(obj["distance"]) == obj["logs"] == 1
    assert [obj["distance"][0][k] for k in ("water", "waterReset", "ground", "groundReset")] == [11, 1, 12, 2]
    # Instrument headings stay apart from the commanded heading and from the map's heading.
    assert obj["headings"] == [["VHW", "T", 12], ["VHW", "M", 34], ["HTD", "M", 19]]
    assert obj["control"] == 8 and obj["map"] == 0 and obj["bad"] == 1
    assert obj["headingRows"] == 3 and obj["detail"] == 101 and obj["future"] is None
    assert "distance" in obj["uses"]


def test_conning_panel_and_summary_keep_simultaneous_rudder_inputs():
    code = """
const sourceLabel=String, tr=(k,p)=>p?.which??p?.value??p?.port??k;
const S={conning:{values:{rudder:[
 {port:8,t:100,stbd:4,portSide:null},
 {port:1,t:101,stbd:-8,portSide:2},
 {port:8,t:102,stbd:6,portSide:null},
]}}};
"""
    code += CONNING + """
const times=v=>v?[v.report].flat().map(r=>r.t):null, snapshot=(rows,ms)=>rows.map(r=>[r.label(),times(conningValue(r,ms))]);
console.log(JSON.stringify([snapshot(panelRows,100),snapshot(panelRows,102),snapshot(conningRows,100),snapshot(conningRows,101)]));
"""
    # The panel has one row per input, in the order of the inputs; the summary row holds the report of every input heard so far.
    assert run_node(code) == [[["1", None], ["8", [100]]], [["1", [101]], ["8", [102]]],
                              [["conn.row.rudder", [100]]], [["conn.row.rudder", [101, 100]]]]
