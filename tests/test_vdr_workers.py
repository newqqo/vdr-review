"""Actual inlined worker code, transferable buffers and synthetic recorder inputs."""
import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
VDR = ROOT / "scripts" / "vdr_review"
sys.path.insert(0, str(VDR))
import build  # noqa: E402
import dm100_fixture  # noqa: E402
import itu_fixture  # noqa: E402
import vee_fixture  # noqa: E402


def run_worker(code, **paths):
    # Node provides the threads and structured clone. The script and protocol
    # under test come from the HTML, including the inlined i18n and WASM.
    harness = r"""
const fs = require('node:fs'), assert = require('node:assert/strict');
const {Worker: Thread} = require('node:worker_threads');
const {html, paths} = JSON.parse(fs.readFileSync(0, 'utf8'));
const src = './scripts/vdr_review/src/';
const Pool = require(src + 'workers.js');
let opened = 0;
global.Worker = class {
  constructor(source) {
    opened++;
    const body = "const {parentPort,workerData}=require('node:worker_threads');" +
      "global.self=globalThis;global.postMessage=(d,t)=>parentPort.postMessage(d,t);" +
      "Function('module','require',workerData)(undefined,undefined);" +
      "parentPort.on('message',data=>self.onmessage({data}));";
    this.worker = new Thread(body, {workerData: source, eval: true});
    this.worker.on('message', data => this.onmessage({data}));
    this.worker.on('error', e => this.onerror(e));
  }
  postMessage(data, transfer) { this.worker.postMessage(data, transfer); }
  terminate() { this.worker.terminate(); }
};
const page = require('./scripts/vdr_review/bench/page.cjs')(html);
const input = name => new Uint8Array(fs.readFileSync(paths[name]));
(async()=>{
""" + code + "\n})().catch(error=>{console.error(error);process.exit(1)});"
    subprocess.run(["node", "-e", harness], check=True, text=True, encoding="utf-8", cwd=ROOT,
                   input=json.dumps({"html": build.build(), "paths": paths}, default=str), timeout=90)


def test_workers_are_put_together_from_the_script_elements_of_the_page():
    run_worker("const lists=" + json.dumps({"HLV_WORKER_SRC": build.HLV_WORKER_MODULES, "INTEGRITY_WORKER_SRC": build.INTEGRITY_WORKER_MODULES,
                                            "WORKER_SRC": build.WORKER_MODULES}) + ";" + r"""
const text=name=>fs.readFileSync(src+name,'utf8').replace(/\r\n/g,'\n');
global.document={querySelector:q=>({textContent:page.modules.get(/^script\[data-module="(.+)"\]$/.exec(q)[1])})};
for(const [name,modules] of Object.entries(lists)){
 const outline=JSON.parse(new RegExp('^const '+name+'=(.+);$','m').exec(html)[1]);
 const code=Pool.source(outline);
 assert.equal(page.worker(name),code);
 assert(outline.length<400&&!/\{\{[\w.]+\}\}/.test(code));
 // Each module as it is in the source file, in the order of the list.
 let at=0;
 for(const m of modules){const i=code.indexOf(text(m),at);assert(i>=at,name+' '+m);at=i+text(m).length;}
 if(name!=='WORKER_SRC')assert.equal(code,modules.map(text).join('\n'));
}
// What a module contains is not read as an outline or as a pattern of replace().
assert.equal(Pool.source('a{{x.js}}b{{y.js}}',n=>n==='x.js'?"$&{{y.js}}$'":'1'),"a$&{{y.js}}$'b1");
assert.equal(Pool.source(''),'');
""")


