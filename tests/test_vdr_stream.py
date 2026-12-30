"""Bounded long-form VDR decoding and global-time playback without a browser."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def run_node(code):
    script = f"""
global.crypto=require('node:crypto').webcrypto;
global.VDR=require('{SRC}/vdr.js');
global.DSP=require('{SRC}/dsp.js');
const S=require('{SRC}/stream.js'),PLAYER=require('{SRC}/player.js');
const crypto=require('node:crypto');
const epoch=Date.UTC(2026,0,5,20);
function legacy(value=1,rate=8000){{
 const b=Buffer.alloc(rate*60*3/8+34,value);
 b.write('VoyageDtRec ',0,'ascii'); b.writeUInt32BE(b.length-32,26);
 b[30]=13;b[31]=10;b[b.length-2]=13;b[b.length-1]=10;
 return b;
}}
function record(n,start=n*60,value=n+1,channel='C1'){{
 const rate=channel[0]==='A'?14000:8000,b=legacy(value,rate),bytes=Uint8Array.from(b);
 return {{start:epoch+start*1000,path:'root/Audio/202601052000/'+channel+n+'.dat',
 duration:60,rate,codec:'g726',size:b.length,
 sha256:crypto.createHash('sha256').update(b).digest('hex'),
 file:{{size:b.length,arrayBuffer:async()=>bytes.slice().buffer}}}};
}}
const decoder=async(ch,job)=>({{pcm:new Int16Array(job.total).fill(new Uint8Array(job.parts[0].payload)[0]).buffer}});
function store(files,duration,options={{}}){{return S.createStore({{audio:{{C1:files}},W0:epoch,W1:epoch+duration*1000,decodeG726:decoder,...options}})}}
async function failure(fn){{try{{await fn();return null;}}catch(e){{return e.message;}}}}
class FakeAudio extends EventTarget{{
 constructor(){{super();this.currentTime=0;this.playbackRate=1;this.volume=1;this.muted=false;this.readyState=0;this.paused=true;this.src='';this.plays=0;}}
 load(){{this.currentTime=0;if(this.src)queueMicrotask(()=>{{this.readyState=1;this.dispatchEvent(new Event('loadedmetadata'));}})}}
 play(){{this.paused=false;this.plays++;this.dispatchEvent(new Event('playing'));return Promise.resolve()}}
 pause(){{this.paused=true}}
 removeAttribute(name){{if(name==='src')this.src=''}}
 fire(type){{this.dispatchEvent(new Event(type))}}
}}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
(async()=>{{
{code}
}})().catch(e=>{{console.error(e);process.exitCode=1}});
"""
    result = subprocess.run([NODE, "-e", script], check=True, capture_output=True,
                            text=True, encoding="utf-8", timeout=90)
    return json.loads(result.stdout)


def test_four_hour_index_holds_no_whole_channel_pcm_and_random_reads_are_bounded():
    result = run_node("""
const files=Array.from({length:240},(_,n)=>record(n));
const st=store(files,4*3600,{maxCacheBytes:2*8000*60*2});
const initial=st.stats(), lengths=[];
for(const at of [0,3600,7200,4*3600-60]){const r=await st.readRange('C1',at,at+60);lengths.push(r.pcm.length)}
const over=await failure(()=>st.readRange('C1',0,4*3600));
console.log(JSON.stringify({initial,after:st.stats(),lengths,over,
 wholePCM:!!st.channels.C1.pcm,sources:st.channels.C1.sources.length,
 env:st.channels.C1.env.length,qa:st.channels.C1.qa}));
""")
    assert result["initial"]["cacheBytes"] == 0
    assert result["initial"]["decodedRecords"] == 0
    assert result["after"]["decodedRecords"] == 4
    assert result["after"]["peakCacheBytes"] <= 2 * 8000 * 60 * 2
    assert result["after"]["cacheRecords"] == 2
    assert result["after"]["maxReadSeconds"] == 60
    assert result["lengths"] == [480000] * 4
    assert result["sources"] == 240 and not result["wholePCM"]
    assert result["env"] == 4 * 3600 * 20
    assert result["qa"]["indexedOnly"]
    assert result["qa"]["pending_records"] == 236
    assert "120" in result["over"]


def test_overlap_precedence_and_real_gap_samples_are_exact():
    result = run_node("""
const st=store([record(0,0,11),record(1,30,22)],120);
const r=await st.readRange('C1',0,120), x=r.pcm;
console.log(JSON.stringify({samples:[x[0],x[30*8000-1],x[30*8000],x[90*8000-1],x[90*8000],x[x.length-1]],
 range:r.qa,qa:st.channels.C1.qa,decoded:st.channels.C1.decoder,
 verified:st.channels.C1.sources.map(s=>s.verified)}));
""")
    assert result["samples"] == [11, 11, 22, 22, 0, 0]
    assert result["range"]["gaps"] == [[90, 120]]
    assert result["range"]["overlaps"] == [[30, 60]]
    assert result["qa"]["gaps"] == [[90, 120]]
    assert not result["qa"]["indexedOnly"]
    assert [r["offset"] for r in result["decoded"]] == [0, 240000]
    assert all(result["verified"])


def test_sample_aligned_range_edges_and_cached_reads_preserve_pcm():
    result = run_node("""
const st=store([record(0,0,17)],60);
const a=await st.readRange('C1',.0002,.0009);
a.pcm[0]=999;
const b=await st.readRange('C1',.0002,.0009);
console.log(JSON.stringify({a:{start:a.start,end:a.end,n:a.pcm.length},b:[...b.pcm],stats:st.stats()}));
""")
    assert result["a"] == {"start": 2 / 8000, "end": 7 / 8000, "n": 5}
    assert result["b"] == [17] * 5
    assert result["stats"]["decodedRecords"] == 1
    assert result["stats"]["cacheHits"] == 1


def test_waveform_overlap_precedence_does_not_depend_on_seek_decode_order():
    result = run_node("""
global.DSP={...global.DSP,envelope:(pcm,rate)=>new Uint8Array(Math.floor(pcm.length/rate*20)).fill(pcm[0])};
const st=store([record(0,0,11),record(1,30,22)],90,{maxCacheBytes:0});
await st.readRange('C1',60,70);await st.readRange('C1',0,10);
console.log(JSON.stringify({bins:[st.channels.C1.env[0],st.channels.C1.env[599],st.channels.C1.env[600],st.channels.C1.env[1200]],
 known:[st.channels.C1.envKnown[0],st.channels.C1.envKnown[600]],stats:st.stats()}));
""")
    assert result["bins"] == [11, 11, 22, 22]
    assert result["known"] == [1, 1]
    assert result["stats"]["cacheBytes"] == result["stats"]["peakCacheBytes"] == 0


def test_seek_index_respects_containment_ties_gaps_and_record_order():
    result = run_node("""
const assert=require('node:assert/strict'),rate=8000;
let seed=491;
const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8);
function pcmFile(i,ms,dur){
 const pcm=new Int16Array(rate*dur/1000).fill((i+1)*(i%2?-1:1));
 const file=new Blob([pcm]);
 return {path:'part'+(i%19),start:epoch+ms,duration:dur/1000,rate,codec:'pcm',
  sha256:crypto.createHash('sha256').update(pcm).digest('hex'),file,pcm,member:'audio0',blockId:i};
}
const input=[pcmFile(0,-3000,68000),...Array.from({length:400},(_,j)=>pcmFile(j+1,(next()%395)*250,1+next()%2200))];
const sorted=input.slice().sort((x,y)=>x.start-y.start||x.path.localeCompare(y.path));
const whole=new Int16Array(rate*105);
for(const f of sorted){
 const at=(f.start-epoch)*8,begin=Math.max(0,-at);
 whole.set(f.pcm.subarray(begin,whole.length-at),at+begin);
}
const st=store(input,105);
for(let j=0;j<140;j++){
 const a=next()%(whole.length-10000),b=a+1+next()%9999;
 const r=await st.readRange('C1',a/rate,b/rate);
 assert.deepEqual(r.pcm,whole.subarray(a,b));
 const want=sorted.filter(f=>(f.start-epoch)*8<b&&(f.start-epoch)*8+f.pcm.length>a);
 assert.deepEqual(r.sources.map(s=>s.furuno.block_id),want.map(f=>f.blockId));
 r.pcm.fill(0);
}
const all=await st.readRange('C1',0,105);
assert.deepEqual(all.pcm,whole);
assert.deepEqual(st.channels.C1.decoder.map(r=>[r.offset,r.file]),sorted.map(f=>[(f.start-epoch)*8,f.path]));
console.log(JSON.stringify({n:all.sources.length,tail:all.qa.gaps.at(-1)[1]}));
""")
    assert result == {"n": 401, "tail": 105}


def test_sha_mismatch_is_fatal_and_never_relabelled_as_missing_audio():
    result = run_node("""
const f=record(0);f.sha256='0'.repeat(64);
const st=store([f],60);
const error=await failure(()=>st.readRange('C1',0,10));
console.log(JSON.stringify({error,stats:st.stats(),bad:st.channels.C1.qa.bad}));
""")
    assert "SHA-256" in result["error"]
    assert result["stats"]["decodedRecords"] == 0
    assert result["bad"] == []


def test_bad_record_is_reported_as_rejected_with_a_zero_filled_gap():
    result = run_node("""
