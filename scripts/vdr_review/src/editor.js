// 逐字稿核聽編輯面板：播放時間＝本次時段開始後的秒數（與匯出的 WAV 同基準）。
// ctx：{au, sel, channels:[...], T0（UTC秒）, LT（時區秒）, ENV:{ch:Uint8Array}, ENVR, VHF:{ch:[[s,e]]}, KEY, NAME, wav(ch)->{blob,rate}, extra:{get,set}}
(function (root) {
'use strict';
if(typeof module!=='undefined'&&module.exports){require('./i18n_editor.js');if(typeof globalThis.VDRI18n==='undefined')globalThis.VDRI18n=require('./i18n.js');}
const tr=(key,params)=>VDRI18n.t('editor.'+key,params);
function editorError(key,params={},paramKeys={}){const error=new Error(tr(key,params));error.i18nKey='editor.'+key;error.i18nParams=params;error.i18nParamKeys=paramKeys;return error;}
const errorText=error=>VDRI18n.errorText(error);
/** @type {typeof import('./heard.js')} */
const HEARD=typeof module!=='undefined'&&module.exports?require('./heard.js'):root.VDRHeard;
/** @type {typeof import('./stretch.js')} */
const STRETCH=typeof module!=='undefined'&&module.exports?require('./stretch.js'):root.VDRStretch;
// A speaker-suggestion file is outside input: check every entry before it replaces the current
// suggestions, so accepting one can never write an invalid speaker that blocks saving.
function checkSuggestions(d){
 const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v),num=v=>typeof v==='number'&&Number.isFinite(v);
 const bad=detail=>{throw editorError('suggestionsInvalid',{detail});};
 if(!plain(d)||!plain(d.suggestions))bad('suggestions');
 if(d.method!==undefined&&(typeof d.method!=='string'||d.method.length>200))bad('method');
 let count=0;
 for(const [ch,entries] of Object.entries(d.suggestions)){
  const at='suggestions.'+ch.slice(0,40);
  if(!ch||ch.length>40||!plain(entries))bad(at);
  for(const [id,g] of Object.entries(entries)){
   const here=at+'.'+id.slice(0,20);
   if(!/^[1-9]\d{0,15}$/.test(id))bad(here);
   if(!plain(g)||typeof g.spk!=='string'||!g.spk.trim()||g.spk.length>1000)bad(here+'.spk');
   if(!num(g.score))bad(here+'.score');
   if(g.margin!=null&&!num(g.margin))bad(here+'.margin');
   if(g.confident!==undefined&&typeof g.confident!=='boolean')bad(here+'.confident');
   if(++count>1000000)bad('suggestions');
  }
 }
 return count;
}
// File writes are explicit. Browser recovery never counts as a saved case file.
function createFileSession(writer){
 let revision=0,savedRevision=0,handle=null,busy=false,generation=0,seen=new Set(),earlier=false,lost='';
 // seen: the contents of the case file that are on screen or were looked at. Anything else in it was saved there by somebody else.
 // earlier: the file is known from before the page was loaded again, and was not opened or saved into since.
 // lost: the name of a case file that is gone. The next one gets another name, as choosing a file that is there empties it.
 return {
  changed(){revision++;},dirty:()=>revision!==savedRevision,handle:()=>handle,earlier:()=>earlier,
  replace(h=null,mark=''){revision++;savedRevision=revision;handle=h;generation++;earlier=false;lost='';seen=new Set(mark?[mark]:[]);},
  saw(mark){if(mark)seen.add(mark);},
  // Lines of another file were added: the case file stays the same, and what was in the other one is on screen now.
  merged(mark){revision++;generation++;if(mark)seen.add(mark);},
  recall(h,mark){handle=h;earlier=true;seen=new Set([mark]);},
  drop(name){handle=null;earlier=false;lost=name;},
  // Opened from where it is now: saving goes on in it.
  lost:()=>!handle&&!!lost,found(h){if(!handle&&lost&&h){handle=h;lost='';}},
  keep:()=>({handle,earlier,seen:new Set(seen)}),
  restore(kept){revision++;generation++;handle=kept.handle;earlier=kept.earlier;seen=new Set(kept.seen);},
  async save(name,data){
   if(busy)return {saved:false,busy:true};
   busy=true;const at=revision,started=generation;
   if(!handle&&lost===name)name=name.replace(/(\.vdr)?\.json$|$/,'_2$&');
   try{const result=await writer({name,data,handle,seen,isCurrent:()=>started===generation,writing:mark=>{if(mark&&started===generation)seen.add(mark);}});
    if(started!==generation)return {...result,superseded:true};
    if(result.saved){handle=result.handle;earlier=false;lost='';if(result.mark)seen.add(result.mark);if(revision===at)savedRevision=at;}
    return result;
   }finally{busy=false;}
  }
 };
}
// Query the time range without sorting the transcript itself. A long earlier
// cue may overlap many shorter ones. Prefix maxima include all such cues in
// the binary search. Drawing and follow-playback use original list order.
function cueIndex(arr){
 const positions=new Map();
 let ordered=true;
 for(let i=0;i<arr.length;i++){
  positions.set(arr[i].id,i);
  if(i&&arr[i].start<arr[i-1].start)ordered=false;
 }
 const timed=ordered?arr:arr.slice().sort((a,b)=>a.start-b.start);
 const ends=new Float64Array(timed.length);
 let end=-Infinity;
 for(let i=0;i<timed.length;i++)ends[i]=end=Math.max(end,timed[i].end);
 function between(a,b){
  let lo=0,hi=ends.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(ends[mid]<a)lo=mid+1;else hi=mid;}
  const hits=[];
  for(let i=lo;i<timed.length&&timed[i].start<=b;i++)if(timed[i].end>=a)hits.push(timed[i]);
  if(!ordered)hits.sort((x,y)=>positions.get(x.id)-positions.get(y.id));
  return hits;
 }
 return {positions,between,length:arr.length};
}
// A placeholder time is settled once the person moves it; until then the entry stays unconfirmed.
function settleTimings(previous,state){
 const changed=[];
 for(const [ch,arr] of Object.entries(state)){
  const prior=previous[ch]||[];
  let old=prior instanceof Map?prior:null;
  for(let i=0;i<arr.length;i++){
   const c=arr[i];
   let p=prior[i];
   // Ordinary edits preserve order. Only build a map on structural changes.
   if(!p||p.id!==c.id){
    if(!old)old=new Map(prior.map(item=>[item.id,item]));
    p=old.get(c.id);
   }
   if(!c.timing_review)continue;
   if(p&&(p.start!==c.start||p.end!==c.end)){c.timing_origin={...c.timing_review,resolution:'time_adjusted_in_editor'};delete c.timing_review;c.st=1;changed.push(c);}
   else if(c.st!==0){c.st=0;changed.push(c);}
  }
 }
 return changed;
}
// SRT times are relative to the audio handed to the transcription service, not
// necessarily the current review window. Parse the whole file before any edit.
function parseSrt(text){
 if(typeof text!=='string'||text.length>20000000||text.includes('\u0000'))throw editorError('srtInvalid');
 const input=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
 if(!input)throw editorError('srtEmpty');
 const blocks=input.split(/\n(?:[ \t]*\n)+/),got=[];
 if(blocks.length>200000)throw editorError('srtTooMany');
 for(let i=0;i<blocks.length;i++){
  const lines=blocks[i].trim().split('\n'),k=lines.findIndex(l=>l.includes('-->'));
  if(k<0||k>1||(k===1&&(!/^\d+$/.test(lines[0].trim())||lines[0].trim().length>1000)))throw editorError('srtBlockInvalid',{number:i+1});
  const m=/^\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*$/.exec(lines[k]);
  if(!m)throw editorError('srtTimeFormat',{number:i+1});
  const g=m.slice(1).map(Number),s=g[0]*3600+g[1]*60+g[2]+Number(m[4].padEnd(3,'0'))/1000,
   e=g[4]*3600+g[5]*60+g[6]+Number(m[8].padEnd(3,'0'))/1000;
  // A zero-length entry (end = start) is common in AI transcripts: it is kept and flagged for timing review on
  // import. A minute or second above 59, an end before the start, or an absurd time still stops the import.
  const reason=g[1]>59||g[2]>59||g[5]>59||g[6]>59?'srtReasonSixty':!Number.isFinite(s)||!Number.isFinite(e)||e>3155760000?'srtReasonRange':e<s?'srtReasonReversed':null;
  if(reason)throw editorError('srtTimeInvalid',{number:i+1,line:lines[k].trim().slice(0,80),reason:tr(reason)},{reason:'editor.'+reason});
  const body=lines.slice(k+1).join('\n').trim();
  // An arrow inside a text ("270 --> 280") is text; a line that begins like a time is the next entry, without the empty line before it.
  if(/^\s*\d+:\d{2}:\d{2}.*-->/m.test(body)||body.length>1000000)throw editorError('srtBodyInvalid',{number:i+1});
  got.push({s,e,text:body,no:k===1?lines[0].trim():null});
 }
 return got;
}
async function readSrtFile(file){
 // Hash the original bytes, including BOM and line endings, before decoding.
 // Re-encoding File.text() would identify a different file in those cases.
 if(!file||typeof file.arrayBuffer!=='function'||file.size>20000000)throw editorError('srtInvalid');
 const bytes=await file.arrayBuffer();
 if(!(bytes instanceof ArrayBuffer)||bytes.byteLength>20000000)throw editorError('srtInvalid');
 const projectApi=typeof module!=='undefined'&&module.exports?require('./project.js'):root.VDRProject;
 const srt_sha256=await projectApi.sha256(bytes);
 return {got:parseSrt(new TextDecoder('utf-8').decode(bytes)),srt_sha256,srt_bytes:bytes.byteLength};
}
function receiptUtc(value,labelKey){
 const label=tr(labelKey),paramKeys={label:'editor.'+labelKey};
 if(typeof value!=='string')throw editorError('utcRequired',{label},paramKeys);
 const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
 if(!m)throw editorError('utcZRequired',{label},paramKeys);
 const [y,mo,d,h,mi,se]=m.slice(1,7).map(Number),t=Date.parse(value),v=new Date(t);
 if(y<100||!Number.isFinite(t)||v.getUTCFullYear()!==y||v.getUTCMonth()!==mo-1||v.getUTCDate()!==d||h>23||mi>59||se>59)
  throw editorError('utcInvalid',{label},paramKeys);
 return t/1000;
}
function validateTranscriptionReceipt(data,recordingId,channels){
 const object=v=>v&&typeof v==='object'&&!Array.isArray(v),hash=/^[a-f0-9]{64}$/i;
 if(!object(data)||data.kind!=='vdr-transcription-export'||data.version!==1)throw editorError('receiptUnsupported');
 if(!hash.test(recordingId||'')||!hash.test(data.recording_id||'')||data.recording_id.toLowerCase()!==recordingId.toLowerCase())
  throw editorError('receiptForeign');
 if(typeof data.channel!=='string'||! /^[ACMV][1-9][0-9]?$/.test(data.channel)||!Array.isArray(channels)||!channels.includes(data.channel))
  throw editorError('receiptChannelMissing');
 const start=receiptUtc(data.source_start_utc,'sourceStart'),end=receiptUtc(data.source_end_utc,'sourceEnd');
 if(end<=start)throw editorError('receiptRangeInvalid');
 if(!Number.isFinite(data.display_tz_hours)||Math.abs(data.display_tz_hours)>14)throw editorError('receiptZoneInvalid');
 const correction=data.time_correction;
 if(!object(correction)||!Number.isFinite(correction.offset_s)||Math.abs(correction.offset_s)>3600||
  typeof correction.basis!=='string'||correction.basis.length>10000||correction.basis.includes('\u0000')||(correction.offset_s&&!correction.basis.trim()))
  throw editorError('receiptCorrectionInvalid');
 if(data.corrected_start_utc!=null&&Math.abs(receiptUtc(data.corrected_start_utc,'correctedStart')-start-correction.offset_s)>0.001)
  throw editorError('receiptCorrectionMismatch');
 if(typeof data.audio_file!=='string'||!data.audio_file.trim()||data.audio_file.length>1000||/\u0000/.test(data.audio_file)||!hash.test(data.audio_sha256||''))
  throw editorError('receiptAudioMissing');
 return {kind:data.kind,version:1,recording_id:recordingId.toLowerCase(),channel:data.channel,
  source_start_utc:new Date(start*1000).toISOString(),source_end_utc:new Date(end*1000).toISOString(),
  display_tz_hours:data.display_tz_hours,corrected_start_utc:new Date((start+correction.offset_s)*1000).toISOString(),
  time_correction:{offset_s:correction.offset_s,basis:correction.basis},audio_file:data.audio_file,audio_sha256:data.audio_sha256.toLowerCase()};
}
const timingHelpKey=c=>c.timing_review?.reason==='srt_zero_duration'?'timingHelpSrt':'timingHelp';
function srtAlignment(got,options){
 const o=options||{};
 if(!Array.isArray(got)||!got.length||got.some(c=>!Number.isFinite(c.s)||!Number.isFinite(c.e)||c.s<0||c.e<c.s))throw editorError('subtitleRangeInvalid');
 const offset=o.offsetSeconds==null?0:o.offsetSeconds;
 if(!Number.isFinite(o.t0)||!Number.isFinite(offset)||Math.abs(offset)>3600||
  !Number.isFinite(o.displayTzHours)||Math.abs(o.displayTzHours)>14||!Array.isArray(o.channels)||!o.channels.includes(o.channel))
  throw editorError('recordingSettingsInvalid');
 let zero,receipt=null;
 if(o.receipt){
  receipt=validateTranscriptionReceipt(o.receipt,o.recordingId,o.channels);
  if(receipt.channel!==o.channel)throw editorError('receiptChannelMismatch');
  zero=Date.parse(receipt.source_start_utc)/1000;
  const length=(Date.parse(receipt.source_end_utc)-Date.parse(receipt.source_start_utc))/1000;
  if(got.some(c=>c.e>length+0.01))throw editorError('srtExceedsAudio');
 }else{
  // datetime-local normalizes an exact minute to YYYY-MM-DDTHH:mm even when
  // step permits milliseconds. Only seconds may be omitted; never the date.
  const m=/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(String(o.localStart||'').trim());
  if(!m)throw editorError('localStartRequired');
  const [y,mo,d,h,mi,se]=m.slice(1,7).map(x=>Number(x||0)),ms=+(m[7]||'0').padEnd(3,'0'),t=Date.UTC(y,mo-1,d,h,mi,se,ms),v=new Date(t);
  if(y<100||v.getUTCFullYear()!==y||v.getUTCMonth()!==mo-1||v.getUTCDate()!==d||h>23||mi>59||se>59)throw editorError('localStartInvalid');
  zero=t/1000-o.displayTzHours*3600-offset;
 }
 const shift=zero-o.t0;
 if(got.some(c=>Math.abs(c.s+shift)>3155760000||Math.abs(c.e+shift)>3155760000))throw editorError('alignmentOutOfRange');
 return {shift,zero_utc:new Date(zero*1000).toISOString(),receipt,
  start:got.reduce((n,c)=>Math.min(n,c.s),Infinity)+shift,end:got.reduce((n,c)=>Math.max(n,c.e),-Infinity)+shift};
}
function countSrtOverlaps(got,existing,shift){
 const ordered=existing.map(c=>[c.start,c.end]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]),ranges=[];
 for(const r of ordered){const last=ranges[ranges.length-1];if(last&&r[0]<=last[1])last[1]=Math.max(last[1],r[1]);else ranges.push(r);}
 let count=0;for(const c of got){const start=c.s+shift,end=c.e+shift;let lo=0,hi=ranges.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(ranges[mid][1]<=start)lo=mid+1;else hi=mid;}
  if(lo<ranges.length&&ranges[lo][0]<end)count++;
 }return count;
}
function waveWindow(time,span,duration){
 const end=Number.isFinite(duration)&&duration>0?duration:Infinity;
 const size=Number.isFinite(span)&&span>0?span:60,t=Math.min(end,Math.max(0,Number.isFinite(time)?time:0));
 let a=Math.max(0,t-size*0.2),b=Math.min(end,a+size);a=Math.max(0,b-size);
 return [a,b];
}
function waveTimeAt(range,clientX,left,width,duration){
 if(!range||range.length!==2||!Number.isFinite(width)||width<=0)return null;
 const value=range[0]+Math.max(0,Math.min(1,(clientX-left)/width))*(range[1]-range[0]);
 return Math.min(Number.isFinite(duration)?duration:Infinity,Math.max(0,value));
}
function activityWindow(segments,start,end,limit=40){
 const shown=[],cap=Number.isInteger(limit)&&limit>0?Math.min(200,limit):40;let total=0;
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return {segments:shown,total,omitted:0};
 for(const pair of Array.isArray(segments)?segments:[]){
  if(!Array.isArray(pair)||!Number.isFinite(pair[0])||!Number.isFinite(pair[1])||pair[1]<=pair[0]||pair[1]<=start||pair[0]>=end)continue;
  total++;if(shown.length<cap)shown.push({start:pair[0],end:pair[1],visibleStart:Math.max(start,pair[0]),visibleEnd:Math.min(end,pair[1])});
 }
 return {segments:shown,total,omitted:total-shown.length};
}
function init(ctx){
const {au,sel,T0,LT,ENV,KEY}=ctx,CH=ctx.channels,ENVD={rate:ctx.ENVR},VHF=ctx.VHF||{};
const ui=VDRI18n.t;
// A line shows a mark only when there is something to say: an imported line nobody has listened to, or one marked unclear.
const MARKS={new:'review.new',unclear:'review.unclear'};
// Names in existing projects are data. Only a new blank case receives localized
// starter roles, once; switching language never renames any stored speaker.
const DEFAULT_SPK=['roleCaptain','rolePilot','roleChiefOfficer','roleSecondOfficer','roleThirdOfficer','roleHelmsman','roleBosun','roleEngine','roleVts','roleSignalStation','roleTug','roleOtherVessel','roleUnknown'].map(key=>tr(key));
const PALETTE=['#1f77b4','#d62728','#2ca02c','#9467bd','#ff7f0e','#8c564b','#e377c2','#17becf','#bcbd22','#7f7f7f','#393b79','#637939','#843c39','#7b4173'];
const $=id=>document.getElementById(id), list=$('edlist');
// Round the whole duration before splitting it. Never display 00:60 or put
// the minus sign on just the minutes of a cue before this review window.
function elapsed(s,digits){
 if(!Number.isFinite(s))return '';
 const scale=10**digits,ticks=Math.round(Math.abs(s)*scale),minute=60*scale;
 return (s<0&&ticks?'-':'')+String(Math.floor(ticks/minute)).padStart(2,'0')+':'+
  ((ticks%minute)/scale).toFixed(digits).padStart(3+digits,'0');
}
const fmtT=s=>elapsed(s,1);
const fmtFile=s=>{s=T0+s+LT;s=((s%86400)+86400)%86400;const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=Math.floor(s%60);return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(x).padStart(2,'0')};
const fmtDate=(s,offset=0)=>new Date(Math.round((T0+s+LT+offset)*1000)).toISOString().replace('T',' ').slice(0,23)+' UTC'+(LT>=0?'+':'')+(LT/3600);
const fmtT2=s=>elapsed(s,2);
// From when to when, to a tenth of a second; the zone, and a date that is the same, once.
const spanText=(a,b)=>{const [x,y]=[a,b].map(t=>fmtDate(Math.round(t*10)/10,OFS()).split(' ')),clock=v=>v[1].slice(0,10);
 return tr('timeRangeLong',{start:x[0]+' '+clock(x),end:(y[0]===x[0]?'':y[0]+' ')+clock(y)+' '+y[2]});};
const OFS=()=>(ctx.ofs?ctx.ofs():0),GAPS=ch=>(ctx.gaps?ctx.gaps(ch):[]);
// The store supplies disjoint intervals sorted by both endpoints. Include
// contacts with the window boundary here. Each caller retains its own
// inclusive or strict test. Other editor hosts can pass arbitrary pairs.
function nearby(pairs,start,end){
 if(!ctx.orderedIntervals||!pairs||pairs.length<48)return pairs;
 let lo=0,hi=pairs.length;
 while(lo<hi){const m=(lo+hi)>>>1;if(pairs[m][1]<start)lo=m+1;else hi=m;}
 const first=lo;hi=pairs.length;
 while(lo<hi){const m=(lo+hi)>>>1;if(pairs[m][0]<=end)lo=m+1;else hi=m;}
 return pairs.slice(first,lo);
}
const PENDING=ch=>(ctx.pending?ctx.pending(ch):0),KNOWN=ch=>(ctx.envKnown?ctx.envKnown(ch):null);
function rangeKnown(ch,start,end){const known=KNOWN(ch),R=ENVD.rate;if(!known)return !PENDING(ch);
 for(let k=Math.max(0,Math.floor(start*R));k<Math.min(known.length,Math.ceil(end*R));k++)if(!known[k])return false;return true;}
const fmtLT=s=>{s=T0+s+OFS()+LT;s=((s%86400)+86400)%86400;const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=Math.floor(s%60);return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(x).padStart(2,'0')};
function parseT(value){
 const input=String(value).trim().replace(',','.');
 if(!/^[+-]?(?:\d+:){0,2}(?:\d+(?:\.\d*)?|\.\d+)$/.test(input))return null;
 const fields=input.replace(/^[+-]/,'').split(':').map(Number);
 if(fields.slice(1).some(n=>n>=60))return null;
 const seconds=fields.reduce((total,n)=>total*60+n,0);
 return seconds>3155760000?null:input.startsWith('-')?-seconds:seconds;
}
const srtT=s=>{const ms=Math.max(0,Math.round(s*1000)),h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),x=Math.floor(ms%60000/1000),r=ms%1000;return [h,m,x].map(n=>String(n).padStart(2,'0')).join(':')+','+String(r).padStart(3,'0')};
const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
let uid=1,state={},spks=DEFAULT_SPK.slice(),spkColor={};
let wvPage=null,flashUntil=0,applying=false,previousProject=null,cacheOK=true,cacheOff=false,shared=false,leaving=false,migrationInfo=null,importHistory=[];
const files=createFileSession(args=>VDRProject.saveProject(args));
const recovery=VDRProject.createRecoveryWriter();
// opened: the case file, by its contents, that what is on screen came from. Kept with the browser copy, for the time after a crash.
let opened='';
// replaced: what earlier versions of the case held and this one does not; leftAs: what it held when it last left the page (see project.js).
// filed: the contents of the case file as last opened or saved; unsure: that file is known, and what it held is not until it is read again.
let replaced=[],leftAs=[],filed=[],unsure=false,wentBack=false;
const settingsOf=data=>VDRProject.contents({...data,state:{},spks:[]}).filter(key=>key.startsWith('s-'));
let lastState={},lastContent='',cacheWritten=false,fileMessage=()=>ui('review.unsaved'),flashContent=null;
// Bind only editor-owned UI leaves. Updating a locale must never replace a cue
// textarea, commit a composer draft, or touch its selection/IME target.
const localizedText=new Map();
function ownText(node,get){const read=typeof get==='function'?get:()=>get;localizedText.set(node,read);node.textContent=read();return node;}
function staticText(node,key){return ownText(node,()=>tr(key));}
function textSpan(parent,key){const n=document.createElement('span');parent.appendChild(n);return staticText(n,key);}
// Dirty/preview comparisons also need compact sources. Serializing the expanded
// state directly can multiply one receipt by hundreds of thousands of cues.
function content(){
 const sources=new Map(),channels={};
 for(const [ch,arr] of Object.entries(state)){
  if(!arr.some(c=>c.srt_source&&typeof c.srt_source==='object')){channels[ch]=arr;continue;}
  channels[ch]=arr.map(c=>{
   const source=c.srt_source;
   if(!source||typeof source!=='object')return c;
   if(!sources.has(source))sources.set(source,sources.size);
   return {...c,srt_source:undefined,srt_source_ref:sources.get(source)};
  });
 }
 const rest=JSON.stringify({sources:[...sources.keys()],spks,uid,spkColor,extra:ctx.extra.get(),import_history:importHistory});
 return '{"state":'+recovery.stateText(channels)+','+rest.slice(1);
}
function status(){
 // The status line is one line; its tooltip keeps the whole message.
 const s=$('edsave'),help=tr(cacheOff?'cacheOffHelp':cacheOK?'cacheHelp':'cacheFailureHelp');
 $('saveP')?.classList.toggle('dirty',files.dirty());
 if(Date.now()>=flashUntil)s.textContent=(files.dirty()?tr('unsavedDot'):fileMessage())+(cacheOff?tr('cacheOff'):!cacheOK?tr('cacheFailed'):shared?tr('cacheShared'):'');
 s.title=s.textContent+'\n'+help;
}
// Retain only fields consulted by settleTimings. Imported evidence
// and long, repeated SRT receipts need no extra deep copy on every autosave.
function reviewSnapshot(){
 const snapshot={};
 for(const [ch,arr] of Object.entries(state)){
  snapshot[ch]=arr.map(c=>({id:c.id,start:c.start,end:c.end}));
 }
 return snapshot;
}
function projectPayload(){return {version:4,tool:'VDR核聽工具',
 tool_build:typeof BUILD_INFO!=='undefined'?BUILD_INFO:null,recording_id:ctx.recordingId,
 t0_utc:new Date(T0*1000).toISOString(),tz_hours:LT/3600,coverage:ctx.coverage||null,
 saved_at:new Date().toISOString(),note:'播放時間＝本次時段開始後秒數；VDR檔名時間未經獨立校時',
 state,spks,uid,spkColor,extra:ctx.extra.get(),migration:migrationInfo,import_history:importHistory};}