def test_reuse_across_codecs_priming_errors_and_envelopes(tmp_path):
    ffmpeg = shutil.which("ffmpeg")
    assert ffmpeg
    inputs = {
        "mp2": dm100_fixture.encode(ffmpeg, 470, 26),
        "mp3": vee_fixture.encode(ffmpeg, 540, 65),
        "speex": b"".join(dm100_fixture.speex_stream(1, 170)),
        "g7221": itu_fixture.wave(itu_fixture.frames_for(1, 50), range(30, 34)),
    }
    for name, data in inputs.items():
        (tmp_path / name).write_bytes(data)
    run_worker(r"""
const pool = Pool.createPool(page.worker('WORKER_SRC'), 1, m=>new Error(m));
const G = require(src+'g726.js'), dsp = require(src+'dsp.js'), i18n = require(src+'i18n_core.js');
const codecs = {mp2:require(src+'mp2.js'), speex:require(src+'speex.js'),
  g7221:require(src+'itu.js'), mp3:require(src+'mp3.js')};
const rate = 16000;
for (const envelope of [true, false, true]) {
  for (const [codec, decoder] of Object.entries(codecs)) {
    const all = input(codec);
    const cut = {mp2:288, mp3:108*decoder.PRIME_FRAMES, speex:all.length/2, g7221:0}[codec];
    const bytes=all.slice(cut), prime=cut ? all.subarray(0,cut) : null;
    const expected=decoder.decode(bytes, codec, prime);
    const result=await pool.run({codec,bytes,prime,rate,path:codec,envelope},
      [bytes.buffer,...(prime?[prime.buffer]:[])]);
    assert.equal(bytes.byteLength,0);
    for (const key of Object.keys(expected)) {
      if (key==='pcm') assert.deepEqual(new Int16Array(result.pcm),expected.pcm);
      else assert.deepEqual(result[key],expected[key]);
    }
    if (envelope) assert.deepEqual(new Uint8Array(result.env),dsp.envelope(expected.pcm,rate));
    else assert.equal(result.env,null);
  }
  const data = Uint8Array.from({length:30000}, (_,i)=>(17*i+53)%256);
  const pcm=G.decode(data,3), parts=[{off:0,payload:data.buffer}];
  const g=await pool.run({ch:'A1',total:pcm.length,codeSize:3,parts,rate,envelope},[data.buffer]);
  assert.deepEqual(new Int16Array(g.pcm),pcm);
  if (envelope) assert.deepEqual(new Uint8Array(g.env),dsp.envelope(pcm,rate));
  else assert.equal(g.env,null);
  const expectedEnv=dsp.envelope(pcm,22050);
  const ogg=await pool.run({codec:'ogg',pcm,rate:22050},[pcm.buffer]);
  assert.deepEqual(new Uint8Array(ogg.env),expectedEnv);
  const samples=Float32Array.from({length:24000},(_,i)=>[-1.2,-1,-0.5,-0.125,0,.25,.5,.99999,1,1.25][i%10]);
  const converted=Int16Array.from(samples,x=>Math.round(Math.max(-1,Math.min(1,x))*(x<0?32768:32767)));
  const webAudio=await pool.run({codec:'ogg',pcm:samples,rate:22050,envelope},[samples.buffer]);
  assert.deepEqual(new Int16Array(webAudio.pcm),converted);
  if(envelope)assert.deepEqual(new Uint8Array(webAudio.env),dsp.envelope(converted,22050));
  else assert.equal(webAudio.env,null);
  for(const locale of ['en','zh-CN','ja','zh-TW']){
    i18n.setLocale(locale);
    const path='test', bytes=new Uint8Array(3);
    const error=await pool.run({codec:'mp2',path,bytes,locale}).catch(e=>e);
    assert.throws(()=>codecs.mp2.decode(bytes,path), e=>
      e.message===error.message && e.i18nKey===error.i18nKey && e.i18nParams.path===error.i18nParams.path);
  }
}
assert.equal(opened,1);
pool.close();
await assert.rejects(pool.run({}));
""", **{k: tmp_path / k for k in inputs})


def test_screen_cancel_removes_queued_tasks_and_ignores_racing_results():
    run_worker(r"""
const pool=Pool.createPool(
 "let seen=0;self.onmessage=({data:d})=>{if(d.cancel)return;seen++;"+
 "setTimeout(()=>self.postMessage({id:d.id,seen}),d.delay)}",1,m=>new Error(m));
const first=new AbortController(),second=new AbortController();
const a=assert.rejects(pool.run({id:1,delay:1},[],null,first.signal),{name:'AbortError'});
const b=assert.rejects(pool.run({id:2,delay:2},[],null,second.signal),{name:'AbortError'});
second.abort();first.abort();
const c=await pool.run({id:3,delay:20});
assert.deepEqual(c,{id:3,seen:2});
await Promise.all([a,b]);
assert.equal(opened,1);
pool.close();
""")


