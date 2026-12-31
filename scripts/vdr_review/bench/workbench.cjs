// SPDX-License-Identifier: MIT
'use strict';
// Run the page's main script and drive its bound controls. Test data paths,
// editing, playback, camera selection and real downloads. The shell has no
// IndexedDB, Leaflet, native audio/image decoder or browser rendering engine.
const assert=require('node:assert/strict'),vm=require('node:vm');
const {resolveObjectURL}=require('node:buffer');
const pad=n=>String(n).padStart(2,'0');

// JCY-1800 style screen record. A different single-pixel PNG each time.
function screen(minute,second) {
  const {crc32,deflateSync}=require('node:zlib');
  function chunk(name,data) {
    const bytes=Buffer.alloc(12+data.length);
    bytes.writeUInt32BE(data.length);bytes.write(name,4);bytes.set(data,8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);
    return bytes;
  }
  const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0])),
    chunk('IDAT',deflateSync(Buffer.from([0,60*minute+second,32,128]))),
    chunk('IEND',Buffer.alloc(0))]);
  const header=Buffer.alloc(32);
  header.write('VoyageDtRec ');header.set([100,1,1,0,minute,second],12);
  header.writeUInt32BE(2+png.length,26);header.write('\r\n',30);
  return {file:new Blob([header,png,'\r\n']),png,path:'s/Visual/200001010000/R_'+pad(minute)+pad(second)+'00.dat'};
}

// The app writes uncompressed, known-length ZIP entries. Check every
// member's CRC, the checksum list and both references to each exported WAV.
function checkArchive(bytes,bundle,digest) {
  const entries=new Map();let p=0;
  while(bytes.readUInt32LE(p)===0x04034b50){
    const n=bytes.readUInt32LE(p+18),len=bytes.readUInt16LE(p+26);
    const name=bytes.toString('utf8',p+30,p+30+len),crc=bytes.readUInt32LE(p+14);
    p+=30+len+bytes.readUInt16LE(p+28);
    const data=bytes.subarray(p,p+n);p+=n;
    assert.equal(require('node:zlib').crc32(data),crc);
    entries.set(name,data);
  }
  // Lines on three channels: the subtitles and the sound of each. The sound of one channel has its subtitles with it too.
  assert.equal(entries.size,bundle?18:4);
  const sounds=[...entries].filter(([k])=>k.endsWith('.wav'));
  assert.equal(sounds.length,bundle?3:1);
  for(const [name,wav] of sounds){
    const base=name.slice(0,-4),hash=digest(wav);
    assert.ok(entries.get(base+'.srt').toString().includes(' --> '));
    const manifest=JSON.parse(entries.get(base+'_來源清單.json'));
    const rate=manifest.sample_rate,lost=name.includes('_A2_')?60:0;   // A2 has no second minute
    const alignment=JSON.parse(entries.get(base+'_轉錄時間對照.json'));
    assert.equal(manifest.output_wav_sha256,hash);
    assert.equal(alignment.audio_sha256,hash);
    assert.equal(alignment.time_correction.offset_s,1.5);
    assert.equal(manifest.screen_selection.units[0].frame_count,16);
    assert.equal(manifest.zero_filled_samples,lost*rate);
    assert.equal(wav.length,44+240*rate*2);
    assert.equal(wav.subarray(44+60*rate*2,44+120*rate*2).some(Boolean),!lost);
  }
  if(bundle){
    const sums=entries.get('SHA256SUMS.txt').toString().trim().split(/\r?\n/);
    assert.equal(sums.length,17);
    for(const line of sums){
      const [hash,key]=line.split('  ');
      assert.equal(digest(entries.get(key)),hash);
    }
  }
}