/** The case as a file would hold it now. */
function asSaved(){
 const data=projectPayload(),list=VDRProject.replacedSince(replaced,leftAs,VDRProject.contents(data));
 return list.length?{...data,replaced:list}:data;
}
// Whether or not the file arrives where it is meant to: from here on somebody may have it.
function handOver(){const data=/** @type {any} */(asSaved());replaced=data.replaced||[];leftAs=VDRProject.contents(data);keepLeft();return data;}
function keepLeft(){if(!cacheOff)try{localStorage.setItem(LEFT,JSON.stringify({replaced,leftAs,filed:filed.join()===leftAs.join()?null:filed}));}catch(_){try{localStorage.removeItem(LEFT);}catch(_){}}}
/** The case file is found again after the page was reloaded. */
function recallLater(){if(!cacheOff&&files.handle()&&opened)ctx.caseFile?.keep(files.handle(),opened);}
function project(){return VDRProject.createProject(projectPayload());}
let pendingWrite=null,typingCue=null,writingIME=false,unsynced=false,searching=false;
function flushTyping(){
 if(unsynced)save();
 typingCue=null;
}
function queueTyping(){
 searching=false;
 files.changed();
 status();
 unsynced=true;
 if(pendingWrite!==null)clearTimeout(pendingWrite);
 // Keep candidates in the native control. Do not serialize half-composed text on a timer.
 pendingWrite=composeIME||writingIME?null:setTimeout(save,250);
}
function save({restoring=false}={}){if(applying)return;
 indexes=new WeakMap();searching=false;
 unsynced=false;
 if(pendingWrite!==null){clearTimeout(pendingWrite);pendingWrite=null;}
 const reset=restoring?[]:settleTimings(lastState,state),now=content();
 if(now!==lastContent){files.changed();lastContent=now;lastState=reviewSnapshot();cacheWritten=false;}
 // Blur, explicit save and export may follow the same timer. A failed write
 // remains eligible for retry even when the transcript has not changed.
 if(!cacheOff&&!cacheWritten)try{let text=recovery.serialize(projectPayload());if(opened)text='{"opened_file":"'+opened+'",'+text.slice(1);
  // The copy of the lines comes first when there is no room for both.
  try{localStorage.setItem(KEY,text);}catch(_){localStorage.removeItem(LEFT);localStorage.setItem(KEY,text);}cacheWritten=cacheOK=true;}catch(e){cacheOK=false;}
 // The input handler already updated the badge. Replacing innerHTML here
 // would destroy the active textarea, selection and its native undo stack.
 for(const c of reset)if(c!==typingCue)updRow(c);if(reset.length){updTool();drawStrip();}
 status();ctx.onChange?.();
}
// validateImport has already detached every cue from the file or cache.
// Reuse that private copy for matching time origins. Keep the addition
// for a negative zero as well, since -0 + 0 must become positive zero.
function alignValidated(state,shift){
 if(shift===0){
  for(const cues of Object.values(state))for(const cue of cues)
   if(Object.is(cue.start,-0)||Object.is(cue.end,-0))return ReviewState.shiftState(state,shift);
  return state;
 }
 return ReviewState.shiftState(state,shift);
}
let resumed=null;const oldProgress=[];
for(const L of(ctx.legacy||[])){try{const d=JSON.parse(localStorage.getItem(L.key)||'null');if(ReviewState.validProgress(d))oldProgress.push({...L,data:d})}catch(e){}}
// A copy this version cannot read is put aside before anything is written over it, and offered again when it can be read.
const REFUSED=KEY+'_refused',LEFT=KEY+'_left',PLACE=KEY+'_at';
let refused=null;
try{const text=localStorage.getItem(REFUSED);
 if(text!==null){const raw=JSON.parse(text);refused={raw,data:VDRProject.validateImport(raw,ctx.recordingId)};
  if(localStorage.getItem(KEY)===null){localStorage.removeItem(REFUSED);refused=null;localStorage.setItem(KEY,text);}}
}catch(e){refused=null;}
try{const cached=JSON.parse(localStorage.getItem(KEY)||'null');
 if(cached){const d=VDRProject.validateImport(cached,ctx.recordingId),t0=Date.parse(d.t0_utc)/1000;
  opened=/^[0-9a-f]{64}$/.test(cached.opened_file)?cached.opened_file:'';
  try{const left=JSON.parse(localStorage.getItem(LEFT)||'null');if([left?.replaced,left?.leftAs,left?.filed||[]].every(Array.isArray)){({replaced,leftAs}=left);filed=left.filed||leftAs;}}catch(_){}
  unsure=!!opened&&!leftAs.length;
  state=alignValidated(d.state,t0-T0);spks=d.spks||spks;uid=d.uid;spkColor=d.spkColor||{};migrationInfo=d.migration||null;importHistory=d.import_history||[];
  const repaired=VDRProject.checkRepetitions(state,true);
  if(d.extra)ctx.extra.set(d.extra,{tz_hours:d.tz_hours,t0_utc:d.t0_utc});files.changed();
  const n=Object.values(state).reduce((a,v)=>a+v.length,0);resumed=()=>tr('recoveredCache',{count:n})+(repaired?tr('repairedReadbacks',{count:repaired}):'');}
}catch(e){
 resumed=()=>tr('rejectedCache');
 try{const raw=localStorage.getItem(KEY);
  // One put aside before stays: then this one is left where it is, and nothing is cached this time.
  if(raw!==null&&localStorage.getItem(REFUSED)!==null)cacheOff=true;
  else if(raw!==null){localStorage.removeItem(KEY);try{localStorage.setItem(REFUSED,raw);}catch(_){localStorage.setItem(KEY,raw);cacheOff=true;}}
 }catch(_){}
}
for(const ch of CH)if(!state[ch])state[ch]=[];
const color=s=>{if(!s)return'#b8c2c0';if(['__proto__','constructor','prototype'].includes(s))return'#7f7f7f';if(!/^#[0-9a-f]{3,8}$/i.test(spkColor[s]||'')){spkColor[s]=PALETTE[Object.keys(spkColor).length%PALETTE.length]}return spkColor[s]};
let indexes=new WeakMap();
// ---- 同時聽的聲道 ----
// Channels heard together are read as one list in time order. Each line stays in its own channel; work on a
// line is work on that channel, and with no line selected on the one chosen in the menu.
const heardOn=()=>{const extra=au.mix?.extra;return extra?.length?CH.filter(ch=>ch===sel.value||extra.includes(ch)):[sel.value];};
const linesOn=ch=>state[ch]||(state[ch]=[]),byTime=(a,b)=>a.start-b.start||a.end-b.end;
let together=null;
function listed(){
 const on=heardOn();if(on.length<2){together=null;return linesOn(sel.value);}
 const key=on.map(ch=>ch+':'+linesOn(ch).length).join('|');
 if(together?.key!==key){
  const owner=new Map(),arr=[];
  for(const ch of on)for(const c of linesOn(ch)){owner.set(c.id,ch);arr.push(c);}
  together={key,owner,arr:arr.sort(byTime)};
 }
 return together.arr;
}
function stale(ch){indexes.delete(linesOn(ch));together=null;}
const chOf=id=>{listed();return together?together.owner.get(id):sel.value;};
const chan=()=>active!=null&&chOf(active)||sel.value;
const cues=()=>linesOn(chan());
// The channel shown on a line, only while several are listed together.
const rowChannel=c=>together?together.owner.get(c.id):'';
// A line is numbered within its own channel, as in the exports.
const numberOf=(c,i)=>(together?indexFor(linesOn(together.owner.get(c.id))).positions.get(c.id):i)+1;
const chName=ch=>(typeof ctx.channelLabels==='function'?ctx.channelLabels(ch):(ctx.channelLabels||{})[ch])||ch;
function indexFor(arr){
 let index=indexes.get(arr);
 if(!index||index.length!==arr.length){index=cueIndex(arr);indexes.set(arr,index);}
 return index;
}
const sortCues=(ch=chan())=>{stale(ch);return linesOn(ch).sort(byTime);};
function find(id){
 if(id==null)return;
 const arr=listed(),shown=renderedRows.get(id);
 return shown&&arr[shown.index]===shown.c?shown.c:arr.find(c=>c.id===id);
}
// One piece of the sound is played by itself: a line of the transcript (its id is in boundedCueId), a part picked above
// the waveforms (PART) or the sound just heard (JUST). At playUntil it stops or, with 「重複」 on, starts again from
// partFrom. replayed: it has been heard to its end once.
const PART='part',JUST='just';
let partFrom=0,repeat=false,replayed=false,lastPiece=null;
let active=null,playUntil=null,boundedCueId=null,lastCur=null,composerSelected=false,playbackRowKey='';
const compose=$('edcompose');let lastComposed=null,composeEntry=null,composeIME=false,composeBlurred=false,nudgeAt=null;
const SKEY=KEY+'_sugg';let SUG=/** @type {any} */({});try{const cached=JSON.parse(localStorage.getItem(SKEY)||'null');if(cached){checkSuggestions(cached);SUG=cached;}}catch(e){}
const sugOf=c=>{const m=SUG.suggestions&&SUG.suggestions[chOf(c.id)];return m?m[String(c.id)]:null};
// ---- 講者列 ----
function renderSpk(){$('spkbar').innerHTML=spks.map((s,i)=>'<button class="chip" data-spk="'+esc(s)+'" style="--c:'+color(s)+'">'+esc(s)+'</button>').join('')+
 '<button class="chip ghost" data-spk="" data-i18n="editor.clearSpeaker">'+esc(tr('clearSpeaker'))+'</button><input id="spkadd" data-i18n-placeholder="editor.newSpeaker" placeholder="'+esc(tr('newSpeaker'))+'" size="6" data-i18n-title="editor.newSpeakerHelp" title="'+esc(tr('newSpeakerHelp'))+'">';
 $('spkadd').onkeydown=e=>{if(e.key==='Enter'){const v=e.target.value.trim();if(v&&!spks.includes(v)){spks.push(v);color(v);save();renderSpk();$('spkadd').focus();}}}}
$('spkbar').addEventListener('click',e=>{const b=e.target.closest('.chip');if(!b)return;setSpk(b.dataset.spk)});
$('spkbar').addEventListener('contextmenu',e=>{const b=e.target.closest('.chip[data-spk]');if(!b||!b.dataset.spk)return;e.preventDefault();if(confirm(tr('removeSpeaker',{speaker:b.dataset.spk}))){spks=spks.filter(s=>s!==b.dataset.spk);save();renderSpk()}});
// An imported line counts as listened to once a person changes its words or times. Who speaks does not tell that.
function touched(c){if(composeEntry?.id===c.id)composeEntry.free=false;if(HEARD.draft(c)&&!c.timing_review)c.st=1;}
function setSpk(s,c=find(active)){if(!c){flash(()=>ui('action.chooseCue'));return}if(c.spk===s)return;snapCue(c);c.spk=s;save();updRow(c);drawStrip();updTool();renderComposer()}
// ---- 清單 ----
// Keep navigation inside the transcript scroller; following speech must not
// scroll the outer page and take the moving vessel off screen.
function scrollCueRow(row,center=false,smooth=false){
 const box=list.getBoundingClientRect(),item=row.getBoundingClientRect(),height=list.clientHeight;
 if(!height||!Number.isFinite(item.top)||!Number.isFinite(box.top))return;
 const top=box.top+(list.clientTop||0),bottom=top+height;
 if(!center&&item.top>=top&&item.bottom<=bottom)return;
 const offset=center?Math.max(0,(height-item.height)/2):(item.top<top||item.height>=height?0:height-item.height);
 let target=list.scrollTop+item.top-top-offset;
 target=Math.max(0,Math.min(Math.max(0,list.scrollHeight-height),target));
 if(typeof list.scrollTo==='function')list.scrollTo({top:target,behavior:smooth?'smooth':'auto'});else list.scrollTop=target;
}
// ---- 清單跟著播放位置 ----
// A wheel, touch or scrollbar drag on the list pauses following until the next
// seek or "Back to playback position". Editing a listed line never scrolls it.
let followPaused=false,backQueued=false;
// The line that starts at t (allowing a line's 0.15 s lead-in), or the last one before it.
function followCue(t){const arr=listed();let lo=0,hi=arr.length-1,k=-1;
 while(lo<=hi){const m=(lo+hi)>>1;if(arr[m].start<=t+0.3){k=m;lo=m+1}else hi=m-1}
 for(let i=k;i>=0;i--)if(renderedRows.has(arr[i].id))return arr[i];
 return null;}
function editingLine(){const a=document.activeElement;return !rowMenu.hidden||!!a&&a!==list&&!!list.contains?.(a)&&/^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName);}
function rowInView(r){const box=list.getBoundingClientRect(),top=box.top+(list.clientTop||0),item=r.getBoundingClientRect();
 return item.top>=top-2&&item.top<=top+list.clientHeight-24;}
function followTo(t){followPaused=false;
 if($('edfollow').checked&&!editingLine()){const c=followCue(t),r=c&&renderedRows.get(c.id)?.row;if(r&&!rowInView(r))scrollCueRow(r,true);}
 updBackToPlay();}
function updBackToPlay(){const b=$('edBackToPlay');if(!b)return;
 const c=list.clientHeight?followCue(au.currentTime||0):null,r=c&&renderedRows.get(c.id)?.row,show=!!r&&!rowInView(r);
 b.hidden=!show;if(show)b.dataset.dir=r.getBoundingClientRect().top<list.getBoundingClientRect().top?'up':'down';}
function queueBackToPlay(){if(backQueued)return;backQueued=true;(typeof requestAnimationFrame==='function'?requestAnimationFrame:f=>setTimeout(f,16))(()=>{backQueued=false;updBackToPlay();});}
for(const type of ['wheel','touchmove'])list.addEventListener(type,()=>{followPaused=true;},{passive:true});
list.addEventListener('pointerdown',e=>{if(e.target===list)followPaused=true;});
list.addEventListener('keydown',e=>{if(e.target===list&&/^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown)$/.test(e.key)&&!e.altKey)followPaused=true;});
list.addEventListener('scroll',queueBackToPlay,{passive:true});
window.addEventListener('resize',queueBackToPlay);
// The rows wrap anew in a list of another size: stay with playback.
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(followPaused)queueBackToPlay();else followTo(au.currentTime||0);}).observe(list);
$('edfollow').addEventListener('change',()=>followTo(au.currentTime||0));
$('edBackToPlay').addEventListener('click',()=>{followPaused=false;const c=followCue(au.currentTime||0),r=c&&renderedRows.get(c.id)?.row;
 if(r)scrollCueRow(r,true);updBackToPlay();});
// Keep all filtered rows in the DOM, including their native textarea state.
// A drag can change a start time before mouseup rebuilds the row. Update
// its label on the next playback transition even if the cue is off the playhead.
const pendingStarts=new Set();
let renderedRows=new Map();
let playbackFormat='',currentIds=[],marked=null,listLayout=null,outsideNote=null;
const currentCues=t=>indexFor(listed()).between(t,t).filter(c=>t<c.end);
function playbackRows(force=false,changed=null,here=currentCues(au.currentTime||0)){
 const ids=here.map(c=>c.id),playing=!au.paused;
 const format=VDRI18n.getLocale()+'|'+sel.value+'|'+OFS(),joined=ids.join(','),key=format+'|'+playing+'|'+joined;
 if(!force&&changed==null&&key===playbackRowKey)return;
 const present=new Set(ids),update=force||format!==playbackFormat?renderedRows.keys():new Set(currentIds.concat(ids,changed));
 if(update instanceof Set)for(const id of pendingStarts)update.add(id);
 pendingStarts.clear();
 playbackFormat=format;playbackRowKey=key;currentIds=ids;
 list.dataset.currentCues=joined;list.dataset.playingCues=playing?joined:'';
 for(const id of update){
  const entry=renderedRows.get(id);if(!entry)continue;
  const {row,c}=entry,current=present.has(id),on=current&&playing;
  row.classList.toggle('cur',current);row.classList.toggle('is-playing',on);row.dataset.playing=String(on);
  row.setAttribute('aria-current',current?'true':'false');
  const badge=row.querySelector('.cue-playstate');if(badge){badge.hidden=!current;badge.textContent=ui(on?'playback.playing':'playback.currentPosition');}
  const button=row.querySelector('.etime');if(button&&c){button.textContent=(on?'⏸ ':'▶ ')+fmtLT(c.start);button.setAttribute('aria-label',ui(on?'playback.playingReplayLabel':'playback.playCueLabel',{time:fmtLT(c.start)}));}
 }
}
function markHTML(c){const m=HEARD.mark(c);if(!m)return '';const help=m==='new'?'confirmHint':'unclearOff';
 return '<button type="button" class="est '+m+'" data-a="'+m+'" data-i18n="'+MARKS[m]+'" data-i18n-title="editor.'+help+'" title="'+esc(tr(help))+'">'+esc(ui(MARKS[m]))+'</button>';}
// Two lines can begin in the same second.
const playHint=c=>ui('action.playCue')+' · '+fmtDate(c.start,OFS()).slice(11,21);
function rowHTML(c,i){const showOrig=c.orig&&c.orig!==c.text,ch=rowChannel(c);
 return '<div class="ehd">'+(ch?'<button type="button" class="ech" data-a="ch" aria-haspopup="menu" title="'+esc(chName(ch))+'" aria-label="'+esc(tr('lineChannel',{channel:ch}))+'">'+esc(ch)+'</button>':'')+'<button class="etime" data-a="play" title="'+esc(playHint(c))+'">▶ '+fmtLT(c.start)+'</button><span class="elt" data-i18n-title="editor.elapsedHint" title="'+esc(tr('elapsedHint'))+'">'+fmtT(c.start)+'</span>'+
 '<button type="button" class="espk" data-a="spk" aria-haspopup="menu" style="--c:'+color(c.spk)+'"'+(c.spk?'':' data-i18n="review.unassignedSpeaker"')+' data-i18n-title="editor.chooseSpeaker" title="'+esc(tr('chooseSpeaker'))+'">'+esc(c.spk||ui('review.unassignedSpeaker'))+'</button>'+markHTML(c)+'<span class="cue-playstate" hidden></span>'+(c.timing_review?'<span class="eflag" data-i18n="review.timingPending" data-i18n-title="editor.'+timingHelpKey(c)+'" title="'+esc(tr(timingHelpKey(c)))+'">'+esc(ui('review.timingPending'))+'</span>':'')+(c.ovl?'<button type="button" class="eflag" data-a="ovl" data-i18n="editor.overlap" data-i18n-title="editor.overlapOff" title="'+esc(tr('overlapOff'))+'">'+esc(tr('overlap'))+'</button>':'')+(c.repetition_review?'<span class="eflag" data-i18n="editor.readbackReview">'+esc(tr('readbackReview'))+'</span>':'')+(c.repOf?'<span class="eflag" data-i18n="editor.repeat">'+esc(tr('repeat'))+'</span>':'')+(()=>{const g=sugOf(c);if(!g||(c.spk&&!c.ovl)||g.spk===c.spk)return'';return '<button class="esug'+(g.confident?' hi':'')+'" data-a="acc" title="'+esc(tr('suggestionTitle',{score:g.score,margin:g.margin,caution:g.confident?'':tr('suggestionCaution')}))+'">'+esc(tr('suggestion',{speaker:g.spk,score:(+g.score).toFixed(2)}))+'</button>'})()+'<span class="eno">#'+numberOf(c,i)+'</span></div>'+
 '<textarea class="tx" rows="1" data-i18n-placeholder="workbench.inputPlaceholder" placeholder="'+esc(ui('workbench.inputPlaceholder'))+'" data-i18n-title="workbench.inputTitle" title="'+esc(ui('workbench.inputTitle'))+'"></textarea>'+(showOrig?'<div class="eorig"><span data-i18n="editor.original">'+esc(tr('original'))+'</span>'+esc(c.orig)+'</div>':'')}
const inReviewWindow=c=>c.end>0&&c.start<(ctx.dur||Infinity);
// As the search of the events: upper or lower case and the width of letters and digits make no difference.
const searchable=s=>s.normalize('NFKC').toLowerCase();
const matchesQuery=(c,q)=>!q||searchable((c.text||'')+(c.orig||'')+(c.spk||'')).includes(q);
// A normal render resets native selection, input history and any transient
// markup. Recreate controls which received interaction or changed in any
// way, including the old/new active and playback rows before scrolling.
// For untouched rows keep only the inputs to rowHTML, not a second HTML tree.
function fillRow(row,c,i){
 row.className='er'+(c.ovl?' ovl':'')+(c.id===active?' act':'');
 if(together)row.dataset.ch=rowChannel(c);
 row.dataset.id=c.id;row.style.setProperty('--c',color(c.spk));setRowHTML(row,rowHTML(c,i));
 const ta=row.querySelector('.tx');ta.value=c.text||'';ta.style.height='auto';
 const view={ch:rowChannel(c),start:c.start,end:c.end,text:c.text,orig:c.orig,spk:c.spk,st:c.st,ovl:c.ovl,repOf:c.repOf,
  repeat:!!c.repetition_review,timing:c.timing_review&&timingHelpKey(c),suggestion:sugOf(c),color:color(c.spk)};
 renderedRows.set(c.id,{row,c,index:i,no:numberOf(c,i),view});
 return ta;
}
function sameRow(v,c){
 return v&&v.ch===rowChannel(c)&&v.start===c.start&&v.end===c.end&&v.text===c.text&&v.orig===c.orig&&v.spk===c.spk&&v.st===c.st&&
  v.ovl===c.ovl&&v.repOf===c.repOf&&v.repeat===!!c.repetition_review&&v.timing===(c.timing_review&&timingHelpKey(c))&&
  v.suggestion===sugOf(c)&&v.color===color(c.spk);
}
function invalidateRow(id){const entry=renderedRows.get(id);if(entry)entry.view=null;}
function layoutKey(){return [sel.value,heardOn(),VDRI18n.getLocale(),OFS(),list.clientWidth,list.classList.contains('compact')].join('|')}
// While a filter is on, the list moves below its open panel: the panel must not lie on what it finds. Opening a panel alone moves nothing.
function makeRoom(){const panel=$('viewOptions'),route=panel.parentNode;if(!route?.style)return;
 const on=panel.open&&panel.classList.contains('filtered');route.style.marginBottom=on?panel.querySelector('.options-body').offsetHeight+4+'px':'';}
function render(force=false,query=false){
 const narrow=query&&searching&&!active&&!marked;
 searching=query;
 indexes=new WeakMap();together=null;
 const f=$('edflt').value,q=searchable($('edq').value.trim()),keepTop=list.scrollTop,arr=listed();
 $('viewOptions').classList.toggle('filtered',f!=='all'||!!q);makeRoom();
 const indices=[],visible=new Set();
 let outside=0;
 arr.forEach((c,i)=>{
  if(!inReviewWindow(c)){outside++;return;}
  if((f==='all'||HEARD.mark(c)===f)&&matchesQuery(c,q)){indices.push(i);visible.add(c.id);}
 });
 const shown=indices.length,selection=document.getSelection?.();
 // While a filter or search hides lines, say how many are shown and offer a way back.
 const filtering=f!=='all'||!!q,shownNote=$('edFilterShown');
 $('edFilterNote').hidden=!filtering;
 if(filtering){shownNote.dataset.i18n='ui.filterShown';shownNote.dataset.i18nParams=JSON.stringify({shown,total:arr.length-outside});shownNote.textContent=ui('ui.filterShown',{shown,total:arr.length-outside});}
 let reuse=force!==true&&shown>0&&visible.size===shown&&listLayout&&listLayout===layoutKey()&&
  list.children.length===renderedRows.size+(outsideNote?1:0)&&(!selection||selection.isCollapsed);
 // During a search keep the existing elements for a strict subset. Check
 // positions, values and the count in the outside-window note before
 // removing any rows. Edits and moves take the general render path below.
 if(narrow&&reuse&&list.removeChild&&
    (outside?outsideNote?.dataset.i18nParams===JSON.stringify({count:outside}):!outsideNote)&&
    indices.every(i=>{
     const c=arr[i],old=renderedRows.get(c.id);
     return old&&old.c===c&&old.index===i&&sameRow(old.view,c);
    })){
  for(const [id,entry] of renderedRows)if(!visible.has(id)){
   list.removeChild(entry.row);renderedRows.delete(id);
  }
  list.scrollTop=keepTop;finishRender(false,[]);return;
 }
 reuse=reuse&&!!list.insertBefore;
 // A shorter listening window adds a notice before the rows. Detach
 // only that notice for row indexing and regenerate it with the current count.
 if(reuse&&outsideNote){
  if(list.removeChild&&list.children[0]===outsideNote)list.removeChild(outsideNote);
  else reuse=false;
 }
 outsideNote=null;
 if(reuse)for(const [id,entry] of renderedRows)if(!visible.has(id)){
  if(!list.removeChild){reuse=false;break;}
  list.removeChild(entry.row);
 }
 const prior=reuse?renderedRows:null,fields=[],changed=[];
 if(!prior)list.innerHTML='';
 renderedRows=new Map();
 const reset=new Set([...currentIds,marked,active]),compact=list.classList.contains('compact');
 for(let pos=0;pos<shown;pos++){
  const i=indices[pos],c=arr[i],entry=prior?.get(c.id),row=entry?.row||document.createElement('div');
  const no=numberOf(c,i);
  if(entry&&!reset.has(c.id)&&(!compact||entry.no===no)&&sameRow(entry.view,c)){
   if(entry.no!==no)row.querySelector('.eno').textContent='#'+no;
   entry.index=i;entry.no=no;entry.c=c;renderedRows.set(c.id,entry);
  }else{
   fields.push(fillRow(row,c,i));
   if(prior)changed.push(c.id);
  }
  if(!prior||pos===list.children.length)list.appendChild(row);
  else if(list.children[pos]!==row)list.insertBefore(row,list.children[pos]);
 }
 // The list has a stable scrollbar gutter. Measure the same natural heights
 // together before any height write can invalidate the next measurement.
 const heights=fields.map(ta=>ta.scrollHeight+2);
 listLayout=shown&&visible.size===shown?layoutKey():null;
 fields.forEach((ta,i)=>{ta.style.height=heights[i]+'px'});
 if(!shown){const others=arr.length?null:unheard(),key=arr.length>outside?'noFilteredRecords':others?.channels.length?'noRecordsHere':'noRecords',
  params=key==='noRecordsHere'?{channel:heardOn().join('・'),others:others.channels.join('・'),count:others.count}:{};
  list.innerHTML='<div class="empty" data-i18n="editor.'+key+'" data-i18n-params="'+esc(JSON.stringify(params))+'">'+esc(tr(key,params))+'</div>';}
 if(outside){const n=document.createElement('div');n.className='note';n.dataset.i18n='editor.outsideRecords';n.dataset.i18nParams=JSON.stringify({count:outside});n.style.margin='4px 2px';n.textContent=tr('outsideRecords',{count:outside});list.prepend(n);outsideNote=n}
 marked=active;list.scrollTop=keepTop;const ar=renderedRows.get(active)?.row;if(ar)scrollCueRow(ar);
 finishRender(!prior,changed);
}
function finishRender(rebuilt,changed){
 lastCur=null;playbackRows(rebuilt,changed);updProg();drawStrip();updTool();renderVhf();drawWave();renderComposer();queueBackToPlay();
}
function updRow(c){invalidateRow(c.id);const r=renderedRows.get(c.id)?.row;if(!r)return;const i=indexFor(listed()).positions.get(c.id);const ta=r.querySelector('.tx'),v=ta.value,focused=document.activeElement===ta,ss=ta.selectionStart;
 r.className='er'+(c.ovl?' ovl':'')+(c.id===active?' act':'');r.style.setProperty('--c',color(c.spk));setRowHTML(r,rowHTML(c,i));const t2=r.querySelector('.tx');t2.value=v;autosize(t2);if(focused){t2.focus();t2.setSelectionRange(ss,ss)}playbackRows(false,c.id);updProg()}
/** A line whose start was moved past another one goes to its place in the list; typing in it goes on. */
function takePlace(c){
 if(listed().every((d,i)=>(renderedRows.get(d.id)?.index??i)===i))return;
 const ta=renderedRows.get(c.id)?.row.querySelector('.tx'),focused=!!ta&&document.activeElement===ta,at=ta?.selectionStart;render();
 const now=focused&&renderedRows.get(c.id)?.row.querySelector('.tx');if(now){now.focus({preventScroll:true});now.setSelectionRange(at,at);}
}
function autosize(ta){ta.style.height='auto';ta.style.height=(ta.scrollHeight+2)+'px'}
function unheard(){
 const on=heardOn(),channels=[];let count=0;
 for(const ch of CH)if(!on.includes(ch)){const n=linesOn(ch).filter(inReviewWindow).length;if(n){channels.push(ch);count+=n;}}
 return {channels,count};
}
$('edOthers').onclick=()=>au.setMix({extra:[...(au.mix?.extra||[]),...unheard().channels]}).catch(e=>flash(()=>errorText(e)));
function updProg(){
 // The bar and the button to the next line are about imported lines; a transcript typed here has neither.
 let total=0,imported=0,left=0,fresh=0,unk=0;
 for(const c of listed())if(inReviewWindow(c)){total++;const open=HEARD.open(c);if(open)left++;if(open||c.srt_source||c.origNo!=null)imported++;
  const m=HEARD.mark(c);if(m==='new')fresh++;else if(m)unk++;}
 $('edprog').textContent=ui('review.progress',{channel:heardOn().join(tr('channelAnd')),total})+(fresh?tr('newCount',{count:fresh}):'')+(unk?tr('unknownCount',{count:unk}):'');
 // Lines on channels not heard now are not in the list: say so, and offer to hear and list them too.
 const others=unheard();$('edOthers').hidden=!others.channels.length;
 if(others.channels.length){$('edOthers').textContent=tr('otherLines',{channels:others.channels.join('・'),count:others.count});$('edOthers').title=tr('otherLinesHelp');}
 $('edbar').style.width=(imported?(imported-left)/imported*100:0)+'%';
 $('edbarBox').hidden=!left;$('nextReview').hidden=!left;
}
function select(id,scroll){if(typingCue&&typingCue.id!==id)flushTyping();if(composeEntry&&id!==composeEntry.id)finishCompose();composerSelected=false;active=id;wvPage=null;setTimeout(drawWave,0);
 if(marked!==id)renderedRows.get(marked)?.row.classList.toggle('act',false);
 const r=renderedRows.get(id)?.row;marked=id;r?.classList.toggle('act',true);updTool();drawStrip();
 if(scroll&&r)scrollCueRow(r,true);else if(r&&tool.parentNode===r)scrollCueRow(r)}
