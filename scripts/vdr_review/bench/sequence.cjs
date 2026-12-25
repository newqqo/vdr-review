// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');

// After a pause in typing the editor updates the event sequence. Mix
// transcript edits with instrument reports, notes and simultaneous changes.
module.exports=async function sequence(hours,{epoch,section,series,outputs,counts,times,now,digest,stamp}){
  const data={W0:epoch,TZ:28800,OFS:0,OFS_BASIS:' =test("clock")',cues:{},S:{}};
  for(const ch of ['A2','C1','A1'])data.cues[ch]=series(hours*300,i=>({
    start:i*12,spk:i%2?'':'Test',text:i%11?'Sentence '+i:'=line 1\n"test"',st:i%4
  }));
  data.eventRows=series(hours*900,i=>({t:epoch+i*4000,kind:i%2?'eve':'alr',talker:'XX',port:i%5,
    cond:'A',ack:'V',id:'A',text:'Event '+i,count:i%7?1:2,last:epoch+i*4000+300}));
  data.digitalRows=series(hours*1200,i=>({time:epoch+i*3000,id:i%4}));
  data.jrcRows=series(hours*10,i=>({t:epoch+i*360000,origin:'jrcCheck',source:'@check',
    cells:()=>['Check',String(i)+(data.note||""),'','A']}));
  data.markers=series(10,i=>[null,null,'Test '+i,{t:epoch+i*360000,recordingMs:i%2?null:epoch+i*360000,line:i+1}]);
  const code=[
    'const {W0,S,markers}=data,standing=[];let {TZ,OFS,OFS_BASIS,eventRows,digitalRows,jrcRows}=data;',
    "const NAME='test',files=[],download=(name,blob)=>files.push([name,blob]);",
    "const tr=(k,p)=>VDRI18n.t('appui.'+k,p),pad=n=>String(n).padStart(2,'0');",
    "const editor=()=>({state:()=>data.cues}),digitalText=r=>['Input '+r.id,'','off → ','on'];",
    // What view_events.js receives from the review context and the digital-input view.
    'const tz=()=>TZ,ofs=()=>OFS,ofsBasis=()=>OFS_BASIS,noteMarkers=()=>markers,digital={rows:()=>digitalRows,text:()=>digitalText},text=()=>{};',
    'const reviewStart=()=>W0+OFS*1000,reviewEnd=()=>reviewStart()+hours*3600000;',
    section('function fmtDT(ms)', 'function parseDT(s)'),
    section('function fmtClock(utcSec)', '// 聲道名稱'),
    'const {PAGE_ROWS,pageStart}=VDRViewUtil,pageControls=(offset,count)=>VDRViewUtil.pageControls(offset,count,tr,esc);',
    section('const clockMs = (ms)', 'const rawLine ='),
    section('const pick = (prefix, code, known)', 'function renderSeq()'),
    section('function sequenceCsv(', "$('eventList').onclick"),
    'return {refresh(i){seqRows=buildSeq();counts.clear();',
    'for(const r of seqRows)counts.set(r.group,(counts.get(r.group)||0)+1);',
    "if(i%4===3)seqOff.add('alert');else seqOff.clear();filterSeq();return seqRows;},",
    'page(i){seqOffset=i%3*PAGE_ROWS;return seqHTML()},all:investigationEventsCsv,visible:()=>sequenceCsv(seqShown),',
    "download:exportSeq,file:()=>files.pop(),change(){TZ=0;OFS=42;OFS_BASIS='new';data.note=' later';},",
    'reset(){OFS=-2.3;eventRows=eventRows.slice(1);digitalRows=digitalRows.slice(1);jrcRows=jrcRows.slice(1);}}'
  ].join('\n');
  const ui=Function('data','hours',code)(data,hours);
  const pages=[],lists=[];
  let rows;
  times.sequence=times.eventPages=0;
  for(let i=0;i<16;i++){
    if(i===8){VDRI18n.setLocale('en');ui.reset()}
    const cue=data.cues.A1[i];
    cue.text+=' 修改';cue.st=1;
    if(i%3===0)cue.start+=1.75;
    if(i%5===0)cue.text=cue.spk='';
    let t=now();rows=ui.refresh(i);times.sequence+=now()-t;
    t=now();const page=ui.page(i);times.eventPages+=now()-t;
    pages.push(digest(page));
    if(i===0||i===7||i===8||i===15)lists.push(stamp(rows));
  }
  counts.events=rows.length;
  counts.pages=pages.length;
  assert.ok(pages[0]!==pages[1]);
  outputs.eventPages=stamp([pages,lists]);
  let last=now(),maximum=0;
  const pulse=()=>{const t=now();maximum=Math.max(maximum,t-last);last=t};
  const timer=setInterval(pulse,4);
  try{
    const t=now();await ui.download();
    times.eventCsv=now()-t;pulse();times.eventCsvTickMax=maximum;
  }finally{clearInterval(timer)}
  const [name,blob]=ui.file(),file=Buffer.from(await blob.arrayBuffer());
  const csv=ui.visible();
  counts.csvBytes=Buffer.byteLength(csv);
  assert.equal(digest(file),digest('\uFEFF'+csv));
  outputs.eventCsv=[name,blob.type,digest(file)];
  data.cues.A1[1].text+=' LAST';
  const full=ui.all();
  assert.ok(full.includes(' LAST')&&full.length>csv.length);
  // Handoff starts the audio work first. Change the live case after
  // capturing the table and before formatting the deferred rows.
  const capture=ui.all(true);
  counts.deferred=typeof capture==='function';
  data.cues.A1[1].text='edited later';
  VDRI18n.setLocale('ja');ui.change();ui.refresh(0);
  const frozen=counts.deferred?await capture():capture;
  assert.equal(digest(frozen),digest(full));
  assert.equal(VDRI18n.getLocale(),'ja');
  assert.notEqual(digest(ui.all()),digest(full));
  outputs.allEvents=digest(frozen);
  data.cues.A1[1].start=-1e13;
  // Even a deferred handoff must still reject an out-of-range UTC time
  // before any audio work or asynchronous formatting can start.
  assert.throws(()=>ui.all(true),RangeError);
};