const f=record(0), bytes=legacy(1);bytes[0]=0;
f.sha256=crypto.createHash('sha256').update(bytes).digest('hex');
f.file.arrayBuffer=async()=>Uint8Array.from(bytes).buffer;
const st=store([f],60),r=await st.readRange('C1',0,10);
console.log(JSON.stringify({silent:r.pcm.every(v=>v===0),qa:st.channels.C1.qa,range:r.qa}));
""")
    assert result["silent"]
    assert result["qa"]["gaps"] == [[0, 60]]
    assert result["range"]["gaps"] == [[0, 10]]
    assert len(result["qa"]["bad"]) == 1
    assert not result["qa"]["indexedOnly"]


def test_aac_decoder_delay_padding_is_not_reported_as_recorded_sound():
    result = run_node("""
const f=record(0);f.codec='aac';f.duration=4;
global.VDR={readAudioRecord:()=>({payload:new Uint8Array(10),codec:'aac',rate:8000,
 samples:32000,duration:4,start:epoch})};
global.VDRMedia={decodeAAC:async()=>({pcm:new Int16Array(32000).fill(4).buffer,
 decoded:[{samples:30976,declared_samples:32000,decoder_samples:30976}]})};
const st=store([f],4),r=await st.readRange('C1',0,4);
console.log(JSON.stringify({edge:[r.pcm[29951],r.pcm[29952],r.pcm[31999]],
 gaps:st.channels.C1.qa.gaps,receipt:st.channels.C1.decoder[0],range:r.qa}));
""")
    # The first decoded frame is codec delay: the record starts one frame before its stamp and that frame is
    # not played, so the decoder's last real sample lands 1024 samples earlier.
    assert result["edge"] == [4, 0, 0]
    assert result["gaps"] == [[29952 / 8000, 4]]
    assert result["range"]["gaps"] == result["gaps"]
    assert result["receipt"]["samples"] == 30976
    assert result["receipt"]["declared_samples"] == 32000


def test_ranges_serialize_decoders_and_cancel_queued_stale_seeks():
    result = run_node("""
let active=0,peak=0,calls=0;
const slow=async(ch,job)=>{active++;peak=Math.max(peak,active);calls++;await new Promise(r=>setTimeout(r,10));active--;return decoder(ch,job)};
const st=store([record(0),record(1),record(2)],180,{decodeG726:slow});
const controller=new AbortController();
const a=st.readRange('C1',0,60);
const b=st.readRange('C1',60,120,{signal:controller.signal}).catch(e=>e.name);
const c=st.readRange('C1',120,180);
controller.abort();
await a;const canceled=await b;await c;
console.log(JSON.stringify({peak,calls,canceled,stats:st.stats()}));
""")
    assert result["peak"] == result["stats"]["peakActiveDecoders"] == 1
    assert result["calls"] == 2
    assert result["canceled"] == "AbortError"


def test_store_destroy_clears_cache_and_prevents_future_reads():
    result = run_node("""
const st=store([record(0)],60);await st.readRange('C1',0,10);st.destroy();
console.log(JSON.stringify({stats:st.stats(),error:await failure(()=>st.readRange('C1',0,10))}));
""")
    assert result["stats"]["cacheBytes"] == 0
    assert result["error"]


def test_player_starts_paused_seeks_and_switches_channels_on_global_timeline():
    result = run_node("""
const st=store([record(0),record(1),record(2)],180);
// A second channel's metadata/readRange maps to the same synthetic recording.
st.channels.C2=st.channels.C1;
const read=st.readRange;st.readRange=(ch,...args)=>read('C1',...args);
const native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'});
await p.ready;const initial={paused:p.paused,plays:native.plays,time:p.currentTime,duration:p.duration};
await p.prepare(75.5);const sought={time:p.currentTime,native:native.currentTime};
await p.setChannel('C2');const switched={time:p.currentTime,channel:p.channel,paused:p.paused};
await p.play();const playing=!p.paused;
native.currentTime=59.999;native.fire('timeupdate');native.fire('ended');
for(let i=0;i<10&&p.seeking;i++)await tick();
const boundary={time:p.currentTime,paused:p.paused,native:native.currentTime};
p.pause();p.destroy();
console.log(JSON.stringify({initial,sought,switched,playing,boundary}));
""")
    assert result["initial"] == {"paused": True, "plays": 0, "time": 0, "duration": 180}
    assert result["sought"] == {"time": 75.5, "native": 15.5}
    assert result["switched"] == {"time": 75.5, "channel": "C2", "paused": True}
    assert result["playing"]
    assert result["boundary"] == {"time": 120, "paused": False, "native": 0}


def test_player_stops_at_the_end_after_a_jump_there_and_begins_again_where_it_is_told():
    result = run_node("""
const st=store([record(0),record(1)],120),native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'}),events=[],out={};
for(const type of ['pause','ended'])p.addEventListener(type,()=>events.push(type));
const see=()=>[p.currentTime,p.paused,p.ended];
await p.ready;await p.prepare(100);await p.play();const plays=native.plays;
await p.prepare(120);out.end=see();out.events=events.splice(0);out.plays=native.plays-plays;
await p.prepare(110);out.back=see();out.quiet=events.splice(0);
await p.play();out.on=see();p.pause();
await p.prepare(120);await p.play();out.top=see();p.pause();
p.again=()=>104.5;await p.prepare(120);await p.play();out.told=see();p.pause();p.destroy();
console.log(JSON.stringify(out));
""")
    # Before, the button went on saying "Pause" with nothing to be heard, also after going back.
    assert result["end"] == [120, True, True] and result["events"] == ["pause", "ended"] and result["plays"] == 0
    assert result["back"] == [110, True, False] and result["quiet"] == [] and result["on"] == [110, False, False]
    assert result["top"] == [0, False, False] and result["told"] == [104.5, False, False]


def test_an_error_in_one_listener_stops_neither_the_others_nor_the_sound():
    result = run_node("""
const told=[];process.on('uncaughtException',e=>told.push(e.message));
const st=store([record(0),record(1)],120),native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'}),heard=[];
await p.ready;
p.addEventListener('timeupdate',()=>{throw new Error('a panel')});p.addEventListener('timeupdate',()=>heard.push(p.currentTime));
await p.prepare(75);await p.play();const playing=!p.paused;await new Promise(r=>setTimeout(r));
console.log(JSON.stringify({told:[...new Set(told)],heard:[...new Set(heard)],playing,time:p.currentTime}));p.destroy();
""")
    assert result == {"told": ["a panel"], "heard": [75], "playing": True, "time": 75}


def test_the_last_bin_is_read_when_the_range_ends_inside_it():
    result = run_node("""
const out={};
for(const seconds of [59.99,60,59.49]){const st=store([record(0)],seconds);await st.ensureEnvelopes(null,0,seconds);
 const c=st.channels.C1;out[seconds]=[c.env.length,Array.from(c.envKnown).filter(v=>!v).length];}
console.log(JSON.stringify(out));
""")
    assert result == {"59.99": [1200, 0], "60": [1200, 0], "59.49": [1190, 0]}


def test_player_rapid_seeks_only_apply_latest_result_and_pause_stays_paused():
    result = run_node("""
const st=store([record(0),record(1),record(2),record(3)],240,{decodeG726:async(ch,job)=>{await new Promise(r=>setTimeout(r,5));return decoder(ch,job)}});
const native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'});
await p.ready;
const a=p.prepare(65),b=p.prepare(125),c=p.prepare(185.25);
await Promise.all([a,b,c]);
console.log(JSON.stringify({time:p.currentTime,native:native.currentTime,paused:p.paused,seeking:p.seeking,
 decoded:st.stats().decodedRecords,plays:native.plays}));p.destroy();
""")
    assert result["time"] == 185.25
    assert result["native"] == 5.25
    assert result["paused"] and not result["seeking"]
    assert result["plays"] == 0
    assert result["decoded"] == 2


def test_player_runtime_media_error_pauses_and_reports_without_losing_position():
    result = run_node("""
const st=store([record(0),record(1)],120),native=new FakeAudio(),messages=[];
const p=PLAYER.create({element:native,store:st,channel:'C1',status:m=>messages.push(m)});
await p.ready;await p.prepare(75.25);await p.play();
native.error={code:3};native.fire('error');
const failed={time:p.currentTime,paused:p.paused,seeking:p.seeking,error:p.error.message,message:messages.at(-1)};
native.error=null;await p.prepare(75.25);
const retry={time:p.currentTime,paused:p.paused,error:p.error};
console.log(JSON.stringify({failed,retry}));p.destroy();
""")
    assert result["failed"]["time"] == 75.25
    assert result["failed"]["paused"] and not result["failed"]["seeking"]
    assert "音訊錯誤 3" in result["failed"]["error"]
    assert result["failed"]["message"] == result["failed"]["error"]
    assert result["retry"] == {"time": 75.25, "paused": True, "error": None}


def test_a_pause_or_a_jump_before_the_sound_starts_is_not_a_playback_error():
    result = run_node("""