function timingLabel(){const c=find(active);$('tlabel').textContent=c?(tr('timeRange',{start:fmtLT(c.start),end:fmtLT(c.end)})+' · '+tr('seconds',{seconds:(c.end-c.start).toFixed(1)})):'';}
// The selected line's actions sit inside that line, so selecting never pushes the list down.
// Without a shown selection the toolbar waits, hidden, in the panel header.
const tool=$('edtool'),toolHome=$('edtoolHome');
const toolFocus=()=>{const f=document.activeElement;return f&&f!==document.body&&tool.contains?.(f)?f:null;};
function setRowHTML(r,html){const had=tool.parentNode===r,f=had&&toolFocus();r.innerHTML=html;if(had){r.appendChild(tool);f?.focus?.({preventScroll:true});}}
function placeTool(){const c=find(active),r=c&&!composerSelected?renderedRows.get(active)?.row:null,target=r&&r.parentNode===list?r:toolHome;
 if(tool.parentNode!==target){
  // Keep the newly selected line where it was when the toolbar leaves a line above it.
  const before=target===r?r.getBoundingClientRect().top:null,f=toolFocus();
  target.appendChild(tool);
  if(before!=null){const moved=r.getBoundingClientRect().top-before;if(moved)list.scrollTop+=moved;}
  if(f&&target===r)f.focus?.({preventScroll:true});
 }
 tool.classList.toggle('off',target===toolHome);}
function updTool(){const c=find(active);placeTool();
 $('ts').value=c?fmtT2(c.start):'';$('te').value=c?fmtT2(c.end):'';timingLabel();
 const unclear=!!c&&HEARD.mark(c)==='unclear',mark=$('edUnclear');mark.classList.toggle('on',unclear);mark.setAttribute?.('aria-pressed',String(unclear));
 $('edConfirm').hidden=!c||!HEARD.open(c)||!!c.timing_review;}
function playCue(c){finishCompose();if(c.id===boundedCueId&&!au.paused&&playUntil!=null){au.pause();return}select(c.id);startPiece(c.id,Math.max(0,c.start-0.15),c.end);au.play()}
function moveToCue(c){finishCompose();freePlay();au.currentTime=Math.max(0,c.start-0.15);}
function playFromCue(c){finishCompose();select(c.id);freePlay();au.currentTime=Math.max(0,c.start-0.15);startPlaying();}
function startPlaying(){
 try{Promise.resolve(au.play()).catch(error=>flash(()=>ui('playback.error',{message:errorText(error)})));}catch(error){flash(()=>ui('playback.error',{message:errorText(error)}));}}
const lastTime=()=>(ctx.dur||Infinity)-0.05;
function startPiece(id,from,to){boundedCueId=id;partFrom=from;playUntil=Math.min(to,lastTime());replayed=false;au.currentTime=from;}
const ownPiece=()=>typeof boundedCueId==='string';
function pieceFrom(){const c=ownPiece()?null:find(boundedCueId);return ownPiece()?partFrom:c?Math.max(0,c.start-0.15):null;}
function freePlay(){playUntil=null;boundedCueId=null;replayed=false;if(repeat){repeat=false;showRepeat();}}
function showRepeat(){const b=$('edcRepeat');b.classList.toggle('on',repeat);b.setAttribute?.('aria-pressed',String(repeat));}
/** The piece being repeated, once it has been heard: what is typed is about all of it. */
const replay=()=>repeat&&replayed&&playUntil!=null?{from:pieceFrom()??partFrom,to:playUntil}:null;
// What to hear again when no piece is being played: the line being typed or changed, or the sound just heard.
function justHeard(){
 const c=composeCue()||(editingLine()?find(active):null);if(c)return [c.start,c===composeCue()?composeEnd(c):c.end];
 const got=listened(lineChannel()),t=au.currentTime||0;
 return got?HEARD.share(got.again?got.again.phrases:got.list,[0])[0]:[Math.max(0,t-5),Math.max(t,2)];
}
function toggleRepeat(){
 const t=au.currentTime||0,l=lastPiece;
 // Switched off, listening goes on where it was going on before; a part or a line still ends at its end.
 if(repeat){repeat=false;if(au.paused||boundedCueId===JUST)freePlay();showRepeat();return;}
 if(playUntil==null){
  if(l&&Math.abs(t-l.to)<0.6&&(typeof l.id==='string'||find(l.id))){boundedCueId=l.id;partFrom=l.from;playUntil=l.to;}
  else{const [a,b]=justHeard();boundedCueId=JUST;partFrom=Math.max(0,a-0.3);playUntil=Math.min(b+0.3,lastTime());}
  replayed=true;nudgeTo(pieceFrom());
 }
 repeat=true;showRepeat();if(au.paused)startPlaying();
}
function togglePlay(){if(au.paused){au.play()}else{au.pause()}}
// Esc first closes an open menu, panel or help sheet; only then does it pause or resume.
const OPEN_PANELS='details.popover[open],#layoutMenu[open],.area-menu[open],#seekLegend[open],#soundBox[open],#radarAbout[open],#about[open],#transcriptionFlow[open],#deliveryOptions[open]';
function closeOpenPanels(){const focus=document.activeElement;let closed=false;
 for(const d of document.querySelectorAll?.(OPEN_PANELS)||[]){if(d.open!==true)continue;if(d.contains?.(focus))d.querySelector('summary')?.focus();d.open=false;closed=true;}
 const tc=$('tcpanel');if(tc?.hidden===false){if(tc.contains?.(focus))$('tcbtn')?.focus();$('tcbtn')?.click();closed=true;}
 return closed;}
// Space plays or pauses unless a field, button, link or menu would use it.
function onControl(t){return typeof t?.closest==='function'&&!!t.closest('input,textarea,select,button,summary,a[href],[contenteditable],[role=menu],[role=menuitem],[role=menuitemradio],[role=slider],[role=button],[role=tab],[role=checkbox],dialog');}
// A button clicked with the mouse keeps the focus and would take the next Space for itself, so there Space is playback too.
// A button reached with the keyboard gets its Space.
let clicked=null;
document.addEventListener('pointerdown',e=>{clicked=e.target?.closest?.('button,summary')||null;},true);
const spacePlays=t=>!onControl(t)||!!clicked&&clicked===t.closest('button,summary')&&!t.closest('dialog,[role=menu]');
function playIcons(){playbackRows(false,[]);const t=$('edpp');if(t){t.dataset.i18n=au.paused?'ui.resume':'ui.pause';t.textContent=ui(t.dataset.i18n);}}
au.addEventListener('play',playIcons);au.addEventListener('pause',playIcons);
let cuePointer=null;
// Native focus follows pointerdown. Do not expand the toolbar or replace rows
// until click has reached its original target; keyboard focus still selects.
list.addEventListener('focusin',e=>{if(tool.contains?.(e.target))return;const r=e.target.closest('.er');if(r)invalidateRow(+r.dataset.id);if(r&&cuePointer?.cueId!==+r.dataset.id&&(+r.dataset.id!==active||composerSelected))select(+r.dataset.id)});
list.addEventListener('pointerdown',e=>{const text=e.target.closest('.tx'),row=e.target.closest('.er');cuePointer={cueId:row?+row.dataset.id:null,text,wasEditing:!!text&&document.activeElement===text,x:e.clientX,y:e.clientY,dragged:false};});
list.addEventListener('pointermove',e=>{if(cuePointer&&Math.abs(e.clientX-cuePointer.x)+Math.abs(e.clientY-cuePointer.y)>6)cuePointer.dragged=true;});
list.addEventListener('pointercancel',()=>{cuePointer=null;});
document.addEventListener('pointerup',()=>{const pointer=cuePointer;if(pointer)setTimeout(()=>{if(cuePointer===pointer)cuePointer=null;},0);});
document.addEventListener('pointercancel',()=>{cuePointer=null;});
list.addEventListener('click',e=>{const pointer=cuePointer;cuePointer=null;if(tool.contains?.(e.target))return;const r=e.target.closest('.er');if(!r)return;const c=find(+r.dataset.id);if(!c)return;
 if(+r.dataset.id!==active||composerSelected)select(c.id);
 if(e.target.closest('[data-a=play]')){playCue(c);return;}if(e.target.closest('[data-a=acc]')){acceptSug(c);return;}
 const pick=e.target.closest('[data-a=spk],[data-a=ch]');if(pick){openRowMenu(pick.dataset.a,c,pick);return;}
 const tag=e.target.closest('.est,.eflag[data-a]')?.dataset.a;if(tag){if(tag==='new')confirmCue(c);else if(tag==='unclear')toggleUnclear(c);else toggleOverlap(c);return;}
 const text=e.target.closest('.tx');
 if(e.target.closest('button,input,select,a')||pointer?.wasEditing||pointer?.dragged||e.detail>1||e.shiftKey||e.ctrlKey||e.metaKey||e.altKey||
  (text&&text.selectionStart!==text.selectionEnd))return;
 if(au.paused)moveToCue(c);else playFromCue(c);
});
// ---- 句子上的講者選單 ----
{const old=document.getElementById('edRowMenu');old?.parentNode?.removeChild(old);}
const rowMenu=document.createElement('div');rowMenu.id='edRowMenu';rowMenu.className='row-menu';rowMenu.setAttribute('role','menu');rowMenu.hidden=true;document.body.appendChild(rowMenu);
let rowMenuFor=null;
function closeRowMenu(refocus){if(rowMenu.hidden)return;const owner=rowMenuFor;rowMenu.hidden=true;rowMenu.innerHTML='';rowMenuFor=null;
 if(owner?.typing)compose.focus({preventScroll:true});
 else if(refocus&&owner)renderedRows.get(owner.id)?.row.querySelector('[data-a='+owner.kind+']')?.focus({preventScroll:true});}
// typing: opened from the typing box, which gets the cursor back and keeps its line open.
function openRowMenu(kind,c,anchor,typing=false){
 if(rowMenuFor&&rowMenuFor.id===c.id&&rowMenuFor.kind===kind){closeRowMenu(true);return;}
 const items=kind==='ch'?heardOn().map(ch=>({v:ch,label:chName(ch),on:ch===chOf(c.id)})):
  spks.map((s,i)=>({v:s,label:(i<9?(i+1)+'　':'')+s,on:c.spk===s,color:color(s)})).concat([{v:'',label:tr('clearSpeaker'),on:!c.spk,color:''}]);
 rowMenu.setAttribute('aria-label',kind==='ch'?ui('ui.channel'):tr('chooseSpeaker'));
 rowMenu.innerHTML=items.map(it=>'<button type="button" role="menuitemradio" aria-checked="'+it.on+'" data-v="'+esc(it.v)+'"'+(it.color?' style="--c:'+it.color+'"':'')+'>'+esc(it.label)+'</button>').join('');
 rowMenuFor={id:c.id,kind,typing,anchor,top:0};rowMenu.hidden=false;
 // Open below the label, or above it when that side has more room; scroll a long list.
 rowMenu.style.maxHeight='';
 const box=anchor.getBoundingClientRect(),w=rowMenu.offsetWidth||0,vw=window.innerWidth||box.right||0,vh=window.innerHeight||Infinity;
 rowMenuFor.top=box.top;
 const below=vh-box.bottom-8,above=box.top-8,h=rowMenu.offsetHeight||0,down=h<=below||below>=above;
 if(h>(down?below:above))rowMenu.style.maxHeight=Math.max(80,down?below:above)+'px';
 const fit=Math.min(h,Math.max(80,down?below:above));
 rowMenu.style.left=Math.max(4,Math.min(vw-w-4,box.left))+'px';
 rowMenu.style.top=(down?box.bottom+2:Math.max(4,box.top-fit-2))+'px';
 // With no speaker yet, start at the first one rather than at "Clear speaker".
 (rowMenu.querySelector('[aria-checked=true][data-v]:not([data-v=""])')||rowMenu.querySelector('button'))?.focus({preventScroll:true});}
rowMenu.addEventListener('click',e=>{const b=e.target.closest('button[data-v]');if(!b||!rowMenuFor)return;
 const {id,kind,typing}=rowMenuFor,c=find(id);closeRowMenu(false);if(!c)return;
 if(typing){setSpk(b.dataset.v,c);return;}
 if(active!==id)select(id);
 if(kind==='ch')moveLine(c,b.dataset.v);else setSpk(b.dataset.v);
 // Chosen with the mouse, the next key plays or types; with the keyboard, the focus stays on the line.
 if(e.detail)compose.focus({preventScroll:true});else renderedRows.get(id)?.row.querySelector('[data-a='+kind+']')?.focus({preventScroll:true});});
rowMenu.addEventListener('keydown',e=>{
 if(rowMenuFor&&/^[1-9]$/.test(e.key)&&!e.altKey&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopPropagation();
  if(rowMenuFor.kind==='ch'||+e.key<=spks.length)rowMenu.querySelectorAll('button[data-v]')[+e.key-1]?.click();return;}
 if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();e.stopPropagation();closeRowMenu(true);return;}
 if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Home'||e.key==='End'){e.preventDefault();e.stopPropagation();
  const all=[...rowMenu.querySelectorAll('button')],i=all.indexOf(document.activeElement);
  const next=e.key==='Home'?0:e.key==='End'?all.length-1:(i+(e.key==='ArrowDown'?1:-1)+all.length)%all.length;all[next]?.focus();}});
document.addEventListener('pointerdown',e=>{if(!rowMenu.hidden&&!rowMenu.contains(e.target)&&!e.target.closest?.('[data-a=spk],[data-a=ch],#edcSpeaker'))closeRowMenu(false);},true);
// Selecting a lower line moves the list, and that is told only after the menu has opened: it closes once its label moves away from it.
list.addEventListener('scroll',()=>{if(rowMenuFor&&Math.abs(rowMenuFor.anchor.getBoundingClientRect().top-rowMenuFor.top)>1)closeRowMenu(false);},{passive:true});
function acceptSug(c){const g=sugOf(c);if(!g){flash(()=>tr('noSuggestion'));return}snapCue(c);c.spk=g.spk;save();updRow(c);drawStrip()}
list.addEventListener('input',e=>{
 if(!e.target.classList.contains('tx'))return;
 invalidateRow(+e.target.closest('.er').dataset.id);
 const row=e.target.closest('.er'),c=find(+row.dataset.id);
 if(!c||e.target.value===c.text)return;
 if(typingCue!==c){snapCue(c);typingCue=c;}
 c.text=e.target.value;
 if(c.orig&&row.querySelector){
  let original=row.querySelector('.eorig');
  if(!original&&c.orig!==c.text){
   original=document.createElement('div');original.className='eorig';
   const label=document.createElement('span');label.dataset.i18n='editor.original';label.textContent=tr('original');
   original.appendChild(label);original.appendChild(document.createTextNode(c.orig));row.appendChild(original);
  }
  if(original)original.hidden=c.orig===c.text;
 }
 // Leave the active textarea (including an IME composition) in place.
 if(HEARD.draft(c)){
  touched(c);
  if(c.st){row.querySelector?.('.est')?.remove();updProg();updTool();}
 }
 autosize(e.target);
 queueTyping();
});
// The words put together one after the other with an input method are one edit of the line, as typing without one is.
list.addEventListener('compositionstart',()=>{if(unsynced)save();writingIME=true;});
list.addEventListener('compositionend',()=>{writingIME=false;if(unsynced)queueTyping();});
list.addEventListener('focusout',()=>{if(!writingIME)flushTyping();});
// ---- 工具列 ----
const UNDO=[];
function rememberEdit(edit){
 typingCue=null;
 const ch=edit.ch||chan();
 UNDO.push({active,stretch:keepStretch(ch),...edit,ch});
 if(UNDO.length>40)UNDO.shift();
}
function snapCue(c){if(typingCue)flushTyping();rememberEdit({ch:chOf(c.id),cue:{...c}});}
// A cue edit replaces the metadata it changes. Immutable receipt objects can
// therefore be shared between structural undo steps instead of serialized.
const snapshotCues=arr=>arr.map(c=>({...c}));
function snap(ch=chan()){rememberEdit({ch,data:snapshotCues(linesOn(ch))});}
function undo(){
 const editing=!!document.activeElement?.closest?.('#edlist .er');
 finishCompose();flushTyping();
 const u=UNDO.pop();
 if(!u){flash(()=>tr('nothingUndo'));return;}
 if(!heardOn().includes(u.ch)){sel.value=u.ch;sel.dispatchEvent(new Event('change'));}
 const before=snapshotCues(linesOn(u.ch));
 if(u.cue){
  // Text, speaker or mark: the times are not part of the step.
  const arr=linesOn(u.ch),index=arr.findIndex(c=>c.id===u.cue.id);
  if(index>=0)arr[index]={...u.cue,start:arr[index].start,end:arr[index].end};
 }else if(u.added){
  state[u.ch]=linesOn(u.ch).filter(c=>c.id!==u.added);
  giveBack(u);
 }else state[u.ch]=u.data;
 for(const [ch,previous] of u.related||[])state[ch]=previous;
 if(!u.cue)stretches[u.ch]=u.stretch;
 if(u.moved){stretches[u.moved.to]=u.moved.stretch;lastComposed=u.moved.last;}
 together=null;
 if(u.typing&&u.stretch)placeLines(u.ch);
 active=u.active;composerSelected=false;
 save({restoring:true});render();
 if(active)select(active,true);
 if(editing&&active)renderedRows.get(active)?.row.querySelector('.tx')?.focus({preventScroll:true});
 const [key,line]=undoneStep(before,linesOn(u.ch));flash(()=>tr(key,{line}));
}
/** What a step back changed, to say so when it was one line: that line as it is now, or as it was when it is gone. */
function undoneStep(before,after){
 const was=new Map(before.map(c=>[c.id,c])),now=new Set(after.map(c=>c.id)),gone=before.filter(c=>!now.has(c.id)),back=after.filter(c=>!was.has(c.id));
 if(gone.length+back.length===1)return gone.length?['undoneLine',brief(gone[0],16)]:['undoneDelete',brief(back[0],16)];
 /** @type {[string,(c:any)=>any][]} */
 const parts=[['undoneText',c=>c.text||''],['undoneTimes',c=>c.start+'|'+c.end],['undoneSpeaker',c=>c.spk||''],['undoneMark',c=>[HEARD.mark(c),!!c.ovl,c.repOf||0].join()]],
  changed=gone.length?[]:after.filter(c=>was.has(c.id)&&parts.some(([,part])=>part(c)!==part(was.get(c.id))));
 return changed.length===1?[parts.find(([,part])=>part(changed[0])!==part(was.get(changed[0].id)))[0],brief(changed[0],16)]:['undone',''];
}
// Cross-channel links are allowed in project files. Save just the affected channels for structural undo.
function updateReadbacks(removed,replacement){
 const step=UNDO.at(-1);
 const ancestors=new Set();
 if(replacement){
  const parents=new Map();
  for(const arr of Object.values(state))for(const c of arr)if(c.repOf)parents.set(c.id,c.repOf);
  let id=replacement.id;
  while(id&&!ancestors.has(id)){ancestors.add(id);id=parents.get(id);}
 }
 for(const [ch,arr] of Object.entries(state)){
  const linked=arr.filter(c=>removed.has(c.repOf));
  if(!linked.length)continue;
  if(ch!==step.ch)(step.related??=[]).push([ch,snapshotCues(arr)]);
  for(const c of linked){
   if(replacement&&!ancestors.has(c.id))c.repOf=replacement.id;
   else{
    if(!replacement)c.repetition_review={previous_id:c.repOf,reason:'deleted'};
    delete c.repOf;
   }
  }
 }
}
function sourceFields(c){
 const fields={};
 for(const key of ['srt_source','srt_range','srt_parts','timing_origin','repetition_review','repetition_origin']){
  if(Object.hasOwn(c,key))fields[key]=c[key];
 }
 return fields;
}
function sourceParts(c){
 if(Array.isArray(c.srt_parts))return c.srt_parts;
 if(!c.srt_source)return [];
 return [{srt_source:c.srt_source,orig:c.orig,origNo:c.origNo,srt_range:c.srt_range,
  source_start_utc:new Date((T0+c.start)*1000).toISOString(),
  source_end_utc:new Date((T0+c.end)*1000).toISOString()}];
}
/** Whether a line is, or reads back over any number of lines, another. */
function readsBack(id,other){
 const parents=new Map(),seen=new Set();
 for(const arr of Object.values(state))for(const c of arr)if(c.repOf)parents.set(c.id,c.repOf);
 for(;id&&!seen.has(id);id=parents.get(id)){if(id===other)return true;seen.add(id);}
 return false;
}
const WIDE_MARK=/[\u3001-\u3003\u3008-\u3011\u3014-\u301f\u30fb\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/; // full-width punctuation
function mergeEntries(arr,first){
 const keep=arr[first],removed=arr[first+1];
 const st=Math.max(keep.st,removed.st)>=2?2:HEARD.draft(keep)||HEARD.draft(removed)?0:1;
 const parts=sourceParts(keep).concat(sourceParts(removed));
 if(parts.length)keep.srt_parts=parts;
 if(!keep.srt_source&&removed.srt_source)keep.srt_source=removed.srt_source;
 // No space beside a full-width comma or full stop: a sentence split there and put together again is as it was.
 const [a,b]=[keep,removed].map(c=>(c.text||'').trim());keep.text=(a+(WIDE_MARK.test(a.slice(-1))||WIDE_MARK.test(b.slice(0,1))?'':' ')+b).trim();
 keep.end=Math.max(keep.end,removed.end);
 keep.st=st;
 keep.spk||=removed.spk;
 if(removed.ovl)keep.ovl=true;
 if(!keep.repOf&&removed.repOf&&!readsBack(removed.repOf,keep.id))keep.repOf=removed.repOf;
 if(removed.orig&&removed.orig!==keep.orig)keep.orig=(keep.orig?keep.orig+' ｜ ':'')+removed.orig;
 arr.splice(first+1,1);
 updateReadbacks(new Set([removed.id]),keep);
 active=keep.id;
 render();select(active,true);
}
function showMark(c){save();updRow(c);updTool();drawStrip();renderComposer();}
// The person has listened to this line and it is right.
function confirmCue(c){
 if(c.timing_review){flash(()=>tr('adjustTiming'));return;}
 if(!HEARD.open(c))return;
 snapCue(c);
 if(c.repetition_review){c.repetition_origin=c.repetition_review;delete c.repetition_review;}
 if(c.st===0)c.st=1;
 showMark(c);
}
function toggleUnclear(c){
 if(c.timing_review){flash(()=>tr('adjustTiming'));return;}
 snapCue(c);c.st=c.st>=2?HEARD.draft({...c,st:0})?1:0:2;showMark(c);sayMarked('review.unclear',c.st>=2,[c]);
}
// Which lines a button above the typing box has just marked: it can be more than the one looked at.
function sayMarked(mark,on,lines){flash(()=>tr(on?'markedLines':'unmarkedLines',{mark:ui(mark),lines:lines.map(c=>brief(c,12)).join(tr('listSep'))}));}
// The sentences of a text, each with the marks after it; marks before the first word belong to it, so nothing is lost.
const sentences=text=>(text.match(/^[。．？?！!]*[^。．？?！!]*[。．？?！!]*|[^。．？?！!]+[。．？?！!]*/g)||[]).map(x=>x.trim()).filter(Boolean);
const BRK=/[\s。．.，,、？?！!；;：:]/;
function snapPos(txt,pos){if(pos<=0||pos>=txt.length)return pos;if(BRK.test(txt[pos-1])||BRK.test(txt[pos]))return pos;for(let d=1;d<=8;d++){if(pos+d<=txt.length&&BRK.test(txt[pos+d-1]))return pos+d;if(pos-d>0&&BRK.test(txt[pos-d-1]))return pos-d}return pos}
// Where the text is to be split, while the time is looked for: a click on the waveform draws the line anew and loses the caret.
let splitAt=null;
function splitTime(c){const now=au.currentTime;if(now>c.start+0.05&&now<c.end-0.05)return now;return null}
// 摘錄與整段匯出共用來源／時間／處理參數清單，不產生無來源的音檔。
// Where people answer at once a line's start and end are estimated: enough room to hold all of it.
const CLIP_ROOM=0.5;
async function clipWav(c,enh){flash(()=>tr('clipBusy'));
 try{const start=Math.max(0,c.start-CLIP_ROOM),end=Math.min(ctx.dur||Infinity,c.end+CLIP_ROOM);
  if(end<=start)throw editorError('clipOutside');
  await ctx.exportClip(chOf(c.id),start,end,enh);
  flash(()=>tr(enh?'clipEnhanced':'clipOriginal'));
 }catch(err){flash(()=>err.uiKey==='exportCancelled'?errorText(err):tr('clipFailed',{message:errorText(err)}));}}
function act(a){finishCompose();flushTyping();const c=find(active);if(!c&&a!=='add'){flash(()=>ui('action.chooseCue'));return}if(a==='clip'||a==='clipE'){clipWav(c,a==='clipE');return}const ch=a==='add'?lineChannel():chan(),arr=linesOn(ch),i=arr.indexOf(c),now=au.currentTime;
 if((c?.timing_review&&['split','dup','merge','mergeP','auto','rep','trim','extract','wsplit'].includes(a))||
    (a==='merge'&&arr[i+1]?.timing_review)||(a==='mergeP'&&arr[i-1]?.timing_review)){
  flash(()=>tr('timingFirst'));return;}
 if(a==='wsplit'&&!rangeKnown(ch,c.start-0.6,c.end+0.8)){flash(()=>tr('waveSplitPending'));return;}
 if((a==='merge'&&i>=arr.length-1)||(a==='mergeP'&&i<=0))return;
 if(a==='del'&&!confirm(ui('action.confirmDeleteCue')+'\n'+brief(c)))return;
 if(['setS','setE','split','dup','merge','mergeP','del','add','auto','rep','trim','extract','wsplit'].includes(a))snap(ch);
 if(a==='play')playCue(c);
 if(a==='setS'||a==='setE')touched(c);
 if(a==='setS'){c.start=now;if(c.end<c.start+0.1)c.end=c.start+1;sortCues();render()}
 if(a==='setE'){c.end=Math.max(now,c.start+0.1);render()}
 setTimeout(drawWave,0);
 if(a==='split'){const ta=list.querySelector('.er[data-id="'+c.id+'"] .tx');const txt=c.text||'';let pos=ta?ta.selectionStart:null;if(pos==null)pos=Math.floor(txt.length/2);if((pos<=0||pos>=txt.length)&&splitAt?.id===c.id)pos=splitAt.pos;pos=snapPos(txt,pos);if(pos<=0||pos>=txt.length){UNDO.pop();flash(()=>tr('splitCaret'));return}const t=splitTime(c);if(t==null){UNDO.pop();splitAt={id:c.id,pos};au.pause();au.currentTime=c.start+(c.end-c.start)*(pos/txt.length);drawWave();flash(()=>tr('splitSuggested'));return}const n={id:uid++,start:t,end:c.end,spk:c.spk,text:txt.slice(pos).trim(),...sourceFields(c),orig:c.orig,origNo:c.origNo,st:c.st,ovl:c.ovl};c.text=txt.slice(0,pos).trim();c.end=t;arr.splice(i+1,0,n);render();select(n.id,true)}
 if(a==='auto'){const txt=c.text||'';const ps=sentences(txt);if(ps.length<2){UNDO.pop();flash(()=>tr('noPunctuation'));return}const tot=ps.reduce((a,x)=>a+x.length,0);let t=c.start;const news=ps.map((x,k)=>{const e=k===ps.length-1?c.end:t+(c.end-c.start)*x.length/tot;const o={id:k?uid++:c.id,...(!k&&c.repOf?{repOf:c.repOf}:{}),start:t,end:e,spk:k?'':c.spk,text:x,...sourceFields(c),orig:c.orig,origNo:c.origNo,st:c.st,ovl:c.ovl};t=e;return o});arr.splice(i,1,...news);render();select(c.id,true);flash(()=>tr('splitPunctuation',{count:ps.length}))}
 if(a==='rep'){const dur=Math.max(0.8,c.end-c.start);let t0;if(now>c.start+0.1&&now<c.end){t0=now;c.end=now}else if(now>=c.end&&now<=c.end+4){t0=now}else{t0=c.end}t0=Math.min(t0,(ctx.dur||Infinity)-0.1);const n={id:uid++,start:t0,end:Math.min(ctx.dur||Infinity,t0+dur),spk:'',text:c.text||'',orig:'',origNo:null,st:0,ovl:false,repOf:c.id};arr.splice(i+1,0,n);render();select(n.id,true);flash(()=>tr('readbackAdded'))}
 if(a==='trim'){if(!rangeKnown(ch,c.start,c.end)){UNDO.pop();flash(()=>tr('trimPending'));return}const env=ENV[ch],R=ENVD.rate;let f=-1,l=-1;for(let k=Math.floor(c.start*R);k<=Math.ceil(c.end*R);k++){if(env&&env[k]>64){if(f<0)f=k;l=k}}if(f<0){UNDO.pop();flash(()=>tr('trimNoActivity'));return}c.start=Math.max(c.start,f/R-0.15);c.end=Math.min(c.end,l/R+0.3);sortCues();render();select(c.id);flash(()=>tr('trimDone'))}
 if(a==='extract'){const ta=list.querySelector('.er[data-id="'+c.id+'"] .tx');const txt=c.text||'';let s0=ta?ta.selectionStart:0,s1=ta?ta.selectionEnd:0;if(s0===s1){s1=s0;s0=0}const piece=txt.slice(s0,s1).trim();if(!piece){UNDO.pop();flash(()=>tr('extractSelect'));return}let t0=now,t1;const nxt=arr.filter(o=>o!==c&&o.start>t0).map(o=>o.start);const lim=Math.min(...nxt.concat([t0+2.5]),c.start>t0?c.start:Infinity);t1=Math.max(t0+0.4,Math.min(t0+1.5,lim));c.text=(txt.slice(0,s0)+txt.slice(s1)).replace(/^[\s。，、]+/,'').trim();if(c.start<t1&&now<c.start+0.05&&s0===0)c.start=Math.min(c.end-0.1,Math.max(c.start,t1));const n={id:uid++,start:t0,end:t1,spk:'',text:piece,...sourceFields(c),orig:c.orig,origNo:c.origNo,st:c.st,ovl:false};arr.push(n);sortCues();render();select(n.id,true);flash(()=>tr('extractDone'))}
 if(a==='wsplit'){const env=ENV[ch],R=ENVD.rate;if(!env){UNDO.pop();return}const nb=arr.filter(o=>o!==c),prevEnd=nb.reduce((m,o)=>o.end<=c.start+0.05?Math.max(m,o.end):m,c.start-0.6),nextStart=nb.reduce((m,o)=>o.start>=c.end-0.05?Math.min(m,o.start):m,c.end+0.8);const k0=Math.max(0,Math.floor(prevEnd*R)),k1=Math.min(env.length-1,Math.ceil(nextStart*R)),TH=64,GAP=Math.round(0.15*R),MINL=Math.round(0.2*R);const segs=[];let st=-1,last=-1;for(let k=k0;k<=k1;k++){if(env[k]>TH){if(st<0)st=k;last=k}else if(st>=0&&k-last>GAP){if(last-st+1>=MINL)segs.push([st,last]);st=-1}}if(st>=0&&last-st+1>=MINL)segs.push([st,last]);if(segs.length<2){UNDO.pop();flash(()=>tr('waveNotSplit',{count:segs.length}));return}const parts=sentences(c.text||'');const news=segs.map(([a0,b0],k)=>({id:k?uid++:c.id,...(!k&&c.repOf?{repOf:c.repOf}:{}),start:Math.max(0,a0/R-0.1),end:(b0+1)/R+0.15,spk:k?'':c.spk,text:'',...sourceFields(c),orig:c.orig,origNo:c.origNo,st:c.st,ovl:false}));parts.forEach((x,k)=>{const o=news[Math.min(k,news.length-1)];o.text=(o.text?o.text+' ':'')+x});const i0=arr.indexOf(c);arr.splice(i0,1,...news);sortCues();render();select(c.id,true);flash(()=>tr('waveSplitDone',{count:segs.length,parts:parts.length,warning:parts.length!==segs.length?tr('splitMismatch'):''}))}
 if(a==='mergeP')mergeEntries(arr,i-1);
 if(a==='dup'){c.ovl=true;const n={id:uid++,start:c.start,end:c.end,spk:'',text:'',...sourceFields(c),orig:c.orig,origNo:c.origNo,st:c.st===1?1:0,ovl:true};arr.splice(i+1,0,n);render();select(n.id,true);const t=list.querySelector('.er[data-id="'+n.id+'"] .tx');if(t)t.focus()}
 if(a==='merge')mergeEntries(arr,i);
 if(a==='del'){arr.splice(i,1);updateReadbacks(new Set([c.id]));active=null;render()}
 if(a==='add'){const t=au.currentTime||0;const n={id:uid++,start:t,end:t+2,spk:'',text:'',orig:'',origNo:null,st:0,ovl:false};arr.push(n);sortCues(ch);render();select(n.id,true);const ta=list.querySelector('.er[data-id="'+n.id+'"] .tx');if(ta)ta.focus()}
 save()}
$('edtool').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.mark){const c=find(active);if(c)(b.dataset.mark==='unclear'?toggleUnclear:doneWith)(c);return}act(b.dataset.a)});
// Undo leaves the cursor where it was, in a line or in the typing box.
$('edundo').addEventListener('mousedown',e=>e.preventDefault());
$('edadd').onclick=()=>act('add');$('edundo').onclick=undo;$('edpp').onclick=togglePlay;
// Direct entry is already a real, channel-bound cue while typing. There is no
// separate unsaved draft that could be omitted by save/export or a channel jump.
function composeCue(){return !composeEntry?null:heardOn().includes(composeEntry.ch)?find(composeEntry.id):lineOn(composeEntry.ch,composeEntry.id);}
function composeEnd(c){if(!composeEntry.free)return c.end;
 return looseEnd(c);}