module.exports=async function workbench({app,html,epoch,series,digest,stamp,now,measure,record,outputs,counts}) {
  const {get,El,fake2d,original,storage,timers,downloads}=require('./controls.cjs')(epoch,counts);
  const log=require('./navigation.cjs').makeLogs({series,epoch,digest});
  window.location={protocol:'file:'};
  document.documentElement=new El('html');
  globalThis.getComputedStyle=()=>({position:'sticky'});
  // These fixed-size controls never receive browser layout or style mutations.
  globalThis.ResizeObserver=globalThis.MutationObserver=class {observe(){} disconnect(){}};
  globalThis.requestAnimationFrame=f=>setImmediate(f);
  globalThis.cancelAnimationFrame=clearImmediate;
  globalThis.setInterval=()=>0;
  globalThis.innerHeight=900;
  globalThis.devicePixelRatio=1;
  const body=html.slice(html.indexOf('<body'),html.indexOf('<script>const BUILD_INFO='));
  for(const [,tag,attrs,id] of body.matchAll(/<(\w+)\b([^>]*?\bid="([^"]+)"[^>]*)>/g)){
    const el=get(id);el.tagName=tag.toUpperCase();
    if(tag==='canvas')for(const k of ['width','height'])el[k]=+attrs.match(new RegExp(k+'="(\\d+)"'))?.[1]||300;
    el.value=attrs.match(/value="([^"]*)"/)?.[1]||'';
    for(const key of ['open','checked','hidden','disabled'])el[key]=attrs.split(/\s+/).includes(key);
  }
  for(const [,id,content] of body.matchAll(/<select\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g))get(id).innerHTML=content;
  for(const key of ['arc','closePath','fill','setLineDash','rotate','roundRect','translate','scale','setTransform'])fake2d[key]=()=>{};
  storage.set('vdrreview:basemap','blank');
  function layer(arg,options={}){
    const members=new Set(options.layers);
    const o={options,addTo(map){map.members.add(o);return o},getContainer:()=>get('map'),getElement:()=>null,expand(){},collapse(){},
      members,hasLayer:l=>members.has(l),removeLayer(l){members.delete(l);return o},clearLayers(){members.clear();return o},
      setLatLngs(points){o.points=points;return o},setLatLng(point){o.point=point;return o},_layerControlInputs:[]};
    for(const k of ['on','panTo','setView','bindTooltip','unbindTooltip','setTooltipContent','addBaseLayer','addOverlay','invalidateSize','remove','setStyle'])o[k]=()=>o;
    // An unlaid-out map: the off-screen hint for the chosen vessel stays hidden, and labels start empty (#73).
    o.getSize=()=>({x:0,y:0});o.getTooltip=()=>null;
    o.latLngToContainerPoint=o.latLngToLayerPoint=()=>({x:0,y:0,equals:()=>false});
    o.createPane=()=>({style:{}});
    return o;
  }
  // Map extras (grid pane, scale bar) need only to be accepted here.
  global.L={control:{layers:layer},Control:{extend:()=>function(){this.addTo=()=>this}},Canvas:Object.assign(class {},{extend:()=>class {}})};
  for(const k of ['polygon','polyline','map','tileLayer','layerGroup','marker','divIcon','circleMarker'])L[k]=layer;
  // The map's own menu, and in it the choices for vectors and the trail.
  const layerList=new El('section'),choice={checked:false,value:'3'};
  get('map').querySelector=selector=>selector==='.leaflet-control-layers-list'?layerList:null;
  get('mapDraw').querySelector=()=>choice;
  const au=get('au');
  Object.assign(au,{currentTime:0,paused:true,readyState:4,playbackRate:1,volume:1,
    load(){if(this.src)setImmediate(()=>this.fire('loadedmetadata'))},
    async play(){this.paused=false;this.fire('playing')},pause(){this.paused=true}});
  // Where the panels stand is browser layout, which this shell does not have.
  VDRLayout.init=()=>({reveal(){},back(){}});
  // Observe the real panel's load state without changing how it selects or reads a picture.
  const createRadar=VDRRadarView.create;
  let radar;
  VDRRadarView.create=deps=>(radar=createRadar(deps));
  vm.runInThisContext(app.slice(app.indexOf('// VDR 核聽工具主程式')),{filename:'main.js'});
  const files=[],pngs=[],n=4;
  function attach({file,path}){
    const f=new File([file],path.split('/').at(-1),{lastModified:epoch});
    Object.defineProperty(f,'webkitRelativePath',{value:path});files.push(f);
  }
  for(let i=0;i<n;i++){
    for(const ch of ['A1','A2','C1'])if(ch!=='A2'||i!==1)attach(record(ch,i));
    for(let j=0;j<60;j+=15){const s=screen(i,j);attach(s);pngs.push(digest(s.png))}
    attach({file:log(i).file,path:'s/Log/2000010100'+pad(i)+'/L0'+pad(i)+'0000.log'});
  }
  get('fdir').files=files;
  await measure('selectFolder',()=>get('fdir').onchange({target:get('fdir')}));
  assert.ok(!get('loadbtn').disabled,get('dirsum').innerHTML);
  outputs.dir=stamp(get('dirsum').innerHTML);

  await measure('load',()=>get('loadbtn').onclick());
  assert.ok(globalThis.__vdrReview&&!get('loadmsg').innerHTML,get('loadmsg').innerHTML);
  const {player,store,channels}=__vdrReview;
  assert.deepEqual(Object.keys(channels),['A1','A2','C1']);
  assert.equal(player.duration,240);
  get('radarDetails').open=true;get('radarDetails').ontoggle();
  get('waveDetails').open=true;get('waveDetails').fire('toggle');
  const img=get('radarGrid').children[0].children[1],unit=radar.units[0];
  assert.equal(unit.img,img);
  const sleep=ms=>new Promise(r=>original.setTimeout(r,ms));
  async function settled() {
    const start=now();await sleep(3);
    for(;;){
      // The previous picture stays visible during playback. Even img.src can change before decode() finishes.
      if(unit.error)throw unit.error;
      const ready=!img.hidden&&!unit.coming&&!!unit.url&&unit.url===img.src;
      const s=store.stats();if(!s.activeEnvelopeRequests&&!s.activeDecoders&&!player.seeking&&ready)break;
      if(now()-start>25000)throw Error(JSON.stringify({...s,pictureReady:ready}));
      await sleep(4);
    }
    if(player.error)throw player.error;
  }
  const flush=()=>{for(const [key,{f,d}] of timers)if(d<=350){timers.delete(key);f()}};
  const fields=['ch','map','mapstatus','radarCap_R1','radarState_R1','edprog','shipNow','playbtn','playelapsed',
    'rawCount','rawBody','eventList','conningList','edcomposer','edcomposeTime','tcbtn','datast','exportStart',
    'exportEnd','wstart','wend','sessioninfo','other','dirsum','edwaveStatus','edwaveRange'];
  const snapshot=()=>stamp(fields.map(k=>{
    const e=get(k);return [k,e.value,e.hidden,e.title,e.className,e.textContent,e.innerHTML,e.dataset,e.attributes];
  }));
  const states=outputs.states=[];
  get('edwaveScale').value='300';get('edwaveScale').onchange();
  get('rawDetails').open=true;get('rawDetails').ontoggle();
  await measure('waves',settled);flush();states.push(snapshot());
  assert.ok(get('map').dataset.shipLat);
  assert.match(get('rawBody').innerHTML,/GPRMC/);
  const audio=outputs.audio=[],screens=outputs.screens=[];
  async function readAudio(){
    const b=resolveObjectURL(au.src);
    assert.equal(b.type,'audio/wav');
    audio.push(digest(Buffer.from(await b.arrayBuffer())));
    const png=digest(Buffer.from(await resolveObjectURL(img.src).arrayBuffer()));
    assert.equal(png,pngs[Math.floor(player.currentTime/15)]);
    screens.push(png);
  }
  await readAudio();
  function compose(text){
    const box=document.activeElement=get('edcompose');
    box.fire('compositionstart');
    for(const c of text){box.value+=c;au.currentTime+=.125;au.fire('timeupdate');box.fire('input')}
    box.fire('compositionend');
    box.fire('keydown',{key:'Enter',preventDefault(){},stopPropagation(){}});
    document.activeElement=document.body;
  }
  await measure('playing',async()=>{
    await player.play();
    for(let i=0;i<10;i++){
      au.currentTime=1+i*5;au.fire('timeupdate');
      compose('測試 '+i+' "<&');
    }
    au.fire('ended');
    if(player.seeking)await player.prepare();
    player.pause();
  });
  assert.equal(get('edlist').children.length,10);
  assert.equal(player.currentTime,60);await settled();await readAudio();flush();states.push(snapshot());
  for(const [ch,time] of [['A2',75],['C1',200.25],['A1',145.125],['A2',87]]){
    get('ch').value=ch;get('ch').fire('change');
    if(player.seeking)await player.prepare();
    get('seek').oninput({target:{value:time}});
    if(player.seeking)await player.prepare();
    assert.equal(player.currentTime,time);
    assert.equal(player.channel,ch);
    compose('合成 '+ch+' '+time);
    await settled();await readAudio();flush();states.push(snapshot());
  }
  get('events').value='08:01:15 Synthetic, "mark"\n08:03:12 Example';get('events').oninput();
  get('tcofs').value='1.5';get('tcbasis').value='synthetic';get('tcok').onclick();
  await settled();flush();states.push(snapshot());
  for(const locale of ['ja','en','zh-CN','zh-TW']){
    get('uiLanguage').value=locale;get('uiLanguage').onchange();
    assert.equal(VDRI18n.getLocale(),locale);
    flush();states.push(snapshot());
  }
  // The two 08:xx notes fall inside the recording in UTC+8. Elsewhere their dates can be unclear.
  // Older builds export directly. Follow the check when shown, without changing the input or the measured files.
  const handoff=get('handoffDialog');
  handoff.showModal=()=>{assert.ok(!handoff.open);handoff.open=true};
  handoff.close=()=>{handoff.open=false;handoff.onclose()};
  counts.handoffChecks=0;
  async function bundle(){
    await get('exBundle').onclick();
    if(!handoff.open)return;
    assert.equal(downloads.length,0);
    assert.match(get('handoffPreview').innerHTML,/ZIP/);
    counts.handoffChecks++;
    await get('packNow').onclick();
    assert.ok(!handoff.open);
  }
  for(const id of ['saveP','exCsv','exReport','exSrt','exBundle','exportWhole','saveP']){
    const key=outputs[id]?id+'2':id;
    await measure(key,id==='exBundle'?bundle:()=>get(id).onclick());
    assert.equal(downloads.length,1,get('edsave').textContent+' '+get('exportstatus').innerHTML);
    const [name,b]=downloads.pop(),bytes=Buffer.from(await b.arrayBuffer());
    outputs[key]=[name,bytes.length,digest(bytes)];
    if(id==='saveP'){
      const data=JSON.parse(bytes.toString().replace(/^\uFEFF/,''));
      assert.equal(data.state.A1.length,11);
      assert.equal(data.state.C1.length,1);
      assert.equal(data.state.A2.length,2);
      assert.equal(data.extra.time_offset_s,1.5);
    }
    if(id==='exBundle'||id==='exportWhole')checkArchive(bytes,id==='exBundle',digest);
  }
  outputs.recovery=stamp([...storage]);
  player.destroy();store.destroy();
};