def test_pool_bounds_jobs_routes_progress_and_recovers_after_a_worker_failure():
    run_worker(r"""
const pool=Pool.createPool("self.onmessage=({data:n})=>{if(n<0)throw Error('broken');"+
  "self.postMessage({type:'prog',done:n,n:10});setTimeout(()=>self.postMessage({n}),10-n)}",
  2,m=>new Error(m));
const progress=[];
pool.warm();
assert.equal(opened,1);
pool.warm(4);
pool.warm(1);
assert.equal(opened,2);
const run=n=>pool.run(n,[],f=>progress[n]=f);
const result=await Promise.all([8,1,3,5].map(run));
assert.deepEqual(result.map(x=>x.n),[8,1,3,5]);
for(const {n} of result)assert.equal(progress[n],n/10);
assert.equal(opened,2);
await assert.rejects(run(-1),/broken/);
assert.deepEqual(await Promise.all([run(2),run(7)]),[{n:2},{n:7}]);
assert.equal(opened,3);
const closed=[run(2),run(3),run(4)].map(p=>assert.rejects(p));
pool.close();
pool.warm(4);
assert.equal(opened,3);
await Promise.all(closed);
""")


def test_pool_post_failures_cancel_races_and_late_callbacks_cannot_steal_next_job():
    run_worker(r"""
const workers=[];
global.Worker=class {
  constructor(){workers.push(this)}
  postMessage(m) { if(m.cancel || m.fail) throw Error('transport'); this.job=m; }
  terminate(){this.closed=true}
};
const pool=Pool.createPool('test',1,m=>new Error(m||'worker'));
for(const id of [undefined,1]){
 const controller=new AbortController();
 const request=pool.run({id},[],null,controller.signal);
 const old=workers.at(-1), next=pool.run({id:2});
 controller.abort();
 await assert.rejects(request,{name:'AbortError'});
 assert(old.closed);
 const current=workers.at(-1);
 assert.notEqual(old,current);
 old.onmessage({data:{id:2,value:'late'}});
 old.onerror({message:'old failure'});
 assert.equal(current.job.id,2);
 current.onmessage({data:{id:2,value:'current'}});
 assert.equal((await next).value,'current');
}
const bad=workers.at(-1);
await assert.rejects(pool.run({fail:true}),e=>e.workerFailure && e.message==='transport');
assert(bad.closed);
const lost=pool.run({}), fresh=pool.run({});
const lostWorker=workers.at(-1);
lostWorker.onmessageerror({});
await assert.rejects(lost,e=>e.workerFailure && e.message==='worker');
assert(lostWorker.closed);
workers.at(-1).onmessage({data:{value:'fresh'}});
assert.equal((await fresh).value,'fresh');
pool.close();
assert(workers.every(w=>w.closed));
""")


def test_md5_whole_blocks_padded_tails_and_unaligned_file_views():
    run_worker(r"""
const {createHash}=require('node:crypto'), wasm=global.WebAssembly;
const file=Uint8Array.from({length:3*1024**2+80}, (_,i)=>(i*3277^i>>8)&255), before=file.slice();
const sizes=[0,1,2,54,55,56,57,63,64,65,119,120,121,127,128,129,4095,4096,4097,
  65215,65216,65217,130431,130432,130433,3*1024**2+56];
for(const bulk of [true,false]){
  let calls=0;
  global.WebAssembly=bulk?{Module:wasm.Module,Instance:class extends wasm.Instance {
    constructor(...args){super(...args);calls++}
  }}:undefined;
  delete require.cache[require.resolve(src+'furuno.js')];
  const {md5}=require(src+'furuno.js');
  for(const n of sizes)for(const offset of [0,3]){
    const view=file.subarray(offset,offset+n);
    assert.equal(md5(view),createHash('md5').update(view).digest('hex'));
  }
  assert.equal(calls,Number(bulk));
  assert.deepEqual(file,before);
}
global.WebAssembly=wasm;
""")


