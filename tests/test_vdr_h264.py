"""H.264 decoder for HLD-B screens (src/h264.js) on synthetic streams.

tests/fixtures/h264_*.h264.b64 (base64 text, so the repository holds only text) were encoded by the JM 9.2 reference encoder (profile_idc 144, 4:4:4, CABAC) from a
program-generated pattern; h264_jm92_md5.json holds the per-picture MD5 of the JM 9.2 decoder's output. The decoder was
also compared with JM 9.2 on real HLD-B screens locally; those are not in this repository.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
FIX = ROOT / "tests" / "fixtures"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is required")

HELPERS = """
const fs=require('fs'),crypto=require('node:crypto'),H=require(SRC+'/h264.js');
const md5=a=>crypto.createHash('md5').update(a).digest('hex');
const nalsOf=name=>H.splitAnnexB(new Uint8Array(Buffer.from(fs.readFileSync(FIX+'/'+name+'.b64','utf8'),'base64')));
const decodeAll=list=>{const d=H.createDecoder(),out=[];for(const n of list)out.push(...d.decodeNal(n));out.push(...d.flush());return out;};
const outcome=list=>{try{return 'ok '+decodeAll(list).length;}catch(e){return String(e.message);}};
""".replace("SRC", json.dumps(SRC)).replace("FIX", json.dumps(FIX.as_posix()))


def node(code: str, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


REF = json.loads((FIX / "h264_jm92_md5.json").read_text(encoding="utf-8"))["streams"]


@pytest.mark.parametrize("name", sorted(REF))
def test_synthetic_streams_match_the_jm92_reference_decoder(name):
    r = node("""const out=decodeAll(nalsOf(N));
console.log(JSON.stringify(out.map(p=>({w:p.width,h:p.height,idr:p.idr,type:p.sliceType,md5:[md5(p.y),md5(p.cb),md5(p.cr)]}))));""", N=name)
    want = REF[name]
    assert [p["md5"] for p in r] == want["pictures"]
    assert all(p["w"] == want["width"] and p["h"] == want["height"] for p in r)
    # One IDR; the basic stream has a second (non-IDR) I picture after every 5 pictures.
    assert [p["idr"] for p in r] == [True] + [False] * (len(r) - 1)
    assert [p["type"] for p in r] == (["I", "P", "P", "P", "P"] * 2 if name == "h264_basic.h264" else ["I"] + ["P"] * 9)


def test_returned_pictures_are_independent_copies():
    """Changing a returned picture must not change later pictures, which are predicted from the decoder's own copy."""
    r = node("""const d=H.createDecoder(),out=[];
for(const n of nalsOf('h264_tools.h264'))for(const p of d.decodeNal(n)){out.push([md5(p.y),md5(p.cb),md5(p.cr)]);p.y.fill(0);p.cb.fill(255);p.cr.fill(7);}
out.push(...d.flush().map(p=>[md5(p.y),md5(p.cb),md5(p.cr)]));
console.log(JSON.stringify(out));""")
    assert r == REF["h264_tools.h264"]["pictures"]


@pytest.mark.parametrize("name", sorted(REF))
def test_worker_checkpoints_keep_prediction_planes_and_slice_state_independent(name):
    got = node(r"""
const assert=require('node:assert/strict');
const input=nalsOf(N),d=H.createWorkerDecoder(),states=[],results=[];
for(let i=0;i<input.length;i++){
 const pics=d.decodeNal(input[i],true);
 if(!pics.length){
  if((input[i][0]&31)<6)assert.equal(d.checkpoint(10000000),null);
  continue;
 }
 assert.deepEqual(pics,[null]);
 const state=d.checkpoint(10000000);
 if(state.bytes)assert.equal(d.checkpoint(state.bytes-1),null);
 states.push([i+1,state]);
}
// Reuse one saved state multiple times after its old references were retired.
for(const at of [4,1,6,0,4]){
 const [start,state]=states[at];d.resume(state);
 const frames=[];
 for(const n of input.slice(start))for(const p of d.decodeNal(n)){
  frames.push([md5(p.y),md5(p.cb),md5(p.cr)]);
  p.y.fill(0);p.cb.fill(1);p.cr.fill(2);
 }
 results.push(frames);
}
console.log(JSON.stringify(results));
""", N=name)
    assert got == [REF[name]["pictures"][i + 1:] for i in (4, 1, 6, 0, 4)]