function looseEnd(c){const end=composeEntry.last>c.start?composeEntry.last:c.start+2;
 return Math.min(ctx.dur||Infinity,Math.max(c.start+0.1,end));}
// What was set while the line was still being typed is undone by itself later: those steps get the finished text.
function finishSteps(c,ch,free){
 const s=stretches[ch],from=UNDO.findLastIndex(u=>u.added===c.id);
 if(from>=0)for(const u of UNDO.slice(from+1)){
  if(u.cue?.id===c.id){u.cue.text=c.text;continue;}
  const old=u.data?.find(x=>x.id===c.id);if(!old)continue;
  old.text=c.text;
  if(free)old.end=looseEnd(old);
  else if(s&&u.stretch){u.stretch.phrases=s.phrases.map(p=>p.slice());u.stretch.before=s.before&&{...s.before};u.typing=true;}
 }}
// ---- 略過靜音與逐段播放（stretch.js） ----
// Its jumps leave the line being typed open, as the step buttons do.
const steps=STRETCH.create({au,rate:ENVD.rate,end:ctx.dur||au.duration||0,tracks:()=>heardOn().map(ch=>({env:ENV[ch]||[],known:KNOWN(ch)})),
 analyse:(a,b,signal)=>ctx.analyse?ctx.analyse(heardOn(),a,b,signal):Promise.resolve(),jump:t=>nudgeTo(t),busy:()=>playUntil!=null,
 typing:()=>!!composeEntry,over:()=>flash(()=>tr('nothingMore')),changed:()=>renderComposer()});
// ---- 剛聽到的那段話 ----
// A new line takes the time of the speech just heard on its channel and not typed yet, not of the first keystroke.
// Several lines typed for the same stretch share it by the length of their text (heard.js).
// since: where listening to each channel heard now began (a jump starts anew). stretches: the speech the last line of
// each was typed for.
// run: where playing went on from after the last jump or step; reach: how far it got; parts: the last part of each channel
// heard without a break. back: the last move back, as it was then: where it went to, what had just been played of each channel, those parts, the
// number of the next line.
// elsewhere: for a channel heard only now, the channels heard before it and from where, until the next jump away.
// left: channels no longer heard, as they were at that moment.
let since={},stretches={},run={},parts={},reach=0,back=null,left={},elsewhere={},readbackOf=null;
function hearing(){
 const t=au.currentTime||0,on=heardOn(),off=Object.keys(run).filter(ch=>!on.includes(ch));
 const before=Object.keys(run),from=before.reduce((a,ch)=>Math.min(a,elsewhere[ch]?.from??since[ch]??t),t);
 const heardBefore=ch=>({from,chs:[...new Set(before.flatMap(x=>[x,...elsewhere[x]?.chs||[]]))].filter(x=>x!==ch)}),was={};
 for(const ch of on)if(run[ch]!=null)was[ch]=elsewhere[ch];else{const l=left[ch];
  // Back on a channel with nothing played meanwhile: as if it had never been left, but for what was typed on another one.
  if(l&&Math.abs(t-l.t)<0.05){since[ch]=typedUntil(before,l.since,t,l.uid);run[ch]=l.run;if(l.stretch)stretches[ch]=l.stretch;was[ch]=since[ch]>l.since?{from:l.since,chs:before}:l.elsewhere;}
  else{was[ch]=heardBefore(ch);if(from<t)parts={...parts,[ch]:[from,t]};}}
 left=Object.fromEntries([...Object.entries(left).filter(([ch])=>!on.includes(ch)),...off.map(ch=>[ch,{t,uid,since:since[ch],run:run[ch],stretch:stretches[ch],elsewhere:elsewhere[ch]}])]);
 elsewhere=was;
 since=Object.fromEntries(on.map(ch=>[ch,since[ch]??t]));
 run=Object.fromEntries(on.map(ch=>[ch,run[ch]??t]));
 parts=Object.fromEntries(Object.entries(parts).filter(([ch])=>on.includes(ch)));if(back)back={...back,parts};
 for(const ch of Object.keys(stretches))if(!on.includes(ch))delete stretches[ch];
}
function wentTo(t){
 for(const ch of heardOn()){const had=parts[ch],from=run[ch]??reach;
  // Stepped on before anything was played: listening begins there.
  if(reach<=from){if(t>reach&&since[ch]>=reach-0.05&&!stretches[ch])since[ch]=t;continue;}
  parts={...parts,[ch]:had&&from<=had[1]+0.3&&reach>=had[0]-0.3?[Math.min(from,had[0]),Math.max(reach,had[1])]:[from,reach]};}
 if(t<reach-0.3)back={at:t,pass:back&&reach<back.at+0.3?back.pass:Object.fromEntries(heardOn().map(ch=>[ch,[run[ch]??reach,reach]])),parts,uid};
 run=Object.fromEntries(heardOn().map(ch=>[ch,t]));reach=t;left={};
}
const listenAnew=()=>{since={};stretches={};elsewhere={};hearing();};
// The end of the last line of these channels between two times, or the first time without one.
const typedUntil=(chs,from,t,first=0)=>chs.flatMap(linesOn).reduce((a,c)=>c.id>=first&&c.end<=t+0.3&&c.end>a?c.end:a,from);
hearing();
const lineOn=(ch,id)=>linesOn(ch).find(c=>c.id===id),NEVER=-Infinity;
const keepStretch=ch=>{const s=stretches[ch];return s&&{...s,phrases:s.phrases.map(p=>p.slice()),items:s.items.map(i=>({...i})),before:s.before&&{...s.before}};};
// A new line goes to the channel chosen in the menu, or to another one heard, picked above the typing box: that holds until
// another is picked or chosen.
let picked=null;
const lineChannel=()=>picked&&heardOn().includes(picked)?picked:sel.value;
const until=s=>s.phrases[s.phrases.length-1][1];
/** The phrases a line typed now would be about, or the stretch it would share. */
const moment=()=>{
 const p=replay();if(p)return {t:p.to,playing:false,back:null};
 const over=steps.before();if(over!=null)return {t:over,playing:false,back:null};
 const t=au.currentTime||0;if(steps.mode!=='parts')return {t,playing:!au.paused,back};
 // Stopping after each part, a step back within one leaves the line about as much of it as was heard; once some of it
 // was played again, about the sentence stopped in.
 const ch=lineChannel(),part=steps.at(),had=au.paused&&part?back?.parts[ch]:null,end=had&&t>=had[0]-0.3?Math.min(had[1],part.to):t;
 const heard=end<=t?t:reach<=(run[ch]??reach)+0.3?end:hears(ch,{t:end,playing:false}).find(([a,b])=>a<t&&b>t)?.[1]??t;
 return {t:heard,playing:!au.paused,back:null};
};
function hears(ch,{t,playing},more=/** @type {any} */({})){
 const p=replay(),part=p||(steps.mode==='parts'?steps.at():null);
 return HEARD.heard({env:ENV[ch],known:KNOWN(ch),tones:ctx.tones?.(ch),rate:ENVD.rate,t,playing,...(part?{back:Infinity}:{}),...more,
  from:Math.max(p?p.from:Math.max(more.since??since[ch]??0,part?.from??0),more.from??0)});
}
const taken=(ch,from,to)=>linesOn(ch).filter(c=>c.end>=from&&c.start<=to).map(c=>[c.start,c.end]);
// Gone back to hear something again and typing before it comes: the speech ahead, when it was heard before. Not once
// anything has sounded since that no line typed since is about: then that is what is being typed.
function ahead(ch,{t,back},whole=false){
 const had=back?.parts[ch];if(!had||t<back.at-0.3||t>=had[1])return null;
 const list=hears(ch,{t:Math.min(had[1],t+HEARD.AHEAD),playing:true}),middle=list.filter(([s,e])=>s<back.at&&e>t);
 const typed=linesOn(ch).filter(c=>c.id>=back.uid).map(c=>[c.start,c.end]),noted=0.3;
 if(t-back.at>noted&&HEARD.without(hears(ch,{t,playing:false},{from:back.at,tones:null,level:STRETCH.QUIET}),[...middle,...typed]).length)return null;
 // Speech just played that has no line yet comes before what was heard further on the time before.
 const [a,b]=back.pass[ch]||[t,t],due=HEARD.without(hears(ch,{t:b,playing:false},{from:a}),taken(ch,a,b)).length;
 const next=list.filter(([s,e])=>e>t&&(!due||s<b)&&(s>t-noted||s<back.at)),
  untyped=HEARD.without(next,linesOn(ch).filter(c=>c.id<back.uid).map(c=>[c.start,c.end]))[0],
  // One often stops as the next person begins to speak: of speech after the first that had no line then, only the beginning was heard.
  much=([s,e])=>untyped&&s>untyped[0]+0.01?Math.max(noted,Math.min(1,(e-s)/2)):noted,
  heardBy=enough=>{const strange=next.findIndex(p=>Math.min(p[1],had[1])-Math.max(p[0],had[0])<Math.min(p[1]-p[0],enough(p))-0.01);return strange<0?next:next.slice(0,strange);};
 const known=heardBy(much);if(whole)return known.length?known:null;
 const left=list=>list.length?HEARD.without(list,taken(ch,list[0][0],until({phrases:list}))):[];let free=left(known);
 // All of that typed since going back: the next line is about the speech that was beginning.
 if(!free.length&&typed.length)free=left(heardBy(()=>noted));
 // Another line for speech that has one takes the same time, if it comes at once.
 return free.length?free:known.length&&known[0][0]-t<3?known:null;
}
// For a channel changed to: what was heard since, from its beginning, or else what was just played on the others: first
// speech that has no line on any of them, as it sounds here, and as it sounded there where this one has nothing.
function changedTo(ch,{t,playing}){
 const e=elsewhere[ch];if(!e||e.from>=t)return [];
 const typed=typedUntil(e.chs,e.from,t),now=hears(ch,{t,playing},{since:Math.min(typed,since[ch])}).filter(p=>p[1]>since[ch]+0.1);
 if(now.length)return now;
 if(HEARD.without(hears(ch,{t,playing},{level:STRETCH.QUIET}),taken(ch,since[ch],t)).some(([a,b])=>b-a>=0.5))return [];
 const part=from=>{const here=hears(ch,{t,playing},{since:from}),there=e.chs.flatMap(x=>hears(x,{t,playing:false},{since:from})).filter(([s])=>s<since[ch]-0.3);
  for(const p of there.sort((a,b)=>a[0]-b[0]))if(!here.some(q=>q[0]<p[1]&&q[1]>p[0]))here.push([p[0],Math.min(p[1],since[ch])]);
  return here.sort((a,b)=>a[0]-b[0]);};
 const free=HEARD.untyped(hears(ch,{t,playing},{since:e.from}),[ch,...e.chs].flatMap(x=>taken(x,e.from,t)),t);
 for(const list of [free,part(typed)])if(list.length&&t-until({phrases:list})<=6)return list;
 // All of it typed on the others: the beeps heard here since, or the last of it once more.
 if(hears(ch,{t,playing},{tones:null}).length)return [];
 const last=e.chs.flatMap(linesOn).find(c=>c.end===typed);
 return last&&t-last.end<=6?part(last.start):[];
}
// Heard again, stopped and typed: with nothing played or skipped since, the next line is about the rest of the same speech
// and not about what came after it the time before. As many lines as phrases leave no rest; lines typed ahead go on ahead.
const standing=(s,{t,playing})=>!playing&&!s.items.some(i=>i.ahead)&&s.at!=null&&t>s.at-0.05&&t<s.at+1.5
 &&s.at>s.phrases[0][0]&&(run[s.ch]??0)<until(s)&&s.items.filter(i=>!i.over&&lineOn(s.ch,i.id)).length<s.phrases.length;
// Gone back to the line typed last, whose text is far too short for what it was given: the new one begins with the speech
// that comes next there, and the line before ends in front of it. Gone back to its first words, they share it by their length.
function unfinished(s,at){const {id,range:r}=s.items[s.items.length-1],c=lineOn(s.ch,id);
 if(!c||!r||c.start!==r[0]||c.end!==r[1]||at.t>=r[1])return null;
 const own=s.phrases.filter(p=>p[1]>r[0]&&p[0]<r[1]),list=HEARD.spare(own,sizes(s,null).slice(-1))?ahead(s.ch,at,true):null;if(!list||list[0][1]<=r[0]||list[0][0]>=r[1])return null;
 const said=own.filter(p=>p[1]<=list[0][0]);
 return said.length?{list,ahead:true,cut:HEARD.closes(until({phrases:said}),list[0][0])}:{again:s};}
// Typed one after another since going back, before the speech has come: each takes some of what is left there. With nothing
// left and more phrases than lines, all of them share it anew. prior: what the lines before these took.
const typedAhead=(s,{t,back})=>!!back&&!!s.items[0]?.ahead&&s.items[0].id>=back.uid&&t<s.phrases[0][1];
const whole=s=>s.prior?{...s.prior,at:s.at,stopped:s.stopped,phrases:[...s.prior.phrases,...s.phrases],items:[...s.prior.items,...s.items].map(i=>({...i})),prior:null}:s;
function sharedAhead(s,at){
 const all=!at.same&&typedAhead(s,at)?ahead(s.ch,at,true):null,w=whole(s);
 return all&&!HEARD.without(all,taken(s.ch,all[0][0],until({phrases:all}))).length&&w.phrases.length>w.items.filter(i=>!i.over&&lineOn(s.ch,i.id)).length?w:null;
}
/** @returns {any} */
function listened(ch,at=/** @type {any} */(moment())){
 const s=stretches[ch]?.items.length?stretches[ch]:null,{t,playing}=at;
 // Gone back a little and stopped before the line typed last: what was played there and has no line yet.
 const last=s?lineOn(ch,s.items[s.items.length-1].id):null;
 if(last&&!at.same&&run[ch]<t&&t<last.start+0.3){
  const said=HEARD.without(hears(ch,at,{since:Math.min(since[ch],run[ch])}).filter(p=>p[1]>run[ch]+0.3),[...taken(ch,0,t),[last.start,Infinity]]);if(said.length)return {list:said};}
 const all=s&&sharedAhead(s,at);if(all)return {again:all};
 const next=s&&standing(s,at)?null:ahead(ch,at);
 const rest=next&&s&&unfinished(s,at);if(rest)return rest;
 if(next&&!(at.same&&last&&next[0][0]>last.end-0.3))return {list:next,ahead:true};
 const part=steps.at(),changed=s||replay()?[]:changedTo(ch,at);let list=changed.length?changed:hears(ch,{t,playing});
 // With nothing at the level of speech, a low voice.
 const low=from=>HEARD.without(hears(ch,{t,playing},{level:STRETCH.QUIET,from}),taken(ch,from,t));
 // Too quiet to count as speech, but what was played.
 const p=replay();if(!list.length&&p)list.push([Math.min(p.from+0.3,p.to),Math.max(p.from+0.4,p.to-0.3)]);
 if(!list.length&&part&&t-part.first>0.3)list.push([part.first,playing?part.last:Math.min(t,part.last)]);
 if(s){
  const more=HEARD.without(list,[[NEVER,until(s)]]),free=more.length?HEARD.untyped(more,taken(ch,more[0][0],t).filter(([a])=>a>until(s)-0.3),t):[];
  if(more.length)return {list:free.length?free:more};
  // One long run of sound, and listening went on after the last line was finished in it: the rest of the run.
  if(t<until(s)&&s.at!=null&&s.at>s.phrases[0][0]&&t-s.at>1.5)return {list:[[s.at,playing?until(s):t]],cut:s.at};
  if(s.at!=null&&t-s.at>0.5){const said=low(Math.max(until(s),s.at));if(said.length)return {list:said};}
  // Nothing new since: another line for the same speech, or, listening on for longer, one for no speech at all.
  if(at.same||t>=s.phrases[0][0]){if(t-Math.max(until(s),s.at??0)<=6)return {again:s};
   if(!p){const beeps=HEARD.without(hears(ch,{t,playing},{tones:null}),[[NEVER,until(s)]]);return beeps.length?{list:beeps}:null;}}
 }
 if(!list.length)list=low(0);
 // Nothing but the beeps of an alarm: then the line is about them.
 if(!list.length)list=hears(ch,{t,playing},{tones:null});
 if(!list.length)return null;
 const free=HEARD.untyped(list,taken(ch,list[0][0],until({phrases:list})),t);
 return free.length||t-until({phrases:list})<=6?{list:free.length?free:list}:null;
}
// How lines share a stretch: what is typed on the other channels heard is less likely to be on this one as well.
const sharing=(ch,list,playing,ahead,cut)=>({playing,ahead,cut,others:heardOn().filter(x=>x!==ch).flatMap(x=>taken(x,list[0][0],until({phrases:list})))});
// How much is said in each place of a stretch; lines spoken at once share one. A line still being typed, or the next
// one, counts as at least an average one: its text is not known yet. Alone, it counts as 0, unknown.
function sizes(s,typing=composeEntry?.id,next=false){const out=[];let open=-1;
 for(const [n,i] of s.items.entries()){const size=HEARD.spoken(lineOn(s.ch,i.id)?.text||'');
  if(n&&i.over)out[out.length-1]=Math.max(out[out.length-1],size);else out.push(size);
  if(i.id===typing)open=out.length-1;}
 if(next)open=out.push(0)-1;
 const others=out.filter((x,k)=>k!==open);
 if(open>=0)out[open]=others.length?Math.max(out[open],others.reduce((a,b)=>a+b,0)/others.length):0;
 return out;
}
function placeLines(ch,typing){
 const s=stretches[ch];s.items=s.items.filter(i=>lineOn(s.ch,i.id));
 const ranges=HEARD.share(s.phrases,sizes(s,typing),sharing(ch,s.phrases,!!s.live,!!s.ahead,s.stopped===until(s)));let k=-1;
 for(const [n,item] of s.items.entries()){
  if(!n||!item.over)k++;
  const c=lineOn(s.ch,item.id);
  // Times moved by hand since are left alone.
  if(item.range&&(c.start!==item.range[0]||c.end!==item.range[1]))continue;
  const [a,b]=ranges[k];item.range=[a,Math.max(a+0.1,Math.min(b,ctx.dur||Infinity))];[c.start,c.end]=item.range;
 }
 // Typed while the sound ran on: what the last line left over up to a real break was still that line.
 const b=s.before,c=b&&lineOn(s.ch,b.id);
 if(c&&c.start===b.range[0]&&c.end===b.now){
  let end=b.range[1];
  if(ranges.length===1)for(const [x,y] of s.phrases){if(x-end>HEARD.TURN||y>ranges[0][0]+0.2)break;end=Math.max(end,y);}
  c.end=b.now=end;
 }
 stale(ch);
}
function startStretch(ch,got,at){
 const old=stretches[ch],last=old?.items[old.items.length-1],c=last&&lineOn(ch,last.id),lent=[];
 if(got.cut!=null&&c&&last.range&&c.end===last.range[1]&&got.cut>c.start+0.1){const end=c.end;
  for(const i of old.items){const x=lineOn(ch,i.id);if(x&&i.range&&x.end===end&&i.range[1]===end){x.end=i.range[1]=got.cut;lent.push([x.id,end,got.cut]);}}}
 // lent: the lines before that end earlier for this one, with both ends.
 stretches[ch]={ch,phrases:got.list,items:[],at:null,lent,live:at.playing&&!got.ahead,
  prior:got.ahead&&last&&typedAhead(old,at)&&until(old)<=got.list[0][0]?whole(old):null,
  ahead:!!got.ahead,stopped:stoppedIn(got.list,at),before:old?.live&&got.cut==null&&c&&last.range?{id:c.id,range:last.range.slice(),now:last.range[1]}:null};
}
// The end of the last phrase when the sound was stopped in the middle of it.
const stoppedIn=(list,{t,playing})=>{const end=until({phrases:list});return !playing&&t-end<1.5/ENVD.rate?end:null;};
// The lines a new one can move, as they were: undo and an emptied draft put them back.
function nearTimes(ch,s=stretches[ch]){
 return (s?[...s.items.map(i=>i.id),s.before?.id]:[]).map(id=>lineOn(ch,id)).filter(Boolean).map(c=>[c.id,c.start,c.end,c.ovl]);}
function giveBack(step){for(const [id,start,end,ovl] of step.times||[]){const c=lineOn(step.ch,id);if(c)Object.assign(c,{start,end,ovl});}
 stale(step.ch);}
