// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');

// In a continuous recording the drift stays below the split threshold.
// Also check recorder-specific split reasons and sub-second alignment.
module.exports=async function alignment(hours,{epoch,series,stamp,measure,counts,outputs}){
  const layouts=[
    ['hldb',VDRHldb,300,22050],
    ['itu',VDRItu,60,16000],
    ['vee',VDRVee,15,16000]
  ];
  for(const [name,api,step,rate] of layouts){
    const n=Math.floor(hours*3600/step),one=step*rate;
    const files=series(n,i=>{
      const t=epoch+i*step*1000;
      return {name:'f'+i,stamp:t,nameT:t,period:t,samples:one+(i%3-1)};
    });
    const run=await measure(name+'Align',()=>api.layoutChannel(files,rate));
    assert.equal(run.length,1);
    counts[name+'Records']=n;
    const ack=[run,files.map(f=>f.start)];
    for(let i=0;i<n;i++){
      const f=files[i],delta=1000*Math.floor(i/211)*7+(i%4)*100;
      f.stamp+=delta;f.nameT+=delta;
      if(i%79===78)f.broken=true;
    }
    const split=api.layoutChannel(files,rate);
    if(n>211)assert.ok(split.length>1);
    outputs[name+'Align']=stamp([ack,split,files.map(f=>f.start)]);
  }
};
