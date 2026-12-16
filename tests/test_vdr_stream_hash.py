"""Incremental export hashes and ZIPs use bounded chunks; synthetic bytes only."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PROJECT = (ROOT / 'scripts/vdr_review/src/project.js').as_posix()
NODE = shutil.which('node')
pytestmark = pytest.mark.skipif(not NODE, reason='node unavailable')


def test_incremental_sha_matches_native_for_padding_and_arbitrary_chunk_boundaries():
    code = f"""
const P=require('{PROJECT}'),crypto=require('node:crypto');
for(const n of [0,1,55,56,63,64,65,127,128,129,1000,100000,17000003]){{
 const b=Buffer.alloc(n);for(let i=0;i<n;i++)b[i]=(i*73+19)&255;
 const h=new P.Sha256();for(let p=0;p<n;p+=1337)h.update(b.subarray(p,p+1337));
 if(h.hex()!==crypto.createHash('sha256').update(b).digest('hex'))throw Error('mismatch '+n);
}}
(async()=>{{
 const bytes=Buffer.alloc(17*1024*1024+7,47),blob=new Blob([bytes]);
 // A large Blob's arrayBuffer is deliberately unusable; hashing must stream it.
 blob.arrayBuffer=()=>{{throw Error('whole Blob allocation')}};
 const hash=await P.sha256(blob);if(hash!==crypto.createHash('sha256').update(bytes).digest('hex'))throw Error('Blob mismatch');
 const z=await P.zipEntries([{{name:'audio.wav',data:blob}}]);
 if(z.size!==blob.size+116)throw Error('ZIP size');
 console.log(JSON.stringify({{hash,zipBytes:z.size}}));
}})().catch(e=>{{console.error(e);process.exit(1)}});
"""
    run = subprocess.run([NODE, '-e', code], capture_output=True, text=True,
                         encoding='utf-8', check=True)
    assert len(json.loads(run.stdout)['hash']) == 64


def test_fractional_correction_survives_export_fields_without_time_shift():
    source = (ROOT / 'scripts/vdr_review/src/app.js').read_text(encoding='utf-8')
    formatter = source[source.index('function fmtDT('):source.index('\nfunction parseDT(')]
    review = (ROOT / 'scripts/vdr_review/src/review_state.js').as_posix()
    code = f"""
const R=require('{review}'),pad=n=>String(n).padStart(2,'0'),TZ=28800;
{formatter}
const start=Date.parse('2026-01-05T13:00:51.020Z'),offset=2300;
const text=fmtDT(start+offset),raw=R.parseDateTime(text,TZ)-offset;
if(raw!==start)throw Error('fraction lost '+text);
console.log(JSON.stringify({{text,raw,start}}));
"""
    run = subprocess.run([NODE, '-e', code], capture_output=True, text=True,
                         encoding='utf-8', check=True)
    result = json.loads(run.stdout)
    assert result['text'] == '2026-01-05 21:00:53.320'


def test_wav_builder_hashes_exact_views_once_and_reuses_only_its_immutable_blob():
    import hashlib
    import zlib

    code = "const P=require(" + json.dumps(PROJECT) + ");" + r"""