def test_hldb_worker_checks_same_bytes_for_sha_md5_picture_order_and_localized_errors():
    run_worker(r"""
const pool=Pool.createPool(page.worker('INTEGRITY_WORKER_SRC'),2,m=>new Error(m));
const {createHash}=require('node:crypto'), H=require(src+'hldb.js'), i18n=require(src+'i18n_core.js');
const data=Buffer.alloc(32+22+20+22), path='test.hlv';
data.write('HLDV');data.writeUInt32LE(197121,4);
data.write('20260102001001.5',12);data.write('20260102001023.1',54);
for(const p of [32,74]){
 data.writeUInt32LE(14,p);data.writeUInt32LE(0xffffffff,p+4);data.writeUInt32LE(0x12345678,p+16);
 data[p+20]=p===32?5:1;data[p+21]=0x80;
}
const digest=kind=>createHash(kind).update(data).digest('hex');
const hash=digest('sha256'),md5=digest('md5');
const run=(bytes,expected,locale='en')=>{
 const buffer=new Uint8Array(bytes).buffer;
 const answer=pool.run({buffer,md5:expected,locale,path},[buffer]);
 return answer;
};
const changed=Buffer.from(data); changed[25]^=1;
const Sources=require(src+'sources.js');
const readFile=(f,pool)=>Sources.readScreenFile(f,pool,bytes=>createHash('sha256').update(new Uint8Array(bytes)).digest('hex'));
const broken=Pool.createPool("throw Error('worker failure')",1,m=>new Error(m));
let reads=0;
function fileOf(input){
 const file=new Blob([input]),get=file.arrayBuffer.bind(file);
 file.arrayBuffer=()=>{reads++;return get()};
 return {file,hldb:true,path,md5};
}
for(const locale of ['en','ja','zh-CN','zh-TW']){
 i18n.setLocale(locale);
 const [a,b]=await Promise.all([run(data,md5,locale),run(data,null,locale)]);
 assert.deepEqual(a,{hash,r:H.parseScreen(data,path,md5)});
 assert.deepEqual(b,a);
 assert.deepEqual(await run(data,md5,'invalid'),a);
 const before=reads;
 assert.deepEqual(await readFile(fileOf(data),pool),a);
 await assert.rejects(readFile(fileOf(changed),pool),e=>e.i18nKey==='core.hldb.hlvMd5');
 assert.equal(reads,before);
 assert.deepEqual(await readFile(fileOf(data),broken),a);
 await assert.rejects(readFile(fileOf(changed),broken),e=>e.i18nKey==='core.hldb.hlvMd5');
 assert.equal(reads,before+2);
 for(const [bytes,expected] of [[changed,md5],[data.subarray(0,48),null]]){
  const e=await run(bytes,expected,locale).catch(err=>err);
  assert.throws(()=>H.parseScreen(bytes,path,expected),err=>{
    assert.equal(err.i18nKey,e.i18nKey);assert.deepEqual(err.i18nParams,e.i18nParams);
    return err.message===e.message;
  });
 }
}
broken.close();pool.close();
""")