def test_visible_screen_goes_first_without_dropping_other_results_or_errors():
    app = (Path(SRC) / "app.js").read_text(encoding="utf-8")
    script = app[app.index("const HLV_WORKER_URL ="):app.index("async function recordingIdentity(")]
    result = node("""
const HLV_WORKER_SRC='',calls=[],workers=[],workerLimit=2;
const window={addEventListener(){}},VDRWorkers=require(POOL);
class Worker {
 constructor(){workers.push(this)}
 postMessage(job,transfers){
   if(transfers[0]!==job.buffer)throw Error('wrong buffer');
   if(job.picture===99)throw Error('post failed');
   calls.push({...job,worker:this});
 }
 finish(error){
   const j=calls.findLast(j=>j.worker===this);
   this.onmessage({data:{id:j.id,bmp:j.picture,error}});
 }
 terminate(){this.stopped=true}
}
globalThis.Worker=Worker;
const uiError=(name,{detail})=>new Error(name+'/'+detail);
""" + script + """
let current=2;
const show=(picture,u=0)=>hlvDecode({key:'k',sha256:'same',picture,buffer:new ArrayBuffer(1)},()=>current===picture,u,3)
  .catch(e=>e.message);
(async()=>{
 const tasks=[0,2,1,4,3].map(n=>show(n));
 const first=workers[0];
 current=4;
 first.finish();
 current=3;
 first.finish('bad 4');
 first.finish();first.finish();first.finish();
 const done=await Promise.all(tasks),order=calls.map(j=>j.picture);
 const more=[7,8,9].map(n=>show(n));
 const secondary=show(12,1),third=show(13,2);
 first.onerror({message:'stopped'});
 const failed=await Promise.all(more);
 const retry=show(10),bad=show(99),after=show(11);
 first.finish('late');first.onerror({message:'late error'});
 workers[1].finish();workers[2].finish();workers[2].finish();
 console.log(JSON.stringify({order,done,failed,allPaired:calls.every(j=>j.sessionLimit===2),
   n:workers.length,others:await Promise.all([secondary,third]),stopped:first.stopped,again:await Promise.all([retry,bad,after])}));
})().catch(e=>{console.error(e);process.exitCode=1});
""", POOL=SRC + "/workers.js")
    assert result["order"][:3] == [0, 4, 3]
    assert result["done"] == [0, 2, 1, "radar.decodeDetail/bad 4", 3]
    assert result["stopped"] and result["failed"] == ["radar.decodeDetail/stopped"] * 3
    assert result["n"] == 3 and result["allPaired"]
    assert result["others"] == [12, "radar.decodeDetail/stopped"]
    assert result["again"] == [10, "post failed", 11]


def test_worker_restores_verified_prefix_and_drops_it_on_error_or_source_change():
    got = node(r"""
const W=require(WORKER),input=nalsOf('h264_basic.h264');
let decoded=0;
const codec={createWorkerDecoder(){
 const d=H.createWorkerDecoder();
 return {...d,decodeNal(...args){decoded++;return d.decodeNal(...args)}};
}};
function job(rows){
 const nals=[];let next=0;
 for(const row of rows){nals.push([next,row.length]);next+=row.length;}
 const data=Uint8Array.from(Buffer.concat(rows));
 return {key:'test',sha256:crypto.createHash('sha256').update(data).digest('hex'),buffer:data.buffer,nals};
}
const good=job(input),order=[9,5,3,7,1,4,9],seen=[],calls=[];
for(const picture of order){
 const before=decoded,p=W.decodePicture({...good,picture},codec);
 seen.push([md5(p.y),md5(p.cb),md5(p.cr)]);calls.push(decoded-before);
}
const bad=job(input.map((x,k)=>k===3?x.subarray(0,3):x));let message;
try{W.decodePicture({...bad,picture:8},codec)}catch(e){message=e.message}
console.log(JSON.stringify({calls,seen,message,kept:W.sessions.has('test')}));
""", WORKER=SRC + "/hlv_worker.js")
    assert got["seen"] == [REF["h264_basic.h264"]["pictures"][i] for i in (9, 5, 3, 7, 1, 4, 9)]
    assert got["calls"][0] == 12 and max(got["calls"][1:]) <= 4
    assert got["message"].startswith("h264.corrupt:") and not got["kept"]


