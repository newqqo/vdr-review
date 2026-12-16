// SPDX-License-Identifier: MIT
'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const assert=require('node:assert/strict');
module.exports=async function formats(dir,{measure,bench,stamp,counts,outputs,times,epoch,recordingIdentity}){
  const ogg=new Uint8Array(fs.readFileSync(path.join(dir,'tone.ogg')));
  counts.oggBytes=ogg.length;
  const hash=crypto.createHash('md5').update(ogg).digest('hex');
  assert.equal(bench('md5',9,()=>VDRFuruno.md5(ogg)),hash);
  bench('oggPages',7,()=>VDRFuruno.oggPages(ogg,'s'));
  const packet=bench('oggInfo',7,()=>VDRHldb.oggStream(ogg,'s'));
  assert.equal(packet.samples,packet.rate*300);
  const h=[],folders=new Map(),file=new Blob([ogg]);
  for(let k=0;k<48;k++){
    const t=new Date(epoch+300000*k).toISOString().replace(/\D/g,'').slice(0,14),key='s/'+t.slice(0,10)+'/';
    for(let channel=1;channel<=4;channel++){
      const name=t+'_'+channel+'.ogg';
      h.push({path:key+name,size:file.size,file});
      folders.set(key,(folders.get(key)||'')+hash+'  '+name+'\n');
    }
  }
  for(const [key,data] of folders)h.push({path:key+'digest.txt',size:data.length,file:new Blob([data])});
  async function load(key,entries){
    let before=performance.now(),max=0;
    const tick=()=>{const t=performance.now();max=Math.max(max,t-before);before=t};
    const timer=setInterval(tick,4),progress=[];
    let cls;
    try {
      cls=await measure(key,()=>VDR.indexEntries(entries,(n,m)=>progress.push([n,m]),{hash:VDRProject.sha256}));
      tick();times[key+'TickMax']=max;
    }finally{clearInterval(timer)}
    const identity=await recordingIdentity(cls,()=>{});
    outputs[key]=stamp([cls,progress,identity]);
    return cls;
  }
  const hl=await load('hldb',h);
  assert.equal(hl.hldb.digest.verified_now,192);
  const base=path.join(dir,'synthetic-furuno');
  const blocks=fs.readdirSync(base).sort().map(n=>{
    const data=new Blob([fs.readFileSync(path.join(base,n))]);
    return {path:'s/'+n,file:data,size:data.size};
  });
  counts.furunoBytes=blocks.reduce((a,b)=>a+b.size,0);
  const f=await load('furuno',blocks);
  assert.equal(f.furuno.blocks,240);
  assert.equal(f.furuno.check_list.verified_now,240);
  const known=new Map();
  for(const r of Object.values(f.audio).flat().concat(f.logs))known.set(r.path,{sha256:r.sha256,furuno:r.furunoBlock});
  const cached=await measure('furunoKept',()=>VDR.indexEntries(blocks,null,{hash:VDRProject.sha256,known}));
  assert.equal(cached.reused,240);
  outputs.furunoKept=stamp(cached);
};