// Listening on with the line still open: what is said now belongs to it as well.
function hearMore(){
 const e=composeEntry,s=e&&stretches[e.ch];if(!s||e.free||!e.resumed)return;
 const list=hears(s.ch,moment());
 const more=HEARD.without(list,[[NEVER,until(s)]]);
 if(more.length){s.phrases[s.phrases.length-1][1]=more[more.length-1][1];placeLines(s.ch);}
}
function renderChannels(ch){const box=$('edcomposeCh'),on=heardOn(),many=on.length>1,key=many?on.join('|')+'|'+ch+'|'+VDRI18n.getLocale():'';
 if((box.dataset.key||'')===key)return;
 box.dataset.key=key;box.hidden=!many;
 box.innerHTML=many?on.map(x=>'<button type="button" data-ch="'+esc(x)+'" aria-pressed="'+(x===ch)+'" title="'+esc(chName(x))+'">'+esc(x)+'</button>').join(''):'';}
const brief=(c,max=40)=>{const said=(c.text||'').trim();return fmtLT(c.start)+' '+(said.length>max?said.slice(0,max)+'…':said);};
function renderComposer(){
 const hint=steps.stopped?'ui.typeNext':'workbench.typePlaceholder';
 if(compose.dataset.i18nPlaceholder!==hint){compose.dataset.i18nPlaceholder=hint;compose.placeholder=ui(hint);}
 const c=composeCue(),ch=c?composeEntry.ch:lineChannel(),got=c?null:listened(ch);renderChannels(ch);
 // With nothing typed yet, show the time the next line would get.
 const next=got&&(got.again?HEARD.share(got.again.phrases,sizes(got.again,null,true),sharing(ch,got.again.phrases,got.again.live,got.again.ahead)).pop():HEARD.share(got.list,[0],{ahead:got.ahead})[0]);
 const start=c?c.start:next?next[0]:Math.max(0,au.currentTime||0),end=c?composeEnd(c):next?next[1]:null;
 const target=composerTarget();
 const said=(target?.text||'').trim(),back=$('edcReadback');back.disabled=!said;
 back.title=said?tr('readbackOf',{line:brief(target)}):ui('ui.readbackHint');
 for(const [id,on] of [['edcOverlap',!!target?.ovl],['edcUnclear',!!target&&HEARD.mark(target)==='unclear']]){const b=$(id);b.disabled=!target;b.classList.toggle('on',!!on);b.setAttribute?.('aria-pressed',String(on));
  const hint=ui(id==='edcOverlap'?'ui.overlapNow':'ui.unclearHint');b.title=target&&!c&&said?tr('markLine',{hint,line:brief(target)}):hint;}
 const box=$('edcomposer');box.dataset.channel=ch;box.dataset.start=String(start);box.dataset.end=end==null?'':String(end);
 $('edcomposeTime').textContent=(heardOn().length>1?'':ch+' · ')+fmtLT(start)+(end==null?'':' → '+fmtLT(end));
 const speaker=$('edcSpeaker');speaker.disabled=!target;speaker.textContent=c?.spk||ui('ui.speaker');speaker.classList.toggle('on',!!c?.spk);
 $('edcomposeTime').title=tr(c?'composeRange':'composeAnchor')+(end==null?fmtDate(start,OFS()):tr('timeRangeLong',{start:fmtDate(start,OFS()),end:fmtDate(end,OFS())}));
 $('edcomposeAdd').disabled=!compose.value.trim()||composeIME;}
function dropDraft(){const entry=composeEntry;if(!entry)return;composeEntry=null;nudgeAt=null;
 // The steps after its first letter are about this line only (its speaker, mark or overlap), so they go with it.
 const step=UNDO.findLastIndex(u=>u.added===entry.id),[u,...later]=step>=0?UNDO.splice(step):[],whole=later.find(x=>x.data);
 state[entry.ch]=(whole?whole.data:linesOn(entry.ch)).filter(c=>c.id!==entry.id);
 for(const [ch,previous] of whole?.related||[]){state[ch]=previous;stale(ch);}
 stale(entry.ch);if(u){giveBack(u);stretches[entry.ch]=u.stretch;}
 if(active===entry.id){active=null;composerSelected=false;}
 save();render();}
function finishCompose(refresh=true){const c=composeCue();if(!composeEntry)return;
 if(c&&!(c.text||'').trim()){dropDraft();compose.value='';composeBlurred=false;renderComposer();return;}
 nudgeAt=null;
 if(c){const {ch,at}=composeEntry,s=stretches[ch];c.end=composeEnd(c);finishSteps(c,ch,composeEntry.loose);composeEntry=null;
  // Now that its text is known, the lines typed for this stretch take their parts of it.
  if(s?.items.some(i=>i.id===c.id)){placeLines(ch);sortCues(ch);if(!refresh)for(const i of s.items){const row=renderedRows.get(i.id)?.row,t=lineOn(ch,i.id).start,b=row?.querySelector('.etime'),since=row?.querySelector('.elt');
   if(b)b.textContent='▶ '+fmtLT(t);if(since)since.textContent=fmtT(t);}}
  if(s)finishStretch(s,c,au.currentTime||0);
  lastComposed={ch,id:c.id,at,range:[c.start,c.end],after:lastComposed&&{ch:lastComposed.ch,id:lastComposed.id}};}composeEntry=null;compose.value='';composeBlurred=false;
 save();if(refresh)render();else{
  const text=c&&list.querySelector('.er[data-id="'+c.id+'"] .tx');if(text&&text.value!==c.text){invalidateRow(c.id);text.value=c.text;autosize(text);}
  updProg();drawStrip();drawWave();renderComposer();}}
// Gives a line its part of what was heard on its channel, beside the lines typed for the same stretch.
function joinStretch(ch,id,got,at,typing){
 if(got.again)stretches[ch]=got.again;else startStretch(ch,got,at);
 const s=stretches[ch];s.items=s.items.filter(i=>i.id!==id);s.items.push({id,over:false,ahead:!!got.ahead});placeLines(ch,typing);
}
// The line is finished: of the speech ahead, only what it took is done with.
function finishStretch(s,c,t){s.at=t;
 if(s.ahead){s.ahead=false;s.phrases=s.phrases.filter((p,k)=>!k||p[0]<c.end);}}
// Opens a line for what was heard up to that moment, on its channel.
function openLine(ch,text,at,more=/** @type {any} */({})){
 const dur=ctx.dur||Infinity,t=Math.max(0,Math.min(Math.max(0,dur-0.1),at.t)),got=listened(ch,more.repOf?{...at,same:true}:at); // a readback was said with the line it repeats, or since
 rememberEdit({ch,added:uid,times:nearTimes(ch,got?.again)});
 const c={id:uid++,start:t,end:Math.min(dur,t+2),spk:'',text,orig:'',origNo:null,st:0,ovl:false,...more};
 linesOn(ch).push(c);
 if(got)joinStretch(ch,c.id,got,at,c.id);else delete stretches[ch];
 sortCues(ch);composeEntry={ch,id:c.id,last:au.currentTime||0,free:!got,loose:!got,resumed:false,at};active=c.id;composerSelected=true;
 if(!ownPiece()&&!repeat)playUntil=null; // a line being played goes on, one part of the sound still ends
}
// Puts the line being typed on another channel heard now; with nothing typed yet, the next line.
function lineTo(ch){
 const e=composeEntry,c=composeCue();
 if(composeIME||!heardOn().includes(ch))return;
 const there=ch===(c?e.ch:lineChannel());picked=ch;if(there)return;
 if(!c){renderComposer();return;}
 const more={spk:c.spk,st:c.st,...(c.repOf?{repOf:c.repOf}:{})},text=c.text;
 dropDraft();openLine(ch,text,e.at,more);save();render();
}
// Moves a finished line. One just typed for the wrong channel is then as if it had been typed on the right one: it gets its
// part of what was said there, and the lines before it get back what it had taken of the sound here.
function moveLine(c,ch){
 const from=chOf(c.id);if(from===ch||!heardOn().includes(ch))return;
 const last=lastComposed?.id===c.id?lastComposed:null,got=last&&last.range[0]===c.start&&last.range[1]===c.end?listened(ch,last.at):null;
 rememberEdit({ch:from,data:snapshotCues(linesOn(from)),related:[[ch,snapshotCues(linesOn(ch))]],...(last&&{moved:{to:ch,stretch:keepStretch(ch),last:{...last}}})});
 state[from]=linesOn(from).filter(x=>x!==c);linesOn(ch).push(c);
 if(got){joinStretch(ch,c.id,got,last.at);finishStretch(stretches[ch],c,last.at.t);if(stretches[from]?.items.some(i=>i.id===c.id))placeLines(from);}
 if(last)Object.assign(last,{ch,range:[c.start,c.end]});
 stale(from);sortCues(ch);save();render();select(c.id,true);
}
function inputCompose(){let c=composeCue();
 // A space in the empty box plays or pauses, full-width ones from an input method included.
 if(!c&&!composeIME&&/^[ \u3000]$/.test(compose.value)){compose.value='';togglePlay();}
 if(!c){if(!compose.value.trim()){renderComposer();return;}
  openLine(lineChannel(),compose.value,moment(),readbackOf?{repOf:readbackOf}:{});
  if(!composeIME&&uid===2&&Object.values(state).every(arr=>arr.length<2))save();
  else queueTyping();
  render();
 }else if(!compose.value.trim()){dropDraft();
 }else{composeEntry.last=Math.max(composeEntry.last,c.start,au.currentTime||0);c.text=compose.value;hearMore();c.end=composeEnd(c);stale(composeEntry.ch);queueTyping();
  // Keep native pointer/IME targets alive when composition ends on blur.
  const text=renderedRows.get(c.id)?.row.querySelector('.tx');if(text&&text.value!==c.text){invalidateRow(c.id);text.value=c.text;autosize(text);}renderComposer();}}
compose.addEventListener('input',inputCompose);
compose.addEventListener('compositionstart',()=>{flushTyping();composeIME=true;composeBlurred=false;renderComposer();});
compose.addEventListener('compositionend',()=>{composeIME=false;inputCompose();if(composeBlurred)finishCompose(!cuePointer?.cueId);});
compose.addEventListener('blur',()=>{if(rowMenuFor?.typing)return;if(composeIME){composeBlurred=true;return;}finishCompose(!cuePointer?.cueId);});
compose.addEventListener('keydown',e=>{if(composeIME||e.isComposing||e.keyCode===229)return;
 if(e.key===' '&&!compose.value&&!e.altKey&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopPropagation();if(!e.repeat)togglePlay();return;}
 // Stopped after a stretch, Enter in the empty box goes on as Space does.
 if(e.key==='Enter'&&!e.shiftKey&&!e.altKey){e.preventDefault();e.stopPropagation();if(!compose.value&&steps.stopped){if(!e.repeat)togglePlay();}else finishCompose();}});
$('edcomposeAdd').onclick=()=>{if(!composeIME)finishCompose();compose.focus();};
// An order is often repeated before it is finished. The readback starts as a copy of the line being typed or just
// noted, still open for changes; overlap then puts the two side by side.
function composeReadback(){const c=composerTarget();if(composeIME||!(c?.text||'').trim())return;
 const ch=chOf(c.id),before=picked;finishCompose();picked=ch;compose.value=c.text;readbackOf=c.id;inputCompose();readbackOf=null;picked=before;
 compose.focus({preventScroll:true});compose.setSelectionRange?.(compose.value.length,compose.value.length);}
const meet=(a,b)=>a!==b&&a.start<b.end&&a.end>b.start;
// The line typed just before this one, about the same moment.
function beside(c){const w=composeEntry?.id===c.id?lastComposed:lastComposed?.id===c.id?lastComposed.after:null;
 if(!w)return null;
 const o=lineOn(w.ch,w.id);return o&&o!==c&&o.start<c.end+6&&o.end>c.start-6?{ch:w.ch,line:o}:null;}
const timed=(c,range)=>!!range&&c.start===range[0]&&c.end===range[1];
// What "Overlap" put beside a line in this session: the line before, which need not meet it in time, and for one typed after
// going back its own time, the one it took over and the stretch it was typed for.
const laid=new Map();
const linked=(a,b)=>{const x=laid.get(a.id);return !!x?.on&&x.near===b.id;};
const tied=(a,b)=>meet(a,b)||linked(a,b)||linked(b,a);
// The ends of two pieces of sound may touch; that is no common time yet.
const share=(a,b)=>a!==b&&Math.min(a.end,b.end)-Math.max(a.start,b.start)>0.3;
function toggleOverlap(c=composerTarget()){if(!c||composeIME)return;
 const were=new Set(listed().filter(x=>x.ovl).map(x=>x.id)),said=()=>sayMarked('editor.overlap',on,listed().filter(x=>!!x.ovl!==were.has(x.id)));
 const ch=chOf(c.id),arr=linesOn(ch),on=!c.ovl,s=stretches[ch];if(s)s.items=s.items.filter(i=>lineOn(ch,i.id));
 const k=s?s.items.findIndex(i=>i.id===c.id):-1,near=k>0&&s.items[k].over?null:beside(c),other=near&&near.ch!==ch?near:null;
 // Two channels: both lines are marked, and each keeps the time of what was said on its own.
 if(other){const there=linesOn(other.ch);rememberEdit({ch,data:snapshotCues(arr),related:[[other.ch,snapshotCues(there)]]});
  c.ovl=on;if(on||!there.some(x=>x.ovl&&meet(x,other.line)))other.line.ovl=on;
  save();render();said();return;}
 snap(ch);
 // The lines this one is marked together with. Another marked line at the same time leaves them their mark.
 const partners=()=>{const near=laid.get(c.id)?.near,both=arr.filter(o=>share(o,c)||o.id===near||linked(o,c));return both.length?both:arr.filter(o=>meet(o,c));};
 const lent=whole=>{for(const [id,end,cut] of k===0&&s.lent||[]){const x=lineOn(ch,id);if(x&&x.end===(whole?cut:end))x.end=whole?end:cut;}};
 const release=o=>{if(!arr.some(x=>x!==c&&x!==o&&x.ovl&&tied(x,o)))o.ovl=false;};
 if(k>0){const before=lineOn(ch,s.items[k-1].id);s.items[k].over=on;placeLines(ch);sortCues(ch);
  c.ovl=on||!!s.items[k+1]?.over;if(on)before.ovl=true;else release(before);
 }else if(on){
  lent(true);
  const before=near&&near.line,mine=laid.get(c.id),typed=composeEntry?.id===c.id||lastComposed?.id===c.id&&timed(c,lastComposed.range);
  const shared=arr.some(o=>share(o,c));c.ovl=true;
  if(!timed(c,mine?.now))laid.delete(c.id);else mine.on=true;
  // Gone back, the speech ahead was meant for it; what was said at once is behind, with the line before it.
  if(before&&before.start<c.start&&!shared&&!(k===0&&s.items.length>1)&&(timed(c,mine?.was)||typed&&s?.items[k]?.ahead)){
   laid.set(c.id,{on:true,near:before.id,was:[c.start,c.end],now:[before.start,before.end],stretch:k<0?null:keepStretch(ch)});
   [c.start,c.end]=[before.start,before.end];if(k===0)delete stretches[ch];sortCues(ch);
  }else if(before&&!shared)laid.set(c.id,{on:true,near:before.id});
  for(const o of partners())o.ovl=true;
 }else{
  const mine=laid.get(c.id),others=partners();c.ovl=false;if(mine)mine.on=false;
  if(timed(c,mine?.now)){[c.start,c.end]=mine.was;if(mine.stretch&&composeEntry?.id===c.id)stretches[ch]=mine.stretch;sortCues(ch);}
  for(const o of others)release(o);
  lent(false);
 }
 save();render();said();}
for(const [id,run] of /** @type {[string,()=>void][]} */([['edcReadback',composeReadback],['edcOverlap',()=>toggleOverlap()],['edcUnclear',()=>{const c=composerTarget();if(c)toggleUnclear(c);}]])){
 $(id).addEventListener('mousedown',e=>e.preventDefault());$(id).onclick=()=>{if(!composeIME){run();compose.focus({preventScroll:true});}};}
$('edcomposeCh').addEventListener('mousedown',e=>e.preventDefault());
$('edcSpeaker').addEventListener('mousedown',e=>e.preventDefault());
$('edcRepeat').addEventListener('mousedown',e=>e.preventDefault());
$('edcRepeat').onclick=()=>{if(composeIME)return;toggleRepeat();if(!inText(document.activeElement))compose.focus({preventScroll:true});};
$('edcSpeaker').onclick=()=>{const c=composerTarget();if(c&&!composeIME)openRowMenu('spk',c,$('edcSpeaker'),true);};
$('edcomposeCh').addEventListener('click',e=>{const b=e.target.closest('[data-ch]');if(b){lineTo(b.dataset.ch);compose.focus({preventScroll:true});}});
// What is heard is typed: playing puts the cursor in the typing box, unless a text field is in use.
const inText=n=>!!n&&(n.isContentEditable||n.tagName==='TEXTAREA'||n.tagName==='INPUT'&&!/^(range|checkbox|radio|button)$/.test(n.type||''));
function readyToType(){if(typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches)return;
 if(!inText(document.activeElement)&&!document.querySelector?.('dialog[open]'))compose.focus?.({preventScroll:true});}
au.addEventListener('play',()=>{if(composeEntry)composeEntry.resumed=true;readyToType();});
for(const id of ['ts','te'])$(id).addEventListener('change',e=>{const c=find(active);if(!c)return;const v=parseT(e.target.value);if(v==null||!Number.isFinite(v)||(id==='ts'?v>=c.end:v<=c.start)){flash(()=>tr('invalidRange'));updTool();return}
 snap();if(id==='ts')c.start=v;else c.end=v;touched(c);sortCues();save();render()});
// Enter in a line, or its Confirm button: the line is right. An imported one leads on to the next to confirm;
// otherwise, and with none left, back to typing.
function doneWith(c){
 const imported=HEARD.draft({...c,st:0});
 flushTyping();confirmCue(c);if(c.timing_review)return;
 if(!imported||$('nextReview').hidden){compose.focus({preventScroll:true});return;}
 nextReview.onclick();
}
// Navigate a sorted view without reordering the case or committing an IME draft.
// An explicit selection takes priority over the playhead, including simultaneous cues.
const nextReview=$('nextReview');
nextReview.onpointerdown=e=>{if(composeIME||writingIME)e.preventDefault();};
nextReview.onclick=e=>{
 if(composeIME||writingIME||e?.isComposing)return;
 finishCompose();flushTyping();
 const ordered=listed().filter(inReviewWindow).sort(byTime);
 const selected=ordered.findIndex(c=>c.id===active),time=au.currentTime||0;
 let first=null,target=null,index=0,count=0;
 for(let i=0;i<ordered.length;i++){
  const cue=ordered[i];if(!HEARD.open(cue))continue;
  count++;if(!first)first=cue;
  if(!target&&(selected>=0?i>selected:cue.end>time)){target=cue;index=count;}
 }
 if(!first){const key=ordered.length?'reviewComplete':'reviewEmpty';flash(()=>tr(key));return;}
 const wrapped=!target;
 if(wrapped){target=first;index=1;}
 freePlay();cuePointer=null;au.pause();
 const filter=$('edflt'),query=$('edq');
 const resetStatus=filter.value!=='all'&&filter.value!==HEARD.mark(target);
 const resetQuery=!matchesQuery(target,query.value.trim());
 if(resetStatus)filter.value='all';
 if(resetQuery)query.value='';
 const selector='.er[data-id="'+target.id+'"] .tx';
 if(resetStatus||resetQuery||!list.querySelector(selector))render();
 select(target.id,true);
 au.currentTime=Math.max(0,target.start);
 list.querySelector(selector)?.focus({preventScroll:true});
 flash(()=>tr('reviewPosition',{index,count})+(wrapped?tr('reviewWrapped'):'')+
  (resetStatus||resetQuery?tr('reviewFilterRelaxed'):''));
};
// ---- 時間軸（播放位置前後30秒） ----
const cv=$('edstrip'),cx=cv.getContext('2d');let stripHits=[];
// Held here, not looked up again: the waveforms may be moved to another window (second.js).
const waveDetails=$('waveDetails'),waveBox=$('edwaves'),segmentBox=$('vhfseg');
function hatch(g,x0,x1,H){
 if(x1<=x0)return;
 g.save();g.beginPath();g.rect(x0,0,x1-x0,H);g.clip();
 g.fillStyle='rgba(120,120,120,.12)';g.fillRect(x0,0,x1-x0,H);
 g.strokeStyle='rgba(120,120,120,.45)';g.lineWidth=2;
 // A long dropout can extend millions of pixels past the minute strip.
 // Keep the original spacing and fractional origin, including a margin
 // outside both edges for the full width of antialiased lines.
 const right=(g.canvas?.width??Infinity)+4;
 let first=x0-H;
 // While x stays negative and shrinks in magnitude, adding 12 is
 // exact. Skip whole steps in one addition, retaining the fractional
 // pixel and a spare step at the left edge.
 if(first< -H-28&&first>=-Number.MAX_SAFE_INTEGER)
  first+=12*(Math.floor((-H-4-first)/12)-1);
 for(let x=first;x<x1&&x<=right;x+=12){
  if(x+H< -4)continue;
  g.beginPath();g.moveTo(x,H);g.lineTo(x+H,0);g.stroke();
 }
 g.restore();
}
function unknownWave(g,ch,a,b,W,H){const known=KNOWN(ch),R=ENVD.rate;if(!known||b<=a)return;let start=-1,labeled=false;
 const k0=Math.max(0,Math.floor(a*R)),k1=Math.min(known.length,Math.ceil(b*R));
 for(let k=k0;k<=k1;k++){if(k<k1&&!known[k]){if(start<0)start=k;continue;}if(start<0)continue;
  const x0=Math.max(0,(start/R-a)/(b-a)*W),x1=Math.min(W,(k/R-a)/(b-a)*W);start=-1;
  if(x1>x0){g.fillStyle='rgba(145,158,153,.25)';g.fillRect(x0,0,x1-x0,H);
   if(!labeled&&x1-x0>150){g.font='20px sans-serif';g.fillStyle='#66756f';g.fillText(tr('notAnalyzed'),x0+6,H/2+7);labeled=true;}}
 }}
// The strip keeps the speakers' own colours, so only what lies behind and around them changes at night.
const tone=typeof VDRNight==='undefined'?c=>c:VDRNight.of;
function drawStrip(){const W=cv.clientWidth*2,H=cv.clientHeight*2;cv.width=W;cv.height=H;cx.clearRect(0,0,W,H);const t=au.currentTime||0,a=t-30,b=t+30,X=v=>(v-a)/(b-a)*W;
 cx.fillStyle=tone('#f1f4f3','surface');cx.fillRect(0,0,W,H);for(const [s,e] of nearby(GAPS(sel.value),a,b)){if(e<a||s>b)continue;hatch(cx,X(s),X(e),H)}cx.font='20px sans-serif';cx.fillStyle='#8a9a97';
 for(let s=Math.ceil(a/10)*10;s<=b;s+=10){cx.fillRect(X(s),0,1,H);cx.fillText(fmtLT(s).slice(3),X(s)+3,H-6)}
 let activityBands=0;for(const [s,e] of nearby(VHF[sel.value]||[],a,b)){if(e<=a||s>=b)continue;const x0=Math.max(0,X(s)),x1=Math.min(W,X(e));if(x1<=x0)continue;
  cx.fillStyle='rgba(39,122,123,.18)';cx.fillRect(x0,0,x1-x0,H);activityBands++;}
 cv.dataset.activityChannel=sel.value;cv.dataset.activityCount=String(activityBands);cv.dataset.activityStart=String(a);cv.dataset.activityEnd=String(b);
 const lanes=[];stripHits=[];const LH=(H-30)/3;
 for(const c of indexFor(listed()).between(a,b)){let L=0;while(lanes[L]!=null&&lanes[L]>c.start)L++;lanes[L]=c.end;if(L>2)L=2;
  const x0=X(c.start),x1=Math.max(X(c.end),x0+4),y=4+L*LH;cx.fillStyle=color(c.spk);cx.globalAlpha=HEARD.open(c)?0.6:0.95;cx.fillRect(x0,y,x1-x0,LH-6);cx.globalAlpha=1;
  if(c.id===active){cx.strokeStyle=tone('#000','ink');cx.lineWidth=3;cx.strokeRect(x0,y,x1-x0,LH-6)}
  if(x1-x0>60){cx.fillStyle='#fff';cx.fillText((c.spk||'?')+' '+(c.text||'').slice(0,12),x0+4,y+LH-14)}stripHits.push([x0/W,x1/W,y/H,(y+LH-6)/H,c.id])}
 unknownWave(cx,sel.value,a,b,W,H);cx.fillStyle='#d0021b';cx.fillRect(W/2-1,0,3,H)}
cv.addEventListener('click',e=>{const b=cv.getBoundingClientRect(),fx=(e.clientX-b.left)/b.width,fy=(e.clientY-b.top)/b.height;
 const h=stripHits.find(([x0,x1,y0,y1])=>fx>=x0&&fx<=x1&&fy>=y0&&fy<=y1);if(h){select(h[4],true);const c=find(h[4]);au.currentTime=Math.max(0,c.start-0.15)}else{au.currentTime=Math.max(0,(au.currentTime||0)-30+fx*60)}drawStrip()});
