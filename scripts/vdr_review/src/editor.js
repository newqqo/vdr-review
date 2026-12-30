// 逐字稿核聽編輯面板：播放時間＝本次時段開始後的秒數（與匯出的 WAV 同基準）。
// ctx：{au, sel, channels:[...], T0（UTC秒）, LT（時區秒）, ENV:{ch:Uint8Array}, ENVR, VHF:{ch:[[s,e]]}, KEY, NAME, wav(ch)->{blob,rate}, extra:{get,set}}
(function (root) {
'use strict';
if(typeof module!=='undefined'&&module.exports){require('./i18n_editor.js');if(typeof globalThis.VDRI18n==='undefined')globalThis.VDRI18n=require('./i18n.js');}
const tr=(key,params)=>VDRI18n.t('editor.'+key,params);
const editorError=(key,params,paramKeys)=>VDRI18n.error('editor.'+key,params,paramKeys);
const errorText=error=>VDRI18n.errorText(error);
/** @type {typeof import('./heard.js')} */
const HEARD=typeof module!=='undefined'&&module.exports?require('./heard.js'):root.VDRHeard;
/** @type {typeof import('./stretch.js')} */
const STRETCH=typeof module!=='undefined'&&module.exports?require('./stretch.js'):root.VDRStretch;
/** @type {typeof import('./piece.js')} */
const PIECE=typeof module!=='undefined'&&module.exports?require('./piece.js'):root.VDRPiece;
/** @type {typeof import('./typed.js')} */
const TYPED=typeof module!=='undefined'&&module.exports?require('./typed.js'):root.VDRTyped;
/** @type {typeof import('./waves.js')} */
const WAVES=typeof module!=='undefined'&&module.exports?require('./waves.js'):root.VDRWaves;
/** @type {typeof import('./srt.js')} */
const SRT=typeof module!=='undefined'&&module.exports?require('./srt.js'):root.VDRSrt;
/** @type {typeof import('./handin.js')} */
const HANDIN=typeof module!=='undefined'&&module.exports?require('./handin.js'):root.VDRHandIn;
/** @type {typeof import('./lines.js')} */
const LINES=typeof module!=='undefined'&&module.exports?require('./lines.js'):root.VDRLines;
/** @type {typeof import('./speakers.js')} */
const SPEAKERS=typeof module!=='undefined'&&module.exports?require('./speakers.js'):root.VDRSpeakers;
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
// File writes are explicit. Browser recovery never counts as a saved case file. A download does: the browser itself shows whether it arrived.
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
    if(result.saved||result.downloaded){handle=result.handle||null;earlier=false;lost='';if(result.mark)seen.add(result.mark);if(revision===at)savedRevision=at;}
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
// Moving a placeholder settles its timing. A line being reviewed by ear still needs a decision on the words.
function settleTimings(previous,state,reviewLine=null){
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
   if(p&&(p.start!==c.start||p.end!==c.end)){
    c.timing_origin={...c.timing_review,resolution:'time_adjusted_in_editor'};delete c.timing_review;
    if(c!==reviewLine||!HEARD.draft(c))c.st=1;
    changed.push(c);
   }
   else if(c.st!==0){c.st=0;changed.push(c);}
  }
 }
 return changed;
}
// A moment in seconds as a date, to the nearest millisecond: a second with a fraction is seldom exact, and a date only cuts off.
const isoAt=seconds=>new Date(Math.round(seconds*1000)).toISOString();
// How far a case that begins at that date is from a period that begins at t0: a line gets the same time whichever way it comes.
const shiftFrom=(date,t0)=>(Date.parse(date)-Math.round(t0*1000))/1000;
const timingHelpKey=c=>c.timing_review?.reason==='srt_join'?'timingHelpJoin':c.timing_review?.reason==='srt_zero_duration'?'timingHelpSrt':'timingHelp';
function init(ctx){
const {au,sel,T0,LT,ENV,KEY}=ctx,CH=ctx.channels,SAME={contentId:ctx.contentId,keptAs:ctx.keptAs},ENVD={rate:ctx.ENVR};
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
  ((ticks%minute)/scale).toFixed(digits).padStart(digits?3+digits:2,'0');
}
const fmtT=s=>elapsed(s,1);
const fmtDate=(s,offset=0)=>new Date(Math.round((T0+s+LT+offset)*1000)).toISOString().replace('T',' ').slice(0,23)+' UTC'+(LT>=0?'+':'')+(LT/3600);
const fmtT2=s=>elapsed(s,2);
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
// Whether the sound of a stretch has been read; where the recording has a gap there is none to read.
function rangeKnown(ch,start,end){const known=KNOWN(ch),R=ENVD.rate;if(!known)return !PENDING(ch);
 const gaps=nearby(GAPS(ch),start,end);
 for(let k=Math.max(0,Math.floor(start*R));k<Math.min(known.length,Math.ceil(end*R));k++)if(!known[k]&&!gaps.some(([a,b])=>a<(k+1)/R&&b>k/R))return false;return true;}
const fmtLT=s=>{s=T0+s+OFS()+LT;s=((s%86400)+86400)%86400;const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=Math.floor(s%60);return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(x).padStart(2,'0')};
function parseT(value){
 const input=String(value).normalize('NFKC').trim().replace(',','.');
 if(!/^[+-]?(?:\d+:){0,2}(?:\d+(?:\.\d*)?|\.\d+)$/.test(input))return null;
 const fields=input.replace(/^[+-]/,'').split(':').map(Number);
 if(fields.slice(1).some(n=>n>=60))return null;
 const seconds=fields.reduce((total,n)=>total*60+n,0);
 return seconds>3155760000?null:input.startsWith('-')?-seconds:seconds;
}
const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
let uid=1,state=/** @type {Record<string,any[]>} */({}),spks=DEFAULT_SPK.slice(),spkColor={};
let flashUntil=0,applying=false,previousProject=null,cacheOK=true,cacheOff=false,shared=false,leaving=false,migrationInfo=null,importHistory=[];
const files=createFileSession(args=>VDRProject.saveProject({...args,askDownload:()=>confirm(tr('downloadInstead'))}));
const recovery=VDRProject.createRecoveryWriter();
// opened: the case file, by its contents, that what is on screen came from. Kept with the browser copy, for the time after a crash.
let opened='';
// replaced: what earlier versions of the case held and this one does not; leftAs: what it held when it last left the page (see project.js).
// filed: the contents of the case file as last opened or saved; unsure: that file is known, and what it held is not until it is read again.
let replaced=[],leftAs=[],filed=[],unsure=false,wentBack=false;
const settingsOf=data=>VDRProject.contents({...data,state:{},spks:[]}).filter(key=>key.startsWith('s-'));
let lastState={},lastContent='',lastSounds='',cacheWritten=false,fileMessage=()=>ui('review.unsaved'),flashContent=null;
// Bind only editor-owned UI leaves. Updating a locale must never replace a cue
// textarea, commit a composer draft, or touch its selection/IME target.
const localizedText=new Map();
function ownText(node,get){const read=typeof get==='function'?get:()=>get;localizedText.set(node,read);node.textContent=read();return node;}
function staticText(node,key){return ownText(node,()=>tr(key));}
function textSpan(parent,key){const n=document.createElement('span');parent.appendChild(n);return staticText(n,key);}
// Dirty/preview comparisons also need compact sources. Serializing the expanded
// state directly can multiply one receipt by hundreds of thousands of cues.
// Without the list of the sounds exported: an export is no change that somebody would have to save.
function content(extra=ctx.extra.get()){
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
 const rest=JSON.stringify({sources:[...sources.keys()],spks,uid,spkColor,extra:{...extra,transcription_exports:undefined},import_history:importHistory});
 return '{"state":'+recovery.stateText(channels)+','+rest.slice(1);
}
function status(){
 // The status line is one line; its tooltip keeps the whole message.
 const s=$('edsave'),help=tr(cacheOff?'cacheOffHelp':cacheOK?'cacheHelp':'cacheFailureHelp');
 $('saveP')?.classList.toggle('dirty',files.dirty());
 if(Date.now()>=flashUntil){
  delete s.dataset.notice;
  s.textContent=(files.dirty()?tr('unsavedDot'):fileMessage())+(cacheOff?tr('cacheOff'):!cacheOK?tr('cacheFailed'):shared?tr('cacheShared'):'');
 }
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
 tool_build:typeof BUILD_INFO!=='undefined'?BUILD_INFO:null,recording_id:ctx.recordingId,...VDRProject.contentBinding(ctx.contentId),
 t0_utc:isoAt(T0),tz_hours:LT/3600,coverage:ctx.coverage||null,
 saved_at:new Date().toISOString(),note:'播放時間＝本次時段開始後秒數；VDR檔名時間未經獨立校時',
 state,spks,uid,spkColor,extra:ctx.extra.get(),migration:migrationInfo,import_history:importHistory};}
