// SPDX-License-Identifier: MIT
'use strict';
// Exercise the ship-state columns in the transcript CSV, with distinct
// instrument delays, simultaneous and nearly simultaneous sentences.
module.exports=async function instruments(n,{epoch,section,series,measure,times,outputs,counts,stamp,blobHash}){
  const assert=require('node:assert/strict');
  const {get,El,storage,downloads,original}=require('./controls.cjs')(epoch,counts);
  // CSV carries report times only. Exercise the native Date constructor.
  global.Date=original.Date;
  const dur=n*8,channels=['A1','A2','A3','C1'],state={},VHF={},ENV={};
  const recordingId='a'.repeat(64),KEY='instruments',T0=epoch/1000;
  const samples=(every,fn)=>series(Math.ceil(dur/every),i=>({t:epoch+i*every*1000,...fn(i)}));
  const ownReports=samples(1,i=>({port:1,talker:'XX',lat:1+i/50000,lon:-1+i/10000}));
  const nav={series:[{stw:1}],points:{}};
  for(const [j,k] of ['hdg','cog','sog','stw'].entries()){
    const t=ownReports.map(({t})=>t+(j===0?0:112.75*j));
    nav.points[k]={t,v:t.map((_,i)=>((i+j)%230)*.1),reports:t.map(()=>({port:1,s:'$XX'+k.toUpperCase()}))};
  }
  const S={conning:{
    alerts:samples(120,i=>({n:i%3,stale:i%2})),
    values:{
      rudder:samples(2,i=>({port:2,stbd:i%12-6,talker:'XX'})),
      steer:samples(180,i=>({port:'c03',mode:'S',heading:i%360})),
      telegraph:samples(43,i=>({port:'d4',engine:1,order:i%2?'A':'O',loc:'B',lever:i%3?'01':'02'})),
      rpm:samples(3,i=>({port:'d5',source:'S',n:1,rpm:19+i%3,pitch:i%5}))
    }
  }};
  const code=[
    section('const tr = (key, params)', '\n'),
    section('const sourceLabel = (p)', ';\n')+';',
    section('function queryMs(', 'function navigationLabels('),
    // view_conning.js and view_ship.js take these from view_util.js and the review context.
    'const {lastT,sourceNames,paired,telegraphKey}=VDRViewUtil,ofs=()=>OFS;',
    section('const CV = S.conning','function conningHTML('),
    section('const alertSteps =','let shipLast ='),
    section('const shipState = {','const refreshLanguage ='),
    'return {shipState,offset:v=>{OFS=v}};'
  ].join('\n');
  const model=Function('T0','OFS','ownReports','ownAge','nav','S',code)(T0,0,ownReports,10000,nav,S);
  const {shipState}=model;
  for(const [k,ch] of channels.entries()){
    state[ch]=series(n,i=>{
      const start=8*i+(i%7?k*.375:0);
      return {id:n*k+i+1,start,end:start+1.5,spk:'',st:i%4,ovl:i%5===0,text:i%11?'Line '+i:'=測試 "X"\n2'};
    });
  }
  const sel=new El('select'),au=new El('audio');sel.value='A1';au.currentTime=0;au.paused=true;
  get('edflt').value='all';get('edrate').value='1';get('edwaveScale').value='60';
  storage.set(KEY,JSON.stringify({version:4,t0_utc:new Date(epoch).toISOString(),recording_id:recordingId,state,uid:n*4+1}));
  let offset=0;
  const editor=Editor.init({au,sel,channels,ENV,ENVR:20,KEY,T0,LT:28800,VHF,dur,recordingId,
    NAME:'SYNTHETIC',extra:{get:()=>({}),set(){}},shipState,ofs:()=>offset});
  counts.cues=Object.values(editor.state()).reduce((a,b)=>a+b.length,0);
  assert.equal(counts.cues,n*4);
  counts.columns=shipState.headers().length;assert.ok(counts.columns>=19);
  const sample=()=>channels.flatMap(ch=>state[ch].map(c=>shipState.at(c.start)));
  const rows=await measure('instrumentValues',sample);
  assert.ok(rows.every(row=>row.length===counts.columns));
  outputs.values=stamp(rows);
  async function csv(label){
    let last=performance.now(),maximum=0;
    const tick=()=>{const t=performance.now();maximum=Math.max(maximum,t-last);last=t};
    const timer=setInterval(tick,4);
    try{await measure(label,()=>get('exCsv').onclick())}
    finally{tick();clearInterval(timer)}
    times[label+'TickMax']=maximum;
    const [name,blob]=downloads.pop();
    assert.ok(blob.size>n*1000);
    outputs[label]=[name,blob.size,await blobHash(blob)];
  }
  await csv('instrumentCsv');
  offset=-1.125;model.offset(offset);
  for(const lang of ['en','zh-CN','zh-TW','ja']){
    VDRI18n.setLocale(lang);
    outputs[lang]=stamp([shipState.headers(),...[-2,0,1.124999,1.125,1.126,2,44,69.001,197,dur+2,dur+42].map(shipState.at)]);
  }
  await csv('correctedCsv');
  editor.disposeI18n();Object.assign(globalThis,original);
};
