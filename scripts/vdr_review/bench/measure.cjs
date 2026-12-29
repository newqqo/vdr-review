// SPDX-License-Identifier: MIT
// Execute the actual inline modules in one trusted locally built page, including
// the Blob workers. Node measures JS/Wasm and work counts, not browser layout.
'use strict';
const fs=require('node:fs'),vm=require('node:vm');
const assert=require('node:assert/strict');
const {Worker:Thread}=require('node:worker_threads');
const {createHash}=require('node:crypto');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const stamp=obj=>digest(JSON.stringify(obj));
const times={}, outputs={}, counts={}, now=()=>performance.now();
const html=fs.readFileSync(process.argv[2],'utf8');
const app=require('./page.cjs')(html).program;
function section(first,end){
  const i=app.indexOf(first),j=app.indexOf(end,i+first.length);
  if(i===-1||j===-1)throw Error('missing '+first+' ... '+end);
  return app.slice(i,j);
}
const hooks={};
globalThis.window=globalThis.self=globalThis;
globalThis.addEventListener=(name,fn)=>(hooks[name]??=[]).push(fn);
const net=()=>{throw Error('unexpected network')};
globalThis.fetch=globalThis.WebSocket=net;
const workerSources=new Map();
const originalRevoke=URL.revokeObjectURL;
URL.revokeObjectURL=url=>{workerSources.delete(url);originalRevoke(url)};
const originalCreate=URL.createObjectURL;
URL.createObjectURL=b=>{
  const url=originalCreate(b);
  if(b.type==='text/javascript')workerSources.set(url,b.text());
  return url;
};
let workers=0, preparing;
// Signal when the worker finishes loading its script. This models the time
// available while the user chooses a window, independently of job startup.
async function prepare(fn) {
  preparing=[];
  try {fn();await Promise.all(preparing)}
  finally {preparing=null}
}
globalThis.Worker=class {
  constructor(url) {
    ++workers;
    let ready,failed;
    if(preparing)preparing.push(new Promise((ok,fail)=>{ready=ok;failed=fail}));
    this.ready=workerSources.get(url).then(source=>{
      const prelude="const {parentPort}=require('node:worker_threads');globalThis.self=globalThis;globalThis.WorkerGlobalScope=Object;globalThis.postMessage=(data,list)=>parentPort.postMessage(data,list);parentPort.on('message',data=>self.onmessage({data}));\n";
      const marker=ready?"\nparentPort.postMessage('benchmark-ready');":"";
      const worker=this.thread=new Thread(prelude+"(function (module) {\n"+source+"\n}).call(self,undefined);"+marker,{eval:true});
      worker.on('message',data=>data==='benchmark-ready'?ready():this.onmessage?.({data}));
      worker.on('error',e=>{failed?.(e);this.onerror?.(e)});
      if(this.closed)worker.terminate();
      return worker;
    });
  }
  postMessage(job,list){this.ready.then(t=>{if(!this.closed)t.postMessage(job,list)})}
  terminate(){this.closed=true;this.thread?.terminate()}
};
const modules=section('const BUILD_INFO=','// VDR 核聽工具主程式');
// A build identifies its source and commit in evidence files. For byte
// comparisons supply identical synthetic provenance to both test runs.
const build={version:'1.14.0',commit:'0000000',source_digest:'000000000000',built_at:'2000-01-01T00:00:00Z'};
vm.runInThisContext(modules.replace(/^const BUILD_INFO=.*?;\n/,'const BUILD_INFO='+JSON.stringify(build)+';\n'),{filename:'page.js'});
assert.deepEqual(vm.runInThisContext('BUILD_INFO'),build);
const recordingIdentity=(cls,onProgress)=>VDRLocal.recordingIdentity(cls,VDRProject.sha256,onProgress);
function clients(){
  if(typeof VDRJobs!=='undefined'){
    const uiError=(key,params)=>Object.assign(new Error(key),params), options={target:window,limit:VDRJobs.capacity(),uiError};
    const {warmAudio,decodeChannel}=VDRJobs.audio({...options,source:WORKER_SRC});
    const displays=VDRJobs.displays({...options,source:HLV_WORKER_SRC});
    const warmCodec=codec=>warmAudio({a:[{codec}]});
    return {decodeChannel,createCache:units=>VDRRadarView.createCache(units,{...displays,sha256:VDRProject.sha256}).blob,
      warmCodec,warmG726:()=>warmCodec('g726')};
  }
  // Older builds under comparison had these clients in app.js.
  const audioSupport=section('const WORKER_URL =',"\n$('loadbtn').onclick");
  return Function(
    "const uiError=(key,params)=>Object.assign(new Error(key),params);\n"+audioSupport+
    "\nconst warmCodec=typeof warmAudio==='function'?codec=>warmAudio({a:[{codec}]}):null;\n"+
    "return {decodeChannel,hlvDecode,warmCodec,hlvLane:typeof hlvLane==='function'?hlvLane:null,"+
    "warmG726:typeof prepareG726==='function'?prepareG726:()=>warmCodec?.('g726')};")();
}
const {decodeChannel,warmG726,warmCodec,...displays}=clients();
const epoch=Date.UTC(2000,0,1);
let random=123;
function rand(){return ((random=Math.imul(random,1664525)+1013904223)|0)>>>24}
const series=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
function bench(name,count,fn){
  const samples=[];let out;
  for(let i=0;i<=count;i++){
    const t=now();out=fn();if(i)samples.push(now()-t);
  }
  times[name]=samples.sort((a,b)=>a-b)[count>>1];return out;
}
async function measure(name,fn){
  const start=now();const result=await fn();times[name]=now()-start;return result;
}
function record(channel,i){
  const rate=channel.startsWith('A')?14000:8000;
  const bytes=Buffer.alloc(34+rate*60*3/8);
  bytes.write('VoyageDtRec ','ascii');bytes.writeUInt32BE(bytes.length-32,26);
  bytes.write('\r\n',30);bytes.write('\r\n',bytes.length-2);
  for(let k=32;k<bytes.length-2;k++)bytes[k]=k%13000<4000?0:rand();
  const start=epoch+i*60000,stamp=new Date(start).toISOString().replace(/\D/g,'').slice(0,12);
  const file=new Blob([bytes]);
  return {path:'s/Audio/'+stamp+'/'+channel+stamp.slice(-2)+'0000.dat',size:file.size,modified:0,file};
}
async function waves(minutes,prepared=false){
  const list=['A1','A2','C1','C2'].flatMap(ch=>series(minutes,i=>record(ch,i)));
  const cls=await measure('index',()=>VDR.indexEntries(list,()=>{},{hash:VDRProject.sha256}));
  assert.equal(Object.values(cls.audio).flat().length,minutes*4);
  if(prepared)await measure('g726Prepare',()=>prepare(()=>warmG726?.()));
  outputs.identity=await measure('identify',()=>recordingIdentity(cls,()=>{}));
  const W0=epoch,W1=W0+minutes*60000, VHF={};
  let updates=0;
  const store=VDRStream.createStore({audio:cls.audio,W0,W1,decodeG726:decodeChannel,onUpdate:(ch,c,range)=>{
    updates++;
    VHF[ch]=range&&DSP.updateSegments?DSP.updateSegments(c.env,c.envKnown,VHF[ch]||[],range):
      DSP.segments(c.env,64,1.5,0.5,c.envKnown,VHF[ch],range);
  }});
  const first=await measure('first',()=>store.readRange('A1',0,60));
  outputs.first=digest(first.pcm);
  if(prepared){store.destroy();return}
  const seeks=[.83,.56,.24,.68,.95,.31,.48,.13,.78,.39].map(x=>Math.floor(minutes*60*x));
  outputs.seeks=await measure('seeks',async()=>{
    const result=[];
    for(const t of seeks){const r=await store.readRange('C2',t,t+1);result.push(digest(r.pcm))}
    return stamp(result);
  });
  const summary=await measure('wave',()=>store.ensureEnvelopes(null,0,minutes*60));
  for(const c of Object.values(store.channels))assert.equal(c.decoder.length,minutes);
  counts.workers=workers;counts.updates=updates;
  outputs.wave=stamp([summary,Object.entries(store.channels).map(([ch,c])=>[ch,digest(c.env),digest(c.envKnown),c.decoder,c.sources,c.qa,VHF[ch]]),store.stats()]);
  await measure('revisit',async()=>{for(let i=0;i<100;i++)await store.ensureEnvelopes(null,0,minutes*60)});
  store.destroy();
}
function media(){
  const data=Uint8Array.from({length:315000},rand);
  const code=vm.runInThisContext('WORKER_SRC');
  const g=Function('module','self',code+'\nreturn globalThis.G726;')(undefined,{});
  const pcm=bench('g726',7,()=>g.decode(data));outputs.g726=digest(pcm);
  outputs.env=digest(bench('envelope',7,()=>DSP.envelope(pcm,14000)));
  const enhanced=bench('enhance',5,()=>VDRMedia.clipPCM(pcm,14000,0,60,true));
  outputs.enhance=[digest(enhanced.pcm),enhanced.processing];
  const bytes=new Uint8Array(pcm.buffer);
  outputs.crc=bench('crc',9,()=>VDRProject.crc32(bytes));
  outputs.sha=bench('sha',9,()=>new VDRProject.Sha256().update(bytes).hex());
  assert.equal(outputs.sha,outputs.g726);
  const builder=bench('wav',7,()=>{const b=VDRProject.createWavBuilder();b.append(bytes);return b.finish()});
  assert.equal(builder.hash,outputs.sha);
}
function quietIntervals(){
  // A minute of short bursts with digital silence, including transitions
  // back into the signal. Compare continuous input at every rate too.
  for(const rate of [8000,12000,16000,22050,48000]){
    const pcm=new Int16Array(60*rate);
    for(let i=0;i<pcm.length;i++)pcm[i]=rand()*257;
    outputs['continuous'+rate]=digest(bench('continuous'+rate,5,()=>DSP.envelope(pcm,rate)));
    for(let i=rate;i<pcm.length;i+=4*rate)pcm.fill(0,i,i+3*rate);
    outputs['bursts'+rate]=digest(bench('bursts'+rate,5,()=>DSP.envelope(pcm,rate)));
  }
}
async function screenIndex(n){
  const frames=series(2*n,i=>({picture:i%80,member:i%2?'A':'B',source:'s'+i}));
  const processFrames=Function("sc","const S={screens:sc};"+
    section("const screenFrame", "const jrcSubject =")+
    section("const screenUnits = sc", "const usedMember =")+
    "return screenUnits.map(([key,group])=>[key,group[0]||group.first,group.length??group.count,screenFrame(key)]);");
  outputs.screenIndex=stamp(await measure('screenIndex',()=>processFrames({frames})));
}
async function ranges(hours){
  const rate=8000,duration=hours*3600;
  const pcm=Int16Array.from({length:rate*15},()=>rand()*256+rand());
  const file=new Blob([pcm]),sha256=digest(pcm);
  const audio={A1:series(duration/15,j=>({file,sha256,path:'audio0.'+j,start:epoch+j*15000,duration:15,codec:'pcm',rate,member:'audio0',blockId:j}))};
  const s=await measure('store',()=>VDRStream.createStore({audio,W0:epoch,W1:epoch+duration*1000}));
  await s.readRange('A1',duration-120,duration);
  let a=0;
  await measure('cached1000',async()=>{
    for(let i=0;i<1000;i++){
      const start=duration-119+.1*i;
      const r=await s.readRange('A1',start,start+1);
      a+=r.pcm[0]+r.pcm.at(-1);
    }
  });
  await measure('known1000',async()=>{
    for(let i=0;i<1000;i++)await s.ensureEnvelopes('A1',duration-100+i%25,duration-40+i%25);
  });
  outputs.ranges=stamp([a,s.stats(),s.exportCoverage('A1'),s.channels.A1.qa]);
  const {env,envKnown:known}=s.channels.A1;
  let seg=DSP.segments(env,64,1.5,.5,known);
  const changes=series(240,i=>[i*300,(i+1)*300]);
  await measure('activity',()=>{
    for(const [lo,hi] of changes){
      known.fill(1,lo,hi);
      for(let i=lo;i<hi;i++)env[i]=i%160<60?rand():0;
      seg=DSP.updateSegments?DSP.updateSegments(env,known,seg,[lo,hi]):DSP.segments(env,64,1.5,.5,known,seg,[lo,hi]);
    }
  });
  assert.deepEqual(seg,DSP.segments(env,64,1.5,.5,known));
  outputs.activity=stamp(seg);
  s.destroy();
}
async function memory(hours){
  // Isolate the store's live backing buffers. Six channels share a
  // synthetic 15-second input, with no decoded PCM in the cache yet.
  const audio={},file=new Blob([new Uint8Array(240000)]);
  const sha256=digest(new Uint8Array(file.size));
  for(let ch=1;ch<=6;ch++){
    audio['A'+ch]=series(hours*240,k=>({path:'A'+ch+'/'+k,codec:'pcm',duration:15,rate:8000,file,
      size:file.size,member:'input',blockId:k,start:epoch+k*15000,sha256}));
  }
  global.gc();
  const before=process.memoryUsage().arrayBuffers;
  const store=await measure('sixChannels',()=>VDRStream.createStore({W0:epoch,W1:epoch+hours*3600000,audio}));
  global.gc();
  counts.arrayBufferBytes=process.memoryUsage().arrayBuffers-before;
  outputs.memory=stamp([store.stats(),Object.values(store.channels).map(c=>
    [c.sources,c.qa,digest(c.env),digest(c.envKnown)])]);
  store.destroy();
}
async function longWave(){
  // Isolate waveform DSP after a native decoder returns. No Ogg here.
  const rate=22050,pcm=new Int16Array(rate*300);
  for(let i=0;i<pcm.length;i++)pcm[i]=rand()*257;
  // Separate first use (including platform task-queue initialization)
  // from further calculations on the same page.
  for(const key of ['longWave','longWaveAgain']){
    const gaps=[];
    let last=now();
    const pulse=()=>{const t=now();gaps.push(t-last);last=t};
    const timer=setInterval(pulse,5);
    try{
      const env=await measure(key,()=>DSP.envelopeAsync
        ? DSP.envelopeAsync(pcm,rate,VDRProject.yieldTask) : DSP.envelope(pcm,rate));
      pulse();
      outputs[key]=digest(env);
      times[key+'TickMax']=Math.max(...gaps);
    }finally{clearInterval(timer)}
  }
  assert.equal(outputs.longWave,outputs.longWaveAgain);
}
async function blobHash(blob){
  const h=createHash('sha256');
  for await(const b of blob.stream())h.update(b);
  return h.digest('hex');
}
function makeExport(minutes){
  const W0=epoch,W1=epoch+60000*minutes,rate=16000,channel='A1';
  const source=series(17,j=>{
    const samples=Int16Array.from({length:rate*15},(_,k)=>((k*13+j*1117+(k>>6))&65535)-32768);
    return {file:new Blob([samples]),sha256:digest(samples)};
  });
  const files=series(minutes*4,j=>({
    ...source[j%source.length],path:'audio0.'+j,start:W0+j*15000-(j===4?100:0),
    duration:15,codec:'pcm',rate,member:'audio0',blockId:j
  }));
  const S={identity:'a'.repeat(64),cls:{audio:{A1:files}},streams:{scope:[W0,W1],nmea:[]},
    logSources:[],csvSources:[],skippedChannels:[],cover:[W0,W1],unreadWithin:()=>[]};
  const CHS={A1:{rate,codec:'pcm',decoder:[],sources:[],qa:{gaps:[],overlaps:[],bad:[]}}};
  const args={S,CHS,W0,W1,decodeChannel,progress:[],controls:{}};
  const create=Function('args',[
    "const {S,CHS,W0,W1,decodeChannel,progress,controls}=args;",
    "const TZ=28800,fmtDT=ms=>VDRViewUtil.dateTime(ms,TZ),NAME='SYNTHETIC',OFS=1.75,OFS_BASIS='test';",
    "const osel={value:''},au={pause(){}},decoderLimit=4,$=id=>controls[id]??={value:'vdr-first'},radarUnits=[];",
    "const versionInfo=()=>null,reviewStart=()=>W0,reviewEnd=()=>W1,usedSource=()=>null;",
    "const text=(id,key,params)=>progress.push([id,key,params]),clearArchive=()=>{},saveExtra=()=>{};",
    "const uiError=(key,params)=>Object.assign(Error(key),{uiKey:key,params}),tz=()=>TZ,ofs=()=>OFS,ofsBasis=()=>OFS_BASIS;",
    "const tr=(k,p)=>VDRI18n.t('appui.'+k,p);",
    "let history=[];const exportHistory=()=>history,setExportHistory=list=>{history=list},subtitles=()=>'';",
    section('function screenSelection(', 'async function bundleEntries('),
    "return audioEntries;"
  ].join('\n'));
  const audio=create(args);
  return {files,args,run:(delivery,enhanced=false)=>audio([channel],W0,W1,enhanced,delivery)};
}
async function archive(minutes){
  const job=makeExport(minutes),intervals=[];
  let last=now(),zip,items;
  const timer=setInterval(()=>{const t=now();intervals.push(t-last);last=t},5);
  try{
    await measure('export',()=>job.run(async(entries,check)=>{
      items=await VDRProject.withChecksums(entries,check);
      zip=await VDRProject.zipEntries(items);
      await check();
    }));
  }finally{clearInterval(timer)}
  intervals.push(now()-last);
  const ordered=intervals.sort((a,b)=>a-b);
  times.exportTick95=ordered[Math.floor(ordered.length*.95)];
  times.exportTickMax=ordered.at(-1);
  counts.archiveBytes=zip.size;
  const files=await Promise.all(items.map(async entry=>[entry.name,entry.data instanceof Blob?await blobHash(entry.data):digest(entry.data)]));
  assert.equal(files[0][1],JSON.parse(items[1].data).audio_sha256);
  assert.equal(files[0][1],JSON.parse(items[2].data).output_wav_sha256);
  outputs.export={members:files.map(a=>a[1]),zip:await blobHash(zip),progress:stamp(job.args.progress)};
}
async function main(){
  for(const opt of process.argv.slice(3)){
    const [task,count]=opt.split(/=(.*)/s);
    if(task==='media')media();
    else if(task==='prepared'){
      await waves(1,true);
      await require('./codecs.cjs')(count,{times,outputs,counts,digest,stamp,epoch,now,workers:()=>workers,prepare,warmCodec,decodeChannel});
    }
    else if(task==='coverage')await require('./coverage.cjs')(+count||60,{measure,series,stamp,outputs,counts,digest,epoch});
    else if(task==='audio')await require('./audio.cjs')({digest,outputs,times});
    else if(task==='index')await require('./index.cjs')(+count||12,{measure,times,stamp,outputs,counts,epoch,recordingIdentity,section});
    else if(task==='overview')await require('./overview.cjs')(+count||5000,{section,series,epoch,stamp,outputs,counts,measure});
    else if(task==='formats')await require('./formats.cjs')(count||__dirname,{measure,bench,stamp,counts,outputs,times,epoch,recordingIdentity});
    else if(task==='vee')await require('./vee.cjs')(count,{measure,stamp,counts,outputs,times,now,recordingIdentity});
    else if(task==='screenIndex')await screenIndex(+count||10000);
    else if(task==='largeScreens')await require('./screens.cjs').large({...displays,section,times,counts,outputs,digest,stamp,epoch});
    else if(task==='scrub')await require('./screens.cjs').scrub({...displays,section,times,counts,outputs,digest,stamp,epoch});
    else if(task==='track')await require('./track.cjs')(+count||24,{times,counts,outputs,epoch,measure,digest,stamp,section,series});
    else if(task==='longWave')await longWave();
    else if(task==='quiet')quietIntervals();
    else if(task==='mixed')await require('./codecs.cjs').mixed(count,{measure,outputs,counts,digest,stamp,epoch,workers:()=>workers,decodeChannel});
    else if(task==='codecs')await require('./codecs.cjs')(count||__dirname,{times,outputs,counts,digest,stamp,epoch,now,workers:()=>workers,decodeChannel});
    else if(task==='screens')await require('./screens.cjs')(+count||80,{...displays,measure,counts,outputs,section,digest,stamp,epoch,source:vm.runInThisContext('HLV_WORKER_SRC'),fixture:Buffer.from(fs.readFileSync('tests/fixtures/h264_basic.h264.b64','utf8'),'base64')});
    else if(task==='nav')await require('./navigation.cjs')(+count||6,{measure,now,epoch,outputs,times,counts,series,digest,stamp,section});
    else if(task==='stamped')await require('./stamped.cjs')(+count||6,{measure,series,stamp,outputs,counts});
    else if(task==='csv')await require('./navigation.cjs').csv(+count||100000,{epoch,measure,series,stamp,outputs,counts});
    else if(task==='overlays')await require('./overlays.cjs')(+count||60,{epoch,measure,series,section,stamp,outputs,counts});
    else if(task==='editor')await require('./editor.cjs')(+count||5000,{times,outputs,counts,stamp,digest,now,epoch,measure,bench,makeExport,blobHash});
    else if(task==='partial')await require('./editor.cjs')(+count||10000,{times,outputs,counts,stamp,digest,epoch,measure,partial:true});
    else if(task==='sequence')await require('./sequence.cjs')(+count||12,{epoch,section,series,outputs,counts,times,now,digest,stamp});
    else if(task==='typing')await require('./editor.cjs')(+count||2500,{times,outputs,counts,stamp,digest,epoch,measure,now,imported:true});
    else if(task==='merge')await require('./merge.cjs')(+count||2000,{epoch,series,measure,outputs,counts,stamp,digest,blobHash});
    else if(task==='gaps')await require('./editor.cjs')(80,{times,outputs,counts,stamp,digest,epoch,measure,wide:true});
    else if(task==='painting')await require('./painting.cjs')({epoch,measure,outputs,counts,stamp});
    else if(task==='instruments')await require('./instruments.cjs')(+count||2500,{epoch,section,series,measure,times,outputs,counts,stamp,blobHash});
    else if(task==='errors')await require('./errors.cjs')({epoch,measure,record,outputs,counts,stamp,digest});
    else if(task==='workbench')await require('./workbench.cjs')({app,html,epoch,series,digest,stamp,now,measure,record,outputs,counts});
    else if(task==='alignment')await require('./alignment.cjs')(+count||60,{epoch,series,stamp,measure,counts,outputs});
    else if(task==='folders')await require('./folders.cjs')(count,{epoch,stamp,measure,counts,outputs});
    else if(task==='paths')await require('./paths.cjs')(+count||60,{epoch,measure,digest,counts,outputs});
    else if(task==='export')await archive(+count||120);
    else if(task==='ranges')await ranges(+count||60);
    else if(task==='memory')await memory(+count||60);
    else if(task==='session')await require('./session.cjs')(+count||90,{counts,times,outputs,record,stamp,measure,decodeChannel,digest,epoch,now,workers:()=>workers});
    else if(task==='waves')await waves(+count||60);
    else throw Error('unknown benchmark '+opt);
  }
  await new Promise(resolve=>process.stdout.write(JSON.stringify({times,counts,outputs})+'\n',resolve));
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
