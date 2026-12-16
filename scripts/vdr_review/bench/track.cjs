// SPDX-License-Identifier: MIT
'use strict';
module.exports=async function(hours,{times,counts,outputs,epoch,measure,digest,stamp,section,series}){
  const duration=3600*hours;
  const start=epoch/1000;
  const lat=s=>15+0.03*Math.sin(s/800),lon=s=>DSP.wrapLon(179.7+s*0.000015);
  const own=series(duration+1,s=>[epoch+s*1000,lat(s),lon(s)]);
  const nav={points:{hdg:{t:Float64Array.from(own,p=>p[0]+100),v:Float64Array.from(own,(_,s)=>s%360)}}};
  const ais={positions:{},statics:{}};
  const dim={A:71,B:22,C:7,D:7};
  for(let i=0;i<32;i++){
    const key='track'+String(i).padStart(2,'0');
    ais.statics[key]={...dim};
    ais.positions[key]=series(duration/10+1,j=>{
      const s=j*10;
      return [epoch+s*1000,lat(s)+i*0.0009+Math.sin(j/24)*0.001,
        DSP.wrapLon(lon(s)+0.006+i*0.001+Math.cos(j/80)*0.004),12,13,j%360];
    });
  }
  const create=Function('ais','nav','own','T0','DUR',
    section("function aisTrack(","// Times without a zone")+
    'const S={},OFS=0,W0=T0*1000,W1=W0+DUR*1000,ownM=null,ownSt=ais.statics.track00;'+
    'const nodes={other:{value:"",options:Array.from({length:26},()=>({}))},aisSource:{value:"vdr-first"},map:{dataset:{}},fixed:{checked:false},ghost:{value:0}};'+
    'const $=id=>nodes[id]??={value:({A:71,B:22,C:7,D:7})[id[1]]},tr=(k,p)=>k+JSON.stringify(p),esc=x=>x;'+
    section("const ownHdgAt =","  refreshCandidates();")+
    section("  const setDims =","  // 事件標記與設定")+
    section("  let H = [],","  function renderSetSummary(")+
    'let min;function renderSetSummary(od,td,mn){min=mn} function drawOtherStatic(){} function tick(){}'+
    'let lastTrail=null;const map={hasLayer:()=>true},ownMarker={setLatLng(){},getElement(){}},ownPoly={setLatLngs(){}},othPoly=ownPoly,'+
    'ghosts={clearLayers(){}},trail={setLatLngs(line){lastTrail=line}},hullLL=(lat,lon,h,d)=>DSP.hullXY(lon,lat,h,d),queryMs=t=>Math.round(t*1e6)/1000;'+
    section("  function hAt(","  // ---- 音訊")+
    'return {refreshCandidates,cands,recalc,choose(m){osel.value=m; otherChanged()},get track(){return H},get min(){return min},drawMap,get trail(){return lastTrail},nodes};');
  const m=create(ais,nav,own,start,duration);
  await measure('candidates',()=>m.refreshCandidates());
  outputs.candidates=stamp([m.cands,m.nodes.other]);
  await measure('ownTrack',()=>m.recalc());
  m.choose('track03');
  await measure('hullTrack',()=>m.recalc());
  counts.trackSamples=m.track.length;
  const packed=new Float64Array(m.track.length*8);
  for(let i=0;i<m.track.length;i++){
    const r=m.track[i];packed.set(r.slice(0,5),i*8);
    if(r[5])packed.set(r[5],i*8+5);
  }
  outputs.track=[digest(packed),m.min];
  const trail=[];
  await measure('map120',()=>{
    for(let i=0;i<120;i++)trail.push([m.drawMap(start+duration-121+i+.5),m.trail]);
  });
  outputs.map=stamp(trail);
};