(async()=>{
 const b=P.createWavBuilder(), pcm=new Int16Array([20,1,2,-3,1000,50]);
 b.append(new Uint8Array([12,34,56]));b.append(pcm.subarray(1,5));pcm.fill(0);
 const {hash,blob}=b.finish();
 let refused=0;
 for(const action of [()=>b.append(pcm),()=>b.finish()])try{action()}catch{refused++}
 blob.stream=()=>{throw Error('unnecessary second pass')};
 const custom=new Blob(['different']);let reads=0;
 const read=custom.stream.bind(custom);custom.stream=()=>{reads++;return read()};
 async function pack(data){
  const zip=await P.zipEntries([{name:'sample.wav',data,crc:1,crc32:1}]);
  const v=new DataView(await zip.arrayBuffer());
  return [v.getUint32(14,true),v.getUint32(40+data.size+16,true)];
 }
 console.log(JSON.stringify({hash,refused,original:await pack(blob),again:await pack(blob),
                            other:await pack(custom),reads}));
})().catch(e=>{console.error(e);process.exit(1)});
"""
    result = json.loads(subprocess.check_output([NODE, '-e', code], encoding='utf-8'))
    original = bytes([12, 34, 56, 1, 0, 2, 0, 253, 255, 232, 3])
    assert result['hash'] == hashlib.sha256(original).hexdigest()
    assert result['original'] == result['again'] == [zlib.crc32(original)] * 2
    assert result['other'] == [zlib.crc32(b'different')] * 2
    assert result['reads'] == 1 and result['refused'] == 2


def test_bulk_checksums_are_independent_across_views_buffers_and_partial_blocks():
    code = "const P=require(" + json.dumps(PROJECT) + ");" + r"""
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const storage=Buffer.alloc(200100), n=48640;
let seed=1234;
for(let i=0;i<storage.length;i++){
 seed=(Math.imul(1664525,seed)+1013904223)>>>0;
 storage[i]=seed>>>24;
}
function crc(bytes){
 let c=-1;
 for(const value of bytes){
  c^=value;
  for(let j=0;j<8;j++)c=(c>>>1)^(c&1?0xedb88320:0);
 }
 return ~c>>>0;
}
const sha=new P.Sha256(),native=crypto.createHash('sha256'),wav=P.createWavBuilder(),parts=[];
let p=1;
for(const size of [1,15,16,55,63,64,511,512,513,575,576,n-1,n,n+1,2*n+44,4*n+55,4*n+56]){
 const a=storage.subarray(p,p+size),b=storage.subarray(42-p,42-p+size+7);
 assert.equal(P.crc32(a),crc(a));
 sha.update(a);native.update(a);
 wav.append(b);parts.push(Buffer.from(b));
 p+=2;
}
assert.equal(sha.hex(),native.digest('hex'));
const {hash,blob}=wav.finish(),bytes=Buffer.concat(parts);
assert.equal(hash,crypto.createHash('sha256').update(bytes).digest('hex'));
(async()=>{
 const zip=await P.zipEntries([{name:'test.wav',data:blob}]);
 const header=new DataView(await zip.slice(0,30).arrayBuffer());
 assert.equal(header.getUint32(14,true),crc(bytes));
})().catch(e=>{console.error(e);process.exit(1)});
"""
    subprocess.run([NODE, "-e", code], check=True)


def test_streaming_yield_is_a_task_boundary_and_uses_native_scheduling_when_present():
    code = "const P=require(" + json.dumps(PROJECT) + ");" + r"""