// ---- 各聲道同步波形：共用時間窗與游標，只播放所選的一軌 ----
const firstWave=$('edwave'),waveRows=$('edwaveRows'),waveScale=$('edwaveScale'),waveStatus=$('edwaveStatus'),waveRangeLabel=$('edwaveRange');
let wvRange=null,wvDrag=null,wvMoved=false,waveLastTime=null,waveRequestKey=null,waveRequestId=0,waveRequestBusy=false,waveRequestError='';
if(!['30','60','120','300'].includes(waveScale.value))waveScale.value='60';
// The length chosen; the menu shows "This line" instead while the waveform is framed on the selected one.
let waveSpan=+waveScale.value,waveOnLine=false;
waveRows.innerHTML='';
// 波形左欄：第一行聲道代號與輸入（不含位置），第二行各輸入的位置與取樣率；都只佔一行，太長就截斷，
// 完整名稱在滑鼠提示。每個聲道的列高固定，未放大時各聲道都看得到（#78）。
function setWaveLabel(label,ch){
 const pick=(f)=>typeof f==='function'?f(ch):(f||{})[ch],full=pick(ctx.channelLabels)||ch,name=pick(ctx.channelShort)||full,place=pick(ctx.channelDetails)||'';
 label.textContent='';const n=document.createElement('span');n.className='wave-name';n.textContent=name;label.appendChild(n);
 if(place){const s=document.createElement('span');s.className='wave-place';s.textContent=place;label.appendChild(s);}
 label.title=full+'\n'+(place?place+'\n':'')+tr('switchChannelHelp',{channel:ch});
}
const waveTracks=CH.map((ch,index)=>{
 const row=document.createElement('div');row.className='wave-track';row.dataset.channel=ch;
 const label=document.createElement('button');label.type='button';label.className='wave-label';label.dataset.channel=ch;
 setWaveLabel(label,ch);
 const canvas=index===0?firstWave:document.createElement('canvas');if(index)canvas.id='edwave_'+ch;
 canvas.className='wave-canvas';canvas.dataset.channel=ch;canvas.title=tr('waveHelp',{channel:ch});
 if(canvas.setAttribute)canvas.setAttribute('aria-label',tr('waveAria',{channel:ch}));
 row.appendChild(label);row.appendChild(canvas);waveRows.appendChild(row);
 return {ch,row,label,canvas,g:canvas.getContext('2d')};
});
function waveStatusText(){
 waveStatus.className=waveRequestError?'err':'';
 waveStatus.textContent=waveRequestError?tr('waveFailed',{message:errorText(waveRequestError)}):
  waveRequestBusy?ui('wave.loading'):ui(typeof ctx.requestWaveforms==='function'?'wave.ready':'wave.pending');
 waveStatus.title=tr('waveScope',{count:CH.length});
}
function requestVisibleWaveforms(a,b){
 const key=CH.join(',')+':'+a.toFixed(3)+':'+b.toFixed(3);
 if(key===waveRequestKey)return;waveRequestKey=key;
 if(typeof ctx.requestWaveforms!=='function'){waveStatusText();return;}
 const request=++waveRequestId;waveRequestBusy=true;waveRequestError='';waveStatusText();
 let operation;try{operation=ctx.requestWaveforms(CH.slice(),a,b);}catch(error){operation=Promise.reject(error);}
 Promise.resolve(operation).then(()=>{
  if(request!==waveRequestId)return;waveRequestBusy=false;waveRequestError='';waveStatusText();drawWave();
 },error=>{
  if(request!==waveRequestId)return;waveRequestBusy=false;
  if(error&&error.name==='AbortError'){waveStatusText();return;}
  waveRequestError=error;waveStatusText();
 });
}
function updateWaveWindow(){
 const t=au.currentTime||0,span=waveSpan,c=find(active),newPage=!wvPage;
 if(!wvPage){
  waveOnLine=!!c;
  if(c){const a=Math.max(0,c.start-2),end=Math.min(ctx.dur||Infinity,Math.max(c.end+2,a+5));wvPage=[a,end];}
  else wvPage=waveWindow(t,span,ctx.dur);
 }
 if(!newPage&&!wvDrag&&waveLastTime!==t&&(t<wvPage[0]||t>wvPage[1]-Math.min(0.2,(wvPage[1]-wvPage[0])/20))){
  // A selected sentence stays framed while replaying it; general playback and
  // manual seeks advance one shared page, never a separate page per channel.
  if(!(playUntil!=null&&c&&t>=c.start-0.2&&t<=c.end+0.2)){wvPage=waveWindow(t,span,ctx.dur);waveOnLine=false;}
 }
 if(wvPage[1]<=wvPage[0]){wvPage=waveWindow(t,span,ctx.dur);waveOnLine=false;}
 const shown=waveOnLine?'line':String(span);if(waveScale.value!==shown)waveScale.value=shown;$('edwaveLine').disabled=!c;
 wvRange=wvPage.slice();waveLastTime=t;waveRangeLabel.textContent=spanText(...wvRange);
 waveRows.dataset.start=String(wvRange[0]);waveRows.dataset.end=String(wvRange[1]);
}
// The envelope and known mask change in place, sometimes between notifications.
// Compare the actual visible bytes, including the length of a partial last bin.
function sameBins(bytes,saved,lo,hi){
 if(!bytes||!saved)return bytes===saved;
 if(Math.max(0,Math.min(hi,bytes.length)-lo)!==saved.length)return false;
 for(let k=0;k<saved.length;k++)if(bytes[lo+k]!==saved[k])return false;
 return true;
}
function drawWaveBase(track,a,b,W,H,isActive,c,X){
 const {ch,canvas,g,row}=track,env=ENV[ch],known=KNOWN(ch),R=ENVD.rate;
 const k0=Math.max(0,Math.floor(a*R)),k1=Math.max(k0,Math.ceil(b*R));
 const gaps=nearby(GAPS(ch),a,b).filter(([s,e])=>e>a&&s<b);
 // A folded wave panel still follows playback at the minimum 2×2
 // backing size. Reuse those frames too. Opening invalidates by size.
 const cacheable=g.canvas===canvas&&W*H<=2000000&&k1-k0<=72000;
 const key=cacheable&&[a,b,W,H,isActive,c?.start,c?.end,OFS(),VDRI18n.getLocale(),!known&&PENDING(ch)>0,...gaps].join('|');
 const old=track.base;
 if(cacheable&&old&&old.key===key&&canvas.width===W&&canvas.height===H&&
    sameBins(env,old.env,k0,k1)&&sameBins(known,old.known,k0,k1)&&!old.g.isContextLost?.()){
  // Fully opaque, same-size, integer-aligned copy. Cues and the cursor are
  // painted live below, so they can never be baked into the next frame.
  g.drawImage(old.g.canvas,0,0);
  return;
 }
 track.base=null;
 canvas.width=W;canvas.height=H;
 g.clearRect(0,0,W,H);g.fillStyle=isActive?'#edf7f5':'#f8faf9';g.fillRect(0,0,W,H);
 // Unknown first, then known gaps: a missing record must never be disguised as
 // a pending analysis or an apparently silent flat waveform.
 unknownWave(g,ch,a,b,W,H);
 row.dataset.gaps=String(gaps.length);
 for(const [s,e] of gaps){const x0=Math.max(0,X(s)),x1=Math.min(W,X(e));g.fillStyle='#eef0ef';g.fillRect(x0,0,x1-x0,H);hatch(g,x0,x1,H);
  if(x1-x0>55){g.fillStyle='#69716e';g.font='18px sans-serif';g.fillText(ui('wave.missing'),x0+4,H-8);}}
 g.font='18px ui-monospace,Consolas,monospace';
 const labelWidth=g.measureText('00:00:00')?.width||90;
 const minSeconds=(b-a)*(labelWidth+14)/W;
 const step=[1,2,5,10,15,20,30,60,120,300,600].find(s=>s>=minSeconds)||Math.ceil(minSeconds);
 let right=0;
 for(let s=Math.ceil((T0+a+LT+OFS())/step)*step-T0-LT-OFS();s<=b;s+=step){
  const x=X(s),left=Math.min(W-labelWidth-4,x+3);
  g.fillStyle='#dde5e1';g.fillRect(x,0,1,H);
  if(left<right+2)continue;
  g.fillStyle='#73827a';g.fillText(fmtLT(s),left,18);
  right=left+labelWidth+10;
 }
 if(c&&c.end>a&&c.start<b){g.fillStyle='rgba(39,122,123,.12)';g.fillRect(Math.max(0,X(c.start)),20,Math.min(W,X(c.end))-Math.max(0,X(c.start)),Math.max(0,H-20));}
 let unknown=0,analyzed=0;
 g.fillStyle=isActive?'#287e77':'#6b8e89';
 for(let k=k0;k<k1;k++){
  if(known?!known[k]:(!env||PENDING(ch)>0)){unknown++;continue;}analyzed++;
  if(!env||k>=env.length)continue;
  const value=env[k]/255,x=X(k/R),width=Math.max(1,W/((b-a)*R)-0.5),height=value*H*0.31;
  g.fillRect(x,H*0.60-height,width,Math.max(1,height*2));
 }
 row.dataset.unknown=String(unknown);row.dataset.analyzed=String(analyzed);
 if(cacheable&&!g.isContextLost?.()){
  const copy=old?.g.canvas||document.createElement('canvas');
  if(!old)copy.addEventListener('contextlost',()=>{track.base=null;});
  if(copy.width!==W)copy.width=W;if(copy.height!==H)copy.height=H;
  const target=copy.getContext('2d');
  if(target&&!target.isContextLost?.()){
   target.drawImage(canvas,0,0);
   track.base={key,g:target,env:env&&env.slice(k0,k1),known:known&&known.slice(k0,k1)};
  }
 }
}
function drawWaveTrack(track,a,b){
 const {ch,canvas,g,row,label}=track,W=Math.max(2,canvas.clientWidth*2),H=Math.max(2,canvas.clientHeight*2);
 const isActive=ch===sel.value,c=ch===chan()?find(active):null,X=t=>(t-a)/(b-a)*W;
 row.classList.toggle('is-active',isActive);row.dataset.active=String(isActive);
 if(label.setAttribute)label.setAttribute('aria-pressed',String(isActive));
 canvas.dataset.start=String(a);canvas.dataset.end=String(b);canvas.dataset.cursor=String(au.currentTime||0);
 drawWaveBase(track,a,b,W,H,isActive,c,X);
 for(const cue of indexFor(state[ch]||[]).between(a,b)){if(cue.end<=a||cue.start>=b)continue;g.fillStyle=color(cue.spk);g.globalAlpha=cue===c?0.9:0.45;
  g.fillRect(Math.max(0,X(cue.start)),H-6,Math.min(W,X(cue.end))-Math.max(0,X(cue.start)),5);g.globalAlpha=1;}
 if(c&&c.end>=a&&c.start<=b){g.fillStyle='#1c716c';g.font='18px ui-monospace,Consolas,monospace';
  let free=0;
  for(const [time,text] of [[c.start,tr('start')],[c.end,tr('end')]]){const x=X(time);if(x<0||x>W)continue;g.fillRect(x-1,20,3,H-20);
   // A short line: the start is written before its mark, or where there is no room for it the end after the start, so that
   // the two times do not lie over each other.
   const label=text+fmtDate(Math.round(time*10)/10,OFS()).slice(11,21),room=g.measureText(label).width,before=time===c.start&&X(c.end)-x<room+8&&x-4-room>=2;
   const left=before?x-4-room:Math.max(2,Math.min(W-room-2,Math.max(free,x+4)));free=left+room+6;g.fillStyle='#ffffffd9';g.fillRect(left-2,H-27,room+4,21);g.fillStyle='#1c716c';g.fillText(label,left,H-10);}}
 const cursor=au.currentTime||0;if(cursor>=a&&cursor<=b){g.fillStyle='#c1272d';g.fillRect(X(cursor)-1,0,3,H);}
}
// Tracks share the open panel's height, so a laptop shows every track and a large screen leaves no empty band.
let waveFitKey='';
function fitWaveHeight(){
 const wrap=waveBox,box=wrap?.closest?.('.tool-scroll'),n=waveTracks.length;
 if(!box?.getBoundingClientRect||!n||!box.clientHeight||!waveRows.getBoundingClientRect)return;
 // Measured from the top of the panel's content, so scrolling a long channel list does not change it.
 const top=waveRows.getBoundingClientRect().top-box.getBoundingClientRect().top+box.scrollTop;
 const free=box.clientHeight-top-8,key=Math.round(free)+':'+n;
 if(key===waveFitKey)return;waveFitKey=key;
 const h=Math.max(22,Math.min(64,Math.floor((free-8)/n)-6));
 wrap.style.setProperty('--wave-h',h+'px');wrap.classList.toggle('tight',h<34);
}
function drawWave(){
 fitWaveHeight();updateWaveWindow();for(const track of waveTracks)drawWaveTrack(track,wvRange[0],wvRange[1]);
 requestVisibleWaveforms(wvRange[0],wvRange[1]);waveStatusText();renderVhf();
}
function waveTime(track,e){const bounds=track.canvas.getBoundingClientRect();return waveTimeAt(wvRange,e.clientX,bounds.left,bounds.width,ctx.dur);}
function nearWaveBoundary(track,e){
 const c=find(active);if(track.ch!==chan()||!c||!wvRange)return null;
 const bb=track.canvas.getBoundingClientRect(),px=t=>bb.left+(t-wvRange[0])/(wvRange[1]-wvRange[0])*bb.width;
 if(Math.abs(e.clientX-px(c.start))<=8)return 's';if(Math.abs(e.clientX-px(c.end))<=8)return 'e';return null;
}
function switchWaveChannel(track,target=null){
 // The player's channel setter and seek are generation-guarded. Dispatch the
 // canonical change before seeking, so rapid clicks cannot restore an old time.
 if(wvRange)wvPage=wvRange.slice();if(target!=null||!repeat)freePlay();
 if(track.ch!==sel.value){sel.value=track.ch;sel.dispatchEvent(new Event('change'));}
 if(target!=null)au.currentTime=target;
 drawStrip();drawWave();
}
for(const track of waveTracks){
 track.label.onclick=()=>switchWaveChannel(track);
 track.canvas.addEventListener('mousedown',e=>{drawWave();const edge=nearWaveBoundary(track,e);if(!edge)return;
  e.preventDefault();snap();wvDrag={edge,ch:track.ch,track};wvMoved=false;});
 track.canvas.addEventListener('mousemove',e=>{if(!wvDrag)track.canvas.style.cursor=nearWaveBoundary(track,e)?'ew-resize':'crosshair';});
 track.canvas.addEventListener('click',e=>{if(!wvRange||wvMoved){wvMoved=false;return;}switchWaveChannel(track,waveTime(track,e));});
}
window.addEventListener('mousemove',e=>{
 if(!wvDrag)return;const c=find(active);if(!c||wvDrag.ch!==chan())return;
 const time=waveTime(wvDrag.track,e);if(time==null)return;wvMoved=true;
 stale(wvDrag.ch);
 if(wvDrag.edge==='s'){c.start=Math.min(time,c.end-0.1);pendingStarts.add(c.id);}else c.end=Math.max(time,c.start+0.1);
 updTool();drawWave();
});
window.addEventListener('mouseup',()=>{
 if(!wvDrag)return;const c=find(active);wvDrag=null;if(!wvMoved){UNDO.pop();return;}
 if(!c)return;touched(c);sortCues();save();updRow(c);takePlace(c);drawStrip();updTool();drawWave();flash(()=>tr('timingAdjusted'));
});
waveScale.onchange=()=>{waveOnLine=false;if(waveScale.value==='line')wvPage=null;else{waveSpan=+waveScale.value;wvPage=waveWindow(au.currentTime||0,waveSpan,ctx.dur);}drawWave();};
// A collapsed details element has zero-size canvases; redraw after reopening.
waveDetails.addEventListener('toggle',()=>{if(waveDetails.open)drawWave();});
// ---- 目前聲道的聲音活動段（相對指標，不是確定發話或講者判定） ----
let activityRenderKey='',overParts=false;
/** A part is being heard, or the player stopped at its end. */
const partHeard=()=>boundedCueId===PART&&playUntil!=null||lastPiece?.id===PART&&Math.abs((au.currentTime||0)-lastPiece.to)<0.6;
segmentBox.addEventListener('pointerenter',()=>{overParts=true;});
segmentBox.addEventListener('pointerleave',()=>{overParts=false;renderVhf();});
function renderVhf(){
 const box=segmentBox,ch=sel.value,pending=PENDING(ch),known=KNOWN(ch),R=ENVD.rate,
  [start,end]=wvRange||waveWindow(au.currentTime||0,waveSpan,ctx.dur),
  visible=activityWindow(nearby(VHF[ch],start,end),start,end,40),
  gaps=nearby(GAPS(ch),start,end).filter(([s,e])=>e>start&&s<end);
 let unknown=0,analyzed=0,next=0;const k0=Math.max(0,Math.floor(start*R)),k1=Math.ceil(end*R);
 for(let k=k0;k<k1;k++){
  if(ctx.orderedIntervals){
   while(next<gaps.length&&gaps[next][1]<=k/R)next++;
   if(next<gaps.length&&gaps[next][0]<(k+1)/R)continue;
  }else if(gaps.some(([s,e])=>e>k/R&&s<(k+1)/R))continue;
  const isUnknown=known?!known[k]:(pending>0||!ENV[ch]);if(isUnknown)unknown++;else analyzed++;
 }
 const key=VDRI18n.getLocale()+'|'+ch+'|'+start+'|'+end+'|'+OFS()+'|'+pending+'|'+unknown+'|'+analyzed+'|'+gaps.length+'|'+visible.total+'|'+visible.segments.map(s=>s.start+','+s.end).join(';');
 // While a part is heard with the mouse still on the list, the buttons stay: another click must play the same part again.
 if(key===activityRenderKey||overParts&&ch===box.dataset.channel&&partHeard())return;activityRenderKey=key;box.style.display='';
 box.dataset.channel=ch;box.dataset.start=String(start);box.dataset.end=String(end);box.dataset.total=String(visible.total);
 box.dataset.shown=String(visible.segments.length);box.dataset.pending=String(pending);box.dataset.unknown=String(unknown);box.dataset.analyzed=String(analyzed);box.dataset.gaps=String(gaps.length);
 const chips=visible.segments.map(s=>'<button class="chip ghost" data-channel="'+esc(ch)+'" data-t="'+s.visibleStart+'" data-start="'+s.start+'" data-end="'+s.end+'" title="'+esc(tr('activityChipHelp'))+'">'+esc(tr('activityPart',{time:fmtLT(s.visibleStart),length:tr('seconds',{seconds:Math.max(1,Math.round(s.visibleEnd-s.visibleStart))})}))+'</button>').join('');
 box.innerHTML='<span class="activity-scope" title="'+esc(tr('activityTitle',{channel:ch,start:fmtLT(start),end:fmtLT(end)}))+'">'+esc(tr('activityLabel',{channel:ch}))+'</span>'+
  (chips||'<span class="note" title="'+esc(tr(analyzed?'activityNoThresholdHelp':unknown?'activityUnknownHelp':'activityEmptyHelp'))+'">'+esc(tr(analyzed?'activityBelow':unknown?'activityWaiting':'activityEmpty'))+'</span>')+
  (visible.omitted?'<span class="note" title="'+esc(tr('activityOmittedHelp',{count:visible.omitted}))+'">'+esc(tr('activityOmitted',{count:visible.omitted}))+'</span>':'')+
  (unknown?'<span class="note" title="'+esc(tr('activityPendingHelp'))+'">'+esc(ui('wave.pending'))+'</span>':pending?'<span class="note" title="'+esc(tr('activityOtherPendingHelp'))+'">'+esc(tr('activityOtherPending'))+'</span>':'')+
  (gaps.length?'<span class="note warn" title="'+esc(tr('activityGapsHelp',{count:gaps.length}))+'">'+esc(tr('activityGaps',{count:gaps.length}))+'</span>':'');
}
segmentBox.addEventListener('click',async e=>{const b=e.target.closest('[data-t]');if(!b||(b.dataset.channel&&b.dataset.channel!==sel.value))return;
 const time=+b.dataset.t;if(!Number.isFinite(time))return;
 // Only this part: it stops at the end, and another click plays it again.
 try{const end=+b.dataset.end;
  if(end>time)startPiece(PART,Math.max(0,time-0.5),end+0.3);else{freePlay();au.currentTime=Math.max(0,time-0.5);}
  await au.play();stopAtCueEnd();}
 catch(error){flash(()=>tr('activityPlayFailed',{message:errorText(error)}));}});
// ---- 其他 ----
function flash(m){flashContent=typeof m==='function'?m:()=>m;flashUntil=Date.now()+6000;$('edsave').textContent=$('edsave').title=flashContent();setTimeout(status,6100)}
{const panel=$('viewOptions'),body=panel.querySelector?.('.options-body');
 if(body){panel.addEventListener('toggle',makeRoom);if(typeof ResizeObserver==='function')new ResizeObserver(makeRoom).observe(body);}}
$('edflt').onchange=render;$('edq').oninput=()=>render(false,true);$('edq').onblur=()=>{searching=false;};
// 「清除篩選」 shows every line again; focus goes back to the menu that holds the filters.
$('edClearFilter').onclick=()=>{$('edflt').value='all';$('edq').value='';render(true);$('viewOptions')?.querySelector?.('summary')?.focus();};
// A menu used with the mouse gives the focus back, so that Space plays instead of opening the menu again.
for(const id of ['ch','edrate','playMode']){const menu=$(id);let mouse=false;
 menu.addEventListener('pointerdown',()=>{mouse=true;});menu.addEventListener('keydown',()=>{mouse=false;});menu.addEventListener('blur',()=>{mouse=false;});
 menu.addEventListener('change',()=>{if(mouse){mouse=false;compose.focus({preventScroll:true});}});}
$('edrate').onchange=e=>{au.playbackRate=+e.target.value};
$('playMode').onchange=e=>steps.set(e.target.value);
au.addEventListener('loadedmetadata',()=>{au.playbackRate=+$('edrate').value});
sel.addEventListener('change',()=>{finishCompose();flushTyping();hearing();composerSelected=false;picked=null;
 // A click on the waveform of a channel that was heard already keeps its line, for splitting it there.
 if(active!=null&&chOf(active)!==sel.value)active=null;
 // The piece being repeated is heard on the new channel as well.
 if(!repeat||!ownPiece())freePlay();render()});
// Another channel is heard as well, or no longer: its lines join the list or leave it.
au.addEventListener('mixchange',()=>{
 const on=heardOn();if(on.join()===Object.keys(since).join())return;
 flushTyping();if(composeEntry&&!on.includes(composeEntry.ch))finishCompose();
 hearing();if(active!=null&&!find(active)){active=null;composerSelected=false;}
 if(!on.includes(picked))picked=null;
 render();
});
// Playing one line stops at its end, or starts it again. The browser reports the position only about four times a
// second, which is up to two seconds of sound at 8×, so the last stretch is timed.
let endTimer=0;
function stopAtCueEnd(){clearTimeout(endTimer);if(playUntil==null)return;
 const left=(playUntil-au.currentTime)/(au.playbackRate||1);
 if(left>0.005){if(left<0.5&&!au.paused)endTimer=setTimeout(stopAtCueEnd,left*1000);return;}
 const from=repeat?pieceFrom():null;
 // Going back is a step, which leaves the line being typed open.
 if(from!=null){if(!ownPiece())playUntil=Math.min(find(boundedCueId).end,lastTime());replayed=true;nudgeTo(from);return true;}
 au.pause();lastPiece={id:boundedCueId,from:partFrom,to:playUntil};freePlay();}
for(const event of ['play','ratechange'])au.addEventListener(event,stopAtCueEnd);
au.addEventListener('timeupdate',e=>{const t=au.currentTime;if(e?.reason!=='jump')playedTo=reach=t||0;
 const entry=composeEntry;
 // The virtual player emits timeupdate before seeked for an in-chunk seek.
 // Defer only normal playback progress so seeked can commit the pre-seek end.
 if(nudgeAt!=null&&!au.paused&&Math.abs(t-nudgeAt)>1)nudgeAt=null;
 if(entry&&!au.paused)Promise.resolve().then(()=>{if(composeEntry===entry){entry.last=Math.max(entry.last,t);renderComposer();}});
 // The time moved by a jump, not by playing: seeking or seeked decides about the piece being played.
 if(e?.reason!=='jump'&&stopAtCueEnd())return;
 const here=currentCues(t),id=here[0]?.id??null;if(id!==lastCur){lastCur=id;
  if(id&&!au.paused&&$('edfollow').checked&&!followPaused&&!editingLine()){const r=renderedRows.get(id)?.row;if(r)scrollCueRow(r,true,true)}}
 playbackRows(false,null,here);queueBackToPlay();
 drawStrip();drawWave();renderComposer()});
// Step buttons and Alt+arrows only nudge the playhead to listen again. They keep
// the line being typed open; any other seek still completes it first. A repeat
// is the media element finishing a seek already reported, possibly after the
// person has started typing, so it must not complete the new line.
const ownSeek=e=>!!e&&(e.reason==='buffer'||e.reason==='channel'||e.repeat); // the player's own, not a jump
// A jump away ends the piece and its repeating; a step back before it makes the piece begin there.
function leavePiece(e){const t=au.currentTime||0;if(ownSeek(e)||playUntil==null||!ownPiece()&&!repeat)return;
 const stepped=nudgeAt!=null&&Math.abs(t-nudgeAt)<0.25;if(t>=playUntil||!stepped&&t<(pieceFrom()??0)-0.3)freePlay();else if(stepped&&ownPiece())partFrom=Math.min(partFrom,t);}
let playedTo=0; // the last time reached by playing
function finishComposeOnSeek(e){if(ownSeek(e))return;
 const t=au.currentTime||0;wentTo(t);
 if(nudgeAt!=null&&Math.abs(t-nudgeAt)<0.25){
  if(composeEntry)composeEntry.resumed=true;
  // Stepping back within the same speech is hearing it again; further back is listening to something else.
  else for(const ch of heardOn())if(t<(stretches[ch]?stretches[ch].phrases[0][0]-3:since[ch]??0)){since[ch]=t;if(stretches[ch])delete elsewhere[ch];delete stretches[ch];}
  return;}
 nudgeAt=null;finishCompose();
 // A jump to where playback stands hears nothing anew.
 if(Math.abs(t-playedTo)>0.3)listenAnew();}
function nudgeTo(t){nudgeAt=t;au.currentTime=t;}
function nudge(seconds){nudgeTo(Math.max(0,Math.min(ctx.dur||Infinity,(au.currentTime||0)+seconds)));}
// The buttons above the typing box act on the line being typed or, with nothing typed, on the one just recorded
// on a channel heard now.
function composerTarget(){const c=composeCue();if(c)return c;
 return lastComposed&&heardOn().includes(lastComposed.ch)?find(lastComposed.id)||null:null;}