@pytest.mark.parametrize("ports", [False, True])
def test_inlined_screen_worker_can_abandon_an_incomplete_multislice_picture(ports):
    run_worker("const usePorts=" + json.dumps(ports) + ";" + r"""
const H=require(src+'h264.js'),W=require(src+'hlv_worker.js');
const bytes=new Uint8Array(Buffer.from(Buffer.from(input('stream')).toString(),'base64'));
const units=H.splitAnnexB(bytes),decoder=H.createDecoder();
const pictures=units.flatMap(n=>decoder.decodeNal(n));
assert.equal(units.length,42); // SPS, PPS and ten four-slice pictures
assert.equal(pictures.length,10);
const nals=units.map(n=>[n.byteOffset,n.length]);
const callbacks=[],messages=[];
let clock=0;
class Scope { postMessage(msg){messages.push(msg)} }
const scope=new Scope();
let sends=0;
if(usePorts)scope.MessageChannel=class {
 constructor(){
   this.port1={postMessage:()=>{assert.equal(sends++%2,0);callbacks.push(this.port2.onmessage)}};
   this.port2={postMessage:()=>{assert.equal(sends++%2,1);callbacks.push(this.port1.onmessage)}};
 }
};
// A deterministic clock yields after each NAL. Test exactly where a new
// request interrupts the worker without relying on machine speed or sleeps.
Function('module','globalThis','self','WorkerGlobalScope','performance','setTimeout',page.worker('HLV_WORKER_SRC'))(
 undefined,scope,scope,Scope,{now:()=>clock+=20},fn=>{assert(!usePorts);callbacks.push(fn)});
const send=(id,picture)=>scope.onmessage({data:{id,picture,buffer:bytes.buffer,nals,key:'test',sha256:'a'}});
const cancel=id=>scope.onmessage({data:{id,cancel:true}});
const drain=()=>{let count=0;while(callbacks.length){assert(++count<100);callbacks.shift()()}};
const check=(id,index)=>{
 assert.equal(messages.length,1);
 const result=messages.pop();
 assert.equal(result.id,id);assert.equal(result.error,undefined);
 assert.deepEqual(new Uint8Array(result.bmp),W.yuvToBmp(pictures[index]));
};
send(1,9);callbacks.shift()();callbacks.shift()(); // one slice of a hidden picture
cancel(1);send(2,0);drain();check(2,0);
send(3,9);send(4,5);callbacks.shift()();
cancel(3);cancel(4);send(5,6);drain();check(5,6);
send(6,9);callbacks.shift()();cancel(6);send(7,3);drain();check(7,3);
send(8,9);drain();check(8,9);
assert.equal(sends>1,usePorts);
""", stream=ROOT / "tests" / "fixtures" / "h264_tools.h264.b64")


def test_playback_mix_uses_the_audio_pool_for_enhancement_and_can_retry_locally():
    run_worker(r"""
const Jobs=require(src+'jobs.js'),Listen=require(src+'listen.js');
const source=page.worker('WORKER_SRC');
URL.createObjectURL=()=>source;
URL.revokeObjectURL=()=>{};
let leave;
const target={addEventListener:(name,fn)=>{assert.equal(name,'pagehide');leave=fn}};
const make=()=>Jobs.audio({source,limit:1,uiError:key=>Error(key),target});
const parts=['left','right'].map((side,i)=>({side,rate:8000,pcm:Int16Array.from({length:2400},(_,k)=>(i+1)*(k%90)*60)}));
const plain={seconds:0.3},enhanced={...plain,enhanced:true};
const client=make(),expected=Listen.mix(parts,enhanced);
assert.deepEqual(await client.mix(parts,plain),Listen.mix(parts,plain));
assert.equal(opened,0);
assert.deepEqual(await client.mix(parts,enhanced),expected);
leave({persisted:true});
assert.deepEqual(await client.mix(parts,enhanced),expected);
assert.equal(opened,1);
leave({persisted:false});
let attempts=0;
global.Worker=class {constructor(){attempts++;throw Error('Worker unavailable')}};
const local=make();
assert.deepEqual(await local.mix(parts,enhanced),expected);
assert.equal(attempts,1);
local.close();
""")


