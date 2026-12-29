// SPDX-License-Identifier: MIT
'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
module.exports=async function(folder,{times,outputs,counts,digest,stamp,epoch,now,workers,prepare,warmCodec,decodeChannel}){
  // Start the ITU worker between the two NVR-9000 codecs. Either NVR-9000
  // decoder can otherwise inherit the other's prepared worker.
  for(const [codec,samples,frames,frameSize,loops] of [
    ['mp2',4167*1152,4167,288,4],['g7221',960000,3000,86,10],['speex',4800000,15000,52,4],['mp3',414*576,414,108,20]]){
    const rate=16000,duration=samples/rate;
    const data=fs.readFileSync(path.join(folder,'tone.'+codec));
    let bytes=data;
    if(codec==='mp3'){
      const n=frames/9,size=21+frameSize*9;
      bytes=Buffer.alloc(20+n*size);
      bytes.writeUInt32LE(0x4afc014f); bytes.writeUInt32LE(n*size,12); bytes.writeUInt32LE(5,16);
      for(let i=0;i<n;i++){
        const o=20+i*size; bytes.writeUInt16LE(i*3,o+4);bytes.writeUInt16LE(21,o+6);
        bytes.writeUInt32LE(size-21,o+8); bytes[o+12]=1;
        data.copy(bytes,o+21,i*(size-21),(i+1)*(size-21));
      }
    }
    const meta={path:codec,size:bytes.length,codec,rate,frames,frameSize,lastFrame:(frames-1)*frameSize,
      channelId:0,stamp:epoch,nameT:epoch,duration,sha256:digest(bytes),file:new Blob([bytes])};
    const files=Array.from({length:loops},(_,i)=>({...meta,path:codec+i,start:epoch+duration*i*1000}));
    if(codec!=='g7221')files.forEach((f,i)=>{if(i)f.prev=files[i-1]});
    const store=VDRStream.createStore({decodeAudio:decodeChannel,audio:{a:files},W0:epoch,W1:epoch+duration*loops*1000});
    const pulses=[],begin=workers();
    if(prepare){
      const before=now();
      await prepare(()=>warmCodec?warmCodec(codec):VDRStream.prepareDecoder?.(codec));
      times[codec+'Prepare']=now()-before;
    }
    let last=now();
    const pulse=()=>{const t=now();pulses.push(t-last);last=t};
    const timer=setInterval(pulse,5);
    const result=[];
    try{
      const start=now();
      for(let i=0;i<loops;i++){
        const r=await store.readRange('a',i*duration+1,i*duration+11);
        pulse();result.push(digest(r.pcm));
        if(!i)times[codec+'First']=now()-start;
      }
      times[codec+'More']=now()-start-times[codec+'First'];
      times[codec+'TickMax']=Math.max(...pulses);
    }finally{clearInterval(timer)}
    const c=store.channels.a;
    counts[codec+'Workers']=workers()-begin;
    assert.equal(c.decoder.length,loops,JSON.stringify(c.qa));
    outputs[codec]=stamp({result,env:digest(c.env),known:digest(c.envKnown),stats:store.stats(),sources:c.sources,decoder:c.decoder,qa:c.qa});
    store.destroy();
  }
};

module.exports.mixed=async function(folder,{measure,counts,digest,epoch,stamp,outputs,workers,decodeChannel}){
  const audio={};
  for(const [ch,codec,frames,size,samples] of [['A1','mp2',833,288,833*1152],['A2','speex',3000,52,960000]]){
    const data=fs.readFileSync(path.join(folder,'tone.'+codec)).subarray(0,frames*size);
    const base={codec,frames,frameSize:size,lastFrame:size*(frames-1),samples,rate:16000,duration:samples/16000,
      file:new Blob([data]),size:data.length,sha256:digest(data)};
    const files=audio[ch]=Array.from({length:8},(_,i)=>({...base,nameT:epoch+i*60000,start:epoch+i*60000,path:ch+'/'+i}));
    for(let i=1;i<files.length;i++)files[i].prev=files[i-1];
  }
  const store=VDRStream.createStore({decodeAudio:decodeChannel,audio,W0:epoch,W1:epoch+8*60000});
  const summary=await measure('mixedWave',()=>store.ensureEnvelopes(null,0,480));
  assert.equal(summary.decodedRecords,16);
  counts.workers=workers();
  outputs.mixed=stamp([summary,...Object.values(store.channels).map(c=>
    [digest(c.env),digest(c.envKnown),c.sources,c.decoder,c.qa]),store.stats()]);
  store.destroy();
};