au.addEventListener('seeking',e=>{leavePiece(e);finishComposeOnSeek(e);});
au.addEventListener('seeked',e=>{leavePiece(e);finishComposeOnSeek(e);playbackRows();if(!(e&&(e.reason==='buffer'||e.repeat)))followTo(au.currentTime||0);drawStrip();drawWave();renderComposer()});window.addEventListener('resize',()=>{drawStrip();drawWave();});
document.addEventListener('keydown',e=>{
 cuePointer=null;if(e.key==='Tab')clicked=null;
 if(e.isComposing||e.keyCode===229||composeIME||writingIME)return;
 // Ctrl+S saves the case instead of the browser's "Save page".
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&(e.code==='KeyS'||e.key==='s'||e.key==='S')){e.preventDefault();if(!e.repeat)$('saveP')?.click();return}
 if(e.target&&typeof e.target.closest==='function'&&e.target.closest('#srtImportPanel, #projectImportPanel'))return;
 if(e.key==='Escape'){if(document.querySelector?.('dialog[open]')?.open===true)return;e.preventDefault();if(!rowMenu.hidden)closeRowMenu(true);else if(!closeOpenPanels())togglePlay();return}
 if(e.key===' '&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&spacePlays(e.target)){e.preventDefault();if(!e.repeat)togglePlay();return}
 // Ctrl+Z in a text field is the browser's own undo, except in the empty typing box.
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&(e.code==='KeyZ'||e.key==='z'||e.key==='Z')&&(e.target===compose?!compose.value:!inText(e.target))){e.preventDefault();undo();return}
 if(e.altKey&&!e.ctrlKey&&!e.metaKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();nudge(e.key==='ArrowLeft'?-3:3);return}
 if(e.altKey||e.ctrlKey||e.metaKey||e.target===compose)return;
 if(e.key==='Enter'&&!e.shiftKey&&e.target?.classList?.contains?.('tx')){e.preventDefault();const c=find(+e.target.closest('.er').dataset.id);if(c)doneWith(c);return}
 // Letters typed with no field in use are the transcript, not lost.
 if(e.key?.length===1&&e.key!==' '&&typeof e.target?.closest==='function'&&!e.target.closest('input,textarea,select,dialog,[contenteditable],[role=menu],.leaflet-container'))compose.focus({preventScroll:true});
});
function dlBlob(name,blob){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}
const dl=(name,text,type)=>dlBlob(name,new Blob(['﻿'+text],{type}));
// Who said what, and what is still open about it: the subtitles are read without the case.
function subtitle(c){const text=(c.text||'').replace(/^\s*\n|\n\s*(?=\n|$)/g,'');return (c.spk?ui('report.said',{speaker:c.spk,text}):text)+report.marks(c);}
function srtText(ch=sel.value){return ReviewState.clipCues(linesOn(ch),ctx.dur||Infinity).filter(c=>subtitle(c).trim()).map((c,i)=>(i+1)+'\n'+srtT(c.start)+' --> '+srtT(c.end)+'\n'+subtitle(c)+'\n').join('\n');}
// Named as the WAV of the same channel and window: a player and the import find one by the other.
// Named as the sound file of the same range (clipName in export_wav.js).
const srtName=(ch=sel.value)=>{const at=s=>fmtDate(s,OFS()).slice(0,23).replace(/\.000$/,'').replace(/[-: .]/g,'');return ctx.NAME+'_'+ch+'_'+at(0)+'-'+at(ctx.dur||0)+'.srt';};
// Snapshot only primitive cue fields and the QA decision at the click. A
// later wave decode, edit, language switch or clock correction must never
// leak into an export that is still formatting the instrument columns.
function prepareCsv(bundle=false){
 // Each call owns the array. Escape cells in place and put the common
 // closing/opening quotes in the separator.
 const line=values=>{
  for(let i=0;i<values.length;i++){
   let s=String(values[i]??'');
   if(/^\s*[=+@-]/.test(s))s="'"+s;
   values[i]=s.includes('"')?s.replace(/"/g,'""'):s;
  }
  return '"'+values.join('","')+'"';
 };
 const asTyped=v=>report.changes(v||'')?"'"+v:v;
 const o=OFS(),ship=ctx.shipState,dur=ctx.dur||Infinity;
 const headers=tr('csvHeaders').split('|');
 headers.splice(5,0,o?tr('correctedHeader',{offset:(o>0?'+':'')+o}):tr('uncorrectedHeader'));
 const locale=VDRI18n.getLocale(),places=report.numbered(state),head='\uFEFF'+line(ship?headers.concat(ship.headers()):headers),rows=[];
 for(const ch of Object.keys(state).sort()){
  const loaded=CH.includes(ch),pending=PENDING(ch),overlaps=report.gapTest(report.realGaps(GAPS(ch),dur));
  const gap=pending?tr('qaIndexGap')+tr('qaPending'):tr('qaGap');
  const clear=pending?tr('qaIndexClear')+tr('qaPending'):tr('qaClear');
  (state[ch]||[]).forEach((c,i)=>{
   const absent=c.end<=0||c.start>=dur||!loaded;
   const qa=absent?tr('qaNotLoaded'):(overlaps(c)?gap:clear)+(c.start<0||c.end>dur?tr('qaOutside'):'');
   rows.push({ch,index:i+1,start:c.start,end:c.end,spk:c.spk,text:c.text,status:report.flags(c,report.readbackOf(c,ch,places)).join(locale==='en'?', ':'、'),orig:c.orig,
    overlap:c.ovl?tr('yes'):'',qa:qa+(c.timing_review?tr(c.timing_review.reason==='srt_zero_duration'?'qaTimingSrt':'qaTiming'):'')});
  });
 }
 function render(from,to){
  const lines=[];
  for(let i=from;i<to;i++){
   const c=rows[i],row=[c.ch,c.index,fmtT2(c.start),fmtT2(c.end),fmtDate(c.start),o?fmtDate(c.start,o):'',
    asTyped(c.spk),asTyped(c.text),c.status,c.overlap,c.qa,asTyped(c.orig)];
   lines.push(line(ship?row.concat(ship.atOffset?ship.atOffset(c.start,o):ship.at(c.start)):row));
  }
  return lines.length?'\r\n'+lines.join('\r\n'):'';
 }
 // Preserve immediate delivery on small cases and for editor hosts that
 // cannot query readings at a captured clock offset.
 if(rows.length<512||(ship&&!ship.atOffset)){
  const text=head+render(0,rows.length);
  const file=bundle?text:new Blob([text],{type:'text/csv'});
  return ()=>file;
 }
 return async(check=VDRProject.yieldTask)=>{
  let due=performance.now()+7;
  const parts=[head];
  for(let i=0;i<rows.length;i+=128){
   const end=Math.min(rows.length,i+128);
   // Split only at a CRLF, never within a field or a surrogate pair.
   const text=VDRI18n.withMessageLocale(locale,()=>render(i,end));
   parts.push(bundle?text:new Blob([text]));
   if(end<rows.length&&performance.now()>=due){await check();due=performance.now()+7;}
  }
  // The bundle API exposes the CSV as text, including its BOM. A direct
  // download can retain the already encoded, independently sized pieces.
  return bundle?parts.join(''):new Blob(parts,{type:'text/csv'});
 };
}
const projectName=()=>ctx.NAME+tr('projectSuffix');
/** @type {typeof import('./report.js')} */
const report=typeof module!=='undefined'&&module.exports?require('./report.js'):root.VDRReport;
const reviewSheet=(data,channels=CH)=>report.summarize(data,{channels,selected:sel.value,name:ctx.NAME,
 duration:ctx.dur,unresolved:ctx.unresolvedNotes?.()||[]});
const dialog=$('handoffDialog');
function previewHandoff(){
 const sheet=reviewSheet(projectPayload());
 $('handoffPreview').innerHTML=report.overview(sheet,true);
}
$('reviewHandoff').onclick=()=>{
 if(composeIME||writingIME)return;
 au.pause();finishCompose();flushTyping();previewHandoff();dialog.showModal();dialog.scrollTop=0;
};
dialog.onkeydown=e=>{e.stopPropagation();};
dialog.onclose=()=>{$('handoffPreview').textContent='';};
$('closeHandoff').onclick=()=>dialog.close();
$('packNow').onclick=()=>{if(!$('exBundle').disabled){dialog.close();$('exBundle').click();}};
$('exReport').onclick=()=>{
 const sheet=reviewSheet(projectPayload());
 dl(ctx.NAME+'_'+sheet.text('sheet'),report.printable(sheet),'text/html;charset=utf-8');
};
async function copyLines(sheet){
 const table=report.table(sheet),count=table.count;
 if(!count){flash(()=>tr('copyNone'));return;}
 await VDRViewUtil.toClipboard(table,$('exCopy').ownerDocument);flash(()=>tr('copied',{count}));
}
const copying=job=>async()=>{finishCompose();flushTyping();try{await copyLines(job());}catch(e){flash(()=>tr('copyFailed',{message:errorText(e)}));}};
$('exCopy').onclick=copying(()=>reviewSheet(projectPayload()));
// "Export clip": the lines of the channels ticked there that are spoken in its range, whole.
$('exportCopy').onclick=copying(()=>{
 const sheet=reviewSheet(projectPayload(),ctx.exportRange.channels()),[from,to]=ctx.exportRange.seconds();
 sheet.rows=sheet.rows.filter(({c})=>c.end>from&&c.start<to);
 return sheet;
});
$('exSrt').onclick=()=>{finishCompose();flushTyping();dl(srtName(),srtText(),'text/plain');};
$('exCsv').onclick=()=>{
 finishCompose();flushTyping();
 const name=ctx.NAME+tr('csvSuffix'),build=prepareCsv(),file=/** @type {any} */(build());
 if(file instanceof Blob)dlBlob(name,file);
 else return file.then(blob=>dlBlob(name,blob));
};
// looking: a case file somebody else saved into is being read; nothing is saved until that is settled.
let looking=false;
$('saveP').onclick=()=>{if(looking){flash(()=>tr('saveBusy'));return;}return saveCase();};
async function saveCase(){finishCompose();save();
 try{const data=handOver(),result=await files.save(projectName(),data);
  if(result.interrupted)flash(()=>tr('saveInterrupted',{recover:tr('recover')}));
  else if(result.superseded)flash(()=>tr('saveSuperseded'));
  else if(result.changed){looking=true;try{await fileChanged(result);}finally{looking=false;}}
  else if(result.refused)flash(()=>tr('fileRefused',{name:result.handle.name||projectName()}));
  else if(result.saved){const name=result.handle.name||projectName();fileMessage=()=>tr('savedFile',{name});flash(()=>files.dirty()?tr('savedEarlier'):tr('savedSameFile',{message:fileMessage()}));}
  else if(result.cancelled)flash(()=>tr('saveCancelled'));
  else if(result.downloaded)flash(()=>tr('saveDownload'));
  else if(result.busy)flash(()=>tr('saveBusy'));
  if(result.mark&&(result.saved||result.downloaded)&&!result.superseded){opened=result.mark;filed=VDRProject.contents(data);wentBack=unsure=false;keepLeft();cacheWritten=false;save();recallLater();}
 }catch(e){if(e?.name==='NotFoundError'&&files.handle())lostFile();else flash(()=>tr('saveFailed',{message:errorText(e)}));}
 status();}
// Moved away or deleted: the next save asks for a file.
function lostFile(){const name=files.handle().name||projectName();files.drop(name);flash(()=>tr('fileLost',{name}));}
$('exBundle').onclick=async()=>{finishCompose();save();const button=$('exBundle');button.disabled=true;flash(()=>tr('bundleBusy'));
 try{const d=VDRProject.serializeProject(handOver()),ch=sel.value,csv=prepareCsv(true),said=CH.map(x=>[x,srtText(x)]).filter(([,text])=>text);
  // Use the serialized project as a frozen snapshot. Later edits, locale
  // changes and clock corrections must not leak into a long-running export.
  const sheet=reviewSheet(JSON.parse(d));
  const readme=tr('bundleTitle')+'\r\n\r\n'+report.facts(sheet)+'\r\n'+tr('bundleNotes')+'\r\n'+sheet.text('handoff')+'\r\n';
  const name=ctx.NAME+'_'+ch+tr('bundleSuffix'),table=/** @type {any} */({name:tr('bundleCsv')}),filesToSend=[
   {name:projectName(),data:d},
   table,
   // The subtitles of every channel with lines, whichever one is chosen; without any line, the empty file of the chosen one.
   ...(said.length?said:[[ch,'']]).map(([x,text])=>({name:srtName(x),data:'\uFEFF'+text})),
   {name:tr('bundleReadme'),data:'\uFEFF'+readme}];
  const events=ctx.investigationEventsCsv(true);
  await ctx.bundleEntries(ch,async(entries,check,receipt)=>{
   table.data=await csv(check);
   filesToSend.push({name:sheet.text('sheet'),data:report.printable(sheet,receipt)},
    {name:sheet.text('events'),data:'\uFEFF'+(typeof events==='function'?await events(check):events)});
   const checked=await VDRProject.withChecksums([...filesToSend,...entries],check);
   const blob=await VDRProject.zipEntries(checked);
   await check();(ctx.downloadArchive || dlBlob)(name,blob);
  });flash(()=>tr('bundleDone',{wav:ch,srt:said.map(([x])=>x).join(tr('listSep'))||'—'}));
 }catch(e){flash(()=>e.uiKey==='exportCancelled'?errorText(e):tr('bundleFailed',{message:errorText(e)}));}finally{button.disabled=false;}};
// Validate every field and the source binding before touching the current case.
function prepareImport(d,allowLegacy=false){const valid=VDRProject.validateImport(d,ctx.recordingId,{allowLegacy});
 const shift=Date.parse(valid.t0_utc)/1000-T0;
 return {...valid,replaced:Array.isArray(valid.replaced)?valid.replaced:[],state:alignValidated(valid.state,shift),spks:valid.spks||DEFAULT_SPK.slice(),spkColor:valid.spkColor||{},
  t0_utc:new Date(T0*1000).toISOString()};}
const recover=document.createElement('button');staticText(recover,'recover');recover.hidden=true;recover.type='button';
$('edsave').insertAdjacentElement('afterend',recover);
// mark: what tells the contents of the file it comes from; adding: lines were merged into what is on screen, so the case file stays;
// whole: after the merge it is what that file holds, so that file is the case file; seen: the contents of the case file, when that was merged.
function replaceProject(d,handle=null,keepPrevious=true,source=d,{mark='',adding=false,whole=false,seen=null}={}){
 finishCompose();flushTyping();composerSelected=false;
 const before=project(),kept={replaced,leftAs,filed,opened,suggestions:SUG,file:files.keep()};applying=true;
 try{state=d.state;spks=d.spks;uid=d.uid;spkColor=d.spkColor;migrationInfo=d.migration||null;importHistory=d.import_history||[];ctx.extra.set(d.extra||ctx.defaultExtra,{tz_hours:source.tz_hours,t0_utc:source.t0_utc});}
 catch(e){state=before.state;spks=before.spks;uid=before.uid;spkColor=before.spkColor;migrationInfo=before.migration||null;importHistory=before.import_history||[];
  try{ctx.extra.set(before.extra);}catch(_){}throw e;
 }finally{applying=false;}
 if(keepPrevious){previousProject={...kept,project:before};recover.hidden=false;}
 for(const ch of CH)if(!state[ch])state[ch]=[];
 active=null;UNDO.length=0;stretches={};lastComposed=picked=null;laid.clear();
 if(!adding)setSuggestions({});
 const payload=projectPayload();
 if(adding&&!whole){files.merged(mark);if(seen)filed=seen;}else{files.replace(handle,mark);opened=mark;filed=VDRProject.contents(payload);}
 wentBack=unsure=false;replaced=d.replaced||[];leftAs=VDRProject.contents(payload);keepLeft();
 fileMessage=()=>tr('loadedFile');
 recovery.clear();renderSpk();render();lastState=reviewSnapshot();lastContent=content();cacheWritten=false;save();recallLater();
}
function setSuggestions(value){SUG=value;try{if(value.suggestions&&!cacheOff)localStorage.setItem(SKEY,JSON.stringify(value));else localStorage.removeItem(SKEY);}catch(_){}}
recover.onclick=()=>{if(!previousProject)return;
 if(!confirm(tr('recoverConfirm')))return;
 try{const back=previousProject;replaceProject(prepareImport(back.project),null,true);
  // The case file and what was known of it are those of that time: what was saved into it since is shown before it is written over.
  ({replaced,leftAs,filed,opened}=back);wentBack=true;setSuggestions(back.suggestions);files.restore(back.file);keepLeft();cacheWritten=false;save();render();
  status();flash(()=>tr('recovered'));}catch(e){alert(tr('recoverFailed',{message:errorText(e)}));}};
// Import is a preview, never a replacement merely because a file was selected.
const projectPanel=document.createElement('section');projectPanel.id='projectImportPanel';projectPanel.hidden=true;
projectPanel.className='panel-sheet';Object.assign(projectPanel.style,{margin:'8px 12px',maxHeight:'45%',overflow:'auto',flexShrink:'0'});
$('edpanel').querySelector('.edhead').insertAdjacentElement('afterend',projectPanel);
const projectNode=(tag,id,key,parent=projectPanel)=>{const n=document.createElement(tag);if(id)n.id=id;if(key)staticText(n,key);parent.appendChild(n);return n;};
const projectTitle=projectNode('h3','','importTitle');projectTitle.style.margin='0 0 6px';
const projectFilename=projectNode('div','projectImportFilename','');projectFilename.style.overflowWrap='anywhere';
const projectLegacy=projectNode('div','projectLegacy','');projectLegacy.hidden=true;
projectNode('div','','legacyHelp',projectLegacy);
const projectDateLabel=projectNode('label','','',projectLegacy);textSpan(projectDateLabel,'legacyDate');
const projectDate=projectNode('input','projectLegacyDate','',projectDateLabel);projectDate.type='date';
const projectLegacyTime=projectNode('div','projectLegacyTime','',projectLegacy);
const projectCheckLabel=projectNode('label','','',projectLegacy),projectCheck=projectNode('input','projectLegacyConfirm','',projectCheckLabel);projectCheck.type='checkbox';
textSpan(projectCheckLabel,'legacyConfirmed');
const projectZeroLabel=projectNode('label','projectLegacyZeroLabel','',projectLegacy);projectZeroLabel.hidden=true;projectZeroLabel.style.display='block';
const projectZero=projectNode('input','projectLegacyZero','',projectZeroLabel);projectZero.type='checkbox';
const projectZeroText=projectNode('span','','',projectZeroLabel);projectZeroLabel.title=tr('legacyZeroHelp');
const projectPrepare=projectNode('button','projectLegacyPrepare','prepare',projectLegacy);projectPrepare.type='button';
const projectSummary=projectNode('div','projectImportSummary','');projectSummary.setAttribute('role','status');
const projectScope=projectNode('div','projectImportScope','mergeScope');projectScope.className='note';
const projectConflicts=projectNode('details','projectImportConflicts','');projectConflicts.hidden=true;
projectNode('summary','','conflictsTitle',projectConflicts);
const projectConflictList=projectNode('div','projectImportConflictList','',projectConflicts);Object.assign(projectConflictList.style,{maxHeight:'200px',overflow:'auto',whiteSpace:'pre-wrap'});
const projectActions=projectNode('div','','');projectActions.className='bar';
const projectMerge=projectNode('button','projectImportMerge','mergeKeep',projectActions);projectMerge.type='button';projectMerge.className='pbtn';
const projectKeep=projectNode('button','projectImportKeep','keepScreen',projectActions);projectKeep.type='button';projectKeep.hidden=true;
const projectCancel=projectNode('button','projectImportCancel','',projectActions);ownText(projectCancel,()=>ui('common.cancel'));projectCancel.type='button';
const projectOther=projectNode('details','',''),projectOtherSummary=projectNode('summary','','otherMethods',projectOther);
projectOtherSummary.className='note';
const projectReplace=projectNode('button','projectImportReplace','replace',projectOther);projectReplace.type='button';
let pendingProject=null,projectImportGeneration=0;
// A blank session has nothing to protect, so opening a saved case brings back all of it: merging adds
// entries only and leaves event notes, the time offset and other settings at their current values.
function blankSession(){return Object.values(state).every(arr=>!arr.length)&&JSON.stringify(ctx.extra.get())===JSON.stringify(ctx.defaultExtra);}
function projectButtons(blank,{mine,saving}){
 const [first,...others]=blank?[projectReplace,projectMerge]:mine?[projectKeep,projectReplace,projectMerge]:[projectMerge,projectReplace];
 projectActions.prepend(first);first.className='pbtn';for(const button of others){projectOther.appendChild(button);button.className='';}
 projectKeep.hidden=first!==projectKeep;projectScope.hidden=first===projectKeep;
 staticText(projectReplace,blank?'openWhole':'replace');staticText(projectMerge,saving?'mergeSave':'mergeKeep');
 staticText(projectTitle,saving?'fileChanged':'importTitle');
}
function closeProjectImport(){projectImportGeneration++;pendingProject=null;projectPanel.hidden=true;}
projectCancel.onclick=()=>{
 const pending=pendingProject;closeProjectImport();
 // Looked at and left alone: saving once more is then meant to write over it.
 if(pending?.saving){looked(pending);flash(()=>tr('notSaved'));}
};
// Somebody else has saved into the case file since it was last opened or saved here: shown before anything is written over.
let unread='';
async function fileChanged({handle,text,mark}){
 let raw;try{raw=JSON.parse(text.replace(/^\uFEFF/,''));}catch(_){}
 // Half a file, as a sync program may leave it for a moment: the next save looks again before it gives up on it.
 if(raw===undefined&&unread!==mark){unread=mark;flash(()=>tr('fileUnread'));return;}
 unread='';
 const taken=raw!==undefined&&await importFile({name:handle.name,size:text.length,text:async()=>text},handle,null,true);
 if(pendingProject?.saving)flash(()=>tr('fileChanged'));
 else if((raw===undefined||taken===false)&&files.handle()===handle){files.drop(handle.name);flash(()=>tr('fileNotCase'));}
}
const plain=settingsOf({t0_utc:new Date(T0*1000).toISOString(),extra:ctx.defaultExtra});
// own: the case file of this page, as somebody else has left it; same: the case file from here on.
const mergeWith=(data,own,same=own)=>VDRProject.mergeProjects(asSaved(),data,{plain,same,...(own?{since:filed.length?filed:plain}:{})});
const anyNews=s=>!!(s.added||s.updated||s.removed||s.marked||s.notes||s.settings||s.kept);
/** What the case file holds now is known, and what the merge with it found out. */
function looked({mark,data},merged){
 files.saw(mark);filed=VDRProject.contents(data);
 if(merged){
  const p=merged.project,lists=[p.import_history||[],p.extra?.transcription_exports||[]];
  replaced=p.replaced||[];leftAs=VDRProject.contents(projectPayload());
  // Files merged and sound exported there.
  if(JSON.stringify(lists)!==JSON.stringify([importHistory,ctx.extra.get().transcription_exports||[]])){
   save();importHistory=lists[0];ctx.exports?.(lists[1]);lastContent=content();cacheWritten=false;}
 }
 keepLeft();
}
const sameEntry=async(a,b)=>a===b||!!a&&!!b&&typeof a.isSameEntry==='function'&&a.isSameEntry(b).catch(()=>false);
/** What is on screen goes on, and is saved into the file that was opened last. */
function carryOn({handle,mark,data},merged,whole=false){
 files.replace(handle||files.handle(),mark);
 if(!whole)files.changed();
 looked({mark,data},merged);opened=mark;wentBack=false;cacheWritten=false;save();recallLater();
 fileMessage=()=>tr('loadedFile');closeProjectImport();status();flash(()=>tr('sameFile'));
}
// Nothing to decide: the file holds what is on screen, or what was on screen before, or only later work of somebody else.
async function takenUp({raw,data,handle,mark,saving,own},current){
 if((raw.version!==4&&raw.version!==5)||blankSession())return false;
 // A second file beside the case file: some of it may be wanted, and saving goes on where it did.
 if(!own&&files.handle()||!current())return false;
 finishCompose();let merged;try{merged=mergeWith(data,own,true);}catch(_){return false;}
 const news=anyNews(merged.stats);
 if(news&&!merged.ahead&&!wentBack){
  VDRProject.serializeProject(merged.project);
  replaceProject(merged.project,handle,true,merged.project,{mark,adding:true,whole:true});if(merged.more)files.changed();
  closeProjectImport();status();flash(()=>tr(saving?'fileReloaded':'progressLoaded')+(merged.stats.settings?tr('importSettings'):''));return true;
 }
 // Lines are gone from the file, and it does not say that somebody took them out: shown, not put back without a word.
 if(!news&&saving&&merged.dropped)files.changed();
 if(news||(saving?merged.dropped:merged.ahead&&mark!==opened))return false;
 if(!saving){carryOn({handle,mark,data},merged,!merged.ahead&&!merged.more);return true;}
 looked({mark,data},merged);
 closeProjectImport();await saveCase();return true;
}
projectKeep.onclick=()=>{
 const pending=pendingProject;if(!pending?.data)return;finishCompose();
 if(pending.current!==content()||pending.mark!==opened){previewAgain();return;}
 try{carryOn(pending,mergeWith(pending.data,pending.own));}catch(e){ownText(projectSummary,()=>tr('mergeFailed',{message:errorText(e)}));}
};
function previewAgain(){showProjectPreview();const summary=localizedText.get(projectSummary);ownText(projectSummary,()=>summary()+tr('previewChanged'));}
function showProjectPreview(){
 const pending=pendingProject;if(!pending||!pending.data)return;
 pending.repaired=(pending.repaired||0)+VDRProject.checkRepetitions(pending.data.state,true);
 pending.mine=!!pending.mark&&pending.mark===opened;
 const warning=()=>pending.repaired?tr('repairedReadbacks',{count:pending.repaired}):'';
 pending.current=content();projectButtons(blankSession()&&!pending.saving,pending);projectReplace.disabled=false;
 let merged;
 try{merged=mergeWith(pending.data,pending.own);}
 catch(e){
  // Merge limits (for example conflict count) do not invalidate a separately validated master.
  projectMerge.disabled=true;projectConflicts.hidden=true;
  ownText(projectSummary,()=>tr('mergeFailed',{message:errorText(e)})+warning());
  return;
 }
 // Only on screen: typed here, or taken out by the person who sends the file with a version that does not say so.
 const s=merged.stats,own=pending.mine&&!blankSession(),part=(key,count)=>count>0?tr(key,{count}):'';
 if(own)ownText(projectSummary,()=>tr('ownFile')+warning());
 else ownText(projectSummary,()=>tr('importStats',{added:s.added,duplicates:s.duplicates,updated:part('importUpdated',s.updated)+part('importRemoved',s.removed),
  marked:part('importMarked',s.marked),conflicts:part('importConflicts',s.conflicts),only:part('importOnly',merged.only)})
  +part('importNotes',s.notes)+(s.settings?tr('importSettings'):'')+part('importDiffers',s.kept)+warning());
 projectMerge.disabled=false;projectReplace.disabled=false;projectConflicts.hidden=own||!s.conflicts&&!merged.changes.length&&!merged.settings.length&&!merged.clashes.length;projectConflicts.open=false;for(const node of projectConflictList.children)localizedText.delete(node);projectConflictList.replaceChildren();
 const row=get=>{const node=document.createElement('div');node.style.margin='6px 0';ownText(node,get);projectConflictList.appendChild(node);};
 for(const {name,current,incoming,kept} of merged.settings)
  row(()=>tr(kept?'keptRow':'changeRow',{channel:settingName(name),time:'',current:settingText(name,current),incoming:settingText(name,incoming)}));
 const span=(/** @type {any[]} */[start,end])=>tr('timeRangeLong',{start:fmtDate(start,OFS()).slice(11,23),end:fmtDate(end,OFS()).slice(11,23)});
 for(const {channel,text,current,incoming} of merged.clashes.slice(0,100))
  row(()=>tr('keptRow',{channel,time:text,current:span(current),incoming:span(incoming)}));
 for(const {channel,start,current,incoming} of merged.changes.slice(0,100))
  row(()=>tr('changeRow',{channel,time:fmtDate(start,OFS()),current,incoming:incoming??tr('takenOut')}));
 for(const conflict of merged.conflicts.slice(0,100)){
  const arr=merged.project.state[conflict.channel]||[],current=arr.find(c=>c.id===conflict.currentId),incoming=arr.find(c=>c.id===conflict.incomingId);
  row(()=>tr('conflictRow',{channel:conflict.channel,time:fmtDate(conflict.start,OFS()),current:current?.text||'',incoming:incoming?.text||''}));
 }
 const more=[merged.conflicts,merged.changes,merged.clashes].reduce((n,list)=>n+Math.max(0,list.length-100),0);
 if(more)ownText(projectNode('div','','',projectConflictList),()=>tr('moreConflicts',{count:more}));
}
/** A setting as the page shows it. */
const settingName=name=>name==='time'?tr('timeCorrection'):name==='ship'?tr('otherSize'):
 ui('ui.'+{other:'otherVessel',ais:'aisSource',fixed:'otherMoored',clock:'radar.clock',own:'ownDimensions'}[name]);
function settingText(name,x){
 if(name==='time')return x.time_offset_s?(x.time_offset_s>0?'+':'')+x.time_offset_s+' s '+(x.time_offset_basis||''):ui('ui.uncalibrated');
 if(name==='own'||name==='ship')return Object.values(x).flat().map(size=>size??'–').join(' / ');
 const value=Object.values(x)[0],key={ais:{'vdr-first':'aisVdrFirst',vdr:'aisVdrOnly',gatehouse:'aisGatehouseOnly'},clock:{time:'radar.byImage',recv:'radar.byReceipt'}}[name]?.[value];
 return key?ui('ui.'+key):value===true?tr('yes'):value||'–';
}
function legacyTimePreview(){
 if(!pendingProject||pendingProject.raw.version!==2)return;
 const seconds=pendingProject.raw.t0_utc_s,day=projectDate.value,base=Date.parse(day+'T00:00:00Z');
 ownText(projectLegacyTime,()=>Number.isFinite(base)&&Number.isFinite(seconds)?tr('legacyStart',{time:new Date((base/1000+seconds+LT)*1000).toISOString().replace('T',' ').slice(0,23)+' UTC'+(LT>=0?'+':'')+(LT/3600)}):tr('chooseDate'));
}
projectDate.onchange=()=>{if(pendingProject){pendingProject.data=null;pendingProject.preview=null;}projectMerge.disabled=true;projectReplace.disabled=true;projectCheck.checked=false;staticText(projectSummary,'recheckDate');projectConflicts.hidden=true;legacyTimePreview();};
projectCheck.onchange=()=>{if(!projectCheck.checked&&pendingProject){pendingProject.data=null;pendingProject.preview=null;projectMerge.disabled=true;projectReplace.disabled=true;staticText(projectSummary,'confirmSourceDate');projectConflicts.hidden=true;}};
projectZero.onchange=()=>{if(pendingProject){pendingProject.data=null;pendingProject.preview=null;projectMerge.disabled=true;projectReplace.disabled=true;staticText(projectSummary,'recheckPreview');projectConflicts.hidden=true;}};
projectPrepare.onclick=()=>{
 if(!pendingProject||!projectCheck.checked){staticText(projectSummary,'checkFirst');return;}
 try{pendingProject.repaired=0;pendingProject.data=VDRProject.migrateLegacyV2(pendingProject.raw,ctx.recordingId,projectDate.value,{allowZeroDuration:projectZero.checked});showProjectPreview();}
 catch(e){pendingProject.data=null;projectMerge.disabled=true;projectReplace.disabled=true;ownText(projectSummary,()=>errorText(e));}
};
projectMerge.onclick=()=>{
 if(!pendingProject?.data)return;
 try{finishCompose();if(pendingProject.current!==content()){previewAgain();return;}
  const {data,handle,mark,saving,own,kept}=pendingProject,merged=mergeWith(data,own),{added,updated=0,removed=0,marked,conflicts}=merged.stats,count=added+updated+removed,news=anyNews(merged.stats);
  if(own&&files.lost()){files.found(handle);opened=mark;}
  if(news){VDRProject.serializeProject(merged.project);replaceProject(merged.project,null,true,merged.project,{mark,adding:true,seen:own?VDRProject.contents(data):null});status();}
  else if(own)looked(pendingProject,merged);else files.saw(mark);
  if(kept)forgetRefused();
  closeProjectImport();flash(()=>count?tr('mergeDone',{count,overlaps:conflicts?tr('mergeBoth'):''}):marked?tr('mergeMarked',{count:marked}):tr(news?'mergeNotes':'mergeNoNew'));
  if(saving)$('saveP').onclick();
 }catch(e){ownText(projectSummary,()=>tr('mergeFailed',{message:errorText(e)}));}
};
projectReplace.onclick=()=>{
 if(!pendingProject?.data)return;
 if(!blankSession()&&!confirm(tr('replaceConfirm',{unsaved:files.dirty()?tr('replaceUnsaved'):''})))return;
 // A converted v2/v3 file must not become the save target; saving asks for a new master file.
 try{
  const pending=pendingProject,saveAs=(pending.raw.version!==4&&pending.raw.version!==5)||pending.repaired>0;
  replaceProject(prepareImport(pending.data),saveAs?null:pending.handle,true,pending.data,{mark:saveAs?'':pending.mark});
  if(saveAs||pending.kept)files.changed();
  if(pending.kept)forgetRefused();
  closeProjectImport();status();
  flash(()=>tr('progressLoaded')+(pending.repaired?tr('repairedReadbacks',{count:pending.repaired}):''));
 }
 catch(e){ownText(projectSummary,()=>tr('loadFailed',{message:errorText(e)}));}
};
async function importFile(f,handle=null,generation=null,saving=false){
 if(generation===null){closeProjectImport();generation=projectImportGeneration;}
 const current=()=>generation===projectImportGeneration;
 if(generation!==projectImportGeneration)return;
 try{if(f.size>VDRProject.MAX_PROJECT_BYTES)throw editorError('projectTooLarge');
  const text=await f.text();if(generation!==projectImportGeneration)return;
  if(new Blob([text]).size>VDRProject.MAX_PROJECT_BYTES)throw editorError('projectTooLarge');
  const raw=JSON.parse(text.replace(/^\uFEFF/,'')),mark=await VDRProject.fileMark(text);let allowLegacy=false;
  if(generation!==projectImportGeneration)return;
  if(raw.version===3){if(!confirm(tr('legacyV3Confirm')))return;allowLegacy=true;}
  const d=raw.version===2?null:VDRProject.validateImport(raw,ctx.recordingId,{allowLegacy});
  if(d?.extra&&ctx.extra.notes)d.extra.events=ctx.extra.notes(d.extra,d);
  // The browser had no room for what was replaced since the file was last opened or saved here: seen from the file itself.
  if(d&&unsure&&mark===opened){filed=leftAs=VDRProject.contents(d);replaced=d.replaced||[];unsure=false;}
  const own=saving||!!mark&&mark===opened||files.lost()&&(raw.version===4||raw.version===5)||!!files.handle()&&await sameEntry(files.handle(),handle);
  if(!current())return;
  if(d&&await takenUp({raw,data:d,handle,mark,saving,own},current))return true;
  if(!current())return;
  pendingProject={raw,data:d,handle,mark,saving,own};ownText(projectFilename,()=>f.name);projectLegacy.hidden=raw.version!==2;projectCheck.checked=false;
  projectMerge.disabled=true;projectReplace.disabled=true;projectConflicts.hidden=true;projectOther.open=false;ownText(projectSummary,'');
  if(raw.version===2){const zeroCount=Object.values(raw.state||{}).reduce((n,arr)=>n+(Array.isArray(arr)?arr.filter(c=>c&&Number.isFinite(c.start)&&c.start===c.end).length:0),0);
   projectZero.checked=false;projectZeroLabel.hidden=!zeroCount;projectZeroLabel.style.display=zeroCount?'block':'none';ownText(projectZeroText,()=>tr('legacyZeroCount',{count:zeroCount}));
   projectDate.value=new Date(T0*1000).toISOString().slice(0,10);legacyTimePreview();}
  else showProjectPreview();
  projectPanel.hidden=false;projectPanel.scrollIntoView({block:'nearest'});return true;
 }catch(e){if(current()){alert(tr('masterNotLoaded',{message:errorText(e)}));return false;}}
}
// The browser copy an earlier start could not read and this one can.
function forgetRefused(){try{localStorage.removeItem(REFUSED);}catch(_){}}
if(refused){
 pendingProject={...refused,handle:null,mark:'',kept:true};staticText(projectFilename,'refusedCopy');
 projectOther.open=false;showProjectPreview();projectPanel.hidden=false;
}
$('loadP').onclick=async()=>{
 finishCompose();
 if(typeof window.showOpenFilePicker!=='function'){$('imJson').click();return;}
 // Claim the request before awaiting either the picker or a slow file system.
 closeProjectImport();const generation=projectImportGeneration;
 try{const [handle]=await window.showOpenFilePicker({multiple:false,types:[{description:tr('masterDescription'),accept:{'application/json':['.json']}}]});
  if(generation===projectImportGeneration)await importFile(await handle.getFile(),handle,generation);}
 catch(e){if(generation===projectImportGeneration&&e.name!=='AbortError')alert(tr('masterOpenFailed',{message:errorText(e)}));}
};
$('imSrtBtn').onclick=()=>$('imSrt').click();$('imSugBtn').onclick=()=>$('imSug').click();
for(const m of document.querySelectorAll('details.menu'))m.addEventListener('click',e=>{if(e.target.closest('button'))m.open=false});
document.addEventListener('click',e=>{for(const m of document.querySelectorAll('details.menu[open]'))if(!m.contains(e.target))m.open=false});
$('imJson').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)return importFile(f);};
// The importer is inline so colleagues can see the channel, complete date and
// audio name together. A receipt stores raw source time: never apply OFS twice.
const srtPanel=document.createElement('section');srtPanel.id='srtImportPanel';srtPanel.hidden=true;
srtPanel.className='panel-sheet';Object.assign(srtPanel.style,{flexBasis:'100%',width:'100%'});
const srtNode=(tag,id,text,parent=srtPanel)=>{const n=document.createElement(tag);if(id)n.id=id;if(text)n.textContent=text;parent.appendChild(n);return n;};
const srtTitle=srtNode('h3','srtImportTitle','');ownText(srtTitle,()=>ui('srt.import'));srtTitle.style.margin='0 0 8px';
staticText(srtNode('p','',''),'srtIntro');
const channelLabel=srtNode('label','','');textSpan(channelLabel,'srtChannelLabel');
const srtChannel=srtNode('select','srtImportChannel','',channelLabel);
for(const ch of CH){const op=srtNode('option','',ch,srtChannel);op.value=ch;}
const originLabel=srtNode('label','','');textSpan(originLabel,'srtOriginLabel');
const srtOrigin=srtNode('select','srtImportOrigin','',originLabel);
originLabel.style.display='inline-block';
const receiptLabel=srtNode('label','','');textSpan(receiptLabel,'srtReceiptLabel');receiptLabel.style.display='block';receiptLabel.style.marginTop='10px';
const srtReceiptFile=srtNode('input','srtReceiptFile','',receiptLabel);srtReceiptFile.type='file';srtReceiptFile.accept='.json,application/json';
const manualRow=srtNode('label','srtManualRow','');textSpan(manualRow,'srtManualLabel');manualRow.style.display='block';manualRow.style.marginTop='10px';
const srtLocalStart=srtNode('input','srtLocalStart','',manualRow);srtLocalStart.type='datetime-local';srtLocalStart.step='0.001';
const zoneText=srtNode('span','','',manualRow);ownText(zoneText,()=>tr('srtZone',{zone:'UTC'+(LT>=0?'+':'')+(LT/3600)}));
const srtPreview=srtNode('p','srtImportPreview','');srtPreview.style.whiteSpace='pre-line';
const srtError=srtNode('p','srtImportError','');srtError.setAttribute&&srtError.setAttribute('role','alert');
const srtApply=srtNode('button','srtImportApply',''),srtCancel=srtNode('button','srtImportCancel','');const nameSrtApply=()=>ownText(srtApply,()=>tr('srtApply',{channel:srtChannel.value}));nameSrtApply();ownText(srtCancel,()=>ui('common.cancel'));
srtApply.type=srtCancel.type='button';srtCancel.className='ghost';srtCancel.style.marginLeft='8px';
$('imSrtBtn').insertAdjacentElement('afterend',srtPanel);
let pendingSrt=null,srtChoices=[],attachedReceipts=[],srtReadId=0,srtReceiptReadId=0;
const receiptLabelText=r=>tr('receiptOption',{file:r.audio_file,time:new Date((Date.parse(r.source_start_utc)/1000+OFS()+LT)*1000).toISOString().replace('T',' ').slice(0,23)});
function selectedReceipt(){const m=/^receipt:(\d+)$/.exec(srtOrigin.value);return m?srtChoices[+m[1]]||null:null;}
function alignment(){if(!pendingSrt)throw editorError('srtSelectFirst');
 if(srtOrigin.value!=='manual'&&!selectedReceipt())throw editorError('receiptReselect');
 return srtAlignment(pendingSrt.got,{receipt:selectedReceipt(),recordingId:ctx.recordingId,channels:CH,channel:srtChannel.value,
  t0:T0,displayTzHours:LT/3600,offsetSeconds:OFS(),localStart:srtLocalStart.value});}