def test_raw_and_predicted_blocks_match_original_planes_at_all_byte_alignments():
    got = node(r"""
const rows=require(FIXTURE)(320,240,16,2);
const output=[0,1,2,3].map(offset=>{
  const hash=crypto.createHash('sha256'),d=H.createDecoder();
  for(const row of rows){
    const bytes=new Uint8Array(row.length+7).fill(0x55);
    bytes.set(row,offset);
    for(const p of d.decodeNal(bytes.subarray(offset,offset+row.length)))
      hash.update(p.y).update(p.cb).update(p.cr);
  }
  d.flush();
  return hash.digest('hex');
});
console.log(JSON.stringify(output));
""", FIXTURE=SRC + "/../bench/h264_fixture.cjs")
    # Original decoder, Y then Cb then Cr of every picture in output order.
    assert got == ["7d48a1de6b4b5f71eb95c76c342275f4b42ddfaf656f48050372730c2c74cdfc"] * 4


def test_retained_worker_pictures_use_output_order_across_idr_and_non_reference_slices():
    got = node(r"""
const assert=require('node:assert/strict'),W=require(WORKER),make=require(FIXTURE);
const rows=[];
for(const unit of [0,1]){
  const sequence=make(160,96,4,unit),last=sequence.at(-1);
  // The final P picture is non-reference. Remove the marking flag
  // and extend the CABAC alignment padding by one bit.
  last[0]=1;last[3]|=4;
  rows.push(...sequence);
}
const stamp=p=>[p.idr,p.sliceType,p.frameNum,p.poc,md5(p.y),md5(p.cb),md5(p.cr)];
const wanted=decodeAll(rows).map(stamp);
const data=Uint8Array.from(Buffer.concat(rows)),nals=[];
let at=0,decoded=0;
for(const row of rows){nals.push([at,row.length]);at+=row.length}
const codec={createWorkerDecoder(){
  const d=H.createWorkerDecoder();
  return {...d,decodeNal(...args){decoded++;return d.decodeNal(...args)}};
}};
const job={key:'two',buffer:data.buffer,nals,sha256:crypto.createHash('sha256').update(data).digest('hex')};
const show=(picture,borrow=true)=>{
  const p=W.decodePicture({...job,picture},codec,borrow);
  assert.deepEqual(stamp(p),wanted[picture]);
  if(!borrow){p.y.fill(0);p.cb.fill(0);p.cr.fill(0)}
};
show(7);
const before=decoded;
for(const i of [0,4,2,6,1,5])show(i);
assert.equal(decoded,before);
show(3);
assert.ok(decoded>before);
for(const i of [1,7,0,2,5,3,4,6]){show(i,false);show(i)}
console.log(JSON.stringify(wanted.length));
""", WORKER=SRC + "/hlv_worker.js", FIXTURE=SRC + "/../bench/h264_fixture.cjs")
    assert got == 8


def test_full_size_synthetic_screen_jumps_match_forward_decode_with_bounded_history():
    got = node("""
const W=require(WORKER), make=require(FIXTURE);
const rows=make(1280,1024,12,1),buffers=Uint8Array.from(Buffer.concat(rows));
let offset=0;
const nals=rows.map(n=>{offset+=n.length;return [offset-n.length,n.length]});
const sha256=crypto.createHash('sha256').update(buffers).digest('hex');
const job={sha256,buffer:buffers.buffer,nals};
const d=H.createDecoder(),output=p=>md5(W.yuvToBmp(p));
const wanted=rows.flatMap(n=>d.decodeNal(n).map(output));
const jumps=[11,6,2,4,7,3,1,8,11,9,5,0,6,11];
let peak=0;
const seen=jumps.map(picture=>{
 const result=[];
 for(const key of ['a','b','c']){
   result.push(output(W.decodePicture({...job,key,picture},H,key!=='b')));
   let bytes=0;
   for(const s of W.sessions.values())for(const p of s.points.values())bytes+=p.state.bytes;
   peak=Math.max(peak,bytes);
 }
 return result;
});
const points=[...W.sessions.values()].map(s=>[...s.points.keys()]);
W.sessions.clear();
let pairedPeak=0,pairedFiles=0,pairedMatch=true,midpoint=false;
for(const key of ['x','y','z'])for(const picture of jumps){
  const bmp=output(W.decodePicture({...job,key,picture,sessionLimit:2},H,true));
  if(bmp!==wanted[picture])pairedMatch=false;
  if(key==='x')midpoint ||= W.sessions.get(key).points.has(7);
  let bytes=0;
  for(const s of W.sessions.values())for(const p of s.points.values())bytes+=p.state.bytes;
  pairedPeak=Math.max(pairedPeak,bytes);pairedFiles=Math.max(pairedFiles,W.sessions.size);
}
console.log(JSON.stringify({pairedPeak,pairedFiles,pairedMatch,midpoint,distinct:new Set(wanted).size,points,peak,seen,expected:jumps.map(i=>[wanted[i],wanted[i],wanted[i]])}));
""", WORKER=SRC + "/hlv_worker.js", FIXTURE=SRC + "/../bench/h264_fixture.cjs")
    assert got["distinct"] == 12
    assert got["seen"] == got["expected"]
    assert 0 < got["peak"] <= 48 * 1024**2
    assert all(1 in points and max(points) >= 6 for points in got["points"])
    assert got["pairedFiles"] == 2 and got["pairedMatch"] and got["midpoint"]
    assert 0 < got["pairedPeak"] <= 24 * 1024**2