/** The file writer serializes data immediately. Only the content keys stay fixed as typing continues. */
function asSaved(){
 const data=projectPayload(),contents=VDRProject.contents(data),list=VDRProject.replacedSince(replaced,leftAs,contents);
 return {data:list.length?{...data,replaced:list}:data,contents,replaced:list};
}
// Whether or not the file arrives where it is meant to: from here on somebody may have it.
function handOver(){const outgoing=asSaved();replaced=outgoing.replaced;leftAs=outgoing.contents;keepLeft();return outgoing;}
function keepLeft(){if(!cacheOff)try{localStorage.setItem(LEFT,JSON.stringify({replaced,leftAs,filed:filed===leftAs||filed.join()===leftAs.join()?null:filed}));}catch(_){try{localStorage.removeItem(LEFT);}catch(_){}}}
/** The case file is found again after the page was reloaded. */
function recallLater(){if(!cacheOff&&files.handle()&&opened)ctx.caseFile?.keep(files.handle(),opened);}
function project(){return VDRProject.createProject(projectPayload());}
let pendingWrite=null,typingCue=null,writingIME=false,unsynced=false,searching=false;
/** @param {boolean} last the page is left or put away: the last chance for a copy that is owed */
function flushTyping(last=false){
 if(unsynced||last&&owed)save({anyway:last});
 typingCue=null;
}
function queueTyping(){
 searching=false;
 files.changed();
 status();
 unsynced=true;
 if(pendingWrite!==null)clearTimeout(pendingWrite);
 // Keep candidates in the native control. Do not serialize half-composed text on a timer.
 pendingWrite=composeIME||writingIME?null:setTimeout(typingPaused,250);
}
// The times shown are already the ones that Enter gives for what is typed so far.
function typingPaused(){
 const c=composeCue(),moved=!!c&&times.settle(composeEntry);
 if(moved)stale(composeEntry.ch);
 save();
 if(moved)render();
}
// noRoom: how long the case was when the browser had no room for its copy; owed: it was changed since. To write all of it down again at every pause
// in typing would only hold up the typing: that is done again when the case is shorter, when it is saved, when the page is left, and a minute later,
// as room may have come back.
let noRoom=0,owed=false,roomTimer=/** @type {any} */(0);
/** The next pause in typing tries again, or this does when nothing is being typed. */
function roomAgain(){noRoom=0;if(!cacheWritten&&pendingWrite===null&&!composeIME&&!writingIME)save();}
// A failed write can be retried even if the lines have not changed. A successful file save
// also updates the browser copy so that the next visit knows which file holds these lines.
function writeRecovery(anyway){
 owed=!cacheWritten&&!anyway&&noRoom>0&&lastContent.length>=noRoom;
 if(cacheOff||cacheWritten||owed)return;
 try{
  let text=recovery.serialize(projectPayload());
  if(opened)text='{"opened_file":"'+opened+(files.dirty()?'",':'","as_in_file":true,')+text.slice(1);
  // The copy of the lines comes first when there is no room for both.
  try{localStorage.setItem(writeKey,text);}catch(_){localStorage.removeItem(LEFT);localStorage.setItem(writeKey,text);}
  cacheWritten=cacheOK=true;noRoom=0;
 }catch(e){
  cacheOK=false;
  if(e?.name==='QuotaExceededError'){noRoom=lastContent.length;clearTimeout(roomTimer);roomTimer=setTimeout(roomAgain,60000);}
 }
}
// A load replaces the rows even when they read the same. The file session has already
// decided whether the loaded case is saved or a merge still to be saved.
function trackContent(loaded){
 const extra=ctx.extra.get(),now=content(extra),changed=loaded||now!==lastContent;
 if(changed){
  if(!loaded)files.changed();
  lastContent=now;lastState=reviewSnapshot();cacheWritten=false;
 }
 // Export receipts only need a fresh browser copy. They go in the next case file.
 const sounds=JSON.stringify(extra.transcription_exports);
 if(sounds!==lastSounds){lastSounds=sounds;cacheWritten=false;}
 return changed;
}
/** @param {{from?:'edit'|'undo'|'load',anyway?:boolean}} [options] */
function save({from='edit',anyway=false}={}){if(applying)return;
 indexes=new WeakMap();searching=false;
 unsynced=false;
 if(pendingWrite!==null){clearTimeout(pendingWrite);pendingWrite=null;}
 // Loaded and undone lines bring their own timing review flags.
 const reset=from==='edit'?settleTimings(lastState,state,reviewLine):[];
 const changed=trackContent(from==='load');
 writeRecovery(anyway);
 // The input handler already updated the badge. Replacing innerHTML here
 // would destroy the active textarea, selection and its native undo stack.
 for(const c of reset)if(c!==typingCue)updRow(c);if(reset.length){updTool();drawStrip();}
 status();
 if(changed)ctx.onChange?.();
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
let refused=null,copied=null,writeKey=KEY;
try{copied=localStorage.getItem(KEY);}catch(_){cacheOK=false;}   // a browser that keeps nothing: said like a copy that could not be written
try{const text=localStorage.getItem(REFUSED);
 if(text!==null){const raw=JSON.parse(text),data=VDRProject.validateImport(raw,ctx.recordingId,SAME);
  if(copied!==null||!cacheOK)refused={raw,data};
  else{
   // With room for only one copy, read and update that one in place.
   copied=text;
   try{localStorage.setItem(KEY,text);}catch(e){if(e?.name==='QuotaExceededError')writeKey=REFUSED;else cacheOff=true;}
   if(!cacheOff&&writeKey===KEY)localStorage.removeItem(REFUSED);
  }}
}catch(_){}
try{const cached=JSON.parse(copied||'null');
 if(cached){const d=VDRProject.validateImport(cached,ctx.recordingId,SAME);
  opened=/^[0-9a-f]{64}$/.test(cached.opened_file)?cached.opened_file:'';
  try{const left=JSON.parse(localStorage.getItem(LEFT)||'null');if([left?.replaced,left?.leftAs,left?.filed||[]].every(Array.isArray)){({replaced,leftAs}=left);filed=left.filed||leftAs;}}catch(_){}
  unsure=!!opened&&!leftAs.length;
  state=alignValidated(d.state,shiftFrom(d.t0_utc,T0));spks=d.spks||spks;uid=d.uid;spkColor=d.spkColor||{};migrationInfo=d.migration||null;importHistory=d.import_history||[];
  const repaired=VDRProject.checkRepetitions(state,true);
  if(d.extra)ctx.extra.set(d.extra,{tz_hours:d.tz_hours,t0_utc:d.t0_utc});
  // Nothing was changed after the last save, or after the case file was opened: then there is nothing to save now either.
  const same=!!opened&&cached.as_in_file===true&&!repaired;if(same)fileMessage=()=>tr('savedBefore');else files.changed();
  const n=Object.values(state).reduce((a,v)=>a+v.length,0);resumed=()=>tr(same?'recoveredSaved':'recoveredCache',{count:n})+(repaired?tr('repairedReadbacks',{count:repaired}):'');}
}catch(e){
 resumed=()=>tr('rejectedCache');
 try{const raw=localStorage.getItem(KEY);
  // One put aside before stays: then this one is left where it is, and nothing is cached this time.
  if(raw!==null&&localStorage.getItem(REFUSED)!==null)cacheOff=true;
  else if(raw!==null){localStorage.setItem(REFUSED,raw);localStorage.removeItem(KEY);}
 }catch(_){cacheOff=true;}
}
for(const ch of CH)if(!state[ch])state[ch]=[];
const color=s=>{if(!s)return'#b8c2c0';if(['__proto__','constructor','prototype'].includes(s))return'#7f7f7f';if(!/^#[0-9a-f]{3,8}$/i.test(spkColor[s]||'')){spkColor[s]=PALETTE[Object.keys(spkColor).length%PALETTE.length]}return spkColor[s]};
// A number of the transcriber is nobody yet: it has the color of a line without a speaker.
const shade=c=>color(SPEAKERS.unnamed(c)?'':c.spk);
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
// The channel shown on a line, only while several are listed together.
const rowChannel=c=>together?together.owner.get(c.id):'';
// A line is numbered within its own channel, as in the exports.
const numberOf=(c,i)=>(together?indexFor(linesOn(together.owner.get(c.id))).positions.get(c.id):i)+1;
// With several channels: the code and what it is ("M1 Bridge"), where the recording says so.
const named=ch=>[ch,ctx.channelKind?.(ch)].filter(Boolean).join(' ');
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
let active=null,lastCur=null,composerSelected=false,playbackRowKey='';
// Only reviewLine can advance playback. A stopped or restored review just remembers its place.
let reviewLine=null,parkedLine=null;
const compose=$('edcompose');let composeEntry=null,composeIME=false,composeBlurred=false,nudgeAt=null,revised=false;
const SKEY=KEY+'_sugg';let SUG=/** @type {any} */({});try{const cached=JSON.parse(localStorage.getItem(SKEY)||'null');if(cached){checkSuggestions(cached);SUG=cached;}}catch(e){}
const sugOf=c=>{const m=SUG.suggestions&&SUG.suggestions[chOf(c.id)];return m?m[String(c.id)]:null};
// ---- 講者列 ----
function renderSpk(){$('spkbar').innerHTML=spks.map((s,i)=>'<button class="chip" data-spk="'+esc(s)+'" style="--c:'+color(s)+'">'+esc(s)+'</button>').join('')+
 '<button class="chip ghost" data-spk="" data-i18n="editor.clearSpeaker">'+esc(tr('clearSpeaker'))+'</button><input id="spkadd" data-i18n-placeholder="editor.newSpeaker" placeholder="'+esc(tr('newSpeaker'))+'" size="11" data-i18n-title="editor.newSpeakerHelp" title="'+esc(tr('newSpeakerHelp'))+'">';
 $('spkadd').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){const v=e.target.value.trim();if(v&&!LINES.known(v,spks)){speakerNamed(v);save();$('spkadd').focus();}}}}
/** The speaker of the list with this name; a name that is not there is added. */
function speakerNamed(v){let s=LINES.known(v,spks);if(!s){spks.push(s=v);color(s);renderSpk();}return s;}
/** A real name in the TXT of a transcription is one of the list too: other lines can be given it. */
function namesIn(lines){for(const c of lines)if(SPEAKERS.rank(c)===2)c.spk=speakerNamed(c.spk);}
$('spkbar').addEventListener('click',e=>{const b=e.target.closest('.chip');if(!b)return;setSpk(b.dataset.spk)});
$('spkbar').addEventListener('contextmenu',e=>{const b=e.target.closest('.chip[data-spk]');if(!b||!b.dataset.spk)return;e.preventDefault();if(confirm(tr('removeSpeaker',{speaker:b.dataset.spk}))){spks=spks.filter(s=>s!==b.dataset.spk);save();renderSpk()}});
// An imported line counts as listened to once a person changes its words or times. Who speaks does not tell that.
function touched(c){if(composeEntry?.id===c.id)composeEntry.free=false;if(c!==reviewLine&&HEARD.draft(c)&&!c.timing_review)c.st=1;}
function setSpk(s,c=find(active)){if(!c){flash(()=>ui('action.chooseCue'));return}if(c.spk===s)return;snapCue(c);SPEAKERS.setOne(c,s);save();updRow(c);drawStrip();updTool();renderComposer()}
// Every line that follows the same number of the transcriber, in one step.
function setSpkAll(s,c){
 const ch=chOf(c.id),lines=SPEAKERS.group(c,linesOn(ch)),group=c.srt_speaker_group,count=lines.length;
 if(lines.every(x=>x.spk===(s||group)))return;
 if(typingCue)flushTyping();
 snap(ch);SPEAKERS.setAll(lines,s);save();render();
 flash(()=>tr(s?'speakerAllSet':'speakerAllCleared',{group,count,speaker:s}));
}
// ---- 清單 ----
// Keep navigation inside the transcript scroller; following speech must not
// scroll the outer page and take the moving vessel off screen.
const BACK_ROOM=38;
function scrollCueRow(row,center=false,smooth=false){
 const box=list.getBoundingClientRect(),item=row.getBoundingClientRect(),height=list.clientHeight;
 if(!height||!Number.isFinite(item.top)||!Number.isFinite(box.top))return;
 // The bottom is left free: "Back to playback position" lies there, over the buttons of a line otherwise.
 const top=box.top+(list.clientTop||0),bottom=top+height-(center?0:BACK_ROOM);
 if(!center&&item.top>=top&&item.bottom<=bottom)return;
 const offset=center?Math.max(0,(height-item.height)/2):(item.top<top||item.height>=bottom-top?0:bottom-top-item.height);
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
let playbackFormat='',currentIds=[],typedId=null,marked=null,listLayout=null,outsideNote=null;
// Rows that a search, a filter or another choice of channels took out of the list: their lines come back with them.
const aside=new Map();
const currentCues=t=>indexFor(listed()).between(t,t).filter(c=>t<c.end);
function playbackRows(force=false,changed=null,here=currentCues(au.currentTime||0)){
 const ids=here.map(c=>c.id),playing=!au.paused,typed=composeEntry?.id;
 const part=piece.partOf(active),format=VDRI18n.getLocale()+'|'+OFS(),joined=ids.join(','),key=format+'|'+playing+'|'+joined+'|'+typed+'|'+part;
 if(!force&&changed==null&&key===playbackRowKey)return;
 const present=new Set(ids),update=force||format!==playbackFormat?renderedRows.keys():new Set(currentIds.concat(ids,changed,typedId,typed));
 if(update instanceof Set)for(const id of pendingStarts)update.add(id);
 pendingStarts.clear();
 playbackFormat=format;playbackRowKey=key;currentIds=ids;typedId=typed;
 partsLabel();
 list.dataset.currentCues=joined;list.dataset.playingCues=playing?joined:'';
 for(const id of update){
  const entry=renderedRows.get(id);if(!entry)continue;
  const {row,c}=entry,current=present.has(id),on=current&&playing,open=id===typed;
  row.classList.toggle('cur',current);row.classList.toggle('is-playing',on);row.classList.toggle('typing',open);row.dataset.playing=String(on);
  row.setAttribute('aria-current',current?'true':'false');
  const badge=row.querySelector('.cue-playstate');if(badge){badge.hidden=!current&&!open;badge.textContent=ui(open?'playback.typing':on?'playback.playing':'playback.currentPosition');}
  const button=row.querySelector('.etime'),pause=on&&!piece.partOf(id);
  if(button&&c){button.textContent=(pause?'⏸ ':'▶ ')+fmtLT(c.start);button.setAttribute('aria-label',ui(pause?'playback.playingReplayLabel':'playback.playCueLabel',{time:fmtLT(c.start)}));}
 }
}
function markHTML(c){const m=HEARD.mark(c);if(!m)return '';const help=m==='new'?'confirmHint':'unclearOff';
 return '<button type="button" class="est '+m+'" data-a="'+m+'" data-i18n="'+MARKS[m]+'" data-i18n-title="editor.'+help+'" title="'+esc(tr(help))+'">'+esc(ui(MARKS[m]))+'</button>';}
// Two lines can begin in the same second.
// Clock time to the nearest tenth of a second, as the clock above the list shows it.
const fmtTenth=s=>fmtDate(Math.round((T0+s)*10)/10-T0,OFS()).slice(11,21);
const playHint=c=>ui('action.playCue')+' · '+fmtTenth(c.start);
function rowHTML(c,i){const showOrig=c.orig&&c.orig!==c.text,ch=rowChannel(c);
 return '<div class="ehd">'+(ch?'<button type="button" class="ech" data-a="ch" aria-haspopup="menu" title="'+esc(chName(ch))+'" aria-label="'+esc(tr('lineChannel',{channel:ch}))+'">'+esc(ch)+'</button>':'')+'<button class="etime" data-a="play" title="'+esc(playHint(c))+'">▶ '+fmtLT(c.start)+'</button><span class="elt" data-i18n-title="editor.elapsedHint" title="'+esc(tr('elapsedHint'))+'">'+fmtT(c.start)+'</span>'+
 '<button type="button" class="espk" data-a="spk" aria-haspopup="menu" style="--c:'+shade(c)+'"'+(c.spk?'':' data-i18n="review.unassignedSpeaker"')+' data-i18n-title="editor.chooseSpeaker" title="'+esc(tr('chooseSpeaker'))+'">'+esc(c.spk||ui('review.unassignedSpeaker'))+'</button>'+markHTML(c)+'<span class="cue-playstate" hidden></span>'+(c.timing_review?'<span class="eflag" data-i18n="review.timingPending" data-i18n-title="editor.'+timingHelpKey(c)+'" title="'+esc(tr(timingHelpKey(c)))+'">'+esc(ui('review.timingPending'))+'</span>':'')+(c.ovl?'<button type="button" class="eflag" data-a="ovl" data-i18n="editor.overlap" data-i18n-title="editor.overlapOff" title="'+esc(tr('overlapOff'))+'">'+esc(tr('overlap'))+'</button>':'')+(c.repetition_review?'<span class="eflag" data-i18n="editor.readbackReview">'+esc(tr('readbackReview'))+'</span>':'')+(c.repOf?'<span class="eflag" data-i18n="editor.repeat">'+esc(tr('repeat'))+'</span>':'')+(()=>{const g=sugOf(c);if(!g||(c.spk&&!c.ovl)||g.spk===c.spk)return'';return '<button class="esug'+(g.confident?' hi':'')+'" data-a="acc" title="'+esc(tr('suggestionTitle',{score:g.score,margin:g.margin,caution:g.confident?'':tr('suggestionCaution')}))+'">'+esc(tr('suggestion',{speaker:g.spk,score:(+g.score).toFixed(2)}))+'</button>'})()+'<span class="eno">#'+numberOf(c,i)+'</span></div>'+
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
 if(together)row.dataset.ch=rowChannel(c);else delete row.dataset.ch;
 row.dataset.id=c.id;row.style.setProperty('--c',shade(c));setRowHTML(row,rowHTML(c,i));
 const ta=row.querySelector('.tx');ta.value=c.text||'';ta.style.height='auto';
 const view={ch:rowChannel(c),start:c.start,end:c.end,text:c.text,orig:c.orig,spk:c.spk,st:c.st,ovl:c.ovl,repOf:c.repOf,
  repeat:!!c.repetition_review,timing:c.timing_review&&timingHelpKey(c),suggestion:sugOf(c),color:shade(c)};
 renderedRows.set(c.id,{row,c,index:i,no:numberOf(c,i),view});
 return ta;
}
function sameRow(v,c){
 return v&&v.ch===rowChannel(c)&&v.start===c.start&&v.end===c.end&&v.text===c.text&&v.orig===c.orig&&v.spk===c.spk&&v.st===c.st&&
  v.ovl===c.ovl&&v.repOf===c.repOf&&v.repeat===!!c.repetition_review&&v.timing===(c.timing_review&&timingHelpKey(c))&&
  v.suggestion===sugOf(c)&&v.color===shade(c);
}
function invalidateRow(id){const entry=renderedRows.get(id);if(entry)entry.view=null;}
// What every row depends on, beside its line and its channel. Where the browser fits the text boxes itself (field-sizing, transcript.css)
// no height is measured: then the rows stay when the list gets another width, and compact ones when a line before them comes or goes.
const measured=!globalThis.CSS?.supports?.('field-sizing','content'),compactRows=()=>measured&&list.classList.contains('compact');
function layoutKey(){return [VDRI18n.getLocale(),OFS(),measured&&list.clientWidth,compactRows()].join('|')}
/** Takes a row out of the list. One that shows more than its line (selected, played, typed, just moved) is written anew when it comes back. */
function takeOut(id,entry){
 list.removeChild(entry.row);
 if(entry.lit||id===active||id===marked||id===typedId||currentIds.includes(id))entry.view=null;
 if(CH.some(ch=>indexFor(linesOn(ch)).positions.has(id)))aside.set(id,entry);   // the line is still in the case
}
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
 const shown=indices.length,selection=document.getSelection?.(),same=force!==true&&!!listLayout&&listLayout===layoutKey();
 if(!same)aside.clear();
 // While a filter or search hides lines, say how many are shown and offer a way back.
 const filtering=f!=='all'||!!q,shownNote=$('edFilterShown');
 $('edFilterNote').hidden=!filtering;
 if(filtering){shownNote.dataset.i18n='ui.filterShown';shownNote.dataset.i18nParams=JSON.stringify({shown,total:arr.length-outside});shownNote.textContent=ui('ui.filterShown',{shown,total:arr.length-outside});}
 let reuse=same&&visible.size===shown&&
  list.children.length===renderedRows.size+(outsideNote?1:0)&&(!selection||selection.isCollapsed);
 // During a search keep the existing elements for a strict subset. Check
 // positions, values and the count in the outside-window note before
 // removing any rows. Edits and moves take the general render path below.
 if(narrow&&reuse&&shown&&list.removeChild&&
    (outside?outsideNote?.dataset.i18nParams===JSON.stringify({count:outside}):!outsideNote)&&
    indices.every(i=>{
     const c=arr[i],old=renderedRows.get(c.id);
     return old&&old.c===c&&old.index===i&&sameRow(old.view,c);
    })){
  for(const [id,entry] of renderedRows)if(!visible.has(id)){takeOut(id,entry);renderedRows.delete(id);}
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
 // there: the rows that stay, in their order. The list itself is not asked for its nth row: after every change it counts them all again.
 let there=[],next=0;
 if(reuse)for(const [id,entry] of renderedRows){
  if(visible.has(id)){there.push(entry.row);continue;}
  if(!list.removeChild){reuse=false;there=[];break;}
  takeOut(id,entry);
 }
 const prior=reuse?renderedRows:null,fields=[],changed=[],placed=new Set();
 if(!prior)list.innerHTML='';
 renderedRows=new Map();
 const reset=new Set([...currentIds,marked,active]),compact=compactRows();
 for(let pos=0;pos<shown;pos++){
  const i=indices[pos],c=arr[i],entry=prior?.get(c.id)||aside.get(c.id),row=entry?.row||document.createElement('div');
  const no=numberOf(c,i);
  aside.delete(c.id);
  if(entry&&!reset.has(c.id)&&(!compact||entry.no===no)&&sameRow(entry.view,c)){
   if(entry.no!==no)row.querySelector('.eno').textContent='#'+no;
   entry.index=i;entry.no=no;entry.c=c;renderedRows.set(c.id,entry);
  }else{
   fields.push(fillRow(row,c,i));
   if(prior)changed.push(c.id);
  }
  while(placed.has(there[next]))next++;
  if(there[next]===row){next++;continue;}
  placed.add(row);
  if(there[next])list.insertBefore(row,there[next]);else list.appendChild(row);
 }
 // The list has a stable scrollbar gutter. Measure the same natural heights
 // together before any height write can invalidate the next measurement.
 const heights=fields.map(ta=>ta.scrollHeight+2);
 listLayout=visible.size===shown?layoutKey():null;
 fields.forEach((ta,i)=>{ta.style.height=heights[i]+'px'});
 if(!shown){const others=arr.length?null:unheard(),key=arr.length>outside?'noFilteredRecords':others?.channels.length?'noRecordsHere':'noRecords',
  params=key==='noRecordsHere'?{channel:heardOn().join('・'),others:others.channels.join('・'),count:others.count}:{};
  list.innerHTML='<div class="empty" data-i18n="editor.'+key+'" data-i18n-params="'+esc(JSON.stringify(params))+'">'+esc(tr(key,params))+'</div>';}
 if(outside){const n=document.createElement('div');n.className='note';n.dataset.i18n='editor.outsideRecords';n.dataset.i18nParams=JSON.stringify({count:outside});n.style.margin='4px 2px';n.textContent=tr('outsideRecords',{count:outside});list.prepend(n);outsideNote=n}
 marked=active;list.scrollTop=keepTop;const ar=renderedRows.get(active)?.row;if(ar)scrollCueRow(ar);
 finishRender(!prior,changed);
}
function finishRender(rebuilt,changed){
 lastCur=null;playbackRows(rebuilt,changed);updProg();drawStrip();updTool();drawWave();renderComposer();queueBackToPlay();
}
function updRow(c){invalidateRow(c.id);const r=renderedRows.get(c.id)?.row;if(!r)return;const i=indexFor(listed()).positions.get(c.id);const ta=r.querySelector('.tx'),v=ta.value,focused=document.activeElement===ta,ss=ta.selectionStart;
 r.className='er'+(c.ovl?' ovl':'')+(c.id===active?' act':'');r.style.setProperty('--c',shade(c));setRowHTML(r,rowHTML(c,i));const t2=r.querySelector('.tx');t2.value=v;autosize(t2);if(focused){t2.focus();t2.setSelectionRange(ss,ss)}playbackRows(false,c.id);updProg()}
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
 $('edprog').textContent=ui(total===1?'review.progressOne':'review.progress',{channel:heardOn().join(tr('channelAnd')),total})+(fresh?tr('newCount',{count:fresh}):'')+(unk?tr('unknownCount',{count:unk}):'');
 // Lines on channels not heard now are not in the list: say so, and offer to hear and list them too.
 const others=unheard();$('edOthers').hidden=!others.channels.length;
 if(others.channels.length){$('edOthers').textContent=tr('otherLines',{channels:others.channels.map(named).join('・'),count:others.count});$('edOthers').title=tr('otherLinesHelp');}
 $('edbar').style.width=(imported?(imported-left)/imported*100:0)+'%';
 $('edbarBox').hidden=$('nextReview').hidden=$('reviewPlay').hidden=!left;
}
function select(id,scroll){if(typingCue&&typingCue.id!==id)flushTyping();if(composeEntry&&id!==composeEntry.id)finishCompose();composerSelected=false;active=id;reframe();setTimeout(drawWave,0);
 if(marked!==id)renderedRows.get(marked)?.row.classList.toggle('act',false);
 const r=renderedRows.get(id)?.row;marked=id;r?.classList.toggle('act',true);updTool();drawStrip();
 if(scroll&&r)scrollCueRow(r,true);else if(r&&tool.parentNode===r)scrollCueRow(r)}
function timingLabel(){const c=find(active);$('tlabel').textContent=c?(tr('timeRange',{start:fmtLT(c.start),end:fmtLT(c.end)})+' · '+tr('seconds',{seconds:(c.end-c.start).toFixed(1)})):'';}
// The selected line's actions sit inside that line, so selecting never pushes the list down.
// Without a shown selection the toolbar waits, hidden, in the panel header.
const tool=$('edtool'),toolHome=$('edtoolHome'),joins=[...tool.querySelectorAll?.('[data-a^=merge]')||[]];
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
// Only the selected, unconfirmed line needs a map. Playback ticks update the part number without reading it again.
const listenParts=$('edJoin');
let partsCue=null,partCount=0;
function reviewParts(c){
 return c?.timing_review?.reason==='srt_join'?SRT.joinedParts(c,{receipts:ctx.exports?.(),recordingId:ctx.recordingId,
  channels:CH,channel:chOf(c.id),same:SAME,t0:T0,duration:ctx.dur}):[];
}
function partsLabel(){
 if(!partCount)return;
 const index=piece.partOf(active);
 listenParts.textContent=tr(index?'restartParts':'listenParts',{index,count:partCount});
}
function offerParts(c,parts){
 if(partsCue&&(partsCue!==c||!parts.length))piece.forgetParts();
 partsCue=parts.length?c:null;partCount=parts.length;
 listenParts.hidden=!partCount;partsLabel();
}
listenParts.onclick=e=>{
 if(e?.detail>1)return;
 const c=find(active),parts=reviewParts(c);
 offerParts(c,parts);
 if(!parts.length)return;
 finishCompose();if(reviewLine===c)textBox(c)?.focus({preventScroll:true});
 piece.listen(c.id,parts);startPlaying();
};
function updTool(){const c=find(active),pending=reviewLine||parkedLine;
 if(pending&&(pending!==c||!HEARD.open(c)||composerSelected||!renderedRows.has(c.id)))stopReview();
 offerParts(c,reviewParts(c));placeTool();
 $('ts').value=c?fmtT2(c.start):'';$('te').value=c?fmtT2(c.end):'';timingLabel();
 const unclear=!!c&&HEARD.mark(c)==='unclear',mark=$('edUnclear');mark.classList.toggle('on',unclear);mark.setAttribute?.('aria-pressed',String(unclear));
 $('edConfirm').hidden=!c||!HEARD.open(c)||!!c.timing_review&&c.timing_review.reason!=='srt_join';
 const lines=c?linesOn(chOf(c.id)):[],at=lines.indexOf(c);for(const b of joins)b.disabled=!onPage(lines[at+(b.dataset.a==='merge'?1:-1)]);}
/** A line of the list below; null for one outside the period or hidden by the search or the filter. */
function onPage(c){return c&&renderedRows.has(c.id)?c:null;}
function playCue(c){finishCompose();if(reviewLine===c)textBox(c)?.focus({preventScroll:true});
 if(piece.plays(c.id)){au.pause();return}select(c.id);piece.take(c.id,PIECE.before(c),PIECE.after(c));startPlaying()}
function moveToCue(c){finishCompose();piece.free();au.currentTime=PIECE.before(c);}
function playFromCue(c){finishCompose();select(c.id);piece.free();au.currentTime=PIECE.before(c);startPlaying();}
function startPlaying(){
 try{Promise.resolve(au.play()).catch(error=>flash(()=>ui('playback.error',{message:errorText(error)})));}catch(error){flash(()=>ui('playback.error',{message:errorText(error)}));}}
// One line, a part of the sound or what was just heard, played by itself and repeated (piece.js).
const piece=PIECE.create({au,end:ctx.dur||Infinity,line:find,heard:justHeard,jump:nudgeTo,stepped,play:startPlaying,
 changed:on=>{const b=$('edcRepeat');b.classList.toggle('on',on);b.setAttribute?.('aria-pressed',String(on));}});
// What to hear again when no piece is being played: the line being typed or changed, or the sound that the next line would get, as shown beside the button.
function justHeard(){
 const c=composeCue()||(editingLine()?find(active):null);
 if(c){const room=PIECE.around(c);return [c.start-room,(c===composeCue()?times.endOf(composeEntry,c):c.end)+room];}
 const t=au.currentTime||0;return times.next()||times.lastTurn()||[Math.max(0,t-5),Math.max(t,2)];
}
function togglePlay(){
 if(reviewLine){
  textBox(reviewLine)?.focus({preventScroll:true});
  if(au.paused&&!piece.bounded){playReview(reviewLine);return;}
 }
 if(au.paused){au.play()}else{au.pause()}}
// Esc first closes an open menu, panel or help sheet; only then does it pause or resume.
const OPEN_PANELS='details.popover[open],#layoutMenu[open],#sessionDetails[open],.area-menu[open],#seekLegend[open],#soundBox[open],#radarAbout[open],#about[open],#exportOptions[open],#importOptions[open]';
function closeOpenPanels(){const focus=document.activeElement;let closed=false;
 for(const d of document.querySelectorAll?.(OPEN_PANELS)||[]){if(d.open!==true)continue;if(d.contains?.(focus))d.querySelector('summary')?.focus();d.open=false;closed=true;}
 const tc=$('tcpanel');if(tc?.hidden===false){if(tc.contains?.(focus))$('tcbtn')?.focus();$('tcbtn')?.click();closed=true;}
 return closed;}
/** @type {typeof import('./view_util.js')} */
const UTIL=typeof module!=='undefined'&&module.exports?require('./view_util.js'):root.VDRViewUtil;
UTIL.watchSpace(document);
const TICK=/^(?:range|checkbox|radio|button)$/; // controls that no letter is typed into
function playIcons(){playbackRows(false,[]);const t=$('edpp');if(t){
 const replay=reviewLine&&au.paused&&!piece.bounded;
 t.dataset.i18n=!au.paused?'ui.pause':replay?'ui.reviewReplay':'ui.resume';t.textContent=ui(t.dataset.i18n);
 t.dataset.i18nTitle=replay?'ui.reviewReplay':'ui.toggleHint';t.title=ui(t.dataset.i18nTitle);
}}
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
list.addEventListener('click',e=>{const pointer=cuePointer;cuePointer=null;if(tool.contains?.(e.target)||e.detail>1&&e.target.closest('button'))return;const r=e.target.closest('.er');if(!r)return;const c=find(+r.dataset.id);if(!c)return;
 const wasPlaying=!au.paused; // selecting a different line stops any joined parts first
 if(+r.dataset.id!==active||composerSelected)select(c.id);
 if(e.target.closest('[data-a=play]')){playCue(c);return;}if(e.target.closest('[data-a=acc]')){acceptSug(c);return;}
 const pick=e.target.closest('[data-a=spk],[data-a=ch]');if(pick){openRowMenu(pick.dataset.a,c,pick);return;}
 const tag=e.target.closest('.est,.eflag[data-a]')?.dataset.a;
 if(tag){
  if(tag==='new'){if(reviewLine===c)doneWith(c);else confirmCue(c);}
  else if(tag==='unclear')toggleUnclear(c);else toggleOverlap(c);
  return;
 }
 const text=e.target.closest('.tx');
 if(e.target.closest('button,input,select,a')||pointer?.wasEditing||pointer?.dragged||e.detail>1||e.shiftKey||e.ctrlKey||e.metaKey||e.altKey||
  (text&&text.selectionStart!==text.selectionEnd))return;
 if(reviewLine===c&&text)return; // putting the caret in this line should not start continuous playback
 if(wasPlaying)playFromCue(c);else moveToCue(c);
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
 // A line that follows a number of the transcriber: the choice is for all of them until they have a name, and for this one from then on.
 const same=kind==='spk'?SPEAKERS.group(c,linesOn(chOf(c.id))):[],all=same.length>1&&SPEAKERS.unnamed(c);
 const items=kind==='ch'?heardOn().map(ch=>({v:ch,label:chName(ch),on:ch===chOf(c.id)})):
  spks.map((s,i)=>({v:s,label:(i<9?(i+1)+'　':'')+s,on:c.spk===s,color:color(s)})).concat([{v:'',label:tr('clearSpeaker'),on:!c.spk,color:''}]);
 rowMenu.setAttribute('aria-label',kind==='ch'?ui('ui.channel'):tr('chooseSpeaker'));
 // From the typing box with nothing typed it is about the line just recorded, which stands above the names.
 rowMenu.innerHTML=(typing&&!composeCue()?'<div class="note" role="presentation">'+esc(tr('lastLine',{line:brief(c,24)}))+'</div>':'')+
  (same.length>1?'<div class="whom" role="group">'+[[true,tr('speakerAll',{group:c.srt_speaker_group,count:same.length})],[false,tr('speakerOne')]].map(([v,label])=>'<button type="button" role="menuitemradio" aria-checked="'+(v===all)+'" data-all="'+v+'">'+esc(label)+'</button>').join('')+'</div>':'')+items.map(it=>'<button type="button" role="menuitemradio" aria-checked="'+it.on+'" data-v="'+esc(it.v)+'"'+(it.color?' style="--c:'+it.color+'"':'')+'>'+esc(it.label)+'</button>').join('')+
  (kind==='spk'?'<div class="new"><input maxlength="1000" placeholder="'+esc(tr('newSpeaker'))+'" aria-label="'+esc(tr('newSpeaker'))+'"></div>':'');
 rowMenuFor={id:c.id,kind,typing,anchor,all,top:0};rowMenu.hidden=false;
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
 (rowMenu.querySelector('[aria-checked=true][data-v]:not([data-v=""])')||rowMenu.querySelector('button[data-v]'))?.focus({preventScroll:true});}
rowMenu.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||!rowMenuFor)return;
 if(b.dataset.all){rowMenuFor.all=b.dataset.all==='true';for(const x of rowMenu.querySelectorAll('[data-all]'))x.setAttribute('aria-checked',String(x===b));return;}
 pickInMenu(b.dataset.v,e.detail);});
