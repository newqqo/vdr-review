// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');
// A browser decoder may return one fewer priming frame. Exercise coverage
// updates independently of codec throughput, using a fixed decoder response.
module.exports=async function coverage(hours,{measure,series,stamp,outputs,counts,digest,epoch}){
  const frames=236, rate=16000, seconds=(frames-1)*1024/rate, duration=frames*1024/rate;
  const template=Buffer.alloc(80+frames*8);
  template.write('VoyageDtRec ');template.set([255,255,1,0],44);
  template.writeUInt32BE(template.length-80,48);
  for(let i=0;i<frames;i++)template.set([255,241,96,64,1,31,252,0],72+i*8);
  template.set([0,0,13,10,0,0,13,10],template.length-8);
  const records=series(Math.floor(hours*3600/seconds),i=>{
    const start=epoch+i*15040, time=new Date(start).toISOString().replace(/\D/g,'').slice(0,16);
    const b=Buffer.alloc(template.length);
    template.copy(b);b.write(time,12);b.write(time+'A1',52);
    return {start,duration,rate,codec:'aac',size:b.length,sha256:digest(b),path:'r/'+i,file:{arrayBuffer:async()=>b.buffer.slice(0)}};
  });
  const snapshots=[],W0=epoch,W1=W0+hours*3600000;
  const store=VDRStream.createStore({audio:{A1:records},W0,W1,collectEnvelopes:false,
    onUpdate:(ch,c)=>snapshots.push([c.qa.gaps,c.qa.overlaps,c.qa.internal_gaps,c.qa.pending_records,c.qa.start_gap_s,c.qa.end_gap_s])});
  const prior=VDRMedia.decodeAAC, buffer=new Int16Array(1024*frames);
  VDRMedia.decodeAAC=async parts=>({pcm:buffer,decoded:[{samples:parts[0].samples-1024}]});
  try{
    const indices=series(240,i=>Math.floor(i*records.length/240));
    await measure('aacCoverage',async()=>{
      for(let i=0;i<indices.length;i++){
        const t=indices[(83*i)%indices.length]*seconds;
        const {pcm}=await store.readRange('A1',t,t+1);
        assert.equal(pcm.length,rate);
      }
    });
    counts.coverageChanges=snapshots.length;
    assert.equal(snapshots.length,indices.length);
    outputs.aacCoverage=stamp([snapshots,store.channels.A1.qa,store.stats(),store.exportCoverage('A1')]);
  }finally{VDRMedia.decodeAAC=prior;store.destroy()}
};