@pytest.mark.parametrize("name", sorted(REF))
def test_borrowed_worker_pictures_match_after_repeated_checkpoint_restore(name):
    got = node("""
const input=nalsOf(N),d=H.createWorkerDecoder(),W=require(WORKER);
const stamp=p=>[md5(p.y),md5(p.cb),md5(p.cr),md5(W.yuvToBmp(p))];
const wanted=decodeAll(input).map(stamp), states=[], initial=[];
for(const [index,nal] of input.entries()){
 for(const p of d.decodeNal(nal,false,true)){
  initial.push(stamp(p)); states.push([index+1,d.checkpoint(48*1024**2)]);
 }
}
const assert=require('node:assert/strict');
assert.deepEqual(initial,wanted);
for(const i of [2,0,4,2,0]){
 const [start,state]=states[i];d.resume(state);
 const frames=input.slice(start).flatMap(n=>d.decodeNal(n,false,true).map(stamp));
 assert.deepEqual(frames,wanted.slice(i+1));
}
console.log(JSON.stringify(wanted.map(a=>a.slice(0,3))));
""", N=name, WORKER=SRC + "/hlv_worker.js")
    assert got == REF[name]["pictures"]


# Only pictures as large as a real screen are decoded in the memory of their kernel. Let every size in.
IN_PLACE = """
const inPlace=(...more)=>{
 let source=fs.readFileSync(require.resolve(DECODER),'utf8');
 for(const [from,to] of [['hidden && size >= 262144 && s.refs <= 4 && pages * 65536 - 3 * size <= 65536','hidden'],...more]){
  if(source.split(from).length!==2)throw Error('expected once: '+from);
  source=source.replace(from,()=>to);
 }
 return Function('module',source+'\\nreturn module.exports;')({exports:{}});
};
"""


@pytest.mark.parametrize("name", sorted(REF))
def test_motion_in_the_memory_of_the_kernel_matches_the_reference_decoder(name):
    got = node(IN_PLACE + r"""
const calls={};
globalThis.note=(name,fx,fy)=>{const k=name+fx+fy;calls[k]=(calls[k]||0)+1};
const D=inPlace(['if (k) kernel.chroma(','note(k?"chroma":"luma",fx,fy);if (k) kernel.chroma(']);
const input=nalsOf(N),d=D.createWorkerDecoder(),pictures=[];
for(const nal of input)for(const p of d.decodeNal(nal,false,true))pictures.push([md5(p.y),md5(p.cb),md5(p.cr)]);
d.flush();
console.log(JSON.stringify({pictures,luma:Object.keys(calls).filter(k=>k.startsWith('luma')).length,chroma:Object.keys(calls).filter(k=>k.startsWith('chroma')).length}));
""", N=name, DECODER=SRC + "/h264.js")
    assert got["pictures"] == REF[name]["pictures"]
    # Every one of the 15 fractional positions occurs in the reference streams.
    assert got["luma"] == got["chroma"] == 15


