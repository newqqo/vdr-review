// SPDX-License-Identifier: MIT
'use strict';
// Minimal instrumented controls for driving the actual editor synchronously.
// No CSS or layout timing model. Track forced measurement patterns explicitly.
module.exports=async function editorBench(n,{times,outputs,counts,stamp,digest,now,epoch,measure,bench,makeExport,blobHash,wide,imported,partial}){
  const assert=require('node:assert/strict');
  const {get,El,original,layout,storage,timers,downloads}=require('./controls.cjs')(epoch,counts);
  const au=new El('audio');au.currentTime=0;au.paused=true;
  const sel=new El('select');sel.value='A1';
  get('edflt').value='all';get('edrate').value='1';get('edwaveScale').value='300';
  const KEY='synthetic',recordingId='a'.repeat(64),extra={events:'',fixed:false};
  const cues=Array.from({length:n},(_,i)=>({id:i+1,start:i*2,end:i*2+1.7,spk:'',orig:'',origNo:null,ovl:false,text:'Synthetic line '+i,st:i%4}));
  const data={version:4,t0_utc:new Date(epoch).toISOString(),tz_hours:8,state:{A1:cues},uid:n+1,spks:[],spkColor:{},extra,recording_id:recordingId};
  storage.set(KEY,JSON.stringify(data));
  const channels=['A1','A2','C1','C2'],ENV={},known={},dur=partial?n:wide?60*3600:2*n+300;
  if(imported){
    data.version=5;
    data.uid=4*n+1;
    const iso=new Date(epoch).toISOString();
    data.srt_sources=[];
    for(const [k,ch] of channels.entries()){
      data.srt_sources.push({file:'input-'+ch+'.srt',srt_sha256:digest(ch),srt_bytes:n*40,
        imported_at_utc:iso,method:'manual_local_time',zero_source_utc:iso,
        display_tz_hours:8,import_time_correction:{offset_s:0,basis:''}});
      data.state[ch]=Array.from({length:n},(_,i)=>{
        const text='Synthetic '+ch+' 字幕 '+i,start=i*2,end=start+1.7;
        return {id:k*n+i+1,start,end,spk:'',text,orig:text,origNo:i+1,st:i%4,ovl:false,
          srt_range:[start,end],srt_source_ref:k};
      });
    }
    storage.set(KEY,JSON.stringify(data));
  }
  for(const ch of channels){
    ENV[ch]=Uint8Array.from({length:20*dur},(_,i)=>i&255);
    known[ch]=new Uint8Array(ENV[ch].length).fill(1);
  }
  const ctx={au,sel,channels,ENV,envKnown:k=>known[k],ENVR:20,KEY,T0:epoch/1000,LT:28800,VHF:{},dur,recordingId,NAME:'SYNTHETIC',extra:{get:()=>extra,set(){}},defaultExtra:extra};
  const editor=await measure('editorOpen',()=>Editor.init(ctx));
  if(partial){
    // A case may extend well beyond the portion opened for listening.
    // The out-of-window count is the first child, ahead of the cue rows.
    const list=get('edlist'),field=get('edq'),snap=()=>stamp(list.children.map(r=>!r.dataset.id?
      [r.className,r.textContent,r.dataset.i18nParams]:[r.dataset.id,r.tx.value,r.eno.textContent,r.dataset.playing,r.play.textContent]));
    const notice=()=>JSON.parse(list.children[0].dataset.i18nParams).count;
    assert.equal(notice(),n/2);assert.equal(list.children.length,n/2+1);
    const views=[snap()];
    layout.created=0;
    await measure('partialFilter',()=>{
      for(const value of ['S','Sy','Syn','Synthetic','Synthetic line','Synthetic line 2']){
        field.value=value;field.oninput();
      }
    });
    counts.filterControls=layout.created;
    views.push(snap());
    field.value='';field.oninput();views.push(snap());
    assert.equal(views[0],views[2]);
    au.currentTime=n/3;
    await measure('partialAdd',()=>get('edadd').onclick());
    assert.equal(list.children.length,n/2+2);views.push(snap());
    await measure('partialUndo',()=>get('edundo').onclick());
    assert.equal(list.children.length,n/2+1);views.push(snap());
    assert.equal(notice(),n/2);
    outputs.partial=[views,stamp(editor.state()),digest(storage.get(KEY)),get('edprog').textContent];
    return;
  }
  if(imported){
    const list=get('edlist'),middle=(n>>1)|1,tx=list.children[middle].tx;
    assert.equal(editor.state().C2.length,n);
    const hashes=[],states=[],saves=[],typed=[];
    au.paused=false;au.currentTime=middle*2-.5;au.fire('play');
    document.activeElement=tx;list.fire('focusin',{target:tx});
    for(let i=0;i<8;i++){
      au.currentTime+=.46;au.fire('timeupdate');
      const before=now();
      if(i===2)list.fire('compositionstart',{target:tx});
      for(const c of ' 文字 '+i){
        tx.value+=c;list.fire('input',{target:tx});
        if(i===2)assert.equal([...timers.values()].filter(t=>t.d===250).length,0);
      }
      if(i===2)list.fire('compositionend',{target:tx});
      typed.push(now()-before);
      const pending=[...timers.entries()].filter(([,t])=>t.d===250);
      assert.equal(pending.length,1);
      const [id,task]=pending[0];timers.delete(id);
      const t=now();task.f();saves.push(now()-t);
      const json=storage.get(KEY);
      states.push([list.dataset.currentCues,tx.value,list.children[middle].tx===tx,editor.dirty(),get('edprog').textContent]);
      hashes.push(digest(json));counts.recoveryBytes=Buffer.byteLength(json);
    }
    assert.equal(new Set(hashes).size,hashes.length);
    times.typeWhilePlaying=typed.reduce((a,b)=>a+b);
    saves.sort((a,b)=>a-b);times.autosave=(saves[3]+saves[4])/2;times.autosaveMax=saves.at(-1);
    list.fire('focusout',{target:tx});document.activeElement=document.body;
    au.paused=true;au.fire('pause');
    await measure('undoTyping',()=>get('edundo').onclick());
    outputs.recovery=stamp([hashes,states,storage.get(KEY),editor.state().A1[middle]]);
    editor.disposeI18n();Object.assign(globalThis,original);return;
  }
  if(wide){
    const every=Array.from({length:dur/15},(_,i)=>[15*i+14.94,(i+1)*15]);
    ctx.orderedIntervals=true;
    ctx.gaps=()=>every;
    ctx.VHF.A1=Array.from({length:dur/4},(_,i)=>[4*i+.7,4*i+1.8]);
    for(let i=0;i<known.A1.length;i+=38)known.A1[i]=0;
    const strip=get('edstrip'), g=strip.getContext(), commands=[], snapshots=[];
    let from;
    counts.hatches=0;
    g.moveTo=(x,y)=>{from=[x,y]};
    g.lineTo=(x,y)=>{
      counts.hatches++;
      if(x>=-4&&from[0]<=strip.width+4)commands.push([from,x,y]);
    };
    const show=t=>{
      au.currentTime=t;au.fire('timeupdate');
      const activity=get('vhfseg');
      snapshots.push([stamp([strip.dataset,activity.dataset,activity.innerHTML,commands]),
        ...get('edwaveRows').children.map(row=>stamp(row.dataset))]);
      commands.length=0;
    };
    await measure('gapPlayback',()=>{
      for(let j=0;j<60;j++)show(156000+j*.501);
    });
    const start=18000.12345,end=194400.6789;
    ctx.gaps=()=>[[start,end]];
    await measure('longGap',()=>{
      for(const when of [start-30,start,start+.5,90000.125,end-.5,end,end+30])show(when);
    });
    outputs.gapPlayback=stamp(snapshots);
    editor.disposeI18n();Object.assign(globalThis,original);return;
  }
  const list=get('edlist');
  assert.equal(list.children.length,n);
  const snapshot=()=>stamp(list.children.map(r=>[+r.dataset.id,r.className,r.attributes,r.tx?.value,r.badge?.hidden,r.badge?.textContent,r.play?.textContent,r.play?.attributes,r.eno?.textContent]));
  outputs.rowsOpen=snapshot();
  counts.measureBatches=layout.clusters;layout.titles=0;
  const states=[];
  await measure('editorPlayback',()=>{
    au.paused=false;au.fire('play');
    for(let j=0;j<40;j++){
      au.currentTime=1+j*2;
      au.fire('timeupdate');
      states.push([list.dataset.currentCues,list.dataset.playingCues,list.children[j].attributes['aria-current'],list.children[j].play?.textContent]);
    }
    au.paused=true;au.fire('pause');
  });
  counts.playbackWrites=layout.titles;outputs.playback=stamp([states,snapshot()]);
  au.currentTime=2*n+5;
  const box=document.activeElement=get('edcompose');layout.created=0;
  await measure('composeFirst',()=>{box.value='文';box.fire('input')});
  await measure('composeType',()=>{for(let i=0;i<60;i++){box.value+='a';box.fire('input')}});
  await measure('composeCommit',()=>{box.fire('keydown',{key:'Enter',preventDefault(){},stopPropagation(){}})});
  counts.composeCreated=layout.created;
  assert.equal(list.children.length,n+1);
  outputs.composed=stamp([editor.state(),snapshot(),get('edprog').textContent,box.value]);
  outputs.serialized=digest(bench('serialize',5,()=>VDRProject.serializeProject(data)));
  outputs.cache=digest(storage.get(KEY));
  const job=makeExport(2);
  ctx.bundleEntries=(ch,deliver)=>job.run(deliver,true);
  ctx.investigationEventsCsv=()=>'"Time","Event"\r\n"00:01","Synthetic"';
  ctx.downloadArchive=(name,blob)=>downloads.push([name,blob]);
  for(const id of ['saveP','exCsv','exSrt','exReport','exBundle']){
    const before=downloads.length;
    await measure(id,()=>get(id).onclick());
    assert.equal(downloads.length,before+1,get('edsave').textContent);
    const [name,blob]=downloads.at(-1);
    outputs[id]=[name,blob.size,await blobHash(blob)];
  }
  const gaps=Array.from({length:Math.floor(n/5)},(_,i)=>[10*i+1.5,10*i+2]);
  ctx.gaps=()=>gaps;ctx.pending=()=>7;
  ctx.coverage={A1:{gaps_s:gaps,pending_records:7,rejected_files:4}};
  ctx.shipState={headers:()=>['east','west'],at:t=>[String(t%360),' " &船']};
  for(const id of ['exCsv','exReport']){
    await measure(id+'Gaps',()=>get(id).onclick());
    const [name,blob]=downloads.at(-1);
    outputs[id+'Gaps']=[name,blob.size,await blobHash(blob)];
  }
  const middle=n>>1,act=a=>get('edtool').fire('click',{target:{closest:()=>({dataset:{a}})}});
  const editing=[];
  function record(){editing.push([snapshot(),stamp(editor.state()),get('edprog').textContent,digest(storage.get(KEY))])}
  layout.created=0;
  const tx=document.activeElement=list.children[middle].tx;
  list.fire('focusin',{target:tx});
  tx.value+=' changed';list.fire('input',{target:tx});
  list.fire('focusout',{target:tx});document.activeElement=document.body;
  au.currentTime=middle*2+1;
  await measure('setEnd',()=>act('setE'));record();
  await measure('addRow',()=>get('edadd').onclick());record();
  await measure('undoRow',()=>get('edundo').onclick());record();
  counts.editCreated=layout.created;
  const filter=get('edq');
  await measure('search',()=>{
    for(const q of ['S','Sy','Syn','Synt','Synthetic','Synthetic line','Synthetic line 2']){
      filter.value=q;filter.oninput();
    }
  });
  record();
  outputs.edit=stamp(editing);
  // A closed waveDetails still receives time updates, with zero CSS size.
  // Include the first full-size redraw when the details opens again.
  const tracks=get('edwaveRows').children.map(row=>row.children[1]);
  const firstRects=counts.rectangles;
  const dimensions=tracks.map(el=>[el.clientWidth,el.clientHeight]);
  for(const el of tracks)el.clientWidth=el.clientHeight=0;
  await measure('foldedPlayback',()=>{
    au.paused=false;au.fire('play');
    for(let j=0;j<40;j++){au.currentTime=2*j+1;au.fire('timeupdate')}
    au.paused=true;au.fire('pause');
  });
  const waveState=()=>tracks.map(el=>[el.width,el.height,{...el.dataset},{...el.parentNode.dataset}]);
  counts.foldedRects=counts.rectangles-firstRects;
  const folded=waveState();
  tracks.forEach((el,k)=>{[el.clientWidth,el.clientHeight]=dimensions[k]});
  get('waveDetails').open=true;get('waveDetails').fire('toggle');
  outputs.folded=stamp([folded,waveState()]);
  editor.disposeI18n();Object.assign(globalThis,original);
};