// Like a browser: the request to play is open for a moment, and a pause or a new source ends it.
class SlowAudio extends FakeAudio{
 interrupt(error){const no=this.starting;this.starting=null;if(no)no(error||Object.assign(new Error('interrupted'),{name:'AbortError'}))}
 load(){this.interrupt();super.load()}
 play(){this.paused=false;this.plays++;return new Promise((ok,no)=>{this.starting=no;setTimeout(()=>{if(this.starting===no){this.starting=null;ok()}},5)})}
 pause(){super.pause();this.interrupt()}
}
async function run(act){
 const st=store([record(0),record(1),record(2)],180),native=new SlowAudio(),messages=[],errors=[];
 const p=PLAYER.create({element:native,store:st,channel:'C1',status:m=>{if(m)messages.push(m)}});
 p.addEventListener('error',()=>errors.push(p.error.message));
 await p.ready;messages.length=0;
 const rejected=await act(p,native);await new Promise(r=>setTimeout(r,60));
 const out={rejected,errors,shown:messages.filter(m=>/interrupted|denied/.test(m)),playing:!p.paused&&!native.paused,time:p.currentTime,decoded:st.stats().decodedRecords};
 p.destroy();return out;
}
const name=promise=>promise.then(()=>null,e=>e.name);
const paused=await run(async p=>{const a=name(p.play());p.pause();return a});
const again=await run(async p=>{const a=name(p.play());p.pause();const b=name(p.play());return await a||await b});
const jumped=await run(async p=>{const a=name(p.play());p.currentTime=75;return a});
const refused=await run(async(p,native)=>{const a=name(p.play());native.interrupt(Object.assign(new Error('denied'),{name:'NotAllowedError'}));return a});
console.log(JSON.stringify({paused,again,jumped,refused}));
""")
    quiet = {"rejected": None, "errors": [], "shown": []}
    assert {k: result["paused"][k] for k in quiet} == quiet and not result["paused"]["playing"]
    for key, time in (("again", 0), ("jumped", 75)):
        assert {k: result[key][k] for k in quiet} == quiet, result
        assert result[key]["playing"] and result[key]["time"] == time, result
    # A real refusal is still told.
    assert result["refused"]["rejected"] == "NotAllowedError" and not result["refused"]["playing"]
    assert result["refused"]["errors"] == ["denied"] and result["refused"]["shown"] == ["denied"]


def test_six_visible_tracks_get_envelopes_without_allocating_a_range_pcm():
    result = run_node("""
const names=['A1','A2','A3','A4','C1','C2'],audio={};
for(const ch of names)audio[ch]=Array.from({length:5},(_,n)=>record(n,n*60,n+1,ch));
const RealInt16Array=global.Int16Array;let maxAllocation=0;
global.Int16Array=class extends RealInt16Array{constructor(value,...args){super(value,...args);if(typeof value==='number')maxAllocation=Math.max(maxAllocation,value)}};
const st=store([],300,{audio,maxCacheBytes:2*8000*60*2});
const summary=await st.ensureEnvelopes(names,30,90);
console.log(JSON.stringify({summary,stats:st.stats(),maxAllocation,tracks:Object.fromEntries(names.map(ch=>
 [ch,{known:st.channels[ch].envKnown.slice(0,2400).every(v=>v===1),laterUnknown:st.channels[ch].envKnown.slice(2400).every(v=>v===0),
  pending:st.channels[ch].qa.pending_records,ownsPCM:!!st.channels[ch].pcm}]))}));
""")
    assert result["summary"]["records"] == result["summary"]["decodedRecords"] == 12
    assert result["summary"]["reusedRecords"] == result["summary"]["rejectedRecords"] == 0
    assert result["maxAllocation"] == 14000 * 60
    assert result["stats"]["maxReadSeconds"] == 0
    assert result["stats"]["peakActiveDecoders"] == 1
    assert result["stats"]["peakCacheBytes"] <= result["stats"]["maxCacheBytes"]
    assert result["stats"]["envelopeDecodedRecords"] == 12
    for track in result["tracks"].values():
        assert track["known"] and track["laterUnknown"] and not track["ownsPCM"]
        assert track["pending"] == 3


def test_envelopes_survive_pcm_eviction_without_redecoding_or_rereading_sources():
    result = run_node("""
const files=[record(0),record(1)],st=store(files,120,{maxCacheBytes:0});
const first=await st.ensureEnvelopes('C1',0,120);
for(const f of files)f.file.arrayBuffer=async()=>{throw Error('waveform reread evicted audio')};
const second=await st.ensureEnvelopes(['C1','C1'],-10,130);
console.log(JSON.stringify({first,second,stats:st.stats(),known:st.channels.C1.envKnown.every(v=>v===1)}));
""")
    assert result["first"]["decodedRecords"] == 2
    assert result["second"]["channels"] == ["C1"]
    assert result["second"]["start"] == 0 and result["second"]["end"] == 120
    assert result["second"]["decodedRecords"] == 0
    assert result["second"]["reusedRecords"] == 2
    assert result["stats"]["decodedRecords"] == 2
    assert result["stats"]["cacheBytes"] == 0 and result["known"]


def test_revisiting_visible_tracks_counts_bad_and_known_even_with_pending_audio_elsewhere():
    got = run_node("""
const bad=record(0),bytes=legacy();bytes[0]=0;
bad.file.arrayBuffer=async()=>Uint8Array.from(bytes).buffer;
bad.sha256=crypto.createHash('sha256').update(bytes).digest('hex');
const audio={C1:[bad,record(1)],C2:[record(0,0,1,'C2'),record(1,60,2,'C2')]};
const order=[],st=store([],120,{audio,onUpdate:ch=>order.push(ch),maxCacheBytes:0});
await st.ensureEnvelopes(['C2','C1'],0,60);
const revisit=await st.ensureEnvelopes(['C2','C1'],0,60);
console.log(JSON.stringify({order,revisit,count:st.stats().envelopeReusedRecords}));
""")
    assert got["order"] == ["C1", "C2"] and got["count"] == 1
    assert got["revisit"] == {
        "channels": ["C2", "C1"], "start": 0, "end": 60, "records": 2,
        "decodedRecords": 0, "reusedRecords": 1, "rejectedRecords": 1,
    }


def test_envelope_jobs_yield_between_records_so_playback_can_enter_queue():
    result = run_node("""
const audio={C1:Array.from({length:4},(_,n)=>record(n)),C2:Array.from({length:4},(_,n)=>record(n,n*60,n+1,'C2'))};
const order=[];let playback=null,st;
st=store([],240,{audio,decodeG726:async(ch,job)=>{order.push(ch+':'+job.parts[0].name.split('/').at(-1));return decoder(ch,job)},
 onUpdate:()=>{if(!playback)playback=st.readRange('C1',180,181)}});
const waves=await st.ensureEnvelopes(null,0,120);await playback;
console.log(JSON.stringify({order,waves,stats:st.stats()}));
""")
    assert result["order"][:3] == ["C1:C10.dat", "C1:C13.dat", "C2:C20.dat"]
    assert result["waves"]["decodedRecords"] == 4
    assert result["stats"]["peakActiveDecoders"] == 1


def test_abort_stops_a_stale_multitrack_scan_after_its_current_record():
    result = run_node("""
const controller=new AbortController(),audio={C1:[record(0),record(1)],C2:[record(0,0,1,'C2'),record(1,60,2,'C2')]};
const st=store([],120,{audio,onUpdate:()=>controller.abort()});
let error;try{await st.ensureEnvelopes(null,0,120,{signal:controller.signal})}catch(e){error=e.name}
console.log(JSON.stringify({error,stats:st.stats(),counts:Object.fromEntries(Object.entries(st.channels).map(([ch,c])=>[ch,c.qa.pending_records]))}));
""")
    assert result["error"] == "AbortError"
    assert result["stats"]["decodedRecords"] == 1
    assert result["stats"]["envelopeDecodedRecords"] == 1
    assert result["stats"]["envelopeCancelledRequests"] == 1
    assert result["stats"]["activeEnvelopeRequests"] == 0
    assert result["counts"] == {"C1": 1, "C2": 2}


def test_a_queued_envelope_job_checks_abort_before_touching_its_source():
    result = run_node("""
const audio={C1:[record(0)],C2:[record(0,0,1,'C2')]};
let calls=0;const st=store([],60,{audio,decodeG726:async(ch,job)=>{calls++;await new Promise(r=>setTimeout(r,10));return decoder(ch,job)}});
const playback=st.readRange('C1',0,10),controller=new AbortController();
const scan=st.ensureEnvelopes('C2',0,60,{signal:controller.signal}).catch(e=>e.name);controller.abort();
await playback;console.log(JSON.stringify({error:await scan,calls,stats:st.stats(),pending:st.channels.C2.qa.pending_records}));
""")
    assert result["error"] == "AbortError" and result["calls"] == 1
    assert result["pending"] == 1
    assert result["stats"]["envelopeDecodedRecords"] == 0


def test_envelope_scan_keeps_sha_mismatches_fatal_and_reports_rejected_gaps():
    result = run_node("""
const changed=record(0);changed.sha256='0'.repeat(64);const st=store([changed],60);
const error=await failure(()=>st.ensureEnvelopes('C1',0,60));
const bad=record(0),bytes=legacy(1);bytes[0]=0;bad.sha256=crypto.createHash('sha256').update(bytes).digest('hex');
bad.file.arrayBuffer=async()=>Uint8Array.from(bytes).buffer;
const st2=store([bad],120),first=await st2.ensureEnvelopes('C1',0,120),second=await st2.ensureEnvelopes('C1',0,120);
console.log(JSON.stringify({error,hashBad:st.channels.C1.qa.bad,first,second,qa:st2.channels.C1.qa,
 known:st2.channels.C1.envKnown.some(v=>v===1),stats:st2.stats()}));
