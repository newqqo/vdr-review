// SPDX-License-Identifier: MIT
'use strict';
// Open a case through the file input on an empty page, preview a second file
// with a different time origin, accept it, and preview the same addition again.
module.exports=async function cases(n,{epoch,series,measure,outputs,counts,stamp,digest,blobHash}){
  const assert=require('node:assert/strict');
  const {get,El,storage,downloads,original}=require('./controls.cjs')(epoch,counts);
  const KEY='review',recordingId='a'.repeat(64),channels=['A1','A2','C1'];
  const selected=new El('select'),au=new El('audio');
  selected.value='A1';au.currentTime=0;au.paused=true;
  get('edflt').value='all';get('edrate').value='1';get('edwaveScale').value='30';
  let extra={};
  const editor=Editor.init({au,sel:selected,KEY,recordingId,channels,ENV:{},VHF:{},ENVR:20,
    T0:epoch/1000,LT:28800,NAME:'SYNTHETIC',dur:n*12,
    extra:{get:()=>extra,set:x=>{extra=x}},defaultExtra:{}});
  const master=second=>{
    const state={},srt_sources=[],shift=second?3.75:0;
    for(const [k,ch] of channels.entries()){
      const file=ch+'.srt',meta={format:'SRT',numbers:[3,2,1]};
      srt_sources.push(second?{meta:{numbers:[3,2,1],format:'SRT'},file}:{file,meta});
      state[ch]=series(n,i=>{
        const id=k*n+i+1,start=i*6+.25+(second&&i%4>=2?2:0);
        const text='L '+i+(second&&i%4===1?' edited':'');
        const timing={start:start-shift,end:start+1.5-shift};
        const cue={spk:i%2?'A':'',text,orig:'L '+i,origNo:i+1,ovl:false,st:i%4,
          srt_source_ref:k,srt_range:[start,start+1.5]};
        if(i%101===1)cue.repOf=id-1;
        if(i%19===5)cue.extra=second?{b:i,a:[false,null]}:{a:[false,null],b:i};
        return second?{id,...cue,...timing}:{id,...timing,...cue};
      });
    }
    return {version:5,recording_id:recordingId,uid:n*3+1,state,srt_sources,spks:['A'],spkColor:{},
      extra:{events:''},tz_hours:8,t0_utc:new Date(epoch+shift*1000).toISOString()};
  };
  const initial=master(false),next=master(true);
  const first=new File([JSON.stringify(initial)],'initial.json'),second=new File([JSON.stringify(next)],'add.json');
  const summary=get('projectImportSummary'),conflicts=get('projectImportConflictList');
  const merge=get('projectImportMerge'),open=get('projectImportReplace');
  async function preview(label,file){
    await measure(label,()=>get('imJson').onchange({target:{files:[file],value:'x'}}));
    assert.equal(get('projectImportPanel').hidden,false);assert.equal(merge.disabled,false);assert.equal(open.disabled,false);
    outputs[label]=[summary.textContent,stamp(conflicts.children.map(el=>el.textContent))];
  }
  async function save(label){
    await get('saveP').onclick();
    const [name,blob]=downloads.at(-1);
    outputs[label]=[name,blob.size,await blobHash(blob),digest(storage.get(KEY))];
    return JSON.parse(await blob.text());
  }
  await measure('openMaster',()=>get('imJson').onchange({target:{files:[first],value:'x'}}));
  assert.equal(get('projectImportPanel').hidden,true);
  const before=await save('first');
  assert.equal(before.state.A1.length,n);
  assert.ok(before.srt_sources.length===channels.length);
  await preview('mergePreview',second);
  await measure('mergeConfirm',()=>merge.onclick());
  const after=await save('merged');
  counts.history=after.import_history.at(-1);
  assert.equal(counts.history.timeShiftSeconds,3.75);
  assert.ok(counts.history.duplicates>0&&counts.history.conflicts>0);
  counts.before=n*channels.length;counts.after=counts.before+counts.history.added;
  assert.equal(counts.after,Object.values(after.state).reduce((s,ch)=>s+ch.length,0));
  await preview('repeatPreview',second);
  await measure('duplicateConfirm',()=>merge.onclick());
  const again=await save('duplicate');
  assert.deepEqual(again,after);
  assert.deepEqual(outputs.merged,outputs.duplicate);
  const plan=VDRProject.mergeProjects(VDRProject.validateImport(before,recordingId),next);
  outputs.plan=stamp([plan.stats,plan.duplicates,plan.conflicts,plan.idMap,plan.timeShiftSeconds]);
  assert.equal(plan.stats.added,counts.history.added);
  editor.disposeI18n();Object.assign(globalThis,original);
};