def test_screen_workers_keep_each_display_on_its_lane_and_share_four_file_sessions():
    run_worker(r"""
const Jobs=require(src+'jobs.js');
for(const cores of [1,2,3,4,16])for(const displays of [1,2,3,4,7]){
 const workers=[],jobs=[];
 global.Worker=class{
  constructor(){workers.push(this)}
  postMessage(msg,list){
   jobs.push([workers.indexOf(this),msg.sessionLimit,msg.id]);
   assert.equal(list.length,1);assert.equal(msg.buffer,list[0]);
   queueMicrotask(()=>this.onmessage({data:{id:msg.id,bmp:msg.picture}}));
  }
  terminate(){this.stopped=true}
 };
 let close;
 const window={addEventListener:(name,fn)=>{assert.equal(name,"pagehide");close=fn}};
 const workerLimit=Math.max(1,Math.min(4,cores-1));
 const {hlvDecode:decode,warmDisplay}=Jobs.displays({source:page.worker("HLV_WORKER_SRC"),limit:workerLimit,uiError:()=>Error('worker'),target:window});
 const n=Math.min(displays,workerLimit),owners=new Map();
 for(let i=0;i<displays;i++)warmDisplay(i,displays);
 assert.equal(workers.length,n);assert.equal(jobs.length,0);
 for(let r=0;r<3;r++){
  const order=Array.from({length:displays},(_,j)=>(j+2*r)%displays);
  const got=await Promise.all(order.map(i=>decode({buffer:new ArrayBuffer(2),picture:i},()=>false,i,displays)));
  assert.deepEqual(got,order);
  for(const [lane,limit,id] of jobs){
    assert.equal(lane,order[(id-1)%displays]%n);
    assert.equal(limit,Math.ceil((4-lane)/n));
    owners.set(lane,limit);
  }
  jobs.length=0;
 }
 assert.equal(workers.length,n);
 assert.equal([...owners.values()].reduce((a,b)=>a+b,0),4);
 close({persisted:true});assert(workers.every(w=>!w.stopped));
 close({persisted:false});assert(workers.every(w=>w.stopped));
}
""")


def test_aborting_with_a_falsy_reason_rejects_queued_and_running_work():
    run_worker(r"""
global.Worker=class {postMessage(){} terminate(){}};
const pool=Pool.createPool('x',1,()=>Error('worker'));
for(const reason of [false,null,0,'']){
 const ac=new AbortController();
 const result=Promise.allSettled([pool.run({id:1},[],null,ac.signal),pool.run({id:2},[],null,ac.signal)]);
 ac.abort(reason);
 assert.deepEqual(await result,Array(2).fill({status:'rejected',reason}));
}
pool.close();
""")


def test_background_wav_hashes_only_its_snapshot_and_recovers_from_worker_failure():
    run_worker(r"""
const nodeCrypto=require('node:crypto');
const program=page.program.slice(0,page.program.indexOf('// VDR 核聽工具主程式'));
global.self=global.window=globalThis;
Function('module','require',program)(undefined,undefined);
const P=global.VDRProject;
const implementation=program.slice(program.lastIndexOf('function makeChecksums()'),
 program.lastIndexOf('const { Sha256, crc32, extendCrc32 } = makeChecksums();')).trim();
const handler=program.slice(program.lastIndexOf('function checksumWorker()'),
 program.lastIndexOf('function startChecksumWorker()')).trim();
const expected=implementation+'\n('+handler+')();';
let revoked=0;const scripts=[];
URL.createObjectURL=blob=>{scripts.push(blob.text());return expected};
URL.revokeObjectURL=url=>{assert.equal(url,expected);revoked++};
const pcm=Int16Array.from({length:64000},(_,i)=>9301*i-219);
const parts=[new Uint8Array([5,4,3,2,1]),pcm.subarray(13,62016),new Uint8Array(0),pcm.subarray(0,10)];
async function assemble(background,chunks=parts){
 const raw=Buffer.concat(chunks.map(p=>Buffer.from(p.buffer,p.byteOffset,p.byteLength)));
 const sha=nodeCrypto.createHash('sha256').update(raw).digest('hex');
 const builder=P.createWavBuilder({background});
 for(const part of chunks){
   const p=part.slice(),append=builder.append(p);
   p.fill(0);
   await append;
 }
 const {blob,hash}=await builder.finish();
 assert.throws(()=>builder.append(pcm));
 assert.throws(()=>builder.finish());
 assert.equal(hash,sha);
 assert.equal(blob.type,'audio/wav');
 assert.deepEqual(Buffer.from(await blob.arrayBuffer()),raw);
 blob.stream=blob.arrayBuffer=()=>{throw Error('unnecessary second read')};
 const entries=await P.withChecksums([{name:'test.wav',data:blob,hash:'invalid',crc:1}]);
 const zip=await P.zipEntries(entries);
 return Buffer.from(await zip.arrayBuffer());
}
const reference=await assemble(false);
assert.deepEqual(await assemble(true),reference);
assert.equal(opened,1);
// Simulate a transport failure after some bytes have already been hashed.
const send=Worker.prototype.postMessage;let calls=0;
Worker.prototype.postMessage=function(...args){if(++calls===3)throw Error('broken');send.apply(this,args)};
// Retain the short header, offset view and empty part. Add two large
// chunks so the third post still fails after two genuine acknowledgments.
const longer=parts.concat([pcm.subarray(1),pcm.subarray(3),pcm]);
assert.deepEqual(await assemble(true,longer),await assemble(false,longer));
assert.equal(calls,3);assert.equal(opened,2);assert.equal(revoked,2);
// On the original shorter sample only one part goes to the worker.
// Interrupt that post too and require exactly the original ZIP.
Worker.prototype.postMessage=function(){calls++;throw Error('broken')};
assert.deepEqual(await assemble(true),reference);
assert.equal(calls,4);assert.equal(opened,3);assert.equal(revoked,3);
for(const script of scripts)assert.equal(await script,expected);
""")


