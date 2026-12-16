// SPDX-License-Identifier: MIT
'use strict';
module.exports=async function audio({digest,outputs,times}){
  const old=globalThis.OfflineAudioContext;
  const x=new Float32Array(300*22050);
  let seed=421;
  for(let i=0;i<x.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)|0;
    x[i]=seed/1900000000;
  }
  x.set([NaN,Infinity,-Infinity,-.5,-1,1,0,-0]);
  const buf=new ArrayBuffer(50);
  globalThis.OfflineAudioContext=class{
    constructor(ch,length,rate){this.rate=rate}
    async decodeAudioData(){
      return {numberOfChannels:1,sampleRate:this.rate,length:x.length,getChannelData:()=>x};
    }
  };
  try {
    const timesMs=[];
    let pcm;
    for(let i=0;i<6;i++){
      const start=performance.now();
      pcm=await VDRHldb.decodeOgg(buf,22050,'synthetic');
      if(i)timesMs.push(performance.now()-start);
    }
    times.pcm=timesMs.sort((a,b)=>a-b)[2];
    outputs.pcm=digest(pcm);
    for(const off of [-137,8]){
      const result=await VDRMedia.decodeAAC([{payload:buf,off,samples:x.length,name:'s'}],16000,x.length-5,()=>{},false);
      outputs['aacPcm'+off]=digest(new Uint8Array(result.pcm));
    }
  }finally{globalThis.OfflineAudioContext=old}
};
