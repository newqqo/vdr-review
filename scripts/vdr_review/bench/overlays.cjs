// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');

// Exercise the real grouping, layer ordering and tooltip formatting before
// Leaflet renders the layers. Record every marker and line in input order.
module.exports=async function overlays(hours,{series,section,measure,stamp,outputs,counts,epoch}){
  // Builds since 1.31 draw these layers in ownHistory(), so that AIS files can be added after loading.
  let history='';
  try{history=section('const history = [];\n  function ownHistory()','// The grid follows the basemap');}catch{}
  const create=Function('track','TZ','W0',[
    'const S={csv:{tracks:{own:track}}},ownM="own",tz=()=>TZ,pad=n=>String(n).padStart(2,"0"),map=Object.assign([],{on(){},hasLayer:g=>map.includes(g)}),ownMid=[0,0,180];',
    section('  const near = (lat, lon)','  const map = L.map('),
    'const layerControl={addOverlay(g,name){over[name]=g}};',
    "const tr=(k,p)=>VDRI18n.t('appui.'+k,p);",
    section('function fmtDT(ms)', 'function parseDT(s)'),
    section('const esc = (v) => String(v ??', '// 聲道名稱'),
    // The points of a day are a group inside the group of the day.
    'const L={layerGroup:()=>({marks:[],clearLayers(){this.marks.length=0},addTo(to){if(to===map)map.push(this);else to.marks=this.marks;return this}}),',
    'polyline:(coords,style)=>({addTo(g){g.line=[coords,style]}}),',
    'circleMarker:(point,style)=>({bindTooltip(fn){return {addTo(g){g.marks.push([point,style,fn])}}}})};',
    section('const over = {}, overlayLabels =', '// Light latitude and longitude lines'),
    history,
    'return [Object.keys(over),overlayLabels.map(l=>[l.key,l.day]),map];'
  ].join('\n'));
  const points=series(hours*1200,i=>[epoch+3000*i,10+Math.sin(i/250)/100,
    DSP.wrapLon(179.6+i/90000),12,41,i%5?i%360:null]);
  counts.positions=points.length;
  const result=await measure('dayOverlays',()=>create(points,19800,epoch+86400000));
  const marks=result[2].reduce((n,g)=>n+g.marks.length,0);
  assert.ok(points.length<=20000?marks===points.length:marks>5000&&marks<=20000,marks+' points drawn for '+points.length+' positions');
  counts.layers=result[2].length;
  outputs.overlays=stamp(result);
  VDRI18n.setLocale('ja');
  outputs.tooltips=stamp(result[2].map(g=>g.marks.map(m=>m[2]())));
};