const assert=require('node:assert/strict');
(async()=>{
 const order=[];
 const first=P.yieldTask().then(()=>order.push('task'));
 queueMicrotask(()=>order.push('micro'));
 await first;
 global.scheduler={yield:async()=>order.push('native')};
 await P.yieldTask();
 assert.deepEqual(order,['micro','task','native']);
})().catch(e=>{console.error(e);process.exit(1)});
"""
    subprocess.run([NODE, "-e", code], check=True)


def test_wav_worker_uses_immutable_parts_and_recovers_midstream_or_closes_on_abort():
    code = "const P=require(" + json.dumps(PROJECT) + ");" + r"""
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const {resolveObjectURL}=require('node:buffer');
let completed=0,terminated=0,mode='ok';
global.Worker=class {
 constructor(url){
  if(mode==='missing')throw Error('worker blocked');
  this.ready=resolveObjectURL(url).text().then(source=>{
   const scope={postMessage:data=>{assert.ok(data?.state);completed++;this.onmessage({data})}};
   Function('self',source)(scope);return scope;
  });
 }
 terminate(){terminated++}
 postMessage(job){
  if(mode==='blocked')return;
  if(mode==='broken')return this.onerror({preventDefault(){}});
  const input=structuredClone(job);
  this.ready.then(scope=>scope.onmessage({data:input}));
 }
};
async function build(failure){
 mode=failure==='missing'?'missing':'ok';
 const b=P.createWavBuilder({background:true}),expected=[];
 for(const n of [44,70005,191321,100000,13]){
  if(failure==='broken'&&n===191321)mode='broken';
  const data=Uint8Array.from({length:n+5},(_,k)=>k*59+n).subarray(3,3+n);
  expected.push(Buffer.from(data));
  const done=b.append(data);data.fill(0);
  if(done)assert.throws(()=>b.finish());
  await done;
 }
 const {hash,blob}=b.finish(),bytes=Buffer.concat(expected);
 assert.deepEqual(Buffer.from(await blob.arrayBuffer()),bytes);
 assert.equal(hash,crypto.createHash('sha256').update(bytes).digest('hex'));
 const zip=await P.zipEntries([{name:'test.wav',data:blob}]);
 assert.equal(new DataView(await zip.slice(0,30).arrayBuffer()).getUint32(14,true),P.crc32(bytes));
}
(async()=>{
 await build('ok');await build('broken');await build('missing');
 assert.equal(completed,4);
 mode='blocked';
 const b=P.createWavBuilder({background:true}),part=b.append(new Uint8Array(65536));
 b.close();await part;
 assert.throws(()=>b.finish());assert.equal(terminated,3);
 console.log('done');
})().catch(e=>{console.error(e);process.exit(1)});
"""
    assert subprocess.check_output([NODE, "-e", code], encoding='utf-8').strip() == 'done'


def test_wav_rejects_stale_incomplete_and_late_states_and_can_cancel_a_local_retry():
    code = "const P=require(" + json.dumps(PROJECT) + ");" + r"""
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const {resolveObjectURL}=require('node:buffer');
let instance;
global.Worker=class {
 constructor(url){
  instance=this;this.sends=0;
  this.ready=resolveObjectURL(url).text().then(source=>{
   const scope={postMessage:data=>{this.first=data;this.onmessage({data})}};
   Function('self',source)(scope);return scope;
  });
 }
 postMessage(job){
  if(++this.sends===1){
   const copy=structuredClone(job);
   this.ready.then(scope=>scope.onmessage({data:copy}));
  }else this.last=job;
 }
 terminate(){this.stopped=true}
};
const pcm=Uint8Array.from({length:81013},(_,k)=>k*13);
(async()=>{
 for(const mode of ['duplicate','empty','short','crc','idle','later','truncated','abort']){
  const b=P.createWavBuilder({background:true});
  await b.append(pcm);
  const w=instance;
  if(mode==='idle')w.onerror({});
  const pending=b.append(pcm);
  if(mode==='idle'){assert(!pending);assert.equal(w.sends,1)}
  else{
   const reply=structuredClone(w.first);
   if(mode!=='duplicate'){
    reply.state.length+=pcm.byteLength;
    reply.state.used=reply.state.length%64;
    if(mode==='crc')reply.crc=undefined;
    else reply.state.h=new Uint32Array(7);
   }
   if(mode==='truncated')w.last.part.arrayBuffer=async()=>new ArrayBuffer(7);
   if(mode==='abort'){
    const wait=Promise.withResolvers(),started=Promise.withResolvers();
    w.last.part.arrayBuffer=()=>{started.resolve();return wait.promise};
    w.onmessage({data:null});await started.promise;b.close();await pending;
    assert.throws(()=>b.finish());assert.throws(()=>b.append(pcm));
    wait.reject(Error('late read'));continue;
   }
   if(mode==='later')w.onmessageerror({});
   else w.onmessage({data:mode==='empty'?{}:reply});
   await pending;
   if(mode==='truncated'){
    assert.throws(()=>b.finish(),e=>e.i18nKey==='core.project.fileData');continue;
   }
  }
  assert(w.stopped);
  w.onmessage({data:w.first});w.onerror({});
  await b.append(pcm);
  const raw=Buffer.concat([pcm,pcm,pcm]),{blob,hash}=b.finish();
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),raw);
  assert.equal(hash,crypto.createHash('sha256').update(raw).digest('hex'));
  const zip=await P.zipEntries([{name:'a.wav',data:blob}]);
  assert.equal(new DataView(await zip.slice(0,30).arrayBuffer()).getUint32(14,true),P.crc32(raw));
 }
 console.log('done');
})().catch(e=>{console.error(e);process.exitCode=1});
"""
    assert subprocess.check_output([NODE, "-e", code], encoding="utf-8", timeout=30).strip() == "done"