function pickInMenu(v,mouse){
 const {id,kind,typing,all}=rowMenuFor,c=find(id);closeRowMenu(false);if(!c)return;
 const give=all?setSpkAll:setSpk;
 if(typing){give(v,c);return;}
 if(active!==id)select(id);
 if(kind==='ch')moveLine(c,v);else give(v,c);
 if(reviewLine===c){textBox(c)?.focus({preventScroll:true});return;}
 // Chosen with the mouse, the next key plays or types; with the keyboard, the focus stays on the line.
 if(mouse)compose.focus({preventScroll:true});else renderedRows.get(id)?.row.querySelector('[data-a='+kind+']')?.focus({preventScroll:true});}
rowMenu.addEventListener('keydown',e=>{
 const field=e.target?.tagName==='INPUT'?e.target:null; // a new name
 if(field&&(e.isComposing||e.keyCode===229))return;
 if(field&&e.key==='Enter'){e.preventDefault();e.stopPropagation();if(field.value.trim())pickInMenu(speakerNamed(field.value.trim()),0);return;}
 if(!field&&rowMenuFor&&/^[1-9]$/.test(e.key)&&!e.altKey&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopPropagation();
  if(rowMenuFor.kind==='ch'||+e.key<=spks.length)rowMenu.querySelectorAll('button[data-v]')[+e.key-1]?.click();return;}
 if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();e.stopPropagation();closeRowMenu(true);return;}
 if(e.key==='ArrowDown'||e.key==='ArrowUp'||!field&&(e.key==='Home'||e.key==='End')){e.preventDefault();e.stopPropagation();
  const all=[...rowMenu.querySelectorAll('button,input')],i=all.indexOf(document.activeElement);
  const next=e.key==='Home'?0:e.key==='End'?all.length-1:(i+(e.key==='ArrowDown'?1:-1)+all.length)%all.length;all[next]?.focus();}});
