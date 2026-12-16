// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');

// Path selection happens before opening audio and again before consulting
// the saved index. Include auxiliary files, sidecars and repeated folders.
module.exports=async function paths(hours,{epoch,measure,digest,counts,outputs}){
  const paths=[];
  for(let i=0;i<hours*240;i++){
    const date=new Date(epoch+15000*i);
    const stamp=date.toISOString().replace(/\D/g,'').slice(0,16);
    const t=stamp.slice(0,12), tail=stamp.slice(10);
    for(let c=1;c<=4;c++)paths.push('test/audio/'+t+'/A'+c+'_'+stamp+'.dat');
    for(const name of ['D1_'+tail+'_X.dat','D2_'+tail+'_E.dat','R_'+tail+'.dat'])
      paths.push('test/Visual/'+t+'/'+name);
    if(i%4===0){
      paths.push('test/Log/'+t+'/L_'+tail+'.log','test/test/'+stamp+'/OP_'+stamp+'.dat');
      paths.push('test/Visual/'+t+'/._D1_'+tail+'_X.dat','test/other/'+t+'/ignore.tmp');
    }
  }
  counts.names=paths.length;
  const check=async(name,fn)=>{
    const bits=await measure(name,()=>Uint8Array.from(paths,fn));
    counts[name]=bits.reduce((a,b)=>a+b,0);
    outputs[name]=digest(bits);
  };
  await check('listed',VDR.listedPath);
  await check('recognized',VDR.recognizedPath);
  assert.equal(counts.listed,hours*240*7+hours*60*2);
  assert.equal(counts.recognized,hours*240*4+hours*60);
  paths.length=0;
  for(let i=0;i<hours*60;i++){
    const date=new Date(epoch+60000*i),s=date.toISOString().slice(0,16).replace(/[T:]/g,'-');
    const stamp=s.replace(/-/g,'')+'00';
    for(const name of ['1.itu','2.itu','3.itu','4.itu','m01.txt','m02.txt','1.wav'])
      paths.push('s/'+s+'/'+name);
    for(const name of [stamp+'_1.ogg',stamp+'_2.ogg',stamp+'.dat',stamp+'_3.hlv',stamp+'.ini'])
      paths.push('s/'+stamp.slice(0,10)+'/'+name);
    const dm=stamp.slice(2,8)+','+stamp.slice(8)+',';
    const folder='s/'+stamp.slice(0,8)+'/'+stamp.slice(8,10)+'/';
    for(const name of ['A1,1.spx','DD,1.dat','R1,1.zip','CF,1.xml'])
      paths.push(folder+name.slice(0,2)+'/'+dm+name);
  }
  counts.other=paths.length;
  await check('otherListed',VDR.listedPath);
  await check('otherRecognized',VDR.recognizedPath);
  assert.equal(counts.otherListed,hours*60*16);
  assert.equal(counts.otherRecognized,hours*60*11);
};
