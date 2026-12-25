"""Exercise inline workers, transfer lists, failure paths and the synchronous decoder on the same synthetic records."""
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import build  # noqa: E402
import dm100_fixture as dm  # noqa: E402
import itu_fixture as itu  # noqa: E402
import vee_fixture as vee  # noqa: E402


def test_inline_record_workers(tmp_path):
    ffmpeg = shutil.which("ffmpeg")
    assert ffmpeg and shutil.which("node")
    (tmp_path / "page.html").write_text(build.build(), encoding="utf-8")
    (tmp_path / "mp2").write_bytes(dm.encode(ffmpeg, 440, 16))
    (tmp_path / "speex").write_bytes(b"".join(dm.speex_stream(1, 100)))
    (tmp_path / "g7221").write_bytes(itu.wave(itu.frames_for(1, 50), range(20, 25)))
    stream = vee.encode(ffmpeg, 440, 45)
    section, count = vee.audio_section(0, list(range(5)), {k: stream for k in vee.TONES})
    assert count == 5
    (tmp_path / "mp3").write_bytes(section)
    subprocess.run(["node", "-", str(ROOT / "scripts/vdr_review/bench/page.cjs")], input=SCRIPT, cwd=tmp_path, text=True, encoding="utf-8", timeout=60, check=True)


SCRIPT = r"""
const fs=require('node:fs'), assert=require('node:assert/strict'), {Worker:Thread}=require('node:worker_threads');
const {resolveObjectURL}=require('node:buffer');
globalThis.window=globalThis.self=globalThis;
globalThis.addEventListener=()=>{};
const html=fs.readFileSync('page.html','utf8');
const {program}=require(process.argv[2])(html), code=program.slice(0,program.indexOf('// VDR 核聽工具主程式'));
const support=html.slice(html.indexOf('const WORKER_URL ='),html.indexOf('async function sha256(',html.indexOf('const WORKER_URL =')));
const make=Function('module',code+'\nreturn ()=>{const uiError=key=>Error(key);\n'+support+
  '\nreturn {warmAudio,decodeChannel,close:audioPool.close};}')(undefined);
let app;
const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('hex');
let count=0,replies=0,reads=0,workers=[];
class RecordThread {
  constructor(url) {
    count++; workers.push(this);
    this.thread=resolveObjectURL(url).text().then(src=>{
      const prelude="const {parentPort}=require('node:worker_threads');globalThis.self=globalThis;"+
        "globalThis.postMessage=(d,t)=>parentPort.postMessage(d,t);parentPort.on('message',data=>onmessage({data}));";
      const w=new Thread(prelude+'(function(module){\n'+src+'\n})(undefined);',{eval:true});
      w.on('error',e=>this.onerror?.(e));
      w.on('message',data=>{if(data)replies++;this.onmessage?.({data})});
      return w;
    });
  }
  postMessage(data,transfers) { this.thread.then(w=>w.postMessage(data,transfers)); }
  terminate() { this.thread.then(w=>w.terminate()); }
}
async function run(codec,frames,size,samples,{bad=false,collect=true}={}) {
  const data=bad ? Buffer.of(1,2,3) : fs.readFileSync(codec);
  const file={size:data.length,arrayBuffer:async()=>{reads++;return Uint8Array.from(data).buffer}};
  const rate=16000,duration=samples/rate;
  const a={file,path:codec,nameT:0,stamp:0,channelId:0,start:0,codec,rate,duration,frames,frameSize:size,
    lastFrame:(frames-1)*size,sha256:hash(data)};
  const b={...a,path:'next',start:duration*1000,prev:codec==='g7221'||bad?null:a};
  const store=VDRStream.createStore({audio:{A:[a,b]},W0:0,W1:duration*2000,collectEnvelopes:collect,
    decodeAudio:globalThis.Worker && app.decodeChannel});
  const pcm=await store.readRange('A',0,2*duration);
  const c=store.channels.A;
  assert.equal(c.qa.bad.length,bad?2:0);
  assert.equal(c.decoder.length,bad?0:2);
  return [hash(pcm.pcm),hash(c.env),hash(c.envKnown),c.qa,c.decoder,c.sources,store.stats()];
}
(async()=>{
  for(const args of [['mp2',16,288,16*1152],['speex',100,52,32000],
                     ['mp3',45,108,45*576],['g7221',50,86,16000]]) {
    globalThis.Worker=undefined;
    const reference=await run(...args), noEnv=await run(...args,{collect:false});
    globalThis.Worker=RecordThread;
    if(args[0]!=='speex'){app?.close();app=make()}
    if(args[0]==='mp3'){
      const old=count;
      assert.deepEqual(await run(...args),reference);
      assert.equal(count,old); // no cold worker for a short period
    }
    const before=[count,replies,reads];
    app.warmAudio({A:[{codec:args[0]}]});
    assert.equal(reads,before[2]);
    const expected=before[0]+(args[0]==='speex'?0:1); // already prepared by MP2
    assert.equal(count,expected);
    assert.deepEqual(await run(...args),reference);
    assert.deepEqual(await run(...args,{collect:false}),noEnv);
    assert.equal(count,expected);
    assert.equal(replies,before[1]+4); // no silent local fallback
    if(args[0]==='speex'){
      await run('mp2',16,288,16*1152);
      assert.deepEqual(await run(...args),reference);
      assert.equal(count,expected);
      assert.equal(replies,before[1]+8);
    }
  }
  VDRI18n.setLocale('ja');
  const args=['mp2',16,288,16*1152];
  globalThis.Worker=undefined;
  const bad=await run(...args,{bad:true}),ref=await run(...args);
  globalThis.Worker=RecordThread;
  assert.deepEqual(await run(...args,{bad:true}),bad);
  // Allow boot, then make the first optional Wasm instance fail inside an
  // actual worker. Retrying MP2 locally must retain its verified priming data.
  class NoCodecMemory extends RecordThread {
    constructor(url) {
      const script=new Blob([resolveObjectURL(url),"\nWebAssembly.Instance=class{constructor(){throw Error('decoder memory')}};"]);
      const failing=URL.createObjectURL(script);
      super(failing);
      URL.revokeObjectURL(failing);
    }
  }
  for(const failure of [NoCodecMemory, class{constructor(){throw Error('blocked')}},
      class{postMessage(){queueMicrotask(()=>this.onerror())} terminate(){}},
      class{postMessage(){throw Error('clone')} terminate(){}}]) {
    app.close();app=make();globalThis.Worker=failure;
    const n=reads;
    assert.deepEqual(await run(...args),ref);
    assert.equal(reads,n+3);
  }
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>workers.forEach(w=>w.terminate()));
"""