def test_tagged_pool_ignores_late_messages_and_retires_an_untagged_reply():
    run_worker(r"""
const workers=[];
global.Worker=class {
 constructor(){workers.push(this)}
 postMessage(job){this.last=job}
 terminate(){this.dead=true}
};
const pool=Pool.createPool("test",1,m=>Error(m||'lost'),{tagged:true}),progress=[];
const run=signal=>pool.run({path:'same'},[],v=>progress.push(v),signal);
const p=run(),w=workers[0],first=w.last.id;
const answer=data=>w.onmessage({data});
answer({id:first,type:'prog',done:1,n:2});
answer({id:first,value:23});assert.equal((await p).value,23);
const q=run(),second=w.last.id;
assert.notEqual(first,second);
answer({id:first,type:'prog',done:2,n:2});
answer({id:first,error:{message:'obsolete'}});
answer({id:first,value:23});
answer({id:second,value:48});
assert.equal((await q).value,48);
assert.deepEqual(progress,[.5]);
const bad=run(),ac=new AbortController(),another=run(ac.signal);
answer({value:42});
await assert.rejects(bad,e=>e.workerFailure&&e.message==='lost');
assert(w.dead);assert.equal(workers.length,2);
ac.abort();
await assert.rejects(another,{name:'AbortError'});
assert(workers[1].dead);
pool.close();
""")


def test_tagged_inline_workers_echo_progress_results_and_errors():
    run_worker(r"""
const pool=Pool.createPool(page.worker('WORKER_SRC'),1,m=>Error(m),{tagged:true});
const parts=Array.from({length:4},(_,i)=>({payload:Uint8Array.of(1,2,3).buffer,off:i*8}));
const progress=[];
const ok=await pool.run({ch:'C1',total:32,codeSize:3,rate:8000,parts},parts.map(p=>p.payload),n=>progress.push(n));
assert.deepEqual(progress,[1]);assert.equal(ok.ch,'C1');assert.equal(ok.pcm.byteLength,64);
await assert.rejects(pool.run({codec:'mp2',path:'bad.mp2',bytes:Uint8Array.of(1),locale:'en'}),e=>!!e.i18nKey&&!e.workerFailure);
pool.close();
const screens=Pool.createPool(page.worker('INTEGRITY_WORKER_SRC'),1,m=>Error(m),{tagged:true});
const data=Buffer.alloc(54);
data.write('HLDV');data.writeUInt32LE(197121,4);data.write('20260102001001.5',12);
data.writeUInt32LE(14,32);data.writeUInt32LE(0xffffffff,36);data.writeUInt32LE(0x12345678,48);
data[52]=5;data[53]=0x80;
const file=new Blob([data]),options={buffer:file,path:'test.hlv',locale:'en'};
const result=await screens.run(options);
assert.equal(result.hash,require('node:crypto').createHash('sha256').update(data).digest('hex'));
assert.deepEqual(result.r,require(src+'hldb.js').parseScreen(data,options.path));
await assert.rejects(screens.run({...options,md5:'0'.repeat(32)}),e=>e.i18nKey==='core.hldb.hlvMd5'&&!e.workerFailure);
screens.close();assert.equal(opened,2);
""")