document.addEventListener('pointerdown',e=>{if(!rowMenu.hidden&&!rowMenu.contains(e.target)&&!e.target.closest?.('[data-a=spk],[data-a=ch],#edcSpeaker'))closeRowMenu(false);},true);
// Selecting a lower line moves the list, and that is told only after the menu has opened: it closes once its label moves away from it.
list.addEventListener('scroll',()=>{if(rowMenuFor&&Math.abs(rowMenuFor.anchor.getBoundingClientRect().top-rowMenuFor.top)>1)closeRowMenu(false);},{passive:true});
function acceptSug(c){const g=sugOf(c);if(!g){flash(()=>tr('noSuggestion'));return}snapCue(c);SPEAKERS.setOne(c,g.spk);save();updRow(c);drawStrip()}
list.addEventListener('input',e=>{
 if(!e.target.classList.contains('tx'))return;
 revised=true;invalidateRow(+e.target.closest('.er').dataset.id);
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
 UNDO.push({active,stretch:times.keep(ch),...edit,ch});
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
 stopReview();
 if(!heardOn().includes(u.ch)){sel.value=u.ch;sel.dispatchEvent(new Event('change'));}
 const before=snapshotCues(linesOn(u.ch));
 if(u.cue){
  // Text, speaker or mark: the times are not part of the step.
  const arr=linesOn(u.ch),index=arr.findIndex(c=>c.id===u.cue.id);
  if(index>=0)arr[index]={...u.cue,start:arr[index].start,end:arr[index].end};
 }else state[u.ch]=u.added?linesOn(u.ch).filter(c=>c.id!==u.added):u.data;
 for(const [ch,previous] of u.related||[])state[ch]=previous;
 if(u.held&&leftAs===u.held.after){leftAs=u.held.before;keepLeft();}
 if(!u.cue){times.restore(u);for(const ch of [u.ch,...(u.related||[]).map(([ch])=>ch)])sortCues(ch);}
 together=null;
 active=u.active;composerSelected=false;
 save({from:'undo'});render();
 if(active)select(active,true);
 if(editing&&active)renderedRows.get(active)?.row.querySelector('.tx')?.focus({preventScroll:true});
 const [key,c,count]=LINES.undone(before,linesOn(u.ch)),line=c?brief(c,16):'';flash(()=>tr(key,{line,count}));
}
// Lines that read back one that is gone, on any channel. Those of another channel as they were belong to the same step back.
function relink(gone,instead=null){
 const step=UNDO.at(-1);
 LINES.relink(state,gone,instead,(ch,arr)=>{if(ch!==step.ch)(step.related??=[]).push([ch,snapshotCues(arr)]);});
}
function showMark(c){save();updRow(c);updTool();drawStrip();renderComposer();}
// The person has listened to this line and it is right.
function confirmCue(c){
 // A subtitle crossing a cut can have two correct endpoints. A placeholder cannot.
 if(c.timing_review){
  if(c.timing_review.reason!=='srt_join'){flash(()=>tr('adjustTiming'));return;}
  if(!confirm(tr('confirmJoin')))return;
 }
 if(!HEARD.open(c))return;
 snapCue(c);
 if(c.timing_review){c.timing_origin={...c.timing_review,resolution:'time_confirmed_in_editor'};delete c.timing_review;}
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
// ---- 本句操作 ----
// What the buttons do to the lines is in lines.js. Here is one entry for each: it gives back the line to show and what to say, or
// nothing when there was nothing to do; then it has said why, and there is no step to take back.
const nextId=()=>uid++,refuse=(key,params)=>{UNDO.pop();flash(()=>tr(key,params));};
const textBox=c=>list.querySelector('.er[data-id="'+c.id+'"] .tx'),soundOf=ch=>({env:ENV[ch]||[],rate:ENVD.rate});
// Where the text is to be split, while the time is looked for: a click on the waveform draws the line anew and loses the caret.
let splitAt=null;
function joinNext(arr,first){
 const keep=arr[first],gone=arr[first+1];
 LINES.join(keep,gone,state,seconds=>isoAt(T0+seconds));
 arr.splice(first+1,1);relink(new Set([gone.id]),keep);active=keep.id;
 return {show:keep};
}
const EDITS={
 setS({c,now}){touched(c);const whole=LINES.startAt(c,now,ctx.dur||Infinity);return {sort:true,say:()=>tr(whole?'lineMoved':'startSet',{time:fmtTenth(c.start)})};},
 setE({c,now}){
  if(now<c.start+0.1)return refuse('endTooEarly');
  touched(c);c.end=now;return {say:()=>tr('endSet',{time:fmtTenth(c.end)})};
 },
 trim({c,ch}){
  if(!LINES.trim(c,soundOf(ch)))return refuse('trimNoActivity');
  return {sort:true,show:c,still:true,say:()=>tr('trimDone')};
 },
 split({c,arr,i,now}){
  const text=c.text||'';
  let at=textBox(c)?.selectionStart??null;
  if(at!=null&&(at<=0||at>=text.length)&&splitAt?.id===c.id)at=splitAt.at;
  at=LINES.cutAt(text,at);
  if(at<=0||at>=text.length)return refuse('splitCaret');
  if(now<=c.start+0.05||now>=c.end-0.05){
   refuse('splitSuggested');
   splitAt={id:c.id,at};au.pause();au.currentTime=c.start+(c.end-c.start)*(at/text.length);drawWave();
   return;
  }
  const rest=LINES.split(c,at,now,nextId);
  arr.splice(i+1,0,rest);
  return {sort:true,show:rest};
 },
 auto({c,arr,i}){
  const parts=LINES.bySentence(c,nextId);
  if(!parts)return refuse('noPunctuation');
  arr.splice(i,1,...parts);
  return {sort:true,show:c,say:()=>tr('splitPunctuation',{count:parts.length})};
 },
 wsplit({c,arr,i,ch}){
  const {count,sentences,lines}=LINES.bySound(c,arr.filter(o=>o!==c),soundOf(ch),ctx.dur||Infinity,nextId);
  if(!lines)return refuse('waveNotSplit',{count});
  arr.splice(i,1,...lines);
  return {sort:true,show:c,say:()=>tr('waveSplitDone',{count,parts:sentences,warning:sentences!==count?tr('splitMismatch'):''})};
 },
 extract({c,arr,now}){
  const box=textBox(c),own=LINES.extract(c,box?[box.selectionStart,box.selectionEnd]:[0,0],now,arr.filter(o=>o!==c),ctx.dur||Infinity,nextId);
  if(!own)return refuse('extractSelect');
  arr.push(own);
  return {sort:true,show:own,say:()=>tr('extractDone')};
 },
 rep({c,arr,i,now}){const said=LINES.readback(c,now,ctx.dur||Infinity,nextId);arr.splice(i+1,0,said);return {sort:true,show:said,say:()=>tr('readbackAdded')};},
 above({c,arr,i}){const all=listed(),own=LINES.above(c,all[all.indexOf(c)-1],nextId);arr.splice(i,0,own);return {sort:true,show:own,type:true};},
 dup({c,arr,i}){const other=LINES.overlap(c,nextId);arr.splice(i+1,0,other);return {show:other,type:true};},
 mergeP:({arr,i})=>joinNext(arr,i-1),
 merge:({arr,i})=>joinNext(arr,i),
 del({c,arr,i,ch}){times.deleting(c,ch);arr.splice(i,1);relink(new Set([c.id]));active=null;return {};},
 add({arr}){
  const last=ctx.dur||Infinity,start=Math.min(au.currentTime||0,Math.max(0,last-0.4)),c=LINES.blank(nextId(),{start,end:Math.min(start+2,last)});
  arr.push(c);
  return {sort:true,show:c,type:true};
 },
};
// What the two buttons that follow the sound look at. Sound that was not played yet is read first; then the button does its work,
// unless the line was left or changed meanwhile.
const SOUND_FOR={trim:c=>[c.start,c.end],wsplit:c=>[c.start-0.6,c.end+0.8]};
let soundRead=null;
async function readSound(a,c,ch,[from,to]){
 const mine=soundRead={},shown=()=>[c.start,c.end,c.text].join(),before=shown();
 flash(()=>tr('soundReading'));
 try{await ctx.analyse?.([ch],from,to);}catch{/* said below */}
 if(soundRead!==mine||find(active)!==c||composeEntry||writingIME||shown()!==before)return;
 if(rangeKnown(ch,from,to))act(a);else flash(()=>tr('soundUnread'));
}
function act(a){
 finishCompose();flushTyping();
 const c=find(active);
 if(!c&&a!=='add'){flash(()=>ui('action.chooseCue'));return;}
 if(a==='clip'||a==='clipE'){handIn.clip(c,chOf(c.id),a==='clipE');return;}
 const ch=a==='add'?lineChannel():chan(),arr=linesOn(ch),i=arr.indexOf(c),beside=onPage(a==='merge'?arr[i+1]:a==='mergeP'?arr[i-1]:null);
 // The time of an imported line is settled first: what is made of it would take the wrong time along.
 if(!['setS','setE','del','add'].includes(a)&&(c.timing_review||beside?.timing_review)){flash(()=>tr('timingFirst'));return;}
 const heard=SOUND_FOR[a]?.(c);
 if(heard&&!rangeKnown(ch,...heard)){readSound(a,c,ch,heard);return;}
 if((a==='merge'||a==='mergeP')&&!beside)return;
 if(a==='del'&&!confirm(ui('action.confirmDeleteCue')+'\n'+brief(c)))return;
 snap(ch);
 setTimeout(drawWave,0);
 const done=EDITS[a]({c,arr,i,ch,now:au.currentTime});
 if(!done)return;
 if(done.sort)sortCues(ch);
 render();
 if(done.show)select(done.show.id,!done.still);
 if(done.type)textBox(done.show)?.focus();
 if(done.say)flash(done.say);
 save();
 if(reviewLine&&reviewLine===c)textBox(c)?.focus({preventScroll:true});
}
// A double click counts once: a mark would go on and off again, and the second press of one on a line lands on whatever button came up there.
$('edtool').addEventListener('click',e=>{const b=e.target.closest('button');if(!b||e.detail>1)return;if(b.dataset.mark){const c=find(active);if(c)(b.dataset.mark==='unclear'?toggleUnclear:doneWith)(c);return}if(b.dataset.a)act(b.dataset.a)}); // playing on is no edit
// Undo leaves the cursor where it was, in a line or in the typing box.
$('edundo').addEventListener('mousedown',e=>e.preventDefault());
// The open options would cover the line that is added.
$('edadd').onclick=()=>{$('viewOptions').open=false;act('add')};$('edundo').onclick=undo;$('edpp').onclick=togglePlay;
// Direct entry is already a real, channel-bound cue while typing. There is no
// separate unsaved draft that could be omitted by save/export or a channel jump.
function composeCue(){return !composeEntry?null:heardOn().includes(composeEntry.ch)?find(composeEntry.id):linesOn(composeEntry.ch).find(c=>c.id===composeEntry.id);}
// What was set while the line was still being typed is undone by itself later: those steps get the finished text, and the speaker
// that was typed with it.
function finishSteps(c,who){
 const from=UNDO.findLastIndex(u=>u.added===c.id);
 if(from>=0)for(const u of UNDO.slice(from+1)){
  if(u.cue?.id===c.id){Object.assign(u.cue,{text:c.text},who);continue;}
  const old=u.data?.find(x=>x.id===c.id);if(!old)continue;
  Object.assign(old,{text:c.text},who);
  const s=times.keep(composeEntry.ch);
  if(composeEntry.loose)old.end=times.endOf(composeEntry,old,true);
  else if(s&&u.stretch){Object.assign(u.stretch,{phrases:s.phrases,before:s.before});u.typing=true;}
 }}
// ---- 略過靜音與逐段播放（stretch.js） ----
// Its jumps leave the line being typed open, as the step buttons do.
const tracks=()=>heardOn().map(ch=>({env:ENV[ch]||[],known:KNOWN(ch)}));
const steps=STRETCH.create({au,rate:ENVD.rate,end:ctx.dur||au.duration||0,tracks,
 analyse:(a,b,signal)=>ctx.analyse?ctx.analyse(heardOn(),a,b,signal):Promise.resolve(),jump:t=>nudgeTo(t),busy:()=>piece.bounded,
 typing:()=>!!composeEntry,over:()=>flash(()=>tr('nothingMore')),changed:()=>renderComposer()});
// Use only the sound already read for playback and waveforms. Never scan more than an hour on a long recording.
let estimateSecond=-1;
function listeningTime(progress=false){
 const t=au.currentTime||0,second=Math.floor(t);
 if(progress&&estimateSecond===second)return;
 estimateSecond=second;
 const box=$('skipEstimate'),enabled=steps.mode==='skip',duration=ctx.dur||au.duration||0;
 $('skipSilence').checked=enabled;
 if(steps.mode==='parts'||t>=duration){box.hidden=true;return;}
 let end=Math.min(t+3600,duration);
 for(const ch of heardOn()){
  // A lost audio frame can have a waveform bin even though the sound is missing.
  const gap=nearby(GAPS(ch),t,end).find(([a,b])=>b>t&&a<end);
  if(gap)end=gap[0];
 }
 const plan=STRETCH.estimate({tracks:tracks(),rate:ENVD.rate,t,end});
 if(!plan||plan.until-t<1||!enabled&&plan.until-t-plan.seconds<STRETCH.REST){box.hidden=true;return;}
 const span=elapsed(plan.until-t,0),time=elapsed(Math.max(1,plan.seconds/(au.playbackRate||1)),0);
 $('skipTime').textContent=plan.seconds?tr(plan.until<duration?'skipAhead':'skipRest',{span,time}):tr('skipAll',{span});
 box.hidden=false;
}
// ---- 剛聽到的那段話 ----
// A new line takes the time of the speech just heard on its channel and not typed yet, not of the first keystroke.
// Several lines typed for the same stretch share it by the length of their text (typed.js, heard.js).
// A new line goes to the channel chosen in the menu, or to another one heard, picked above the typing box until another is
// picked or chosen; where only a third one has speech for it, there (typed.js). The very next line goes where it was picked for.
let picked=null,held=false,readbackOf=null;
const lineChannel=()=>times.goesTo();
const times=TYPED.create({channels:heardOn,channel:()=>picked&&heardOn().includes(picked)?picked:sel.value,held:()=>held,lines:linesOn,nextId:()=>uid,sound:ch=>({env:ENV[ch],known:KNOWN(ch),tones:ctx.tones?.(ch)}),
 rate:ENVD.rate,end:ctx.dur||Infinity,now:()=>au.currentTime||0,playing:()=>!au.paused,replay:piece.replay,steps});
function renderChannels(ch){const box=$('edcomposeCh'),on=heardOn(),many=on.length>1,key=many?on.join('|')+'|'+ch+'|'+VDRI18n.getLocale():'';
 if((box.dataset.key||'')===key)return;
 box.dataset.key=key;box.hidden=!many;
 box.innerHTML=many?on.map(x=>'<button type="button" data-ch="'+esc(x)+'" aria-pressed="'+(x===ch)+'" title="'+esc(chName(x))+'">'+esc(named(x))+'</button>').join(''):'';}
const brief=(c,max=40)=>{const said=(c.text||'').trim();return fmtLT(c.start)+' '+(said.length>max?said.slice(0,max)+'…':said);};
function renderComposer(){
 const hint=steps.stopped?'ui.typeNext':'workbench.typePlaceholder';
 if(compose.dataset.i18nPlaceholder!==hint){compose.dataset.i18nPlaceholder=hint;compose.placeholder=ui(hint);}
 // With nothing typed yet, show the time the next line would get.
 const c=composeCue(),ch=c?composeEntry.ch:lineChannel(),next=c?null:times.next();renderChannels(ch);
 const start=c?c.start:next?next[0]:Math.max(0,au.currentTime||0),end=c?times.endOf(composeEntry,c):next?next[1]:null;
 const target=composerTarget();
 const said=(target?.text||'').trim(),back=$('edcReadback');back.disabled=!said;
 back.title=said?tr('readbackOf',{line:brief(target)}):ui('ui.readbackHint');
 for(const [id,on] of [['edcOverlap',!!target?.ovl],['edcUnclear',!!target&&HEARD.mark(target)==='unclear']]){const b=$(id);b.disabled=!target;b.classList.toggle('on',!!on);b.setAttribute?.('aria-pressed',String(on));
  const hint=ui(id==='edcOverlap'?'ui.overlapNow':'ui.unclearHint');b.title=target&&!c&&said?tr('markLine',{hint,line:brief(target)}):hint;}
 const box=$('edcomposer');box.dataset.channel=ch;box.dataset.start=String(start);box.dataset.end=end==null?'':String(end);
 $('edcomposeTime').textContent=tr('goesAt',{time:fmtLT(start)+(end==null?'':' → '+fmtLT(end))});
 // With nothing typed it is the speaker of the line just recorded, and says so: the next line begins without one.
 const speaker=$('edcSpeaker'),spk=target?.spk;speaker.disabled=!target;speaker.textContent=!spk?ui('ui.speaker'):c?spk:tr('lastLine',{line:spk});speaker.classList.toggle('on',!!spk);
 speaker.title=target&&!c?tr('markLine',{hint:tr('chooseSpeaker'),line:brief(target)}):tr('chooseSpeaker');
 $('edcomposeTime').title=tr(c?'composeRange':'composeAnchor')+(end==null?fmtDate(start,OFS()):tr('timeRangeLong',{start:fmtDate(start,OFS()),end:fmtDate(end,OFS())}));
 $('edcomposeAdd').disabled=!compose.value.trim()||composeIME;}
function dropDraft(){const entry=composeEntry;if(!entry)return;composeEntry=null;nudgeAt=null;
 // The steps after its first letter are about this line only (its speaker, mark or overlap), so they go with it.
 const step=UNDO.findLastIndex(u=>u.added===entry.id),[u,...later]=step>=0?UNDO.splice(step):[],whole=later.find(x=>x.data);
 state[entry.ch]=(whole?whole.data:linesOn(entry.ch)).filter(c=>c.id!==entry.id);
 for(const [ch,previous] of whole?.related||[]){state[ch]=previous;stale(ch);}
 if(u)times.restore(u);stale(entry.ch);
 if(active===entry.id){active=null;composerSelected=false;}
 save();render();}
function finishCompose(refresh=true){const c=composeCue();if(!composeEntry)return;
 if(c&&!(c.text||'').trim()){dropDraft();compose.value='';composeBlurred=false;renderComposer();return;}
 nudgeAt=null;
/** @type {number[]} */
 let moved=[];
 // "Captain: hard to port" names the speaker, unless another one was chosen.
 const by=c&&LINES.saidBy(c.text,spks),who=by&&(!c.spk||c.spk===by.spk)?by:null;
 if(c){if(who)Object.assign(c,who);
  finishSteps(c,who);const before=composeEntry.undo.times||[],placed=times.finish(composeEntry,c);stale(composeEntry.ch);
  moved=before.filter(([id,start])=>{const x=find(id);return !!x&&fmtLT(x.start)!==fmtLT(start);}).map(([id])=>id);
  if(!refresh)for(const {id,start} of placed){const row=renderedRows.get(id)?.row,b=row?.querySelector('.etime'),since=row?.querySelector('.elt');
   if(b)b.textContent='▶ '+fmtLT(start);if(since)since.textContent=fmtT(start);}}
 composeEntry=null;compose.value='';composeBlurred=held=false;
 save();if(refresh)render();else{
  const row=c&&renderedRows.get(c.id)?.row,text=row?.querySelector('.tx');if(text&&text.value!==c.text){invalidateRow(c.id);text.value=c.text;autosize(text);}
  const name=who&&row?.querySelector('.espk');if(name){name.textContent=c.spk;name.style.setProperty('--c',color(c.spk));}
  playbackRows();updProg();drawStrip();drawWave();renderComposer();}
 // A line typed for the same speech has moved others: their new times light up for a moment.
 for(const id of moved){const entry=renderedRows.get(id);if(!entry)continue;entry.lit=true;entry.row.querySelector('.etime')?.classList.add('moved');}}
// Opens a line for what was heard up to that moment, on the channel that new lines go to.
function openLine(text,at,more=/** @type {any} */({})){
 const c=LINES.blank(uid++,{text,...more});
 composeEntry=times.open(c,at,!!more.repOf); // a readback was said with the line it repeats, or since
 rememberEdit(composeEntry.undo);stale(composeEntry.ch);active=c.id;composerSelected=true;
 piece.typing();
}
// Puts the line being typed on another channel heard now; with nothing typed yet, the next line.
function lineTo(ch){
 const e=composeEntry,c=composeCue();
 if(composeIME||!heardOn().includes(ch))return;
 const there=ch===(c?e.ch:lineChannel());picked=ch;held=true;if(there)return;
 if(!c){renderComposer();return;}
 const more={spk:c.spk,st:c.st,...(c.repOf?{repOf:c.repOf}:{})},text=c.text;
 dropDraft();openLine(text,e.at,more);Object.assign(composeEntry,{steps:e.steps,again:e.again});save();render();
}
function moveLine(c,ch){
 const from=chOf(c.id),was=fmtLT(c.start);if(from===ch||!heardOn().includes(ch))return;
 rememberEdit(times.move(c,from,ch));stale(from);stale(ch);save();render();select(c.id,true);
 if(fmtLT(c.start)!==was)flash(()=>tr('movedTo',{channel:ch,time:fmtLT(c.start)}));
}
function inputCompose(){let c=composeCue();
 // A space in the empty box plays or pauses, full-width ones from an input method included.
 if(!c&&!composeIME&&/^[ \u3000]$/.test(compose.value)){compose.value='';togglePlay();}
 if(!c){if(!compose.value.trim()){renderComposer();return;}
  openLine(compose.value,undefined,readbackOf?{repOf:readbackOf}:{});
  // The first line of a case is kept at once.
  if(!composeIME&&uid===2&&Object.values(state).every(arr=>arr.length<2))typingPaused();
  else queueTyping();
  render();
 }else if(!compose.value.trim()){dropDraft();
 }else{c.text=compose.value;const again=times.more(composeEntry,c);stale(composeEntry.ch);queueTyping();if(again)render();
  // Keep native pointer/IME targets alive when composition ends on blur.
  const text=renderedRows.get(c.id)?.row.querySelector('.tx');if(text&&text.value!==c.text){invalidateRow(c.id);text.value=c.text;autosize(text);}renderComposer();}}
compose.addEventListener('input',inputCompose);
compose.addEventListener('compositionstart',()=>{flushTyping();composeIME=true;composeBlurred=false;renderComposer();});
compose.addEventListener('compositionend',()=>{composeIME=false;inputCompose();if(composeBlurred)finishCompose(!cuePointer?.cueId);});
compose.addEventListener('blur',()=>{if(rowMenuFor?.typing)return;
 // The window lost the focus (another program, the second window), not the box: the line goes on when the person comes back.
 if((compose.ownerDocument||document).activeElement===compose){flushTyping();return;}
 if(composeIME){composeBlurred=true;return;}finishCompose(!cuePointer?.cueId);});
compose.addEventListener('keydown',e=>{if(composeIME||e.isComposing||e.keyCode===229)return;
 if(e.key===' '&&!compose.value&&!e.altKey&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopPropagation();if(!e.repeat)togglePlay();return;}
 // Stopped after a stretch, Enter in the empty box goes on as Space does.
 if(e.key==='Enter'&&!e.shiftKey&&!e.altKey){e.preventDefault();e.stopPropagation();if(!compose.value&&steps.stopped){if(!e.repeat)togglePlay();}else finishCompose();}});
$('edcomposeAdd').onclick=()=>{if(!composeIME)finishCompose();compose.focus();};
// An order is often repeated before it is finished. The readback starts as a copy of the line being typed or just
// noted, still open for changes; overlap then puts the two side by side.
function composeReadback(){const c=composerTarget();if(composeIME||!(c?.text||'').trim())return;
 const ch=chOf(c.id),before=picked;finishCompose();picked=ch;held=true;compose.value=c.text;readbackOf=c.id;inputCompose();readbackOf=null;picked=before;held=false;
 compose.focus({preventScroll:true});compose.setSelectionRange?.(compose.value.length,compose.value.length);}
function toggleOverlap(c=composerTarget()){if(!c||composeIME)return;
 const were=new Set(listed().filter(x=>x.ovl).map(x=>x.id)),on=!c.ovl,ch=chOf(c.id);
 rememberEdit(times.overlap(c,ch,composeEntry?.id));stale(ch);save();render();sayMarked('editor.overlap',on,listed().filter(x=>!!x.ovl!==were.has(x.id)));}
for(const [id,run] of /** @type {[string,()=>void][]} */([['edcReadback',composeReadback],['edcOverlap',()=>toggleOverlap()],['edcUnclear',()=>{const c=composerTarget();if(c)toggleUnclear(c);}]])){
 $(id).addEventListener('mousedown',e=>e.preventDefault());$(id).onclick=()=>{if(!composeIME){run();compose.focus({preventScroll:true});}};}
$('edcomposeCh').addEventListener('mousedown',e=>e.preventDefault());
$('edcSpeaker').addEventListener('mousedown',e=>e.preventDefault());
$('edcRepeat').addEventListener('mousedown',e=>e.preventDefault());
$('edcRepeat').onclick=()=>{if(composeIME)return;piece.toggle();if(!inText(document.activeElement))compose.focus({preventScroll:true});};
$('edcSpeaker').onclick=()=>{const c=composerTarget();if(c&&!composeIME)openRowMenu('spk',c,$('edcSpeaker'),true);};
$('edcomposeCh').addEventListener('click',e=>{const b=e.target.closest('[data-ch]');if(b){lineTo(b.dataset.ch);compose.focus({preventScroll:true});}});
// What is heard is typed: playing puts the cursor in the typing box, unless a text field is in use.
const inText=n=>!!n&&(n.isContentEditable||n.tagName==='TEXTAREA'||n.tagName==='INPUT'&&!/^(range|checkbox|radio|button)$/.test(n.type||''));
function readyToType(){if(typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches)return;
 if(!inText(document.activeElement)&&!document.querySelector?.('dialog[open]'))compose.focus?.({preventScroll:true});}
au.addEventListener('play',()=>{
 parkedLine=null;
 if(reviewLine&&!piece.bounded)setReview(null);
 revised=false;if(composeEntry)composeEntry.resumed=true;readyToType();});
// A line clicked to hear it again keeps the cursor for a correction, until more was heard than that line: what is typed then is new.
au.addEventListener('pause',()=>{const text=document.activeElement,c=!revised&&text?.classList?.contains?.('tx')?find(+text.closest('.er').dataset.id):null;
 if(!reviewLine&&c&&times.past({...c,end:PIECE.after(c)}))compose.focus({preventScroll:true});});
for(const id of ['ts','te'])$(id).addEventListener('change',e=>{const c=find(active);if(!c)return;
 // The field shows hundredths, so the end of the recording may be written a little too late.
 const v=parseT(e.target.value),last=Math.max(ctx.dur||Infinity,c.end);
 if(v==null||!Number.isFinite(v)||(id==='ts'?v>=Math.min(c.end,ctx.dur||Infinity):v<=Math.max(c.start,0)||v>last+.005)){flash(()=>tr('invalidRange'));updTool();return}
 snap();if(id==='ts')c.start=v;else c.end=Math.min(v,last);touched(c);sortCues();save();render()});
// The same list and confirmation rules serve silent navigation and listening one line at a time.
// The player only stops. No timer, seek or end-of-line event can advance the review.
const nextReview=$('nextReview'),reviewPlay=$('reviewPlay');
function setReview(c){
 reviewLine=c;
 const key=c?'ui.reviewStop':'ui.reviewPlay',confirmLine=$('edConfirm');
 reviewPlay.setAttribute('aria-pressed',String(!!c));
 reviewPlay.dataset.i18n=key;reviewPlay.textContent=ui(key);
 reviewPlay.dataset.i18nTitle=key+'Hint';reviewPlay.title=ui(key+'Hint');
 confirmLine.dataset.i18n=c?'ui.reviewConfirm':'review.confirm';confirmLine.textContent=ui(confirmLine.dataset.i18n);
 playIcons();
}
function stopReview(keep=false){
 parkedLine=keep?reviewLine:null;
 if(!reviewLine)return;
 setReview(null);piece.free();au.pause();
}
function playReview(c){
 const parts=reviewParts(c);
 if(parts.length)piece.listen(c.id,parts);
 else piece.take(c.id,PIECE.before(c),PIECE.after(c));
 startPlaying();
}
function doneWith(c){
 const listening=reviewLine===c,imported=HEARD.draft({...c,st:0});
 flushTyping();confirmCue(c);
 if(c.timing_review){if(listening)textBox(c)?.focus({preventScroll:true});return;}
 if(nextReview.hidden||!listening&&!imported){
  if(listening)flash(()=>tr('reviewComplete'));
  compose.focus({preventScroll:true});return;
 }
 goReview(listening);
}
nextReview.onpointerdown=reviewPlay.onpointerdown=e=>{if(composeIME||writingIME)e.preventDefault();};
nextReview.onclick=e=>{if(!composeIME&&!writingIME&&!e?.isComposing)goReview(false);};
reviewPlay.onclick=e=>{
 if(composeIME||writingIME||e?.isComposing||e?.detail>1)return;
 if(reviewLine)stopReview(true);else goReview(true);
};
// Only a pending selection can be heard again. The silent button always starts after it.
function goReview(listen){
 finishCompose();flushTyping();
 const ordered=listed().filter(inReviewWindow).sort(byTime);
 const selected=ordered.findIndex(c=>c.id===active),time=au.currentTime||0;
 let first=null,target=null,index=0,count=0;
 for(let i=0;i<ordered.length;i++){
  const cue=ordered[i];if(!HEARD.open(cue))continue;
  count++;if(!first)first=cue;
  if(!target&&(selected>=0?i>selected||listen&&i===selected:cue.end>time)){target=cue;index=count;}
 }
 if(!first){const key=ordered.length?'reviewComplete':'reviewEmpty';flash(()=>tr(key));return;}
 const wrapped=!target;
 if(wrapped){target=first;index=1;}
 if(reviewLine)setReview(null);
 piece.free();cuePointer=null;au.pause();
 const filter=$('edflt'),query=$('edq');
 const resetStatus=filter.value!=='all'&&filter.value!==HEARD.mark(target);
 const resetQuery=!matchesQuery(target,searchable(query.value.trim()));
 if(resetStatus)filter.value='all';
 if(resetQuery)query.value='';
 const selector='.er[data-id="'+target.id+'"] .tx';
 if(resetStatus||resetQuery||!list.querySelector(selector))render();
 select(target.id,true);
 if(!listen)au.currentTime=Math.max(0,target.start);
 list.querySelector(selector)?.focus({preventScroll:true});
 if(listen){setReview(target);playReview(target);}
 flash(()=>tr(listen?'reviewPrompt':'reviewPosition',{index,count})+(wrapped?tr('reviewWrapped'):'')+
  (resetStatus||resetQuery?tr('reviewFilterRelaxed'):''));
}
// ---- 播放位置前後的句子條、各聲道的波形與有聲段（waves.js） ----
const {strip:drawStrip,draw:drawWave,reframe,refreshLanguage:relabelWaves}=WAVES.create({$,rec:ctx,esc,
 sound:{nearby,gaps:GAPS,known:KNOWN,pending:PENDING},time:{clock:fmtLT,date:fmtDate,offset:OFS},
 lines:{selected:()=>find(active),channel:chan,heard:(a,b)=>indexFor(listed()).between(a,b),on:(ch,a,b)=>indexFor(state[ch]||[]).between(a,b),open:HEARD.open,color:shade},
 play:{
  line(id){select(id,true);au.currentTime=PIECE.before(find(id));},
  // The player's channel and place follow the last request. The channel first, so that quick clicks cannot bring back an old time.
  hear(ch,time){
   if(time!=null||!piece.repeating)piece.free();
   if(ch!==sel.value){sel.value=ch;sel.dispatchEvent(new Event('change'));}
   if(time!=null)au.currentTime=time;
  },
  // Only this part: it stops at the end, and another click plays it again.
  async part(from,to){
   try{if(to>from)piece.take(PIECE.PART,Math.max(0,from-0.5),to+0.3);else{piece.free();au.currentTime=Math.max(0,from-0.5);}
    await au.play();piece.check();}
   catch(error){flash(()=>tr('activityPlayFailed',{message:errorText(error)}));}
  },
  inPart:piece.inPart,
  bounded:()=>piece.bounded,
 },
 edge:{
  take:()=>snap(),
  move(edge,time){const c=find(active);stale(chan());
   if(edge==='start'){c.start=Math.min(time,c.end-0.1);pendingStarts.add(c.id);}else c.end=Math.max(time,c.start+0.1);
   updTool();},
  leave(){const c=find(active);
   if(!c)return;touched(c);sortCues();save();updRow(c);takePlace(c);drawStrip();updTool();drawWave();flash(()=>tr('timingAdjusted'));},
 }});
// ---- 其他 ----
function flash(m,seconds=6){flashContent=typeof m==='function'?m:()=>m;flashUntil=Date.now()+seconds*1000;
 const s=$('edsave');s.dataset.notice='';s.textContent=s.title=flashContent();
 // The hand-over check covers that line while it is open.
 if($('handoffDialog').open)ownText($('handoffSaid'),flashContent);
 setTimeout(status,seconds*1000+100);}
{const panel=$('viewOptions'),body=panel.querySelector?.('.options-body');
 if(body){panel.addEventListener('toggle',makeRoom);if(typeof ResizeObserver==='function')new ResizeObserver(makeRoom).observe(body);}}
$('edflt').onchange=render;$('edq').oninput=()=>render(false,true);$('edq').onblur=()=>{searching=false;};
// 「清除篩選」 shows every line again; focus goes back to the menu that holds the filters.
$('edClearFilter').onclick=()=>{$('edflt').value='all';$('edq').value='';render();$('viewOptions')?.querySelector?.('summary')?.focus();};
// A menu used with the mouse gives the focus back, so that Space plays instead of opening the menu again.
for(const id of ['ch','edrate','playMode']){const menu=$(id);let mouse=false;
 menu.addEventListener('pointerdown',()=>{mouse=true;});menu.addEventListener('keydown',()=>{mouse=false;});menu.addEventListener('blur',()=>{mouse=false;});
 menu.addEventListener('change',()=>{if(mouse){mouse=false;compose.focus({preventScroll:true});}});}
$('edrate').onchange=e=>{au.playbackRate=+e.target.value};
function playbackMode(mode){$('playMode').value=mode;steps.set(mode);listeningTime();}
$('playMode').onchange=e=>playbackMode(e.target.value);
const skip=$('skipSilence');
skip.onchange=()=>playbackMode(skip.checked?'skip':'all');
// A click on either the box or its label keeps the unfinished line and its selection.
$('skipEstimate').onmousedown=e=>{if(inText(document.activeElement))e.preventDefault();};
$('skipEstimate').onclick=e=>{if(e.target!==skip&&inText(document.activeElement)){e.preventDefault();skip.click();}};
// Hearing the lead-in to an event must also play the pauses, even if it starts inside a repeating line.
function continuous(){
 if(reviewLine)setReview(null);
 piece.free();nudgeAt=null;
 if(steps.mode!=='all')playbackMode('all');
}
for(const event of ['ratechange','mixchange','pause'])au.addEventListener(event,()=>listeningTime());
sel.addEventListener('change',()=>listeningTime());
au.addEventListener('loadedmetadata',()=>{au.playbackRate=+$('edrate').value});
sel.addEventListener('change',()=>{stopReview();finishCompose();flushTyping();times.hearing();composerSelected=false;picked=null;held=false;
 // A click on the waveform of a channel that was heard already keeps its line, for splitting it there.
 if(active!=null&&chOf(active)!==sel.value)active=null;
 // The piece being repeated is heard on the new channel as well.
 if(piece.repeating)piece.relisted();else piece.free();render()});
// Another channel is heard as well, or no longer: its lines join the list or leave it.
au.addEventListener('mixchange',()=>{
 const on=heardOn();if(!times.changed())return;
 stopReview();
 flushTyping();if(composeEntry&&!on.includes(composeEntry.ch))finishCompose();
 times.hearing();piece.relisted();if(active!=null&&!find(active)){active=null;composerSelected=false;}
 if(!on.includes(picked)){picked=null;held=false;}
 render();
});
for(const event of ['play','ratechange'])au.addEventListener(event,piece.check);
au.addEventListener('timeupdate',e=>{const t=au.currentTime;if(e?.reason!=='jump')times.reached(t||0);
 listeningTime(e?.reason!=='jump');
 const entry=composeEntry;
 // The virtual player emits timeupdate before seeked for an in-chunk seek.
 // Defer only normal playback progress so seeked can commit the pre-seek end.
 if(nudgeAt!=null&&!au.paused&&Math.abs(t-nudgeAt)>1)nudgeAt=null;
 if(entry&&!au.paused)Promise.resolve().then(()=>{if(composeEntry===entry){entry.last=Math.max(entry.last,t);renderComposer();}});
 // The time moved by a jump, not by playing: seeking or seeked decides about the piece being played.
 if(e?.reason!=='jump'&&piece.check())return;
 const here=currentCues(t),id=here[0]?.id??null;if(id!==lastCur){lastCur=id;
  if(id&&!au.paused&&$('edfollow').checked&&!followPaused&&!editingLine()){const r=renderedRows.get(id)?.row;if(r)scrollCueRow(r,true,true)}}
 playbackRows(false,null,here);queueBackToPlay();
 drawStrip();drawWave();renderComposer()});
// Step buttons and Alt+arrows only nudge the playhead to listen again. They keep
// the line being typed open; any other seek still completes it first. A repeat
// is the media element finishing a seek already reported, possibly after the
// person has started typing, so it must not complete the new line.
const ownSeek=e=>!!e&&(e.reason==='buffer'||e.reason==='channel'||e.repeat); // the player's own, not a jump
/** Whether a step led to that time. */
function stepped(t){return nudgeAt!=null&&Math.abs(t-nudgeAt)<0.25;}
// A jump whose sound has to be read first is told twice, at once and when it is there: what is typed in between is one line.
let reading=false;
au.addEventListener('error',()=>{reading=false;});
function jumped(e){const told=reading&&e?.type==='seeked';reading=e?.type==='seeking'&&!ownSeek(e);
 if(told||ownSeek(e))return;
 parkedLine=null;
 piece.moved();
 if(reviewLine&&!piece.bounded)setReview(null);
 const t=au.currentTime||0,step=stepped(t);
 if(!step){nudgeAt=null;finishCompose();}else if(composeEntry)composeEntry.resumed=true;
 times.went(t,step,composeEntry);}
function nudgeTo(t){nudgeAt=t;au.currentTime=t;}
function nudge(seconds){nudgeTo(Math.max(0,Math.min(ctx.dur||Infinity,(au.currentTime||0)+seconds)));}
// The buttons above the typing box act on the line being typed or, with nothing typed, on the one just recorded
// on a channel heard now.
function composerTarget(){const c=composeCue();if(c)return c;
 const last=times.latest;return last&&heardOn().includes(last.ch)?find(last.id)||null:null;}
// Played on after the end of the recording, a line being typed is heard again instead of being closed by a new start.
au.again=()=>{const c=composeCue();return c?nudgeAt=Math.max(0,c.start-0.3):0;};
au.addEventListener('seeking',jumped);
au.addEventListener('seeked',e=>{jumped(e);playbackRows();if(!(e&&(e.reason==='buffer'||e.repeat)))followTo(au.currentTime||0);drawStrip();drawWave();renderComposer()});window.addEventListener('resize',()=>{drawStrip();drawWave();});
document.addEventListener('keydown',e=>{
 cuePointer=null;
 if(e.isComposing||e.keyCode===229||composeIME||writingIME)return;
 // Ctrl+S saves the case instead of the browser's "Save page".
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&(e.code==='KeyS'||e.key==='s'||e.key==='S')){e.preventDefault();if(!e.repeat)$('saveP')?.click();return}
 if(e.altKey&&!e.ctrlKey&&!e.metaKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();nudge(e.key==='ArrowLeft'?-3:3);return}
 if(e.target&&typeof e.target.closest==='function'&&e.target.closest('#srtImportPanel, #projectImportPanel'))return;
 if(e.key==='Escape'){if(document.querySelector?.('dialog[open]')?.open===true)return;e.preventDefault();if(!rowMenu.hidden)closeRowMenu(true);else if(!closeOpenPanels())togglePlay();return}
 if(e.key===' '&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&UTIL.spacePlays(e.target,document)){e.preventDefault();if(!e.repeat)togglePlay();return}
 // Ctrl+Z in a text field is the browser's own undo, except in the empty typing box.
 if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&(e.code==='KeyZ'||e.key==='z'||e.key==='Z')&&(e.target===compose?!compose.value:!inText(e.target))){e.preventDefault();undo();return}
 if(e.altKey||e.ctrlKey||e.metaKey||e.target===compose)return;
 if(e.key==='Enter'&&!e.shiftKey&&e.target?.classList?.contains?.('tx')){e.preventDefault();if(e.repeat)return;const c=find(+e.target.closest('.er').dataset.id);if(c)doneWith(c);return}
 // Letters typed with no field in use are the transcript, not lost.
 if(e.key?.length===1&&e.key!==' '&&typeof e.target?.closest==='function'&&!e.target.closest((TICK.test(e.target.type)?'':'input,')+'textarea,select,dialog,[contenteditable],[role=menu],.leaflet-container'))compose.focus({preventScroll:true});
});
// ---- 交出成果（handin.js） ----
const projectName=()=>ctx.NAME+tr('projectSuffix');
const handIn=HANDIN.create({$,rec:ctx,write:ownText,say:flash,named,
 sound:{gaps:GAPS,pending:PENDING},time:{elapsed:fmtT2,date:fmtDate,offset:OFS},
 work:{lines:()=>state,name:projectName,now:projectPayload,handOver:()=>handOver().data,composing:()=>composeIME||writingIME,
  finish(keep){finishCompose();if(keep)save();else flushTyping();}}});