function previewSrt(){ownText(srtError,'');nameSrtApply();manualRow.hidden=srtOrigin.value!=='manual';manualRow.style.display=manualRow.hidden?'none':'block';srtLocalStart.disabled=manualRow.hidden;
 try{const a=alignment(),r=a.receipt,existing=state[srtChannel.value]||[],overlaps=countSrtOverlaps(pendingSrt.got,existing,a.shift),
   outside=pendingSrt.got.filter(c=>c.s+a.shift<0||c.e+a.shift>(ctx.dur||Infinity)).length,zero=pendingSrt.got.filter(c=>c.e===c.s).length;
  // As the subtitles of this tool end: 〔聽不清楚〕, [Unclear].
  const note=pendingSrt.got.map(c=>/(?:〔[^〔〕]+〕|\[[^\[\]]+\])\s*$/.exec(c.text)?.[0].trim()).find(Boolean),channel=srtChannel.value,had=existing.length;
  const subtitleFile=pendingSrt.file,subtitleCount=pendingSrt.got.length,targetChannel=srtChannel.value;
  ownText(srtPreview,()=>tr('srtPreviewFile',{file:subtitleFile,count:subtitleCount,channel:targetChannel})+
   (r?tr('srtPreviewReceipt',{file:r.audio_file,hash:r.audio_sha256}):tr('srtManualWarning'))+
   tr('srtPreviewRange',{zero:fmtDate(a.shift,OFS()),start:fmtDate(a.start,OFS()),end:fmtDate(a.end,OFS())})+
   (had?tr('srtExisting',{channel,count:had,overlaps}):'')+(outside?tr('srtOutside',{count:outside}):'')+(zero?tr('srtPreviewZero',{count:zero}):'')+(note?tr('srtMarks',{mark:note}):'')+tr('srtVerify'));
  srtApply.disabled=false;
 }catch(e){ownText(srtPreview,'');ownText(srtError,()=>errorText(e));srtApply.disabled=true;}}
function refreshSrtOrigins(preferred=null){
 const saved=typeof ctx.exports==='function'?ctx.exports():[],all=[...(Array.isArray(saved)?saved:[]),...attachedReceipts];srtChoices=[];
 for(const value of all){try{const r=validateTranscriptionReceipt(value,ctx.recordingId,CH);
   if(r.channel===srtChannel.value&&!srtChoices.some(p=>p.audio_sha256===r.audio_sha256&&p.source_start_utc===r.source_start_utc))srtChoices.push(r);
  }catch(_){/* Foreign or obsolete descriptors never become alignment choices. */}}
 srtChoices.reverse();srtOrigin.innerHTML='';
 const op=srtNode('option','',tr('manualOrigin'),srtOrigin);op.value='manual';
 srtChoices.forEach((r,i)=>{const item=srtNode('option','',receiptLabelText(r),srtOrigin);item.value='receipt:'+i;});
 let index=preferred?srtChoices.findIndex(r=>r.audio_sha256===preferred.audio_sha256&&r.source_start_utc===preferred.source_start_utc):-1;
 if(index<0&&pendingSrt){const stem=s=>String(s).replace(/^.*[\\/]/,'').replace(/\.[^.]+$/,'').toLowerCase(),wanted=stem(pendingSrt.file);
  index=srtChoices.findIndex(r=>stem(r.audio_file)===wanted);
  // Not one of these names: the latest that is long enough for the subtitles.
  const end=pendingSrt.got.reduce((n,c)=>Math.max(n,c.e),0);
  if(index<0)index=srtChoices.findIndex(r=>(Date.parse(r.source_end_utc)-Date.parse(r.source_start_utc))/1000>=end-0.01);}
 srtOrigin.value=index>=0?'receipt:'+index:srtChoices.length?'receipt:0':'manual';previewSrt();
}
srtChannel.onchange=()=>refreshSrtOrigins();srtOrigin.onchange=previewSrt;srtLocalStart.oninput=previewSrt;srtLocalStart.onchange=previewSrt;
srtCancel.onclick=()=>{srtReadId++;pendingSrt=null;srtPanel.hidden=true;};
$('imSrt').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;const read=++srtReadId;pendingSrt=null;srtPanel.hidden=true;
 try{const source=await readSrtFile(f);if(read!==srtReadId)return;
  pendingSrt={file:String(f.name||tr('srtFilename')).slice(0,1000),...source};srtChannel.value=sel.value;
  srtLocalStart.value=new Date((T0+LT+OFS())*1000).toISOString().slice(0,23);srtPanel.hidden=false;
  refreshSrtOrigins();srtPanel.scrollIntoView({block:'nearest'});
 }catch(error){if(read===srtReadId)alert(tr('srtNotImported',{message:errorText(error)}));}};
srtReceiptFile.onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f||!pendingSrt)return;const read=srtReadId,receiptRead=++srtReceiptReadId;srtApply.disabled=true;
 try{if(f.size>1000000)throw editorError('receiptTooLarge');
  const data=JSON.parse((await f.text()).replace(/^\uFEFF/,'')),receipt=validateTranscriptionReceipt(data,ctx.recordingId,CH);
  if(read!==srtReadId||receiptRead!==srtReceiptReadId||!pendingSrt)return;
  if(receipt.channel!==srtChannel.value)throw editorError('receiptWrongChannel',{receipt:receipt.channel,selected:srtChannel.value});
  attachedReceipts.push(receipt);refreshSrtOrigins(receipt);
 }catch(error){if(read===srtReadId&&receiptRead===srtReceiptReadId){ownText(srtError,()=>tr('receiptNotUsed',{message:errorText(error)}));srtApply.disabled=true;}}};
srtApply.onclick=()=>{
 try{const a=alignment(),ch=srtChannel.value,got=pendingSrt.got,arr=state[ch]||[],overlaps=countSrtOverlaps(got,arr,a.shift);
  if(!Number.isSafeInteger(uid+got.length))throw editorError('idOverflow');
  if(arr.length&&!confirm(tr('srtAppendConfirm',{channel:ch,existing:arr.length,overlaps,count:got.length})))return;
  const origin=/** @type {any} */({file:pendingSrt.file,srt_sha256:pendingSrt.srt_sha256,srt_bytes:pendingSrt.srt_bytes,
   imported_at_utc:new Date().toISOString(),method:a.receipt?'export_receipt':'manual_local_time',zero_source_utc:a.zero_utc,
   display_tz_hours:LT/3600,import_time_correction:{offset_s:OFS(),basis:(ctx.extra.get()||{}).time_offset_basis||''}});
  if(a.receipt){origin.audio_file=a.receipt.audio_file;origin.audio_sha256=a.receipt.audio_sha256;}
  const additions=got.map((c,i)=>{const start=c.s+a.shift,cue=/** @type {any} */({id:uid+i,start,end:c.e+a.shift,spk:'',text:c.text,orig:c.text,origNo:c.no,st:0,ovl:false,srt_source:origin,srt_range:[c.s,c.e]});
   // Same rule as legacy zero-length entries: a 0.1 s placeholder that must be adjusted before review.
   if(c.e===c.s){cue.end=start+0.1;cue.timing_review={reason:'srt_zero_duration',original_start:start,original_end:start,placeholder_seconds:0.1,origin_t0_utc:new Date(T0*1000).toISOString()};}
   return cue;});
  const zero=additions.filter(c=>c.timing_review).length;
  // Source/format/alignment checks and confirmation have all completed before
  // changing a channel, recording an undo point or allocating permanent IDs.
  const combined=arr.concat(additions).sort((x,y)=>x.start-y.start||x.end-y.end);
  VDRProject.serializeProject({...projectPayload(),state:{...state,[ch]:combined},uid:uid+got.length});
  rememberEdit({ch,data:snapshotCues(arr),active:ch===sel.value?active:null});
  state[ch]=combined;uid+=got.length;
  if(sel.value!==ch){sel.value=ch;sel.dispatchEvent(new Event('change'));}active=null;
  save();render();pendingSrt=null;srtPanel.hidden=true;flash(()=>zero?tr('srtDoneZero',{count:got.length,channel:ch,zero}):tr('srtDone',{count:got.length,channel:ch}));
 }catch(error){ownText(srtError,()=>tr('srtPending',{message:errorText(error)}));srtApply.disabled=true;}};
$('imSug').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
 let d,n;try{if(f.size>20*1024*1024)throw editorError('suggestionsInvalid',{detail:'size'});d=JSON.parse((await f.text()).replace(/^﻿/,''));
  if(!d||typeof d!=='object'||!('suggestions' in d)){alert(tr('notSuggestions'));return}n=checkSuggestions(d);}
 catch(err){alert(err?.i18nKey?errorText(err):tr('suggestionsInvalid',{detail:errorText(err)}));return}
 SUG=d;if(!cacheOff)try{localStorage.setItem(SKEY,JSON.stringify(d))}catch(_){}flash(()=>tr('suggestionsImported',{count:n,method:d.method||''}));render()};
// The same recording open in two tabs: each would write its lines over the browser copy of the other. A tab that opens
// says so, and one already open answers.
const HAIL=KEY+'_open';
function hail(){if(!cacheOff)try{localStorage.setItem(HAIL,String(Date.now()));localStorage.removeItem(HAIL);}catch(_){}}
window.addEventListener('storage',e=>{if(shared||e.newValue===null||e.key!==HAIL&&e.key!==KEY)return;shared=true;hail();status();});
hail();
// Removes this recording's browser copies and stops writing new ones until the page is reloaded.
function caseKeys(){
 const keys=new Set([KEY,SKEY,LEFT,PLACE,...(ctx.legacy||[]).flatMap(L=>[L.key,L.key+':extra'])]);
 const prefix='vdrreview4:'+ctx.recordingId+':';
 for(let i=0;i<localStorage.length;i++){
  const key=localStorage.key(i);
  if(key?.startsWith(prefix))keys.add(key);
 }
 return keys;
}
function stopCache(){
 cacheOff=true;recovery.clear();
 let success=true;
 try{
  for(const key of caseKeys()){
   try{
    localStorage.removeItem(key);
    if(localStorage.getItem(key)!==null)success=false;
   }catch(_){success=false;}
  }
 }catch(_){success=false;}
 status();
 return success;
}
$('edclearcache').onclick=async()=>{
 finishCompose();flushTyping();
 if(!confirm(tr('clearCacheConfirm',{unsaved:files.dirty()?tr('clearCacheUnsaved'):''})))return;
 const cleared=stopCache();
 let local=true;
 try{if(ctx.forgetLocal)await ctx.forgetLocal();}catch(_){local=false;}
 if(cleared&&local)flash(()=>tr('cacheCleared'));
 else flash(()=>tr('cacheDeleteFailed',{items:[!cleared&&tr('cacheTranscript'),!local&&tr('cacheFolder')].filter(Boolean).join(' / ')}));
};
$('edreset').onclick=()=>{
 finishCompose();
 if(!linesOn(sel.value).length){flash(()=>tr('channelEmpty'));return;}
 if(!confirm(tr('clearConfirm',{channel:sel.value})))return;
 snap(sel.value);
 const removed=new Set(linesOn(sel.value).map(c=>c.id));
 state[sel.value]=[];updateReadbacks(removed);active=null;render();save();
};
renderSpk();render();lastState=reviewSnapshot();lastContent=content();status();if(resumed)flash(resumed);
// The case file of the last visit is the one to save into, as long as it is known which contents of it are on screen.
if(opened)ctx.caseFile?.get().then(last=>{if(last?.mark!==opened||files.handle())return;files.recall(last.handle,unsure?'':opened);
 if(resumed&&flashContent===resumed)flash(()=>resumed()+tr('savesTo',{name:last.handle.name}));}).catch(()=>{});
window.addEventListener('beforeunload',e=>{finishCompose();flushTyping();if(!leaving&&files.dirty()){e.preventDefault();e.returnValue=tr('unloadUnsaved');}});
// Where this visit stops, for the next one: in this browser only, never in the case file.
const PERIOD=[T0,ctx.dur].join();
function keepPlace(){if(!cacheOff)try{localStorage.setItem(PLACE,JSON.stringify({period:PERIOD,ch:sel.value,t:au.currentTime||0}));}catch(_){}}
/** Back to the channel and time where the last visit stopped, when it was of the same period. */
function goBack(){
 let last;try{last=JSON.parse(localStorage.getItem(PLACE)||'null');}catch(_){}
 if(last?.period!==PERIOD||!CH.includes(last.ch)||typeof last.t!=='number'||!(last.t>=1&&last.t<ctx.dur-1))return;
 if(sel.value!==last.ch){sel.value=last.ch;sel.dispatchEvent(new Event('change'));}
 au.currentTime=last.t;
 const found=resumed;resumed=()=>(found?found()+tr('backThere',{time:fmtLT(last.t)}):tr('backAt',{time:fmtLT(last.t)}));flash(resumed);
}
au.addEventListener('pause',keepPlace);
window.addEventListener('pagehide',()=>{flushTyping();keepPlace();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){flushTyping();keepPlace();}});
const oldBox=$('legacyProgress');oldBox.hidden=oldProgress.length===0;
if(oldProgress.length){
 const picker=$('legacyChoice');picker.innerHTML='';
 oldProgress.sort((a,b)=>a.t0-b.t0).forEach((L,i)=>{
  const op=document.createElement('option');op.value=String(i);
  ownText(op,()=>tr('legacyOption',{time:new Date((L.t0+LT)*1000).toISOString().replace('T',' ').slice(0,19),count:Object.values(L.data.state).reduce((n,a)=>n+a.length,0)}));
  picker.appendChild(op);
 });
 $('legacyApply').onclick=()=>{
  if(!confirm(tr('legacyCacheConfirm')))return;
  const L=oldProgress[+picker.value],d=L.data;
  try{const x=JSON.parse(localStorage.getItem(L.key+':extra')||'null');
   const next=prepareImport({...d,version:3,t0_utc:new Date(L.t0*1000).toISOString(),tz_hours:LT/3600,
    spks:d.spks||DEFAULT_SPK.slice(),spkColor:d.spkColor||{},extra:x||ctx.defaultExtra},true);
   // Old deletes left readbacks pointing at removed cues. Repair them as every other load path does, or no save can succeed.
   const repaired=VDRProject.checkRepetitions(next.state,true);
   replaceProject(next,null,true);files.changed();status();flash(()=>tr('legacyCacheLoaded')+(repaired?tr('repairedReadbacks',{count:repaired}):''));
  }catch(e){alert(tr('legacyCacheInvalid',{message:errorText(e)}));}
 };
}
function refreshLanguage(){
 listLayout=null;
 // Never call render/updRow/finishCompose here: native text and IME targets,
 // input values, selection, scroll and case revisions must remain untouched.
 for(const [node,read] of localizedText)node.textContent=read();
 VDRI18n.apply(list);VDRI18n.apply($('spkbar'));
 const byId=new Map(listed().map(c=>[c.id,c]));
 for(const row of list.children){const c=byId.get(+row.dataset?.id);if(!c)continue;
  const play=row.querySelector('.etime');if(play)play.title=playHint(c);
  const on=row.querySelector('.ech'),ch=on&&chOf(c.id);if(on){on.title=chName(ch);on.setAttribute('aria-label',tr('lineChannel',{channel:ch}));}
  const suggestion=row.querySelector('.esug'),g=sugOf(c);
  if(suggestion&&g){suggestion.textContent=tr('suggestion',{speaker:g.spk,score:(+g.score).toFixed(2)});
   suggestion.title=tr('suggestionTitle',{score:g.score,margin:g.margin,caution:g.confident?'':tr('suggestionCaution')});}
 }
 for(const track of waveTracks){
  setWaveLabel(track.label,track.ch);
  track.canvas.title=tr('waveHelp',{channel:track.ch});track.canvas.setAttribute('aria-label',tr('waveAria',{channel:track.ch}));
 }
 projectZeroLabel.title=tr('legacyZeroHelp');
 for(const option of srtOrigin.children){const m=/^receipt:(\d+)$/.exec(option.value);
  if(option.value==='manual')option.textContent=tr('manualOrigin');else if(m&&srtChoices[+m[1]])option.textContent=receiptLabelText(srtChoices[+m[1]]);}
 timingLabel();updProg();renderComposer();playIcons();drawStrip();drawWave();status();
 if(Date.now()<flashUntil&&flashContent)$('edsave').textContent=$('edsave').title=flashContent();
}
const disposeI18n=VDRI18n.onChange(()=>{refreshLanguage();if(dialog.open)previewHandoff();});
 return {state:()=>state,listed,render:()=>render(true),changed:save,dirty:files.dirty,disposeI18n,stopCache,caching:()=>!cacheOff&&cacheOK,leave(){finishCompose();flushTyping();leaving=true;},goBack,refreshMedia(){drawStrip();drawWave();renderVhf();},nudge};
}
const api={init,createFileSession,checkSuggestions,settleTimings,parseSrt,readSrtFile,validateTranscriptionReceipt,srtAlignment,countSrtOverlaps,waveWindow,waveTimeAt,activityWindow};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Editor=api;
})(typeof self!=='undefined'?self:this);
