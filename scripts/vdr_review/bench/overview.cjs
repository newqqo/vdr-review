// SPDX-License-Identifier: MIT
'use strict';
// Count overview painting on a synthetic canvas and compare the resulting
// commands at each user-visible change, without charging for rasterization.
module.exports=async function overview(n,{section,series,epoch,stamp,outputs,counts,measure}){
  const DUR=21600,T0=epoch/1000;
  const cues=series(n,i=>({start:i*4,end:i*4+2,st:i%4,text:'text'}));
  const editor={state:()=>({A1:cues}),listed:()=>cues};
  const sel={value:'A1'};
  const CHS={A1:{qa:{gaps:series(100,i=>[i*180+5,i*180+15])}}};
  const S={digitalMarks:series(500,i=>epoch+i*21000),eventMarks:series(1000,i=>epoch+i*19000),
    eventMarkGroups:series(1000,i=>i%3?'conn':'alert')};
  let paints=0,rects=0,j=0;
  const commands=[];
  const g={
    clearRect(){paints++;j=0},
    setTransform(){},beginPath(){},save(){},restore(){},clip(){},closePath(){},
    moveTo(x,y){commands[j++]=x;commands[j++]=y},lineTo(x,y){commands[j++]=x;commands[j++]=y},
    stroke(){commands[j++]=this.strokeStyle},fill(){commands[j++]=this.fillStyle},
    rect(x,y,w,h){commands[j++]=x;commands[j++]=y;commands[j++]=w;commands[j++]=h},
    strokeRect(x,y,w,h){rects++;commands[j++]=this.strokeStyle;commands[j++]=x;commands[j++]=y;commands[j++]=w;commands[j++]=h},
    measureText:()=>({width:30}),
    fillRect(x,y,w,h){rects++;commands[j++]=this.fillStyle;commands[j++]=x;commands[j++]=y;commands[j++]=w;commands[j++]=h},
    fillText(s,x,y){commands[j++]=s;commands[j++]=x;commands[j++]=y}
  };
  const node={clientWidth:1280,clientHeight:30,addEventListener(){},getContext:()=>g};
  const source=section('const SEEK_INSET =','// ---------- 2.')+
    section('function fmtClock(','const esc =')+
    section('const seekAt =',"$('seekmap').onclick");
  const draw=Function('S','editor','CHS','sel','DUR','T0','$',
    "let OFS=0,TZ=8*3600;const pad=n=>String(n).padStart(2,'0');\n"+
    source+"\nreturn offset=>{OFS=offset;drawSeekmap()};")(S,editor,CHS,sel,DUR,T0,()=>node);
  const snapshot=()=>stamp([node.width,node.height,commands.slice(0,j)]);
  draw(0);
  const frames=[snapshot()];
  await measure('overview',async()=>{
    for(let i=0;i<240;i++){cues[i%n].text+='.';draw(0)}
  });
  frames.push(snapshot());
  counts.overviewRects=rects;counts.overviewPaints=paints;
  for(const action of [
    ()=>cues[n-1].start+=1,()=>cues[3].st=1,()=>cues[4].end-=.2,
    ()=>cues.reverse(),()=>CHS.A1.qa.gaps=[[0,10],[90,120]],
    ()=>S.digitalMarks=[epoch],()=>S.eventMarkGroups[0]='conn',()=>S.eventMarks=[],()=>node.clientWidth-=20
  ]){
    action();draw(0);frames.push(snapshot());
  }
  draw(-.7);frames.push(snapshot());
  outputs.overview=stamp(frames);
};