// ---- 儲存與開啟案件 ----
// looking: a case file somebody else saved into is being read; nothing is saved until that is settled.
let looking=false;
// The lines come back with the recording; without a copy in this browser the file is needed for them.
const goOn=()=>tr(cacheOff||!cacheOK?'goOnFile':'goOn');
$('saveP').onclick=()=>{if(looking){flash(()=>tr('saveBusy'));return;}return saveCase();};
async function saveCase(){finishCompose();save({anyway:true});
 try{const {data,contents}=handOver(),result=await files.save(projectName(),data);
  if(result.interrupted)flash(()=>tr('saveInterrupted',{recover:tr('recover')}));
  else if(result.superseded)flash(()=>tr('saveSuperseded'));
  else if(result.changed){looking=true;try{await fileChanged(result);}finally{looking=false;}}
  else if(result.refused)flash(()=>tr('fileRefused',{name:result.handle.name||projectName()}));
  else if(result.saved){const name=result.handle.name||projectName();fileMessage=()=>tr('savedFile',{name,next:goOn()});flash(()=>files.dirty()?tr('savedEarlier'):fileMessage());}
  else if(result.cancelled)flash(()=>tr('saveCancelled'));
  else if(result.downloaded){fileMessage=()=>tr('downloadedFile',{name:result.name});flash(()=>files.dirty()?tr('savedEarlier'):fileMessage());}
  else if(result.busy)flash(()=>tr('saveBusy'));
  if(result.mark&&(result.saved||result.downloaded)&&!result.superseded){opened=result.mark;filed=contents;wentBack=unsure=false;keepLeft();cacheWritten=false;save();recallLater();}
 }catch(e){
  if(e?.name==='NotFoundError'&&files.handle())lostFile();
  // A browser lets a page choose a file, or asks to write into one, only right after a click or a key in the same window: not after Ctrl+S in the second one.
  else if(e?.name==='SecurityError')flash(()=>tr('saveInMain'));
  else flash(()=>tr('saveFailed',{message:errorText(e)}));
 }
 status();}
