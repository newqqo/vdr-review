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
  // `frame`, what a picture says about itself, is for loading: left out here.
  function receipt(cls){
    const row=({file,prev,frame,...rest})=>[rest,file.size,prev?.path];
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
  // The fixture includes both the original two PNG inputs and two tagged inputs.
  assert.equal(cls.screens.length,3840);
  for(const unit of ['S1','S2','S3','S4'])
    assert.equal(cls.screens.filter(s=>s.unit===unit).length,960);
  assert.equal(cls.screenTexts.length,288);
  assert.equal(cls.vee.bad_sections,96);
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
  // Keep this untimed so the read counts above still cover the same file.
  if(globalThis.VDRVeeDirectory)counts.veeLongTermPeriods=await checkLongTerm(folder,recordingIdentity);
};

async function checkLongTerm(folder,recordingIdentity) {
  const name='longterm.vee',file=await fs.openAsBlob(path.join(folder,name));
  const hash=VDRProject.sha256;
  const cls=await VDR.indexEntries([{path:name,file,size:file.size}],null,{hash});
  const s=cls.vee.structure;
  assert.equal(s.directories,11);
  assert.deepEqual([s.crc_checked,s.crc_failed,s.invalid_directories],[88,0,0]);
  assert.deepEqual([s.serial_records,s.serial_inversions,s.network_sentences,s.diagnostics],[22,11,22,6]);
  assert.deepEqual([s.trailer.index_entries,s.trailer.crc_checked,s.trailer.crc_failed,
    s.trailer.disagreements,s.trailer.errors],[11,15,0,0,0]);
  assert.equal(cls.vee.unread.unrecognized,0);
  const settings=await VDRVee.readInventory(cls.veeSettings,hash);
  assert.deepEqual([settings.errors,settings.nmea.length,settings.explorer.checksums.unassigned],[0,3,1]);
  const logs=await Promise.all(cls.logs.map(f=>VDRVee.readLog(f,hash)));
  const rows=logs.flatMap(l=>l.r);
  assert.equal(rows.length,88);
  assert.equal(VDR.conningSeries(rows).values.wind.length,22);
  assert.equal(VDR.streamSummary(rows).find(p=>p.port==='d201').count,22);
  assert.equal(cls.veeDiagnostics.length,6);
  for(const f of cls.veeDiagnostics){
    const messages=VDRVee.parseDiagnostics(await VDRVee.verifiedBytes(f,hash),f.start,f.path);
    assert.equal(messages.length,1);
  }
  assert.equal(cls.screens.length,11);
  assert.equal(cls.screenTexts.length,11);
  const frame=cls.screens[0],text=cls.screenTexts[0];
  const image=VDRVee.parseScreen(await VDRVee.verifiedBytes(frame,hash),frame.path,frame.start);
  const charts=VDRVee.parseText(await VDRVee.verifiedBytes(text,hash),text.path,text.start);
  assert.equal(VDRVee.chartsAt([charts])(image.source,image.recv).length,1);
  assert.equal((await VDRVee.screenImage({...frame,...image},hash)).size,image.image.length);
  // Existing projects keep the same identity when the reader recognizes
  // the additional network log. A changed serial section must still differ.
  const serial=cls.logs.filter(l=>!l.member);
  const id=await recordingIdentity(cls);
  assert.equal(await recordingIdentity({...cls,logs:serial}),id);
  assert.notEqual(await recordingIdentity({...cls,logs:[{...serial[0],sha256:'0'.repeat(64)},...serial.slice(1)]}),id);
  return s.directories;
}
