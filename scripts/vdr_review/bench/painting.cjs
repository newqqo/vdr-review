// SPDX-License-Identifier: MIT
'use strict';
// Compare drawing instructions across pages without timing or simulating the
// browser rasterizer. The only accepted image copy is a 1:1 opaque replacement.
const assert=require('node:assert/strict');
function surface(canvas,counts){
  let ops,stack,path,clip;
  const g={canvas,measureText:()=>({width:90}),frame:()=>ops,
    clearRect(x,y,w,h){
      assert.deepEqual([x,y,w,h],[0,0,canvas.width,canvas.height]);
      ops=[];
    },
    fillRect(...a){counts.rectangles++;ops.push(['r',g.fillStyle,g.globalAlpha,clip,...a])},
    fillText(...a){ops.push(['t',g.font,g.fillStyle,g.globalAlpha,clip,...a])},
    strokeRect(...a){ops.push(['b',g.strokeStyle,g.lineWidth,g.globalAlpha,clip,...a])},
    save(){stack.push([g.fillStyle,g.strokeStyle,g.lineWidth,g.globalAlpha,g.font,clip])},
    restore(){[g.fillStyle,g.strokeStyle,g.lineWidth,g.globalAlpha,g.font,clip]=stack.pop()},
    beginPath(){path=[]},rect(...a){path.push(a)},clip(){clip=path},
    moveTo(...a){path.push(a)},lineTo(...a){path.push(a)},
    stroke(){
      assert.equal(path.length,2);
      // Drop only diagonals wholly beyond a four-pixel margin of the strip.
      if(path[1][0]<-4||path[0][0]>canvas.width+4)return;
      ops.push(['l',g.strokeStyle,g.lineWidth,g.globalAlpha,clip,path]);
    },
    drawImage(source,...a){
      assert.deepEqual(a,[0,0]);
      assert.equal(clip,null);assert.equal(g.globalAlpha,1);
      assert.equal(canvas.width,source.width);assert.equal(canvas.height,source.height);
      ops=source.getContext('2d').frame().slice();
      const [rect,color,alpha,mask,...area]=ops[0];
      assert.equal(rect,'r');assert.match(color,/^#[0-9a-f]{6}$/i);
      assert.deepEqual([alpha,mask,...area],[1,null,0,0,canvas.width,canvas.height]);
      if(canvas.dataset.channel)counts.restores++;
    }
  };
  for(const k of ['width','height']){
    let value=canvas[k];
    Object.defineProperty(canvas,k,{get:()=>value,set:v=>{
      value=v;ops=[];stack=[];path=[];clip=null;
      Object.assign(g,{fillStyle:'#000',strokeStyle:'#000',lineWidth:1,globalAlpha:1,font:'10px sans-serif'});
    }});
    canvas[k]=value;
  }
  return g;
}
module.exports=async function painting({epoch,measure,outputs,counts,stamp}){
  const {get,El,original,storage}=require('./controls.cjs')(epoch,counts);
  counts.restores=0;
  El.prototype.getContext=function(){return this.graphics??=surface(this,counts)};
  const sel=new El('select'),au=new El('audio'),channels=['A1','A2','A3','C1'];
  sel.value='A1';sel.dispatchEvent=e=>sel.fire(e.type,e);
  au.paused=true;au.currentTime=0;
  const scale=get('edwaveScale');scale.value='60';
  get('edflt').value='all';get('edrate').value='1';
  const recordingId='a'.repeat(64),state={},KEY='paint',ENV={},known={},VHF={},gaps={};
  const series=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
  for(const [k,ch] of channels.entries()){
    ENV[ch]=Uint8Array.from({length:14400},(_,i)=>(29*i+3*k)&255);
    known[ch]=new Uint8Array(14400).fill(1);known[ch].fill(0,270,780);
    VHF[ch]=series(240,i=>[3*i,3*i+1.125]);
    gaps[ch]=series(60,i=>[i*12+2.375,i*12+4.75]);
    state[ch]=series(90,i=>({id:100*k+i+1,spk:'X',text:'Line '+i,st:i%4,
      start:8*i+.125,end:8*i+(i%2?9.875:3.2)}));
  }
  storage.set(KEY,JSON.stringify({version:4,t0_utc:new Date(epoch).toISOString(),
    recording_id:recordingId,state,uid:400,spks:['X'],spkColor:{X:'#4488bb'}}));
  let offset=0,pending=1;
  const editor=Editor.init({au,sel,channels,ENV,envKnown:ch=>known[ch],pending:()=>pending,
    ENVR:20,KEY,T0:epoch/1000,LT:28800,VHF,dur:720,recordingId,NAME:'SYNTHETIC',
    orderedIntervals:true,gaps:ch=>gaps[ch],ofs:()=>offset,extra:{get:()=>({}),set(){}}});
  const strip=get('edstrip'),rows=get('edwaveRows').children,frames=outputs.frames=[];
  const draw=el=>[el.width,el.height,el.dataset,el.attributes,el.title,el.getContext('2d').frame()];
  const capture=()=>frames.push(stamp([draw(strip),...rows.map(({dataset,children:[label,canvas]})=>
    [dataset,label.textContent,label.attributes,draw(canvas)]),get('vhfseg').innerHTML,get('edwaveRange').textContent]));
  const refresh=()=>{editor.refreshMedia();capture()};
  const tick=t=>{au.currentTime=t;au.fire('timeupdate');capture()};
  await measure('commandCheck',async()=>{
    capture();refresh();
    au.paused=false;au.fire('play');
    for(const t of [.125,1,1.625,2.375,3.2,4.75,8.125,16.125])tick(t);
    ENV.A1[0]++;ENV.A2[1199]--;known.A3.fill(1,270,780);refresh();
    known.C1=null;refresh();pending=0;refresh();
    gaps.A1[1][1]+=.875;offset=-1.25;refresh();
    for(const loc of ['ja','en','zh-CN','zh-TW']){VDRI18n.setLocale(loc);capture()}
    const list=get('edlist'),tx=list.children[2].tx;
    list.fire('focusin',{target:tx});await new Promise(ok=>original.setTimeout(ok,0));refresh();
    tx.value+=' 字';list.fire('input',{target:tx});refresh();
    editor.state().A1[2].end+=.125;refresh();
    list.fire('focusout',{target:tx});
    rows[2].children[0].onclick();capture();
    for(const w of [0,517,640]){
      for(const row of rows){
        const c=row.children[1];c.clientWidth=w;c.clientHeight=w?71:0;
      }
      refresh();tick(au.currentTime+.125);
    }
    for(const n of [30,120,300]){
      scale.value=String(n);scale.onchange();capture();tick(au.currentTime+.5);
    }
    ENV.A2=ENV.A2.slice(0,1800);known.A3=known.A3.slice(0,1600);refresh();
    tick(432.999);tick(660.5);tick(719.875);
  });
  counts.frames=frames.length;
  assert.equal(frames[0],frames[1]);
  assert.ok(new Set(frames).size>=frames.length-2);
  editor.disposeI18n();Object.assign(globalThis,original);
};