// Moved away or deleted: the next save asks for a file.
function lostFile(){const name=files.handle().name||projectName();files.drop(name);flash(()=>tr('fileLost',{name}));}
// Validate every field and the source binding before touching the current case.
function prepareImport(d,allowLegacy=false){const valid=VDRProject.validateImport(d,ctx.recordingId,{allowLegacy,...SAME});
 return {...valid,replaced:Array.isArray(valid.replaced)?valid.replaced:[],state:alignValidated(valid.state,shiftFrom(valid.t0_utc,T0)),spks:valid.spks||DEFAULT_SPK.slice(),spkColor:valid.spkColor||{},
  t0_utc:isoAt(T0)};}
const recover=document.createElement('button');staticText(recover,'recover');recover.hidden=true;recover.type='button';
$('edsave').insertAdjacentElement('afterend',recover);
// mark: what tells the contents of the file it comes from; adding: lines were merged into what is on screen, so the case file stays;
// whole: after the merge it is what that file holds, so that file is the case file; seen: the contents of the case file, when that was merged.
function replaceProject(d,handle=null,keepPrevious=true,source=d,{mark='',adding=false,whole=false,seen=null,pendingHistory=false}={}){
 finishCompose();flushTyping();composerSelected=false;
 const before=project(),kept={replaced,leftAs,filed,opened,suggestions:SUG,file:files.keep()};applying=true;
 try{state=d.state;spks=d.spks;uid=d.uid;spkColor=d.spkColor;migrationInfo=d.migration||null;importHistory=d.import_history||[];ctx.extra.set(d.extra||ctx.defaultExtra,{tz_hours:source.tz_hours,t0_utc:source.t0_utc});}
 catch(e){state=before.state;spks=before.spks;uid=before.uid;spkColor=before.spkColor;migrationInfo=before.migration||null;importHistory=before.import_history||[];
  try{ctx.extra.set(before.extra);}catch(_){}throw e;
 }finally{applying=false;}
 if(keepPrevious){previousProject={...kept,project:before};recover.hidden=false;}
 for(const ch of CH)if(!state[ch])state[ch]=[];
 active=picked=null;held=false;UNDO.length=0;times.forget();aside.clear();
 if(!adding)setSuggestions({});
 const contents=VDRProject.contents(projectPayload());
 if(adding&&!whole){files.merged(mark);if(seen)filed=seen;}else{files.replace(handle,mark);opened=mark;filed=contents;}
 // A newer file can contain all the lines but lack local import history. Mark that before writing the browser copy.
 if(pendingHistory)files.changed();
 wentBack=unsure=false;replaced=d.replaced||[];leftAs=contents;keepLeft();
 fileMessage=()=>tr('loadedFile');
 recovery.clear();renderSpk();render();save({from:'load'});recallLater();
}
function setSuggestions(value){SUG=value;try{if(value.suggestions&&!cacheOff)localStorage.setItem(SKEY,JSON.stringify(value));else localStorage.removeItem(SKEY);}catch(_){}}
recover.onclick=()=>{if(!previousProject)return;
 if(!confirm(tr('recoverConfirm')))return;
 try{const back=previousProject;replaceProject(prepareImport(back.project),null,true);
  // The case file and what was known of it are those of that time: what was saved into it since is shown before it is written over.
  ({replaced,leftAs,filed,opened}=back);wentBack=true;setSuggestions(back.suggestions);files.restore(back.file);keepLeft();cacheWritten=false;save();render();
  status();flash(()=>tr('recovered'));}catch(e){alert(tr('recoverFailed',{message:errorText(e)}));}};
