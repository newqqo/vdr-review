// SPDX-License-Identifier: MIT
// HLD-B container records around synthetic 4:4:4 NAL units.
'use strict';
const assert=require('node:assert/strict');

function screenFile(nals,unit,step,{epoch,counts,outputs,digest}){
  const header=Buffer.alloc(32);
  header.write('HLDV');
  header.writeUInt32LE(197121,4);
  const time=i=>new Date(epoch+i*step).toISOString().replace(/\D/g,'').slice(0,14)+'.0';
  header.write(time(0),12);
  const chunks=[header];
  for(let j=0;j<nals.length;j++){
    const nal=nals[j];
    if((nal[0]&31)<=5&&!(nal[1]&128))throw Error('expected one slice per picture');
    if(j>2){
      const t=Buffer.alloc(20);t.write(time(j-2));chunks.push(t);
    }
    const record=Buffer.alloc(20);
    record.writeUInt32LE(nal.length+12);
    record.fill(255,4,8);record.writeUInt32LE(0x12345678,16);
    chunks.push(record,nal);
  }
  const bytes=Buffer.concat(chunks),hash=digest(bytes),blob=new Blob([bytes]);
  const path='test'+unit+'.hlv';
  outputs[path]=hash;
  const file={arrayBuffer(){counts.screenReads++;return blob.arrayBuffer()}};
  return VDRHldb.parseScreen(bytes,path,null).map(r=>({
    ...r,file,sha256:hash,path,member:'D'+unit,vendor:'hldb'
  }));
}
function cache({createCache,hlvDecode,hlvLane,section,counts},units=[]){
  counts.screenReads=0;
  if(createCache)return createCache(units);
  // The comparison build may predate the view's cache API.
  return Function('hlvDecode','hlvLane','sha256','radarUnits','const radarBlobs=new Map();\n'+
    section('// Cache blobs rather than display URLs.', 'function clearImage(')+'\nreturn radarBlob;')(hlvDecode,hlvLane,VDRProject.sha256,units);
}
module.exports=async function screens(jumps,ctx){
  const {measure,outputs,digest,stamp,source,fixture}=ctx;
  const h=Function('module',source+'\nreturn globalThis.VDRH264;')(undefined);
  const nals=h.splitAnnexB(new Uint8Array(fixture));
  const frames=screenFile(nals.concat(...Array(5).fill(nals.slice(2))),1,5000,ctx);
  assert.equal(frames.length,60);
  const get=cache(ctx),hashes=[];
  async function show(i){
    const bmp=await get(frames[i]);
    assert.equal(bmp.size,54+128*96*3);
    hashes.push(digest(new Uint8Array(await bmp.arrayBuffer())));
  }
  await measure('firstScreen',()=>show(0));
  await measure('sequentialScreens',async()=>{for(let i=1;i<60;i++)await show(i)});
  await measure('screenJumps',async()=>{for(let j=0;j<jumps;j++)await show((j*37+23)%60)});
  for(let j=0;j<jumps;j++)assert.equal(hashes[60+j],hashes[(j*37+23)%60]);
  outputs.screens=stamp(hashes);
};
module.exports.large=async function large(ctx){
  const {times,outputs,digest,stamp}=ctx;
  const make=require('./h264_fixture.cjs'),get=cache(ctx,[{member:'D1'},{member:'D2'}]),hashes=[];
  const files=[1,2].map(i=>screenFile(make(1280,1024,20,i),i,15000,ctx));
  async function show(i){
    const at=performance.now();
    const pair=await Promise.all(files.map(frames=>get(frames[i])));
    const ms=performance.now()-at;
    for(const bmp of pair){
      assert.equal(bmp.size,54+1280*1024*3);
      hashes.push(digest(new Uint8Array(await bmp.arrayBuffer())));
    }
    return ms;
  }
  times.largeForward=0;
  for(let i=0;i<20;i++)times.largeForward+=await show(i);
  times.largeJumps=0;
  for(let i=0;i<30;i++){
    const k=(i*13+9)%20;
    times.largeJumps+=await show(k);
    assert.deepEqual(hashes.slice(-2),hashes.slice(2*k,2*k+2));
  }
  outputs.large=stamp(hashes);
};

// During a burst of seeks, each of two displays asks for the new
// picture and one lookahead. Check the entire sequence after stopping.
module.exports.scrub=async function scrub(ctx){
  const {times,outputs,digest,stamp}=ctx;
  const units=[{member:'D0'},{member:'D1'}],get=cache(ctx,units),make=require('./h264_fixture.cjs');
  const files=[0,1,2,3].map(i=>screenFile(make(1280,1024,20,i),i,15000,ctx));
  for(let i=0;i<4;i++)for(const f of files[i])f.member=units[i%2].member;
  const first=await get(units[0].shown=files[0][0]);
  const wanted=[],start=performance.now();
  for(let i=0;i<10;i++){
    if(i)await new Promise(r=>setTimeout(r,12));
    for(let u=0;u<2;u++){
      const frames=files[2*(i%2)+u],k=(i*7+11)%19;
      wanted.push(get(units[u].shown=frames[k]),get(frames[k+1]));
    }
  }
  const stop=performance.now();
  const last=await Promise.all([wanted.at(-4),wanted.at(-2)]);
  times.latestPair=performance.now()-stop;
  const all=await Promise.all(wanted);
  times.finishPairs=performance.now()-start;
  const hashes=[];
  for(const bmp of [first,...all,...last])hashes.push(digest(new Uint8Array(await bmp.arrayBuffer())));
  assert.equal(hashes[37],hashes[41]);
  assert.equal(hashes[39],hashes[42]);
  outputs.scrub=stamp(hashes);
};
