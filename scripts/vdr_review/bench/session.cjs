// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');

// A reviewer needs audio while a large window is still being analyzed.
// Dispatch a playback read immediately after a worker has begun a known
// record. No timeouts to decide when to seek, so both pages see exactly
// the same interleaving, even on a busy machine.
module.exports=async function session(minutes,ctx){
  const {counts,times,outputs,record,stamp,measure,decodeChannel,digest,workers,epoch,now}=ctx;
  assert.ok(minutes>=1&&minutes<=120);
  const names=['A1','A2','A3','A4','C1','C2'],hours=60,duration=hours*3600;
  const paths=[],hashes=new Map();
  for(const ch of names){
    // A pre-indexed recording. Reuse eight synthetic minutes of encoded
    // material per channel to keep the 21,600-record input small. Every
    // actual read must still verify the digest and decode the entire minute.
    const group=[];
    for(let j=0;j<8;j++){
      const f=record(ch,j);
      group.push(f);
      hashes.set(f.file,digest(new Uint8Array(await f.file.arrayBuffer())));
    }
    for(let m=0;m<hours*60;m++){
      const d=new Date(epoch+m*60000).toISOString().replace(/\D/g,'').slice(0,12);
      paths.push({...group[m%group.length],path:'s/Audio/'+d+'/'+ch+d.slice(-2)+'0000.dat'});
    }
  }
  const {audio}=await VDR.indexEntries(paths);
  counts.records=paths.length;
  assert.deepEqual(Object.keys(audio).sort(),names);
  for(const group of Object.values(audio)){
    assert.equal(group.length,hours*60);
    for(const f of group)f.sha256=hashes.get(f.file);
  }
  const activity={},updates=[],pending=[],waits=[];
  let triggered=0;
  const store=VDRStream.createStore({W0:epoch,W1:epoch+duration*1000,audio,
    onUpdate(ch,c,range){
      updates.push([ch,c.qa.pending_records]);
      activity[ch]=range&&DSP.updateSegments?DSP.updateSegments(c.env,c.envKnown,activity[ch]||[],range):
        DSP.segments(c.env,64,1.5,.5,c.envKnown,activity[ch],range);
    },
    decodeG726(ch,job,progress){
      const work=decodeChannel(ch,job,progress);
      if(ch==='A4'&&triggered++%10===0){
        const t=(1+pending.length*4)*3600+13.875,request=now();
        pending.push(store.readRange('C1',t,t+2).then(r=>{
          waits.push(now()-request);
          return [r.start,r.end,digest(r.pcm),r.qa,r.decoder];
        }));
      }
      return work;
    }
  });
  let tick=now(),max=0;
  function pulse(){const at=now();max=Math.max(max,at-tick);tick=at}
  const timer=setInterval(pulse,5);
  let summary,reads;
  try{
    await measure('sessionWave',async()=>{
      summary=await store.ensureEnvelopes(null,duration-minutes*60,duration);
      reads=await Promise.all(pending);
    });
    pulse();
  }finally{clearInterval(timer)}
  assert.equal(summary.decodedRecords,names.length*minutes);
  assert.equal(summary.rejectedRecords,0);
  assert.equal(reads.length,Math.ceil(minutes/10));
  assert.equal(updates.length,summary.decodedRecords+reads.length);
  const stats=store.stats();
  assert.equal(stats.peakActiveDecoders,1);
  assert.equal(stats.decodedRecords,updates.length);
  assert.ok(stats.peakCacheBytes<=stats.maxCacheBytes);
  waits.sort((a,b)=>a-b);
  times.sessionSeek=(waits[(waits.length-1)>>1]+waits[waits.length>>1])/2;
  times.sessionSeekMax=waits.at(-1);
  times.sessionTickMax=max;
  counts.workers=workers();
  counts.requests=reads.length;
  counts.decoded=stats.decodedRecords;
  const channels=names.map(ch=>{
    const c=store.channels[ch];
    assert.deepEqual(activity[ch],DSP.segments(c.env,64,1.5,.5,c.envKnown));
    return [digest(c.env),digest(c.envKnown),activity[ch],c.decoder,c.sources,c.qa,store.exportCoverage(ch)];
  });
  outputs.session=stamp([channels,summary,reads,updates,stats]);
  store.destroy();
};