// With something on screen a chosen file is shown first: nothing is replaced merely because a file was selected.
const projectPanel=document.createElement('section');projectPanel.id='projectImportPanel';projectPanel.hidden=true;
projectPanel.className='panel-sheet';Object.assign(projectPanel.style,{margin:'8px 12px',maxHeight:'45%',overflow:'auto',flexShrink:'0'});
$('edpanel').querySelector('.edhead').insertAdjacentElement('afterend',projectPanel);
const projectNode=(tag,id,key,parent=projectPanel)=>{const n=document.createElement(tag);if(id)n.id=id;if(key)staticText(n,key);parent.appendChild(n);return n;};
const projectTitle=ownText(projectNode('h3','',''),()=>ui('action.load'));projectTitle.style.margin='0 0 6px';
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
 ownText(projectTitle,()=>saving?tr('fileChanged'):ui('action.load'));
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
const plain=settingsOf({t0_utc:isoAt(T0),extra:ctx.defaultExtra});
// own: the case file of this page, as somebody else has left it; same: the case file from here on.
const mergeWith=(data,own,same=own)=>VDRProject.mergeProjects(asSaved().data,data,{plain,same,...(own?{since:filed.length?filed:plain}:{})});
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
  replaceProject(merged.project,handle,true,merged.project,{mark,adding:true,whole:true,pendingHistory:merged.more});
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
 ownText(projectLegacyTime,()=>Number.isFinite(base)&&Number.isFinite(seconds)?tr('legacyStart',{time:isoAt((base/1000+seconds+LT)).replace('T',' ').slice(0,23)+' UTC'+(LT>=0?'+':'')+(LT/3600)}):tr('chooseDate'));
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
/** The file takes the place of what is on screen. */
function openWhole(pending){
 // A converted v2/v3 file must not become the save target; saving asks for a new master file.
 const saveAs=(pending.raw.version!==4&&pending.raw.version!==5)||pending.repaired>0;
 replaceProject(prepareImport(pending.data),saveAs?null:pending.handle,true,pending.data,{mark:saveAs?'':pending.mark});
 if(saveAs||pending.kept)files.changed();
 if(pending.kept)forgetRefused();
 closeProjectImport();status();
 flash(()=>tr('progressLoaded')+(pending.repaired?tr('repairedReadbacks',{count:pending.repaired}):''));
}
projectReplace.onclick=()=>{
 if(!pendingProject?.data)return;
 if(!blankSession()&&!confirm(tr('replaceConfirm',{unsaved:files.dirty()?tr('replaceUnsaved'):''})))return;
 try{openWhole(pendingProject);}catch(e){ownText(projectSummary,()=>tr('loadFailed',{message:errorText(e)}));}
};
async function importFile(f,handle=null,generation=null,saving=false){
 if(generation===null){closeProjectImport();generation=projectImportGeneration;}
 const current=()=>generation===projectImportGeneration;
 if(generation!==projectImportGeneration)return;
 try{if(f.size>VDRProject.MAX_PROJECT_BYTES)throw editorError('projectTooLarge');
  const text=await f.text();if(generation!==projectImportGeneration)return;
  if(new Blob([text]).size>VDRProject.MAX_PROJECT_BYTES)throw editorError('projectTooLarge');
  let raw=null,allowLegacy=false;try{raw=JSON.parse(text.replace(/^\uFEFF/,''));}catch(_){/* no case file: refused below, in the language of the page */}
  const mark=await VDRProject.fileMark(text);
  if(generation!==projectImportGeneration)return;
  if(raw?.version===3){if(!confirm(tr('legacyV3Confirm')))return;allowLegacy=true;}
  const d=raw?.version===2?null:VDRProject.validateImport(raw,ctx.recordingId,{allowLegacy,...SAME});
  if(d&&!allowLegacy&&raw.content_id_version==null&&ctx.confirmLayout&&!ctx.confirmLayout())return;
  if(d?.extra&&ctx.extra.notes)d.extra.events=ctx.extra.notes(d.extra,d);
  // The browser had no room for what was replaced since the file was last opened or saved here: seen from the file itself.
  if(d&&unsure&&mark===opened){filed=leftAs=VDRProject.contents(d);replaced=d.replaced||[];unsure=false;}
  const own=saving||!!mark&&mark===opened||files.lost()&&!!d&&VDRProject.goesOnFrom(d,filed)||!!files.handle()&&await sameEntry(files.handle(),handle);
  if(!current())return;
  if(d&&await takenUp({raw,data:d,handle,mark,saving,own},current))return true;
  if(!current())return;
  const incoming={raw,data:d,handle,mark,saving,own,repaired:d?VDRProject.checkRepetitions(d.state,true):0};
  // Nothing on screen to weigh the file against: it is opened, unless it had to be converted or repaired.
  if((raw.version===4||raw.version===5)&&!saving&&!incoming.repaired&&blankSession()){openWhole(incoming);return true;}
  pendingProject=incoming;ownText(projectFilename,()=>f.name);projectLegacy.hidden=raw.version!==2;projectCheck.checked=false;
  projectMerge.disabled=true;projectReplace.disabled=true;projectConflicts.hidden=true;projectOther.open=false;ownText(projectSummary,'');
  if(raw.version===2){const zeroCount=Object.values(raw.state||{}).reduce((n,arr)=>n+(Array.isArray(arr)?arr.filter(c=>c&&Number.isFinite(c.start)&&c.start===c.end).length:0),0);
   projectZero.checked=false;projectZeroLabel.hidden=!zeroCount;projectZeroLabel.style.display=zeroCount?'block':'none';ownText(projectZeroText,()=>tr('legacyZeroCount',{count:zeroCount}));
   projectDate.value=isoAt(T0).slice(0,10);legacyTimePreview();}
  else showProjectPreview();
  projectPanel.hidden=false;projectPanel.scrollIntoView({block:'nearest'});return true;
 }catch(e){if(current()){alert(tr('masterNotLoaded',{message:errorText(e)}));return false;}}
}
// The browser copy an earlier start could not read and this one can.
function forgetRefused(){
 if(cacheOff||!cacheOK)return;
 if(!cacheWritten)save(); // A merge with nothing new may not have written yet.
 if(cacheWritten)try{localStorage.removeItem(REFUSED);}catch(_){}
}
if(refused){
 pendingProject={...refused,handle:null,mark:'',kept:true};staticText(projectFilename,'refusedCopy');
 projectOther.open=false;showProjectPreview();projectPanel.hidden=false;
}
$('loadP').onclick=async()=>{
 finishCompose();
 if(typeof window.showOpenFilePicker!=='function'){$('imJson').click();return;}
 // Claim the request before awaiting either the picker or a slow file system.
 closeProjectImport();const generation=projectImportGeneration;
 let handle;
 try{[handle]=await window.showOpenFilePicker({multiple:false,types:[{description:tr('masterDescription'),accept:{'application/json':['.json']}}]});
  if(generation===projectImportGeneration)await importFile(await handle.getFile(),handle,generation);}
 catch(e){
  if(generation!==projectImportGeneration||e.name==='AbortError')return;
  if(!handle&&e.name==='NotAllowedError'){$('imJson').click();return;}
  alert(tr('masterOpenFailed',{message:errorText(e)}));
 }
};
$('imSrtBtn').onclick=()=>$('imSrt').click();$('imSugBtn').onclick=()=>$('imSug').click();
$('imJson').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)return importFile(f);};
// Subtitles read in (srt.js): all of them enter the channel, or none.
const srtImport=SRT.create({$,write:ownText,
 rec:{id:ctx.recordingId,same:SAME,confirmLayout:ctx.confirmLayout,channels:CH,start:T0,zone:LT,duration:ctx.dur,
  receipts:()=>typeof ctx.exports==='function'?ctx.exports():[],
  remember(receipt){
   if(typeof ctx.exports!=='function')return;
   const history=ctx.exports();
   if(history.some(r=>r?.audio_file===receipt.audio_file))return;
   ctx.exports([...history,receipt].slice(-100));save();
  }},
 clock:{offset:OFS,basis:()=>(ctx.extra.get()||{}).time_offset_basis||'',date:fmtDate},
 lines:{channel:()=>sel.value,of:ch=>state[ch]||[],add(ch,got){
  if(!Number.isSafeInteger(uid+got.length))throw editorError('idOverflow');
  const arr=state[ch]||[],additions=got.map((c,i)=>({id:uid+i,...c})),joins=additions.filter(c=>c.timing_review?.reason==='srt_join').length,zero=additions.filter(c=>c.timing_review?.reason==='srt_zero_duration').length;
  // The whole case is checked before the channel changes, an undo point is recorded or an id is given away.
  const combined=arr.concat(additions).sort((x,y)=>x.start-y.start||x.end-y.end);
  VDRProject.serializeProject({...projectPayload(),state:{...state,[ch]:combined},uid:uid+got.length});
  namesIn(additions);const held=leftAs;
  // Held as they were read in: somebody else may have the same subtitles, and what is corrected here is then known to be one of them.
  leftAs=[...held,...VDRProject.contents({t0_utc:isoAt(T0),state:{[ch]:additions}})];keepLeft();
  rememberEdit({ch,data:snapshotCues(arr),active:ch===sel.value?active:null,held:{before:held,after:leftAs}});
  state[ch]=combined;uid+=got.length;
  if(sel.value!==ch){sel.value=ch;sel.dispatchEvent(new Event('change'));}active=null;
  save();render();flash(()=>joins?tr('srtDoneJoin',{count:got.length,channel:ch,joins}):zero?tr('srtDoneZero',{count:got.length,channel:ch,zero}):tr('srtDone',{count:got.length,channel:ch}));
 },speakers(ch,changes){
  namesIn([...changes.values()]);snap(ch);for(const c of linesOn(ch))if(changes.has(c.id))Object.assign(c,changes.get(c.id));
  if(sel.value!==ch){sel.value=ch;sel.dispatchEvent(new Event('change'));}
  save();render();flash(()=>tr('srtSpeakersDone',{channel:ch,count:changes.size}));
 }}});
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
function copyIds(){return new Set((ctx.confirmLayout?[ctx.keptAs]:[ctx.recordingId,ctx.keptAs]).filter(Boolean));}
function caseKeys(){
 const keys=new Set([KEY,REFUSED,SKEY,LEFT,PLACE,...(ctx.legacy||[]).flatMap(L=>[L.key,L.key+':extra'])]);
 const own=[...copyIds()].map(id=>'vdrreview4:'+id+':');
 if(ctx.contentId)keys.add('vdrreview4:'+ctx.contentId+'_same');
 for(let i=0;i<localStorage.length;i++){
  const key=localStorage.key(i);
  if(own.some(p=>key?.startsWith(p)))keys.add(key);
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
 try{if(ctx.forgetLocal)await ctx.forgetLocal(copyIds());}catch(_){local=false;}
 if(cleared&&local)flash(()=>tr('cacheCleared'));
 else flash(()=>tr('cacheDeleteFailed',{items:[!cleared&&tr('cacheTranscript'),!local&&tr('cacheFolder')].filter(Boolean).join(' / ')}));
};
$('edreset').onclick=()=>{
 finishCompose();
 if(!linesOn(sel.value).length){flash(()=>tr('channelEmpty'));return;}
 if(!confirm(tr('clearConfirm',{channel:sel.value,count:linesOn(sel.value).length})))return;
 snap(sel.value);
 const removed=new Set(linesOn(sel.value).map(c=>c.id));
 state[sel.value]=[];relink(removed);active=null;render();save();
};
renderSpk();render();lastState=reviewSnapshot();lastContent=content();status();if(resumed)flash(resumed);
// The case file of the last visit is the one to save into, as long as it is known which contents of it are on screen.
if(opened)ctx.caseFile?.get().then(last=>{if(last?.mark!==opened||files.handle())return;files.recall(last.handle,unsure?'':opened);
 if(resumed&&flashContent===resumed)flash(()=>resumed()+tr('savesTo',{name:last.handle.name}));}).catch(()=>{});
window.addEventListener('beforeunload',e=>{finishCompose();flushTyping(true);if(!leaving&&(files.dirty()||ctx.exporting?.())){e.preventDefault();e.returnValue=tr('unloadUnsaved');}});
// Where this visit stops, for the next one: in this browser only, never in the case file.
const PERIOD=[T0,ctx.dur].join();
// At a line's end, seeking the next one by time would skip the line still waiting for a decision.
// Keep only its location with the browser's playhead, never the text or an instruction to play.
function keepPlace(){
 if(!cacheOff)try{
  const cue=reviewLine||parkedLine,line=cue?{id:cue.id,start:cue.start}:undefined;
  const ch=line?chOf(line.id):sel.value;
  localStorage.setItem(PLACE,JSON.stringify({period:PERIOD,ch,t:au.currentTime||0,line}));
  return true;
 }catch(_){}
 return false;
}
/** Back to the channel and time where the last visit stopped, when it was of the same period. */
function goBack(){
 let last;try{last=JSON.parse(localStorage.getItem(PLACE)||'null');}catch(_){}
 if(last?.period!==PERIOD||!CH.includes(last.ch)||!Number.isFinite(last.t))return;
 const cue=last.line&&linesOn(last.ch).find(c=>c.id===last.line.id&&c.start===last.line.start&&inReviewWindow(c)&&HEARD.open(c));
 if(!cue&&!(last.t>=1&&last.t<ctx.dur-1))return;
 if(sel.value!==last.ch){sel.value=last.ch;sel.dispatchEvent(new Event('change'));}
 const t=cue?Math.max(0,cue.start):last.t;
 au.currentTime=t;
 if(cue){select(cue.id,true);parkedLine=cue;}
 const found=resumed;resumed=()=>(found?found()+tr('backThere',{time:fmtLT(t)}):tr('backAt',{time:fmtLT(t)}));flash(resumed);
}
au.addEventListener('pause',keepPlace);
let placeOnLeave=false;
window.addEventListener('pagehide',()=>{flushTyping(true);placeOnLeave=keepPlace();});
// A later visit may have cleared this case while the browser kept the page for Back.
window.addEventListener('pageshow',e=>{
 if(e.persisted&&placeOnLeave&&!cacheOff)try{
  if(localStorage.getItem(PLACE)===null){cacheOff=true;recovery.clear();status();}
 }catch(_){}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden){flushTyping(true);keepPlace();}});
