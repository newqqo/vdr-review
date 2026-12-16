// SPDX-License-Identifier: MIT
'use strict';
// JRC containers use a 16-digit UTC receipt stamp per record. Include
// a rollover at the end of leap day, with distinct centiseconds.
const assert=require('node:assert/strict');
function make(startsAt,events=false) {
  const numeric=t=>new Date(t).toISOString().replace(/\D/g,'').slice(0,16);
  const count=events?10000:60*16,buf=Buffer.alloc(48+count*(events?40:80));
  buf.write('VoyageDtRec '+numeric(startsAt));
  buf[28]=events?9:1;buf.writeUInt16BE(count,30);
  const tail=i=>buf.writeUInt32BE(0x0d0a,i);
  tail(40);
  let i=44;
  for(let j=0;j<count;j++){
    buf.writeUInt32BE(0xffff0100,i);
    const dt=events?j*360:Math.floor(j/16)*1000+60*(j%16);
    buf.write(numeric(startsAt+dt),i+8);
    if(events){
      buf.writeUInt32BE(8,i+4);buf.writeUInt16BE(1+(j%5),i+28);
      buf.writeUInt16BE(j%23,i+30);buf.writeUInt32BE(j,i+32);
      i=tail(i+36);
    }else{
      buf.writeUInt16BE(j%16,i+24);
      const n=buf.write('$GPHDT,'+((j*0.7)%360).toFixed(2)+',T\r\n',i+32);
      buf.writeUInt32BE(n,i+4);i=tail(i+32+n);
    }
  }
  buf.writeUInt32BE(i-44,32);
  tail(i);
  return new Uint8Array(buf.buffer,buf.byteOffset,i+4);
}
module.exports=async function stamped(hours,{measure,series,stamp,outputs,counts}){
  const t=Date.UTC(2000,1,29,23,44,51,430);
  const logs=series(60*hours,i=>make(t+i*60000));
  const files=series(hours,i=>make(t+i*3600000,true));
  const recs=await measure('stampedLogs',()=>logs.map((buf,i)=>VDR.parseLog(buf,0,{format:'stamped',path:i+'.dat'})));
  const events=await measure('stampedEvents',()=>files.map((buf,i)=>VDR.parseJrcEvents(buf,i+'.evt')));
  counts.sentences=recs.reduce((n,a)=>n+a.length,0);
  counts.events=events.reduce((n,f)=>n+f.records.length,0);
  assert.equal(counts.sentences,hours*3600*16);
  assert.equal(counts.events,hours*10000);
  assert.equal(recs.at(-1).at(-1).t,t+hours*3600000-100);
  assert.equal(events.at(-1).records.at(-1).t,t+hours*3600000-360);
  outputs.logs=recs.map(stamp);outputs.events=events.map(stamp);
};
module.exports.make=make;
