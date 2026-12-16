// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');
// Synthetic ADTS framing, as in the parser tests. Only index these records.
module.exports=async function index(hours,{measure,times,stamp,outputs,counts,epoch,recordingIdentity,section}){
  const template=Buffer.alloc(80+235*8);
  template.write('VoyageDtRec ');template.set([255,255,1,0],44);
  template.writeUInt32BE(template.length-80,48);
  for(let i=0;i<235;i++)template.set([255,241,96,64,1,31,252,0],72+i*8);
  template.set([0,0,13,10,0,0,13,10],template.length-8);
  let reads=0;
  const entries=[];
  for(let i=0;i<hours*240;i++){
    const time=epoch+i*15000,t=new Date(time).toISOString().replace(/\D/g,'').slice(0,16);
    for(let ch=1;ch<=6;ch++){
      const channel='A'+ch;
      entries.push({path:'s/Internal_Storage/audio/'+t.slice(0,12)+'/'+channel+'_'+t+'.dat',
        size:template.length,modified:time,file:{async arrayBuffer(){
          reads++;
          const b=Buffer.alloc(template.length);
          template.copy(b);b.write(t,12);b.write(t+channel,52);
          return b.buffer;
        }}});
    }
  }
  counts.aacRecords=entries.length;
  async function run(name,task){
    let before=performance.now(),max=0;
    function tick(){const t=performance.now();max=Math.max(max,t-before);before=t}
    const timer=setInterval(tick,4);
    try{return await measure(name,task)}
    finally{tick();clearInterval(timer);times[name+'TickMax']=max}
  }
  const hash=VDRProject.sha256;
  outputs.folderKey=await run('folderKey',()=>VDRLocal.folderKey(entries,'v',hash,VDR.recognizedPath));
  function progress(){
    let i=0;
    return (n,total)=>{assert.equal(n,++i);assert.equal(total,entries.length)};
  }
  const fresh=await run('aac',()=>VDR.indexEntries(entries,progress(),{hash}));
  assert.equal(reads,entries.length);
  const indexFiles=Function(section('const codecName =', 'const MAX_INDEXED_SCREENS')+'\nreturn indexFiles;')();
  const files=await run('aacSaveIndex',()=>indexFiles(fresh));
  outputs.aacIndex=stamp(files);
  const lookup=Function('cached',section('const known = cached ?', 'const dirbar =')+'\nreturn known;');
  const known=await run('aacLookup',()=>lookup({files}));
  const kept=await run('aacKept',()=>VDR.indexEntries(entries,progress(),{hash,known}));
  assert.equal(reads,entries.length);
  assert.equal(kept.reused,entries.length);
  outputs.aac=stamp(fresh);
  assert.equal(outputs.aac,stamp({...kept,reused:0}));
  outputs.aacIdentity=await run('aacIdentity',()=>recordingIdentity(kept,progress()));
  const create=VDRStream.createStoreAsync||VDRStream.createStore;
  const store=await run('aacStore',()=>create({audio:kept.audio,W0:epoch,W1:epoch+hours*3600000}));
  assert.equal(Object.keys(store.channels).length,6);
  outputs.aacStore=stamp(Object.values(store.channels).map(c=>[c.sources,c.qa]));
  store.destroy();
  // Stress the same key and recording identity with the same files
  // enumerated out of order. Both hashes must be independent of that order.
  let seed=488;
  function shuffle(a){
    for(let i=a.length-1;i>0;i--){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=seed%(i+1);
      [a[j],a[i]]=[a[i],a[j]];
    }
  }
  shuffle(entries);
  for(const channel of Object.values(kept.audio))shuffle(channel);
  outputs.shuffledKey=await run('shuffledKey',()=>VDRLocal.folderKey(entries,'v',hash,VDR.recognizedPath));
  outputs.shuffledIdentity=await run('shuffledIdentity',()=>recordingIdentity(kept,progress()));
  assert.equal(outputs.shuffledKey,outputs.folderKey);
  assert.equal(outputs.shuffledIdentity,outputs.aacIdentity);
};
