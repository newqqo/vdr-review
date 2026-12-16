// SPDX-License-Identifier: MIT
// Danelec file on disk. Count actual range reads (not just Blob handles).
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async function(folder,{measure,stamp,counts,outputs,times,now,recordingIdentity}){
  const name='four-hours.vee',blob=await fs.openAsBlob(path.join(folder,name));
  const progress=[];
  let reads=0,bytes=0;
  function wrap(file){
    return {size:file.size,slice:(a,b)=>wrap(file.slice(a,b)),async arrayBuffer(){
      reads++;bytes+=file.size;
      return file.arrayBuffer();
    }};
  }
  const entries=[{path:name,file:wrap(blob),size:blob.size}];
  const index=known=>VDR.indexEntries(entries,(...args)=>progress.push(args),{hash:VDRProject.sha256,known});
  // Boundaries and section metadata, including rejected records and every
  // section SHA. Compare predecessor paths instead of recursing down chains.
  function receipt(cls){
    const row=({file,prev,...rest})=>[rest,file.size,prev?.path];
    return stamp([cls.vee,cls.veeFiles,cls.channelInfo,cls.skipped,cls.logs.map(row),cls.screens.map(row),
      Object.entries(cls.audio).map(([ch,records])=>[ch,records.map(row)])]);
  }
  let last=now(),max=0;
  const pulse=()=>{const t=now();max=Math.max(max,t-last);last=t};
  const timer=setInterval(pulse,1);
  let cls;
  try{cls=await measure('veeFresh',()=>index());pulse()}
  finally{clearInterval(timer)}
  times.veeTickMax=max;
  assert.equal(cls.vee.periods,960);
  assert.equal(cls.vee.broken_audio_sections,96);
  assert.equal(cls.screens.length,1920);
  counts.veeReads=reads;
  counts.veeBytes=bytes;
  counts.veeSize=blob.size;
  outputs.vee=receipt(cls);
  outputs.veeIdentity=await measure('veeIdentity',()=>recordingIdentity(cls,()=>{}));
  const cache=new Map([[name,{vee:cls.veeFiles[0].info}]]);
  const cached=await measure('veeKept',()=>index(cache));
  assert.equal(cached.reused,1);
  assert.equal(reads,counts.veeReads);
  outputs.veeKept=receipt(cached);
  outputs.veeProgress=stamp(progress);
};