""")
    assert "SHA-256" in result["error"] and result["hashBad"] == []
    assert result["first"]["rejectedRecords"] == result["second"]["rejectedRecords"] == 1
    assert result["qa"]["gaps"] == [[0, 120]]
    assert len(result["qa"]["bad"]) == 1 and not result["known"]
    assert result["stats"]["decodedRecords"] == 0


AAC_RECORDS = """
const rate=8000,F=470,step=(F-1)*1024;
function aacRecord(i,{bad=false}={}){
 const startMs=epoch+Math.round(i*step/rate*100)*10,d=new Date(startMs),p=(n)=>String(n).padStart(2,'0');
 const stamp=d.getUTCFullYear()+p(d.getUTCMonth()+1)+p(d.getUTCDate())+p(d.getUTCHours())+p(d.getUTCMinutes())+p(d.getUTCSeconds())+p(Math.floor(d.getUTCMilliseconds()/10));
 const frame=[0xff,0xf1,108,64,1,0x1f,0xfc,0],b=new Uint8Array(80+F*8),view=new DataView(b.buffer);
 b.set(Buffer.from('VoyageDtRec '+stamp));b.set([0xff,0xff,2,0],44);view.setUint32(48,F*8,false);
 b.set(Buffer.from(stamp),52);b.set(Buffer.from('C1'),68);for(let k=0;k<F;k++)b.set(frame,72+k*8);b.set([0,0,13,10,0,0,13,10],b.length-8);
 if(bad)b[b.length-1]=0;
 return {start:startMs,path:'root/Internal_Storage/audio/202601052000/C1_'+i+'.dat',duration:F*1024/rate,rate,codec:'aac',frames:F,
  size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex'),file:{size:b.length,arrayBuffer:async()=>b.slice().buffer}};
}
// Decoded sample j of record i holds (i*step+j); the first frame decodes without history (-1).
global.VDRMedia={decodeAAC:async(parts,r,total)=>{const i=+parts[0].name.split('C1_')[1].split('.')[0],pcm=new Int16Array(total);
 for(let j=0;j<total;j++)pcm[j]=j<1024?-1:(i*step+j)%30000;return {pcm:pcm.buffer,decoded:[{samples:total,decoder_samples:total}]};}};
const W1=epoch+(step+(F-1)*1024)/rate*1000;
"""


def test_async_timeline_yields_during_one_channel_and_retains_source_order_and_errors():
    result = run_node(AAC_RECORDS + """
const assert=require('node:assert/strict');
const files=Array.from({length:10},(_,k)=>aacRecord(9-k));
const options={audio:{C1:files},W0:epoch+500,W1:epoch+10*step/rate*1000};
const direct=S.createStore(options);
let calls=0,pauses=0;
global.VDRProject={createYieldPoint:()=>()=>++calls%3?null:tick().then(()=>pauses++)};
const ready=S.createStoreAsync(options);
assert.equal(calls,3);
assert.equal(pauses,0);
const asyncStore=await ready;
assert.equal(pauses,3);
assert.equal(JSON.stringify(asyncStore.channels),JSON.stringify(direct.channels));
assert.deepEqual(await asyncStore.readRange('C1',57,67),await direct.readRange('C1',57,67));
assert.deepEqual(asyncStore.stats(),direct.stats());
const invalid={...options,audio:{C1:files,C2:[{...files[0],rate:0}]}};
const message=await failure(()=>S.createStoreAsync(invalid));
assert.ok(message);
assert.equal(message,await failure(()=>S.createStore(invalid)));
console.log(JSON.stringify([asyncStore.channels.C1.sources.length,pauses]));
""")
    assert result == [10, 6]


def test_short_aac_decodes_change_only_their_own_gaps_in_arbitrary_seek_order():
    result = run_node(AAC_RECORDS + """
const assert=require('node:assert/strict');
const files=Array.from({length:7},(_,i)=>aacRecord(i)), duration=files.length*step/rate;
const st=store(files,duration,{maxCacheBytes:0,collectEnvelopes:false});
const qa=st.channels.C1.qa, seen=new Set(), short=files.map(()=>0);
let trim;
global.VDRMedia.decodeAAC=async(parts,r,total)=>({pcm:new Int16Array(total),decoded:[{samples:total-trim}]});
for(const [i,n] of [[3,1024],[0,1],[6,512],[5,1],[1,0],[3,0],[2,50],[4,0],[6,0],[5,500]]){
 const oldGaps=qa.gaps, oldSnapshot=JSON.stringify(oldGaps);
 trim=n;
 const at=i*step/rate+1;
 await st.readRange('C1',at,at+1);
 seen.add(i);short[i]=n;
 const expected=short.flatMap((len,k)=>len?[[((k+1)*step-len)/rate,(k+1)*step/rate]]:[]);
 assert.deepEqual(qa.gaps,expected);
 assert.deepEqual(qa.internal_gaps,expected.filter(v=>v[1]<duration));
 assert.equal(qa.start_gap_s,0);
 assert.equal(qa.end_gap_s,short.at(-1)?duration-expected.at(-1)[0]:0);
 assert.equal(qa.pending_records,files.length-seen.size);
 assert.equal(qa.indexedOnly,seen.size<files.length);
 assert.equal(JSON.stringify(oldGaps),oldSnapshot);
}
console.log(JSON.stringify(qa.repeated_lead_records));
""")
    assert result == 6


def test_vorbis_leading_gaps_disappear_on_retry_and_merge_around_bad_records():
    result = run_node("""
const assert=require('node:assert/strict');
const files=Array.from({length:5},(_,i)=>({path:String(i),start:epoch+i*1000,size:1,
 rate:8000,duration:1,codec:'vorbis',member:'audio1',block:{id:i,file:{size:1}},side:0}));
const st=store(files,5,{maxCacheBytes:0,collectEnvelopes:false});
const qa=st.channels.C1.qa;
let missing;
global.VDRFuruno={readMembers:async()=>({bytes:1,members:new Map()}),async decodeRecord(f){
 if(f.path==='1')throw Error('rejected');
 return {pcm:new Int16Array(8000),missing,decoderSamples:8000-missing,stitched:missing===0};
}};
for(const [i,n,count,gaps] of [
 [2,2000,1,[[2,2.25]]], [0,1000,2,[[0,.125],[2,2.25]]],
 [0,0,1,[[2,2.25]]], [4,4000,2,[[2,2.25],[4,4.5]]],
 [1,0,2,[[1,2.25],[4,4.5]]], [2,0,1,[[1,2],[4,4.5]]],
 [3,2000,2,[[1,2],[3,3.25],[4,4.5]]],
]){
 missing=n;await st.readRange('C1',i+.6,i+.75);
 assert.deepEqual(qa.gaps,gaps);
 assert.deepEqual(qa.internal_gaps,gaps.filter(g=>g[0]>0));
 assert.equal(qa.start_gap_s,gaps[0][0]===0?gaps[0][1]:0);
 assert.equal(qa.undecodable_lead_records,count);
}
console.log(JSON.stringify([qa.bad.map(x=>x.reason),qa.pending_records]));
""")
    assert result == [["rejected"], 0]


def test_aac_record_that_repeats_the_previous_frame_uses_the_fully_decoded_copy():
    # Observed on a real export: each AAC minute record repeats the last whole frame(s) of the previous
    # record so it can decode on its own. Its first frame decodes without history and is distorted
    # (marked -1 here); the previous record holds a correct copy of the same audio.
    result = run_node(AAC_RECORDS + """
const files=[aacRecord(0),aacRecord(1)];
const st=S.createStore({audio:{C1:files},W0:epoch,W1});
const v=(await st.readRange('C1',0,120)).pcm;let cold=0,jumps=0;
for(let j=0;j<v.length;j++){if(v[j]===-1)cold++;else if(j&&v[j-1]!==-1&&v[j]!==(v[j-1]+1)%30000)jumps++;}
const c=st.channels.C1;
console.log(JSON.stringify({cold,jumps,overlaps:c.qa.overlaps,gaps:c.qa.gaps,repeated:c.qa.repeated_lead_records,
 lead:c.sources.map(x=>x.lead_duplicate_samples||0),envKnown:Array.from(c.envKnown.subarray(0,300)).every(Boolean)}));
""")
    assert result["cold"] == 0 and result["jumps"] == 0, result
    assert result["overlaps"] == [] and result["gaps"] == [] and result["repeated"] == 1
    # The waveform has no hole where the repeated frame was dropped.
    assert result["lead"] == [0, 1024] and result["envKnown"]


def test_aac_stamp_marks_the_audio_after_the_decoders_one_frame_delay():
    # JRC's own converter writes each AAC record from its second decoded frame on: an AAC decoder returns one
    # frame of codec delay first. The record's stamp is therefore decoded sample 1024, for every record.
    result = run_node(AAC_RECORDS + """
const st=S.createStore({audio:{C1:[aacRecord(0),aacRecord(1)]},W0:epoch,W1});
const v=(await st.readRange('C1',0,120)).pcm;
console.log(JSON.stringify({first:v[0],second:v[480256],gaps:st.channels.C1.qa.gaps,delay:st.channels.C1.sources.map(x=>x.decoder_delay_samples)}));
""")
    # Record 0 at its stamp (window start) plays its decoded sample 1024; record 1's stamp is 60.032 s later.
    assert result["first"] == 1024
    assert result["second"] == (469 * 1024 + 1024) % 30000
    assert result["gaps"] == [] and result["delay"] == [1024, 1024]


def test_aac_record_after_an_unusable_record_still_skips_its_own_delay_frame():
    result = run_node(AAC_RECORDS + """
const st=S.createStore({audio:{C1:[aacRecord(0,{bad:true}),aacRecord(1)]},W0:epoch,W1});
const v=(await st.readRange('C1',0,120)).pcm,c=st.channels.C1;
let cold=0;for(const x of v)if(x===-1)cold++;
console.log(JSON.stringify({cold,atStamp:v[480256],before:v[480255],gaps:c.qa.gaps,bad:c.qa.bad.length,repeated:c.qa.repeated_lead_records}));
""")
    # Without the previous record the repeated part is not available; the distorted first frame is still never played.
    assert result["cold"] == 0 and result["bad"] == 1 and result["repeated"] == 0
    assert result["atStamp"] == (469 * 1024 + 1024) % 30000 and result["before"] == 0
    assert result["gaps"] == [[0, 480256 / 8000]]


def test_aac_subwindows_keep_the_same_sample_offsets_as_the_complete_run():
    # The second stamp is 60.030 s whereas the preceding samples end at 60.032 s.
    # Slice both inside a record and across joins, including a later, accumulated join.
    result = run_node(AAC_RECORDS + """
const audio={C1:Array.from({length:10},(_,i)=>aacRecord(i))};
const full=S.createStore({audio,W0:epoch,W1:epoch+600000});
const windows=[];
for(const a of [59995,60030,61000,119990,120050,420227,541000]){
 const clip=S.createStore({audio,W0:epoch+a,W1:epoch+a+1000});
 const ref=await full.readRange('C1',a/1000,a/1000+1),part=await clip.readRange('C1',0,1);
 windows.push([part.pcm.length,part.pcm.every((x,i)=>x===ref.pcm[i]),clip.exportCoverage('C1').covered_samples]);
}
console.log(JSON.stringify(windows));
""")
    assert result == [[8000, True, 8000]] * 7


def test_aac_tails_and_fully_uncovered_ranges_cannot_pass_as_recorded_silence():
    result = run_node(AAC_RECORDS + """
const audio={C1:[aacRecord(0),aacRecord(1)]};
const st=S.createStore({audio,W0:epoch,W1:W1+66});
await st.readRange('C1',60,st.duration);
await st.readRange('C1',0,60);
await st.readRange('C1',10,65);  // replaying a range must not create an overlap
const receipt=st.exportCoverage('C1');
let outside;
try{S.createStore({audio,W0:W1+16,W1:W1+66});}catch(e){outside=e.i18nKey;}
console.log(JSON.stringify({receipt,outside,edge:st.channels.C1.qa.end_gap_s,mid:st.channels.C1.qa.internal_gaps}));
""")
    assert result["receipt"] == {"gaps": [[120.064, 120.13]], "overlaps": [],
                                 "covered_samples": 960512, "zero_filled_samples": 528, "verified_blocks": []}
    assert result["edge"] == pytest.approx(0.066) and result["mid"] == []
    assert result["outside"] == "core.stream.noAudio"


def test_export_counts_real_overlap_only_once_and_distinguishes_unread_ranges():
    result = run_node("""
const st=store([record(0,0,17),record(1,30,22)],100);
await st.readRange('C1',5,65);
const partial=st.exportCoverage('C1');
await st.readRange('C1',0,100);
await st.readRange('C1',0,100);
console.log(JSON.stringify([partial,st.exportCoverage('C1')]));
""")
    assert result == [
        {"gaps": [[0, 5], [65, 100]], "overlaps": [[30, 60]],
         "covered_samples": 480000, "zero_filled_samples": 320000, "verified_blocks": []},
        {"gaps": [[90, 100]], "overlaps": [[30, 60]],
         "covered_samples": 720000, "zero_filled_samples": 80000, "verified_blocks": []},
    ]


def test_dual_repeat_aac_edge_uses_one_source_and_no_pending_ghost_record():
    # The second record repeats two frames. A range ending inside the second
    # repeat still uses only the preceding record, whose copy has full history.
    result = run_node(AAC_RECORDS.replace("step=(F-1)", "step=(F-2)") + """
const audio={C1:[aacRecord(0),aacRecord(1)]};
const st=S.createStore({audio,W0:epoch+59945,W1:epoch+59985});
const {pcm}=await st.readRange('C1',0,st.duration);
const c=st.channels.C1;
console.log(JSON.stringify([c.sources.length,c.qa.pending_records,c.decoder.length,
  pcm.length,pcm[0],st.exportCoverage('C1').covered_samples]));
""")
    assert result == [1, 0, 1, 320, (59945 * 8 + 1024) % 30000, 320]


def test_reread_after_eviction_keeps_pending_and_receipts_stable():
    result = run_node(AAC_RECORDS + """
let updates=0;
const st=S.createStore({audio:{C1:[aacRecord(0),aacRecord(1)]},W0:epoch,W1,
 maxCacheBytes:0,onUpdate:()=>{updates++}});
for (const a of [61,0,61,0]) await st.readRange('C1',a,a+1);
const c=st.channels.C1;
console.log(JSON.stringify([updates,c.qa.pending_records,c.qa.indexedOnly,
 c.decoder.map(d=>d.offset),c.sources.map(d=>d.placement_adjustment_samples)]));
""")
    assert result == [2, 0, False, [-1024, 479232], [0, 16]]


def test_export_skips_all_waveform_allocations_and_filtering_without_changing_pcm_or_coverage():
    result = run_node("""
let scans=0;
const envelope=DSP.envelope;
global.DSP={...DSP,envelope:(...args)=>{scans++;return envelope(...args)}};
const audio={A1:[0,1,2,3].map(n=>record(n,n*60,n+3,'A1'))};
async function read(options) {
 const st=store([],240,{audio,...options}),hash=crypto.createHash('sha256');
 const before=scans;
 for(let i=0;i<240;i+=60)hash.update((await st.readRange('A1',i,i+60)).pcm);
 const c=st.channels.A1;
 return {digest:hash.digest('hex'),qa:st.exportCoverage('A1'),sources:c.sources,decoder:c.decoder,
  scans:scans-before,bins:c.env.byteLength+c.envKnown.byteLength,peak:st.stats().peakCacheBytes};
}
console.log(JSON.stringify([await read({}),await read({collectEnvelopes:false,maxCacheBytes:4*1024*1024})]));
""")
    normal, export = result
    assert normal.pop("scans") == 4 and export.pop("scans") == 0
    assert normal.pop("bins") == 2 * 240 * 20 and export.pop("bins") == 0
    assert normal.pop("peak") == 6_720_000 and export.pop("peak") == 3_360_000
    assert normal == export
    assert all(s["verified"] and s["decoded"] for s in export["sources"])


def test_transcription_can_ignore_codec_noise_at_digital_zero_without_changing_pcm():
    result = run_node("""
async function check(options) {
 const decodeG726=async(ch,job)=>{
   const pcm=new Int16Array(job.total).fill(1);
   pcm.fill(3,400,800);pcm.fill(4,800,1200);pcm[1200]=16000;
   const env=new Uint8Array(job.total/400).fill(100);
   return {pcm:pcm.buffer,env:env.buffer,tones:new Uint8Array(env.length).buffer};
 };
 const st=store([record(0)],60,{decodeG726,...options});
 await st.ensureEnvelopes(['C1'],0,60);
 const {pcm}=await st.readRange('C1',0,0.2);
 return [[...st.channels.C1.env.slice(0,4)],[pcm[0],pcm[400],pcm[800],pcm[1200]]];
}
console.log(JSON.stringify([await check({}),await check({minEnvelopeRms:4})]));
""")
    assert result == [[[100, 100, 100, 100], [1, 3, 4, 16000]], [[0, 0, 100, 100], [1, 3, 4, 16000]]]


def test_evicted_pcm_reuses_waveform_but_rechecks_source_on_each_reread():
    result = run_node("""
let scans=0,reads=0;
const envelope=DSP.envelope;
global.DSP={...DSP,envelope:(...args)=>{scans++;return envelope(...args)}};
const f=record(0),read=f.file.arrayBuffer;
f.file.arrayBuffer=async()=>{reads++;const bytes=await read();if(reads===3)new Uint8Array(bytes)[50]^=1;return bytes};
const st=store([f],60,{maxCacheBytes:0});
for(const t of [0,30])await st.readRange('C1',t,t+1);
const error=await failure(()=>st.readRange('C1',45,46));
console.log(JSON.stringify({scans,reads,error,decoded:st.stats().decodedRecords}));
""")
    assert result["reads"] == 3 and result["decoded"] == 2
    assert result["scans"] == 1 and "SHA-256" in result["error"]


def test_later_record_still_owns_overlapping_bins_across_rank_size_boundaries():
    got = run_node("""
const rate=8000;
global.DSP={...DSP,envelope:x=>new Uint8Array(x.length/400).fill(x[0])};
function pcm(value,samples) {
 const bytes=new Int16Array(samples).fill(value);
 return {codec:'pcm',rate,duration:samples/rate,size:bytes.byteLength,
  sha256:crypto.createHash('sha256').update(bytes).digest('hex'),file:new Blob([bytes])};
}
const base=pcm(7,400),results=[];
for(const n of [255,256,65536]){
 const files=Array.from({length:n-2},(_,i)=>({...base,start:epoch+50*i,path:'x'+i}));
 const t=(n-2)*50;
 files.push({...pcm(5,rate),start:epoch+t,path:'earlier'},{...pcm(9,rate),start:epoch+t+500,path:'later'});
 const st=store(files,(t+1500)/1000);
 await st.readRange('C1',(t+1100)/1000,(t+1300)/1000);
 await st.readRange('C1',t/1000,(t+100)/1000);
 const {env,envKnown}=st.channels.C1;
 results.push([env.at(-21),env.at(-20),env.at(-11),env.at(-1),envKnown.at(-20),st.stats().decodedRecords]);
 st.destroy();
}
console.log(JSON.stringify(results));
""")
    assert got == [[5, 9, 9, 9, 1, 2]] * 3


def test_worker_bins_used_once_on_playback_and_never_requested_on_export():
    result = run_node("""
const jobs=[];
const decodeG726=async(ch,job)=>{
 jobs.push(job.envelope);
 const {pcm}=await decoder(ch,job);
 return {pcm,env:job.envelope?new Uint8Array(1200).fill(59).buffer:undefined};
};
global.DSP={...DSP,envelope:()=>{throw Error('redundant filter')}};
const st=store([record(0)],60,{decodeG726,maxCacheBytes:0});
await st.ensureEnvelopes(null,0,60);await st.readRange('C1',2,4);
await store([record(0)],60,{decodeG726,collectEnvelopes:false}).readRange('C1',0,60);
const {env,envKnown}=st.channels.C1;
console.log(JSON.stringify({jobs,all:env.every(n=>n===59)&&envKnown.every(Boolean)}));
""")
    assert result == {"jobs": [True, False, False], "all": True}


def test_aac_only_filters_trimmed_pcm_including_after_cache_eviction():
    result = run_node(AAC_RECORDS + """
const decode=VDRMedia.decodeAAC,requests=[],scans=[];
global.VDRMedia={decodeAAC(...args){requests.push(args[4]);return decode(...args)}};
global.DSP={...DSP,envelope:(pcm,r)=>{scans.push(pcm.length);return new Uint8Array(Math.floor(pcm.length/r*20))}};
const audio={C1:[aacRecord(0),aacRecord(1)]};
const st=S.createStore({audio,W0:epoch,W1,maxCacheBytes:0});
await st.readRange('C1',0,120);await st.readRange('C1',3,4);
await S.createStore({audio,W0:epoch,W1,collectEnvelopes:false}).readRange('C1',0,120);
console.log(JSON.stringify({requests,scans,trimmed:(F-1)*1024}));
""")
    assert result["requests"] == [False] * 5
    assert result["scans"] == [result["trimmed"]] * 2


def test_failed_or_aborted_read_never_commits_partial_pcm_coverage():
    result = run_node("""
const cases=[];
for(const abort of [false,true]){
 const controller=new AbortController(),f=record(1),read=f.file.arrayBuffer;
 if(abort)f.file.arrayBuffer=async()=>{controller.abort();return read()};
 else f.sha256='0'.repeat(64);
 const st=store([record(0),f],120,{collectEnvelopes:false});
 await st.readRange('C1',0,3);
 const error=await st.readRange('C1',3,120,{signal:controller.signal}).catch(e=>e.i18nKey);
 const receipt=st.exportCoverage('C1');
 cases.push([error,receipt.covered_samples,receipt.gaps]);
}
console.log(JSON.stringify(cases));
""")
    assert result == [["core.stream.hashMismatch", 24000, [[3, 120]]],
                      ["core.stream.cancelled", 24000, [[3, 120]]]]


def test_player_joins_slow_preload_on_chunk_boundary_instead_of_restarting_it():
    result = run_node("""
const st=store([record(0),record(1)],120),actual=st.readRange;
let release;
const gate=new Promise(r=>{release=r}),calls=[];
st.readRange=async(ch,start,...args)=>{calls.push(start);if(start===60)await gate;return actual(ch,start,...args)};
const native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'});
await p.ready;await p.play();
native.currentTime=60;native.fire('ended');
const seeking=p.seeking;release();await p.prepare();
console.log(JSON.stringify({calls,seeking,time:p.currentTime,playing:!p.paused,error:p.error}));p.destroy();
""")
    assert result == {"calls": [0, 60], "seeking": True, "time": 60, "playing": True, "error": None}


def test_player_does_not_request_empty_tail_shorter_than_half_a_sample():
    result = run_node("""
const st=store([record(0)],60.00002),actual=st.readRange,calls=[];
st.readRange=async(ch,start,...args)=>{calls.push(start);return actual(ch,start,...args)};
const native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'});
await p.ready;await p.play();await tick();native.currentTime=60;native.fire('ended');await tick();
console.log(JSON.stringify({calls,ended:p.ended,paused:p.paused,final:p.currentTime===p.duration,error:p.error}));p.destroy();
""")
    assert result == {"calls": [0], "ended": True, "paused": True, "final": True, "error": None}


def test_long_record_replay_rechecks_files_and_predecessors_and_excludes_export():
    result = run_node("""
const size=2400000,opts={cacheLongRecords:true,maxCacheBytes:size*2};
const files=Array.from({length:3},(_,i)=>({...record(i,i*300),codec:'mp2',duration:300,
 nameT:epoch+i*300000,frames:3333,frameSize:16,lastFrame:0}));
files[1].prev=files[0];
let calls=0;
const make=collectEnvelopes=>store(files,900,{...opts,collectEnvelopes,decodeAudio:async(ch,job)=>{
 calls++;
 return {pcm:new Int16Array(size).fill(job.bytes[35]),frames:3333,env:new Uint8Array(6000)};
}});
const st=make(true),read=async(i,source=st)=>(await source.readRange('C1',i*300,i*300+1)).pcm[0];
const got=[await read(1),await read(2),await read(1),await read(2)];
const success=st.stats(),okCalls=calls;
async function changed(i){
 const f=files[i].file,original=f.arrayBuffer;
 f.arrayBuffer=async()=>{const b=await original();new Uint8Array(b)[35]^=1;return b};
 const error=await read(1).catch(e=>e.i18nKey);
 f.arrayBuffer=original;return error;
}
const errors=[await changed(1),await changed(0)];
await read(0);await read(1); // the older replay has now been evicted
const post=st.stats();st.destroy();
const exp=make(false);await read(1,exp);await read(2,exp);await read(1,exp);
console.log(JSON.stringify({got,success,okCalls,errors,post,after:st.stats(),exported:exp.stats()}));
""")
    assert result["got"] == [2, 3, 2, 3] and result["okCalls"] == 2
    assert result["errors"] == ["core.stream.hashMismatch"] * 2
    assert result["success"]["replayHits"] == 2
    assert result["post"]["decodedRecords"] == 4
    assert result["post"]["peakReplayBytes"] == result["post"]["maxReplayBytes"] == 4800000
    assert result["after"]["cacheBytes"] == result["after"]["replayBytes"] == 0
    assert "maxReplayBytes" not in result["exported"] and result["exported"]["decodedRecords"] == 3


def test_worker_failure_reverifies_detached_input_before_local_retry():
    result = run_node("""
let reads=0,local=0;
global.VDRMp2={decode(bytes){local++;return {pcm:new Int16Array(8000).fill(bytes[0]),frames:1}}};
async function retry(tamper){
 const f={...record(0),duration:1,codec:'mp2',nameT:epoch},read=f.file.arrayBuffer;
 f.file.arrayBuffer=async()=>{const b=await read();reads++;if(tamper&&reads%2===0)new Uint8Array(b)[0]=0;return b};
 const st=store([f],1,{decodeAudio:async(ch,job)=>{
  structuredClone(job.bytes,{transfer:[job.bytes.buffer]});
  throw Object.assign(Error('worker'),{workerFailure:true});
 }});
 return st.readRange('C1',0,1).then(r=>[r.pcm[0],r.qa.bad],e=>e.i18nKey);
}
console.log(JSON.stringify({ok:await retry(false),bad:await retry(true),reads,local}));
""")
    assert result == {"ok": [ord("V"), []], "bad": "core.stream.hashMismatch", "reads": 4, "local": 1}


def test_redecoded_aac_lead_is_included_in_next_activity_update():
    result = run_node(AAC_RECORDS.replace("step=(F-1)", "step=(F-2)") + """
const changes=[],audio={C1:[aacRecord(0,{bad:true}),aacRecord(1),aacRecord(2)]};
const st=S.createStore({audio,W0:epoch,W1:epoch+180000,maxCacheBytes:0,
 onUpdate:(ch,c,changed)=>changes.push(changed)});
await st.readRange('C1',68,70);
await st.readRange('C1',0,2);
await st.readRange('C1',68,70);
await st.readRange('C1',140,142);
console.log(JSON.stringify(changes));
""")
    assert len(result) == 3 and result[1] is None
    assert result[2][0] < result[0][0] and result[2][1] > result[0][1]


def test_worker_envelope_is_used_once_and_only_for_a_full_matching_record():
    result = run_node("""
const original=DSP.envelope, audio={C1:[record(0),record(1)]}, requests=[];
let scans=0;
global.DSP={...DSP,envelope:(...args)=>{scans++;return original(...args)}};
const decodeAudio=async(ch,job)=>{
  requests.push(job.envelope);
  const pcm=Int16Array.from({length:job.total},(_,i)=>(i*i+19*i)%32767);
  const n=job.parts[0].name.endsWith('1.dat')?job.total-128:job.total;
  return {pcm:pcm.slice(0,n).buffer,env:job.envelope?original(pcm,job.rate).buffer:null};
};
const options={audio,W0:epoch,W1:epoch+120000,decodeAudio,maxCacheBytes:0};
const st=S.createStore(options),a=await st.readRange('C1',0,60);
const equal=original(a.pcm,8000).every((v,i)=>st.channels.C1.env[i]===v);
await st.readRange('C1',0,1);
await st.readRange('C1',60,120);
await S.createStore({...options,collectEnvelopes:false}).readRange('C1',0,60);
console.log(JSON.stringify({equal,scans,requests}));
""")
    assert result == {"equal": True, "scans": 1, "requests": [True, False, True, False]}


def test_parallel_preparation_preserves_time_order_overlap_priority_and_receipts():
    r = run_node("""
async function run(decoderLimit) {
 const events=[],finished=[],files=[record(0,0),record(1,35),record(2,60),record(3,100)];
 let release,first,waiting=0;
 const started=new Promise(r=>release=r),laterFinished=new Promise(r=>first=r);
 const st=store(files,160,{decoderLimit,decodeG726:async(ch,job)=>{
  const k=new Uint8Array(job.parts[0].payload)[0];
  if(decoderLimit>1){
   if(++waiting===3)release();
   await started;
   if(k===1)await laterFinished;else first();
  }
  finished.push(k);
  const pcm=Int16Array.from({length:job.total},(_,i)=>((i%7)*k*160));
  return {pcm:pcm.buffer,env:DSP.envelope(pcm,job.rate).buffer};
 },onUpdate:(ch,c)=>events.push(c.decoder.map(r=>r.file))});
 const summary=await st.ensureEnvelopes(null,0,160);
 const wave=await st.readRange('C1',29,105);
 const c=st.channels.C1;
 const sha=data=>crypto.createHash('sha256').update(data).digest('hex');
 return {peak:st.stats().peakActiveDecoders,finished,result:{summary,events,qa:c.qa,decoder:c.decoder,
  sources:c.sources,env:sha(c.env),known:sha(c.envKnown),pcm:sha(wave.pcm),coverage:st.exportCoverage('C1')}};
}
console.log(JSON.stringify([await run(1),await run(4)]));
""")
    serial, parallel = r
    assert serial["result"] == parallel["result"]
    assert serial["peak"] == 1 and parallel["peak"] == 3
    assert parallel["finished"][0] != 1


def test_an_export_prepares_the_next_records_and_has_the_same_sound_receipt_and_errors():
    r = run_node("""
async function run(decoderLimit, damaged) {
 const files=[record(0,0),record(1,35),record(2,60),record(3,130),record(4,190)],parts=[];
 if(damaged)files[3].sha256='0'.repeat(64);
 let active=0,most=0;
 const st=store(files,250,{decoderLimit,straight:true,collectEnvelopes:false,decodeG726:async(ch,job)=>{
  most=Math.max(most,++active);await tick();active--;return decoder(ch,job);
 }});
 const error=await failure(async()=>{for(let i=0;i<250;i+=60)parts.push([...(await st.readRange('C1',i,Math.min(250,i+60))).pcm.filter((_,k)=>k%4000===0)])});
 const c=st.channels.C1;
 return {most,error,result:{parts,stats:st.stats(),qa:c.qa,decoder:c.decoder,sources:c.sources,coverage:st.exportCoverage('C1')}};
}
console.log(JSON.stringify([await run(1),await run(4),await run(1,true),await run(4,true)]));
""")
    serial, ahead, stopped, stopped_ahead = r
    # One of the four decoders stays free for playing.
    assert serial["most"] == 1 and ahead["most"] == 3
    assert serial["error"] is None and serial["result"] == ahead["result"] and len(serial["result"]["parts"]) == 5
    assert serial["result"]["stats"]["peakActiveDecoders"] == 1 and serial["result"]["stats"]["decodedRecords"] == 5
    # A damaged record is told in its turn, with the sound before it already delivered.
    assert stopped["error"] == stopped_ahead["error"] is not None and stopped["result"]["parts"] == stopped_ahead["result"]["parts"]
    assert len(stopped["result"]["parts"]) == 2


def test_channels_in_one_file_share_its_reading_and_every_later_store_reads_it_again():
    # A FURUNO block holds every channel, and the next block starts from the end of it. Three exports side by side, one channel each.
    r = run_node("""
const blocks=Array.from({length:6},(_,i)=>({id:i,path:'b'+i,sha256:'s'+i,file:{size:1e6}}));let reads=[],lost=null;
const files=side=>blocks.map((block,i)=>({path:block.path,sha256:block.sha256,start:epoch+i*15000,size:1,rate:8000,duration:15,
 codec:'vorbis',member:'audio1',side,block,prevBlock:blocks[i-1]}));
global.VDRFuruno={
 async readMembers({path,id}){reads.push(path);await tick();if(path===lost)throw Object.assign(Error('gone '+path),{i18nKey:'core.furuno.read'});
  return {bytes:9,members:new Map([['audio1',id+1]])}},
 async decodeRecord(f,data,before){await tick();return {pcm:new Int16Array(120000).fill(data*100+(before||0)*10+f.side),missing:0,decoderSamples:120000,stitched:!!before}}};
const audio={M1:files(0),M2:files(1),M3:files(2)};
const run=async()=>{
 reads=[];
 const stores=Object.keys(audio).map(ch=>[ch,S.createStore({audio:{[ch]:audio[ch]},W0:epoch,W1:epoch+90000,collectEnvelopes:false,straight:3,decoderLimit:4})]);
 const out=await Promise.all(stores.map(async([ch,st])=>{const parts=[],error=await failure(async()=>{for(const at of [0,30,60])parts.push(...(await st.readRange(ch,at,at+30)).pcm.filter((_,i)=>i%120000===5))});
  return [parts,error,st.exportCoverage(ch).verified_blocks.map(b=>b.block_id),st.stats().peakActiveDecoders]}));
 return {out,reads:reads.slice().sort()};
};
const first=await run(),again=await run();lost='b4';const gone=await run();
console.log(JSON.stringify({first,again,gone}));
""")
    names = [f"b{i}" for i in range(6)]
    want = [100, 210, 320, 430, 540, 650]
    for run in (r["first"], r["again"]):
        assert run["out"] == [[[v + side for v in want], None, [0, 1, 2, 3, 4, 5], 1] for side in range(3)]
        assert run["reads"] == names
    # A block that is gone stops each of them in its turn. What another one could not read is tried again.
    assert [x[:2] for x in r["gone"]["out"]] == [[[v + side for v in want[:4]], "gone b4"] for side in range(3)]
    assert r["gone"]["reads"].count("b4") >= 3 and [n for n in r["gone"]["reads"] if n != "b4"] == names[:4] + names[5:]


def test_playback_overtakes_pending_background_scans_and_shares_the_same_record():
    r = run_node("""
const files=Array.from({length:5},(_,i)=>record(i));
let unblock,started;
const gate=new Promise(r=>unblock=r),running=new Promise(r=>started=r),seen=[];
const st=store(files,300,{decoderLimit:4,decodeG726:async(ch,job)=>{
 const i=new Uint8Array(job.parts[0].payload)[0];seen.push(i);
 if(seen.length===3)started();
 if(i<=3)await gate;
 return decoder(ch,job);
}});
const scan=st.ensureEnvelopes(null,0,240);
await running;
const other=await st.readRange('C1',240,241),pending=st.channels.C1.qa.pending_records;
const same=st.readRange('C1',60,61);await tick();unblock();
console.log(JSON.stringify({other:other.pcm[0],pending,same:(await same).pcm[0],
 scan:await scan,seen,stats:st.stats()}));
""")
    assert r["other"] == 5 and r["same"] == 2 and r["pending"] == 4
    assert sorted(r["seen"]) == [1, 2, 3, 4, 5]
    assert r["stats"]["peakActiveDecoders"] == r["stats"]["decoderLimit"] == 4
    assert r["scan"]["decodedRecords"] == 3 and r["scan"]["reusedRecords"] == 1


def test_synchronous_abort_before_the_first_wave_record_keeps_it_pending():
    r = run_node("""
async function run(decoderLimit){
 const controller=new AbortController(),f=record(0),st=store([f],60,{decoderLimit});
 const original=f.file.arrayBuffer;
 let reads=0;
 f.file.arrayBuffer=()=>{reads++;return original()};
 const wave=st.ensureEnvelopes(null,0,60,{signal:controller.signal}).catch(e=>e.name);
 controller.abort();
 return [await wave,reads,st.channels.C1.qa.pending_records];
}
console.log(JSON.stringify([await run(1),await run(4)]));
""")
    assert r[0] == r[1] == ["AbortError", 0, 1]


def test_overtaking_playback_keeps_rejected_file_order_for_independent_and_shared_reads():
    result = run_node("""
async function run(decoderLimit,shared){
 const files=Array.from({length:3},(_,i)=>record(i));
 let unblock,started;
 const gate=new Promise(r=>unblock=r), running=new Promise(r=>started=r);
 for(const [i,f] of files.entries()){
  const b=new Uint8Array(48).fill(8+i);
  f.sha256=crypto.createHash('sha256').update(b).digest('hex');
  f.file.arrayBuffer=async()=>{
   if(i===2){started();await gate}
   return b.slice().buffer;
  };
 }
 // With a free playback lane the second rejection must be able to arrive
 // while record 2 is still reading. Its update releases that read.
 const st=store(files,180,{decoderLimit,onUpdate:()=>unblock()});
 const wave=st.ensureEnvelopes(null,120,180);
 await running;
 const play=st.readRange('C1',60,shared?180:120);
 if(decoderLimit===1)unblock();
 await Promise.all([wave,play]);
 return st.channels.C1.qa.bad;
}
console.log(JSON.stringify([await run(1,false),await run(4,false),await run(4,true)]));
""")
    serial, parallel, shared = result
    assert [b["file"].split("/")[-1] for b in serial] == ["C12.dat", "C11.dat"]
    assert serial == parallel == shared


def test_unconsumed_parallel_results_never_survive_hash_failure_or_abort():
    r = run_node("""
async function trial(cancel){
 const files=[record(0),record(1),record(2)],controller=new AbortController();
 const bad='0'.repeat(64);
 if(!cancel)files[1].sha256=bad;
 const st=store(files,180,{decoderLimit:4,onUpdate:()=>{if(cancel)controller.abort()}});
 const read=()=>st.ensureEnvelopes(null,0,180,{signal:controller.signal});
 const error=await read().catch(e=>e.name==='AbortError'?e.name:e.i18nKey);
 const before=st.channels.C1.sources.map(x=>x.decoded);
 files[2].sha256=bad;
 const again=await st.ensureEnvelopes(null,120,180).catch(e=>e.i18nKey);
 return {error,before,again,stats:st.stats()};
}
console.log(JSON.stringify([await trial(true),await trial(false)]));
""")
    assert [item["error"] for item in r] == ["AbortError", "core.stream.hashMismatch"]
    for item in r:
        assert item["before"] == [True, False, False]
        assert item["again"] == "core.stream.hashMismatch"
        assert item["stats"]["decodedRecords"] == 1


def test_cancel_during_current_record_keeps_serial_result_and_fatal_integrity_error():
    output = run_node("""
async function run(decoderLimit, tamper) {
 const files=[record(0),record(1)],controller=new AbortController();
 const first=files[0],read=first.file.arrayBuffer;
 if(tamper)first.sha256='0'.repeat(64);
 let started,done;
 const gate=new Promise(resolve=>done=resolve),reading=new Promise(resolve=>started=resolve);
 first.file.arrayBuffer=async()=>{started();await gate;return read()};
 const st=store(files,120,{decoderLimit}),c=st.channels.C1;
 const scan=st.ensureEnvelopes(null,0,120,{signal:controller.signal})
   .catch(e=>[e.name,e.i18nKey,e.message]);
 await reading;controller.abort();done();
 const error=await scan;
 return {error,qa:c.qa,sources:c.sources,decoder:c.decoder,known:c.envKnown.reduce((n,x)=>n+x,0)};
}
const result=[];
for(const tamper of [false,true])result.push([await run(1,tamper),await run(4,tamper)]);
console.log(JSON.stringify(result));
""")
    (cancelled, parallel), (failure, parallel_failure) = output
    assert failure["error"][1] == "core.stream.hashMismatch"
    assert failure["known"] == 0 and failure == parallel_failure
    assert cancelled["error"][0] == "AbortError"
    assert cancelled["known"] == 1200 and cancelled == parallel


def test_changed_source_after_cancelling_a_blocked_scan_is_read_again():
    result = run_node("""
async function run(decoderLimit){
 const files=[record(0),record(1),record(2)],ac=new AbortController();
 const first=Promise.withResolvers(),resume=Promise.withResolvers();
 const second=Promise.withResolvers(),source=files[1].file,read=source.arrayBuffer;
 source.arrayBuffer=async()=>{const b=await read();second.resolve();return b};
 const st=store(files,180,{decoderLimit,decodeG726:async(ch,job)=>{
  if(job.parts[0].name===files[0].path){first.resolve();await resume.promise}
  return decoder(ch,job);
 }});
 const wave=st.ensureEnvelopes(null,0,180,{signal:ac.signal}).catch(e=>e.name);
 await first.promise;
 if(decoderLimit>1)await second.promise;
 ac.abort();
 source.arrayBuffer=async()=>{const b=await read();new Uint8Array(b)[90]^=1;return b};
 const seek=st.readRange('C1',60,61).then(x=>x.pcm[0],e=>e.i18nKey);
 await tick();resume.resolve();
 return [await wave,await seek,st.channels.C1.sources.map(f=>f.decoded),st.exportCoverage('C1')];
}
console.log(JSON.stringify([await run(1),await run(4)]));
""")
    assert result[0] == result[1]
    assert result[0][:3] == ["AbortError", "core.stream.hashMismatch", [True, False, False]]
    assert result[0][3]["covered_samples"] == 0


def test_late_scan_and_overtaking_playback_evict_in_request_order():
    result = run_node("""
async function run(decoderLimit,slots) {
 const files=Array.from({length:5},(_,i)=>record(i)),reads=files.map(()=>0);
 for(const [i,f] of files.entries()){
   const source=f.file.arrayBuffer;
   f.file.arrayBuffer=async()=>{reads[i]++;return source()};
 }
 const first=Promise.withResolvers(),resume=Promise.withResolvers(),played=Promise.withResolvers();
 const st=store(files,300,{maxCacheBytes:slots*960000,decoderLimit,decodeG726:async(ch,job)=>{
  if(job.parts[0].name===files[0].path){first.resolve();await resume.promise}
  else played.resolve();
  return decoder(ch,job);
 }});
 const seek=i=>st.readRange('C1',i*60,i*60+1);
 const scan=st.ensureEnvelopes(null,0,60);
 await first.promise;
 const play=seek(1);
 if(decoderLimit>1)await played.promise;
 await tick();resume.resolve();
 const x=(await play).pcm[0];await scan;
 for(let i=2;i<=slots;i++)await seek(i);
 const f=files[0].file,source=f.arrayBuffer;
 f.arrayBuffer=async()=>{const bytes=await source();new Uint8Array(bytes)[45]^=1;return bytes;};
 const outcome=await seek(0).then(r=>r.pcm[0],e=>e.i18nKey);
 return [outcome,x,reads,st.channels.C1.sources,st.stats().cacheBytes];
}
const cases=[];
for(const n of [1,2,3])cases.push([await run(1,n), await run(4,n)]);
console.log(JSON.stringify(cases));
""")
    for serial, parallel in result:
        assert serial == parallel
        assert serial[:2] == ["core.stream.hashMismatch", 2]
        assert serial[2][0] == 2


def test_waveform_queued_behind_playback_observes_abort_before_any_analysis():
    result = run_node("""
const files=[record(0),record(1)],ac=new AbortController();
const first=Promise.withResolvers(),resume=Promise.withResolvers();
let reads=0;
const orig=files[1].file.arrayBuffer;
files[1].file.arrayBuffer=async()=>{reads++;return orig()};
const st=store(files,120,{decoderLimit:4,decodeG726:async(ch,job)=>{
 first.resolve();await resume.promise;return decoder(ch,job);
}});
const play=st.readRange('C1',0,1);
await first.promise;
const scan=st.ensureEnvelopes(null,60,120,{signal:ac.signal}).catch(e=>e.name);
await tick();ac.abort();resume.resolve();
await play;
console.log(JSON.stringify([await scan,reads,st.channels.C1.sources.map(f=>f.decoded)]));
""")
    assert result == ["AbortError", 0, [True, False]]


def test_playback_warning_snapshot_includes_the_prior_slow_screening_result():
    result = run_node("""
async function run(decoderLimit) {
 const files=[record(0),record(1)],first=Promise.withResolvers(),resume=Promise.withResolvers();
 const b=new Uint8Array(21);
 for (const [i,f] of files.entries()){
   f.file.arrayBuffer=async()=>{if(!i){first.resolve();await resume.promise}return b.slice().buffer};
   f.sha256=crypto.createHash('sha256').update(b).digest('hex');
 }
 const st=store(files,120,{decoderLimit,onUpdate:()=>resume.resolve()});
 const scan=st.ensureEnvelopes(null,0,60);
 await first.promise;
 const play=st.readRange('C1',60,61);
 if(decoderLimit===1)resume.resolve();
 const bad=(await play).qa.bad;
 await scan;
 return [bad,st.channels.C1.qa.bad];
}
console.log(JSON.stringify([await run(1),await run(4)]));
""")
    assert result[0] == result[1]
    assert result[0][0] == result[0][1]
    assert [b["file"].split("/")[-1] for b in result[0][0]] == ["C10.dat", "C11.dat"]


def test_destroy_while_worker_is_decoding_or_in_update_never_repopulates_cache():
    result = run_node("""
async function run(limit,whileUpdating){
 const start=Promise.withResolvers(),resume=Promise.withResolvers();
 const st=store([record(0),record(1)],120,{decoderLimit:limit,
   decodeG726:async(ch,job)=>{start.resolve();await resume.promise;return decoder(ch,job)},
   onUpdate:()=>{if(whileUpdating)st.destroy()}});
 const wave=st.ensureEnvelopes(null,0,120).catch(e=>e.i18nKey);
 await start.promise;if(!whileUpdating)st.destroy();
 resume.resolve();
 const error=await wave;
 const second=await st.readRange('C1',0,1).catch(e=>e.i18nKey);
 return [error,second,st.stats().cacheBytes,st.stats().cacheRecords,st.channels.C1.sources.map(s=>s.decoded)];
}
const out=[];
for(const limit of [1,4])for(const updating of [false,true])out.push(await run(limit,updating));
console.log(JSON.stringify(out));
""")
    for i, item in enumerate(result):
        assert item == ["core.stream.closed", "core.stream.closed", 0, 0, [bool(i % 2), False]]


def test_abort_during_playback_decode_preserves_eviction_order_without_committing_coverage():
    result = run_node("""
async function run(decoderLimit){
 const f=[record(0),record(1),record(2)],controller=new AbortController();
 const first=Promise.withResolvers(),resume=Promise.withResolvers();
 const st=store(f,180,{decoderLimit,maxCacheBytes:1920004,decodeG726:async(ch,job)=>{
  if(job.parts[0].name===f[0].path){first.resolve();await resume.promise}
  else if(job.parts[0].name===f[1].path)controller.abort();
  return decoder(ch,job);
 }});
 const scan=st.ensureEnvelopes(null,0,60);
 await first.promise;
 const p=st.readRange('C1',60,61,{signal:controller.signal}).then(r=>r.pcm[0],e=>e.name);
 if(decoderLimit>1)await p;
 resume.resolve();await scan;
 const cancelled=await p,used=st.exportCoverage('C1').covered_samples;
 await st.readRange('C1',120,121);
 const read=f[0].file.arrayBuffer;
 f[0].file.arrayBuffer=async()=>{const b=await read();new Uint8Array(b)[45]^=1;return b};
 const outcome=await st.readRange('C1',0,1).then(r=>r.pcm[0],e=>e.i18nKey);
 return [cancelled,outcome,st.stats().cacheBytes,used];
}
console.log(JSON.stringify([await run(1),await run(4)]));
""")
    assert result == [["AbortError", "core.stream.hashMismatch", 1920000, 0]] * 2