def test_motion_filters_of_the_kernel_give_the_same_samples_as_the_javascript_ones():
    got = node(IN_PLACE + r"""
const {lumaFraction,chromaFraction,allocateKernel}=inPlace(['return { splitAnnexB,','return { lumaFraction, chromaFraction, allocateKernel, splitAnnexB,']);
const kernel=allocateKernel(1),memory=new Uint8Array(kernel.memory.buffer);
let seed=7;const rnd=n=>(seed=(Math.imul(seed,1103515245)+12345)>>>0)%65521%n;
const from=4096,out=8192,temp=16384,w=48,different=[];let blocks=0;
// Noise, only the darkest and the brightest value (the largest overshoot), and nearly flat samples.
for(const sample of [()=>rnd(256),()=>rnd(2)*255,()=>200+rnd(9)])
 for(const nx of [4,8,16])for(const ny of [4,8,16])for(let fraction=1;fraction<16;fraction++)for(const step of [nx+5,24]){
  const fx=fraction&3,fy=fraction>>2,base=2*(step+1);
  for(let i=0;i<640;i++)memory[from+i]=sample();
  const source=memory.slice(from,from+640);
  for(const luma of [true,false]){
   const want=new Uint8Array(20*w).fill(9);memory.fill(9,out,out+want.length);
   if(luma){lumaFraction(want,w,w,source,base,step,nx,ny,fx,fy,new Int32Array(21*16));kernel.luma(out+w,w,from+base,step,nx,ny,fx,fy,temp)}
   else {chromaFraction(want,w,w,source,0,step,nx,ny,fx,fy);kernel.chroma(out+w,w,from,step,nx,ny,fx,fy)}
   blocks++;
   if(!want.every((x,i)=>x===memory[out+i]))different.push([luma,nx,ny,fx,fy,step]);
  }
 }
console.log(JSON.stringify({blocks,different}));
""", DECODER=SRC + "/h264.js")
    assert got == {"blocks": 3 * 3 * 3 * 15 * 2 * 2, "different": []}


def test_large_slice_fast_path_still_rejects_incorrect_start_code_escapes():
    got = node("""
const nals=nalsOf('h264_basic.h264'),tail=new Uint8Array(370).fill(85);
const run=end=>outcome([nals[0],nals[1],Uint8Array.from([...nals[2],...tail,0,0,...end])]);
console.log(JSON.stringify([[0],[1],[2],[3,4],[3,255]].map(run)));
""")
    assert got == ["h264.corrupt: unescaped start-code prefix"] * 3 + ["h264.corrupt: emulation prevention"] * 2


def test_unsupported_and_damaged_streams_are_refused_with_their_kind():
    r = node("""const nals=nalsOf('h264_basic.h264'),mod=(i,f)=>nals.map((x,k)=>k===i?f(Uint8Array.from(x)):x);
console.log(JSON.stringify({
  types:nals.map(x=>x[0]&31),
  baseline:outcome(mod(0,x=>{x[1]=66;return x;})),
  cavlc:outcome(mod(1,x=>{x[1]&=~0x20;return x;})),
  cut:outcome(mod(5,x=>x.subarray(0,x.length>>1))),
  noIdr:outcome(nals.filter((x,k)=>k!==2)),
  sei:outcome([nals[0],nals[1],Uint8Array.of(6,5,1,0,0x80),...nals.slice(2)]),
}));""")
    assert r["types"] == [7, 8, 5] + [1] * 9
    assert r["baseline"].startswith("h264.unsupported:") and r["cavlc"].startswith("h264.unsupported:")
    assert r["cut"].startswith("h264.corrupt:") and r["noIdr"].startswith("h264.corrupt:")
    # SEI carries no picture data and is skipped.
    assert r["sei"] == "ok 10"


def test_bit_errors_end_in_a_decoder_error_or_pictures_never_another_exception():
    r = node("""const nals=nalsOf('h264_tools.h264');let seed=11;const rnd=()=>(seed=(seed*1103515245+12345)>>>0)/2**32;
const kinds={};
for(let t=0;t<200;t++){
  const i=2+Math.floor(rnd()*(nals.length-2)),x=Uint8Array.from(nals[i]);
  for(let k=0;k<1+Math.floor(rnd()*4);k++)x[1+Math.floor(rnd()*(x.length-1))]^=1<<Math.floor(rnd()*8);
  const list=nals.map((y,k)=>k===i?x:y);
  if(rnd()<0.3)list.length=i+1+Math.floor(rnd()*(nals.length-i-1));
  const o=outcome(list),key=o.startsWith('ok ')?'pictures':/^h264\\.(corrupt|unsupported):/.test(o)?o.split(':')[0]:'other: '+o;
  kinds[key]=(kinds[key]||0)+1;
}
console.log(JSON.stringify(kinds));""")
    assert not [k for k in r if k.startswith("other")], r
    assert sum(r.values()) == 200 and r.get("h264.corrupt", 0) > 100