const oldBox=$('legacyProgress');oldBox.hidden=oldProgress.length===0;
if(oldProgress.length){
 const picker=$('legacyChoice');picker.innerHTML='';
 oldProgress.sort((a,b)=>a.t0-b.t0).forEach((L,i)=>{
  const op=document.createElement('option');op.value=String(i);
  ownText(op,()=>tr('legacyOption',{time:isoAt((L.t0+LT)).replace('T',' ').slice(0,19),count:Object.values(L.data.state).reduce((n,a)=>n+a.length,0)}));
  picker.appendChild(op);
 });
 $('legacyApply').onclick=()=>{
  if(!confirm(tr('legacyCacheConfirm')))return;
  const L=oldProgress[+picker.value],d=L.data;
  try{const x=JSON.parse(localStorage.getItem(L.key+':extra')||'null');
   const next=prepareImport({...d,version:3,t0_utc:isoAt(L.t0),tz_hours:LT/3600,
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
 relabelWaves();listeningTime();
 projectZeroLabel.title=tr('legacyZeroHelp');
 srtImport.refreshLanguage();
 timingLabel();updProg();renderComposer();playIcons();drawStrip();drawWave();status();
 if(Date.now()<flashUntil&&flashContent)$('edsave').textContent=$('edsave').title=flashContent();
}
const disposeI18n=VDRI18n.onChange(()=>{refreshLanguage();handIn.refreshLanguage();});
 listeningTime();
 return {state:()=>state,listed,clockMoved:srtImport.clockMoved,render:()=>render(true),changed:save,dirty:files.dirty,downloaded:handIn.downloaded,subtitles:handIn.subtitles,disposeI18n,stopCache,caching:()=>!cacheOff&&cacheOK,leave(){finishCompose();flushTyping(true);leaving=true;},goBack,refreshMedia(){drawStrip();drawWave();listeningTime(!au.paused);},nudge,continuous};
}
const api={init,createFileSession,checkSuggestions,settleTimings};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Editor=api;
})(typeof self!=='undefined'?self:this);