def test_audio_worker_initializes_optional_codecs_once_on_first_use():
    run_worker(r"""
const probe=page.worker('WORKER_SRC')+`
const symbols=['VDRHldb','VDRMp2','VDRSpeex','VDRMp3','VDRG7221','VDRItu'];
const present=()=>symbols.filter(k=>!!self[k]);
const boot=present(),seen=new Map(),post=self.postMessage;
self.postMessage=result=>{
 const loaded=present();
 for(const name of loaded)if(!seen.has(name))seen.set(name,self[name]);
 post({id:result.id,boot,loaded,reused:loaded.every(k=>seen.get(k)===self[k]),
       rejected:!!result.error, samples:result.pcm?.byteLength/2, key:result.error?.i18nKey});
};
`;
const pool=Pool.createPool(probe,1,m=>new Error(m),{tagged:true});
const expected=[];
async function check(job,rejected=false){
 const r=await pool.run(job);
 assert.deepEqual(r.boot,[]);
 assert.deepEqual(r.loaded,expected);
 assert.equal(r.reused,true);
 assert.equal(r.rejected,rejected);
 return r;
}
const data={rate:8000,codeSize:3,total:8,parts:[{off:0,payload:new ArrayBuffer(3)}]};
await check(data);
expected.push('VDRHldb');
await check({codec:'ogg',rate:22050,pcm:new Float32Array(4096)});
for(const [codec,...symbols] of [['mp2','VDRMp2'],['speex','VDRSpeex'],['mp3','VDRMp3'],['g7221','VDRG7221','VDRItu']]){
 expected.push(...symbols);
 // A bad record must not force module reinitialization or taint the next job.
 const invalid={codec,rate:16000,bytes:Uint8Array.of(255,255,255),path:'bad'};
 for(let i=0;i<2;i++){
   const error=await check(invalid,true);
   assert.equal(error.key,'core.'+(codec==='g7221'?'itu':codec)+'.format');
 }
 // A three-byte frame is valid in one narrowband Speex mode.
 const short=await check({...invalid,bytes:Uint8Array.of(1,2,3)},codec!=='speex');
 if(codec==='speex')assert.equal(short.samples,160);
 await check(data);
}
assert.equal(opened,1);
pool.close();
""")


def test_audio_module_startup_failure_retires_worker_and_preserves_queued_g726():
    run_worker(r"""
const script=page.worker('WORKER_SRC')+`
self.WebAssembly.Instance=class {constructor(){throw Error('decoder memory')}};
`;
const pool=Pool.createPool(script,1,m=>new Error(m),{tagged:true});
const failed=pool.run({codec:'mp2',rate:16000,bytes:Uint8Array.of(1,2,3),path:'bad'});
const payload=Uint8Array.of(27,45,91);
const fresh=pool.run({ch:'C1',rate:8000,codeSize:3,total:8,parts:[{off:0,payload:payload.buffer}]});
await assert.rejects(failed,e=>e.workerFailure===true&&e.message==='decoder memory');
const out=await fresh;
assert.deepEqual(new Int16Array(out.pcm),require(src+'g726.js').decode(payload,3));
assert.equal(opened,2);
pool.close();
""")



def test_worker_can_use_preloaded_decoders_without_the_html_builder():
    run_worker(r"""
const vm=require('node:vm'),sent=[];
const context={postMessage:data=>sent.push(data),Uint8Array,Int16Array,atob};
context.self=context;
vm.createContext(context);
for(const name of ['i18n','i18n_core','mp2','dsp','worker'])
 vm.runInContext(fs.readFileSync(src+name+'.js','utf8'),context);
for(const [id,locale] of [[1,'ja'],[2,'en']]){
 context.onmessage({data:{codec:'mp2',bytes:Uint8Array.of(255,255,255),path:'sample',id,locale}});
 const msg=sent.shift();
 assert.equal(msg.id,id);
 assert.equal(msg.error.i18nKey,'core.mp2.format');
 assert.equal(msg.error.i18nParams.path,'sample');
 assert.equal(msg.error.message,context.VDRI18n.t('core.mp2.format',{path:'sample'},locale));
}
assert.equal(sent.length,0);
""")