@pytest.mark.parametrize("name", sorted(REF))
def test_worker_checkpoints_match_every_picture_in_both_directions(name):
    r = node(r"""
const assert=require('node:assert/strict'), W=require(workerPath);
const input=nalsOf(N), list=input.slice(0,2);
for(let i=0;i<6;i++)list.push(...input.slice(2));
const bytes=new Uint8Array(list.reduce((n,x)=>n+x.length,0));
let offset=0;
const nals=list.map(x=>{const at=offset;bytes.set(x,at);offset+=x.length;return [at,x.length]});
const job={buffer:bytes.buffer,nals,key:'test',sha256:'a'};
const expected=decodeAll(list), indices=expected.map((_,i)=>i);
let reads=0;
const decoder={createWorkerDecoder(){
 const d=H.createWorkerDecoder();
 return {...d,decodeNal(...args){reads++;return d.decodeNal(...args)}};
}};
const check=picture=>{
 const got=W.decodePicture({...job,picture},decoder);
 assert.deepEqual(got,expected[picture]);
 assert.deepEqual(W.yuvToBmp(got),W.yuvToBmp(expected[picture]));
 const s=W.sessions.get(job.key);
 assert(s.held.size<=2&&s.pointBytes<=16*1024**2&&s.points.size<=12);
};
check(59);const first=reads;check(58);assert.equal(reads,first);
// A picture can have multiple slices. Count the work since the closest
// saved complete picture rather than assuming a single NAL per picture.
const session=W.sessions.get(job.key), restart=Math.max(...[...session.points.keys()].filter(k=>k<=53));
assert(restart>0);
check(53);assert.equal(reads-first,(54-restart)*(input.length-2)/10);
for(const k of [...indices,...indices.slice().reverse(),...indices.map(x=>x*37%60)])check(k);
const bad={...job,sha256:'b',picture:53,buffer:bytes.slice().buffer};
new Uint8Array(bad.buffer)[nals[3][0]]|=128;
assert.throws(()=>W.decodePicture(bad,H),/forbidden_zero_bit/);
assert(!W.sessions.has(job.key));
check(53);
console.log(JSON.stringify(expected.map(p=>[md5(p.y),md5(p.cb),md5(p.cr)])));
""", N=name, workerPath=SRC + "/hlv_worker.js")
    assert r == REF[name]["pictures"] * 6


def test_cabac_trailing_words_are_checked_after_removing_emulation_prevention():
    r = node("""
const list=nalsOf('h264_basic.h264').slice(0,3);
const pad=(tail)=>[list[0],list[1],new Uint8Array(Buffer.concat([list[2],tail]))];
const zeros=Buffer.alloc(3*65536);
for(let i=2;i<zeros.length;i+=3)zeros[i]=3;
const pic=decodeAll(pad(zeros))[0];
const failures=[[0],[0,0,3,0],[1,0],[0,1],[0,0,3,0,1],[0,0,3,4,0]].map(t=>outcome(pad(Buffer.from(t))));
for(const i of [0,1,131070,131071]){
  const data=Buffer.alloc(131072),tail=[];
  data[i]=1;
  let run=0;
  for(const byte of data){
    if(run===2){tail.push(3);run=0}
    tail.push(byte);run=byte===0?run+1:0;
  }
  failures.push(outcome(pad(Buffer.from(tail))));
}
console.log(JSON.stringify({planes:[md5(pic.y),md5(pic.cb),md5(pic.cr)],failures}));""")
    assert r["planes"] == REF["h264_basic.h264"]["pictures"][0]
    partial = "h264.corrupt: partial cabac_zero_word"
    trailing = "h264.corrupt: slice trailing bytes"
    assert r["failures"] == [partial, partial, trailing, trailing, trailing,
                             "h264.corrupt: emulation prevention"] + [trailing] * 4
