// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');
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
  const nodes={other:{value:'',options:Array.from({length:27},()=>({}))},aisSource:{value:'vdr-first'},map:{dataset:{}},
    fixed:{checked:false},follow:{checked:false},dist:{}};
  for(const p of ['o','t'])for(const k of 'ABCD')nodes[p+k]={value:''};
  const queryMs=t=>Math.round(t*1e6)/1000,ownMid=own[own.length>>1],MLAT=111132;
  const view={$:id=>nodes[id]??null,tr:(k,p)=>k+JSON.stringify(p),esc:x=>x,rawText(){},fmtClock:String,S:{},T0:start,DUR:duration,queryMs,
    timeAt:s=>start+s,reviewStart:()=>epoch,reviewEnd:()=>epoch+duration*1000,
    ais,own,ownM:null,ownSt:ais.statics.track00,ownMid,MLAT,ownHdgAt:s=>VDR.navNearestAt(nav,'hdg',s*1000,3000)?.value??null};
  // The vessel module runs as built. The map module needs Leaflet, so only its position, hull and trail drawing is cut out.
  const vessels=VDRVesselsView.create({...view,afterModel(){}});
  const drawing=Function('deps',
    'const {$,tr,esc,own,ownMid,MLAT,queryMs,ownHdgAt,dims,samples,hAt}=deps;let hulls=[],lastGhostKey="",trailEnd=0;'+
    'const shape=()=>({at:null,setLatLngs(ll){this.at=ll},setLatLng(ll){this.at=ll},setStyle(){},getElement(){},addTo(){}});'+
    'const map={hasLayer:()=>true},fleet=null,ownAt=ms=>DSP.interp(own,ms,10000),vectorMin=0,picked=()=>20,ownVector=shape(),ownMarker=shape(),ownPoly=shape(),othPoly=shape(),trail=shape(),ghosts={clearLayers(){hulls=[]}};'+
    'const L={polygon:ll=>({addTo(){hulls.push(ll)}})},drawTargets=()=>{},drawStations=()=>{},drawOther=()=>{},showBackToShip=()=>{};'+
    section('  const near = (lat, lon)','  const map = L.map(')+
    section('  const hullLL = (lat','  const ownPoly =')+
    section('  function drawMap(t) {','  // After a language change:')+
    // Of a moment the figures are compared: time, place, heading and distance, and place and heading of the other vessel.
    'return t=>{const s=drawMap(t);return [s&&[...s.slice(0,5),s[5]&&s[5].slice(0,3)],ownMarker.at,ownPoly.at,othPoly.at,trail.at,hulls]};')({...view,...vessels});
  const m={refreshCandidates:vessels.refreshCandidates,recalc:vessels.recalc,drawMap:drawing,nodes,
    choose(k){vessels.osel.value=k;vessels.otherChanged()},get track(){return vessels.samples()}};
  await measure('candidates',()=>m.refreshCandidates());
  outputs.candidates=stamp(m.nodes.other);
  await measure('ownTrack',()=>m.recalc());
  m.choose('track03');
  await measure('hullTrack',()=>m.recalc());
  assert.ok(m.track.every(r=>r[4]!=null));
  counts.trackSamples=m.track.length;
  const packed=new Float64Array(m.track.length*8);
  for(let i=0;i<m.track.length;i++){
    const r=m.track[i];packed.set(r.slice(0,5),i*8);
    if(r[5])packed.set(r[5].slice(0,3),i*8+5);
  }
  outputs.track=digest(packed);
  const trail=[];
  await measure('map120',()=>{
    for(let i=0;i<120;i++)trail.push(m.drawMap(start+duration-121+i+.5));
  });
  outputs.map=stamp(trail);
};
