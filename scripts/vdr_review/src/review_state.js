// @ts-check
// 可測試的時間、字幕視窗與舊暫存選擇規則；不讀寫瀏覽器或案件資料。
(function(/** @type {any} */ root){
'use strict';
function parseDateTime(s,tz){
 const m=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(String(s).normalize('NFKC').trim());
 if(!m)return null;
 const [y,mo,d,h,mi,se]=m.slice(1,7).map(x=>+(x||0)),ms=Number((m[7]||'0').padEnd(3,'0'));
 const t=Date.UTC(y,mo-1,d,h,mi,se,ms),v=new Date(t);
 if(v.getUTCFullYear()!==y||v.getUTCMonth()!==mo-1||v.getUTCDate()!==d||h>23||mi>59||se>59)return null;
 return t-tz*1000;
}
/** 1159 is how a time is noted by hand: with its colons; full-width figures and colons, as an input method gives them, are plain ones. @param {string} value */
const withColons=value=>value.normalize('NFKC').trim().replace(/^(\d\d)(\d\d)(\d\d)?$/,(_,h,m,s)=>h+':'+m+(s?':'+s:''));
/**
 * A time without its date belongs to the day on which it falls inside the period, or else comes closest to it. None when it falls inside on two days.
 * @param {string} value @param {number} from ms, the period @param {number} to @param {(text:string)=>number|null} parse @param {(ms:number)=>string} format
 */
function timeWithin(value,from,to,parse,format){
 const whole=parse(value);if(whole!=null)return whole;
 const day=86400000,first=parse(format(from).slice(0,10)+' '+value.trim()),times=/** @type {number[]} */([]);
 if(first==null)return null;
 for(let t=first-day;t<=to+day;t+=day)times.push(t);
 const away=(/** @type {number} */t)=>Math.max(from-t,t-to,0),[best,second]=times.sort((a,b)=>away(a)-away(b));
 return away(second)?best:null;
}
// A stamped note is unambiguous across midnight and across workstations.
// @ anchors a mark to recorded audio. Hand-entered instrument times stay absolute.
function noteStamp(ms, tz) {
 const local = new Date(ms + tz * 1000).toISOString().slice(0, -1);
 const part = n => String(n).padStart(2, '0'), z = Math.abs(tz);
 const offset = part(Math.floor(z / 3600)) + ':' + part(Math.floor(z / 60) % 60) + (z % 60 ? ':' + part(z % 60) : '');
 return local + (tz < 0 ? '-' : '+') + offset;
}
// A clock time, so many milliseconds later. @param {string} clock hh:mm or hh:mm:ss @param {number} ms
function laterClock(clock, ms) {
 const [h, min, sec = 0] = clock.split(/[:：]/).map(Number), t = (((h * 3600 + min * 60 + sec + Math.round(ms / 1000)) % 86400) + 86400) % 86400;
 const parts = [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60];
 return parts.slice(0, clock.length > 5 || parts[2] ? 3 : 2).map(n => String(n).padStart(2, '0')).join(':');
}
// near: a time without a date outside the window is that of the nearest day, as when the window is not the one it was typed in.
function eventNotes(text, start, end, tz, correctionMs, near = false) {
 const rows = [], unresolved = [], day = 86400000;
 const lines = text.split(/\r?\n/).map((line, index) => {
  // "10:05-10:20 pilot on board" is a span of time, listed at its start. Only after a stamp with its T do the same signs name a zone.
  const span = /^(\s*@?(?:\d{4}[-/]\d{1,2}[-/]\d{1,2} )?\d{1,2}[:：]\d{2}(?:[:：]\d{2}(?:\.\d{1,3})?)?)\s*[-–—~～]\s*(\d{1,2}[:：]\d{2}(?:[:：]\d{2})?)(?:\s+(.*))?$/.exec(line);
  // "19:01:10-05:00", to the second and then not, and over before it begins: that is a zone too.
  const zoned = span && /^\s*@?(?:\S+ )?(\d\d:\d\d):\d\d(?:\.\d+)?-((?:0\d|1[0-4]):\d\d)(?:\s|$)/.exec(line);
  if (span && !(zoned && zoned[2] < zoned[1])) line = span[1] + ' –' + span[2] + (span[3] ? ' ' + span[3] : '');
  const m = /^\s*(@)?(?:(\d{4}[-/]\d{1,2}[-/]\d{1,2})[T ])?(\d{1,2}[:：]\d{2}(?:[:：]\d{2}(?:\.\d{1,3})?)?)(Z|[+-]\d{2}:\d{2}(?::\d{2})?)?(?:\s+(.*))?$/.exec(line);
  const reject = () => { unresolved.push(index + 1); return line; };
  if (!m) return /^\s*(?:@|\d{1,2}[:：]|\d{4}[-/]\d{1,2}[-/]\d{1,2})/.test(line) ? reject() : line;
  const [, anchor, date, clock, zone, label = ''] = m;
  let offset = tz;
  if (zone === 'Z') offset = 0;
  else if (zone) {
   const [h, min, sec = 0] = zone.slice(1).split(':').map(Number);
   if (h > 14 || min > 59 || sec > 59 || h === 14 && (min || sec)) return reject();
   offset = (zone[0] === '-' ? -1 : 1) * (h * 3600 + min * 60 + sec);
  }
  let stamp = parseDateTime((date || '1970-01-01') + ' ' + clock.replaceAll('：', ':'), offset);
  if (stamp == null) return reject();
  const correction = anchor ? correctionMs : 0;
  if (!date) {
   stamp += Math.ceil((start - correction - stamp) / day) * day;
   const outside = stamp + correction > end;
   if (stamp + correction + day <= end || outside && !near) return reject();
   if (outside && start - (stamp + correction - day) < stamp + correction - end) stamp -= day;
  }
  // An @ mark follows the recording. A manually observed timestamp is fixed,
  // even if it happens to coincide with a mark or names the same channel.
  rows.push({ t: stamp + correction, label: correction ? label.replace(/^–(\d{1,2}[:：]\d{2}(?:[:：]\d{2})?)(?=\s|$)/, (_, to) => '–' + laterClock(to, correction)) : label,
   line: index + 1, recordingMs: anchor ? stamp : null });
  if (date && zone) return line;
  return (anchor || '') + noteStamp(stamp, offset) + (label ? ' ' + label : '');
 });
 return { rows, unresolved, text: lines.join('\n') };
}
function clipCues(cues,dur){
 return cues.filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.end>0&&c.start<dur&&c.end>c.start)
  .map(c=>Object.assign({},c,{start:Math.max(0,c.start),end:Math.min(dur,c.end)}))
  .filter(c=>Math.round(c.end*1000)>Math.round(c.start*1000)).sort((a,b)=>a.start-b.start||a.end-b.end);
}
function validProgress(d){
 return !!d&&(d.t0==null||Number.isFinite(d.t0))&&!!d.state&&typeof d.state==='object'&&!Array.isArray(d.state)&&
 Object.values(d.state).every(a=>Array.isArray(a)&&a.every(c=>c&&Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.end>c.start));
}
function shiftState(state,shift){
 const out={};for(const [ch,arr] of Object.entries(state||{}))out[ch]=arr.map(c=>({...c,start:c.start+shift,end:c.end+shift}));
 return out;
}
/**
 * The browser copy a period goes on with: the one of its first day or, with none, the newest of another day of the same
 * recording, so that a period that begins on another date keeps what was typed.
 * @param {() => Storage} getStorage gives the browser storage; with site data blocked, even naming it throws
 * @param {string} recording @param {string} day
 */
function copyKey(getStorage,recording,day){
 const prefix='vdrreview4:'+recording+':',own=prefix+day;let best=own,newest='';
 try{
  const storage=getStorage();if(storage.getItem(own)!==null)return own;
  for(let i=0;i<storage.length;i++){
   const key=storage.key(i)||'';if(!key.startsWith(prefix)||!/^\d{4}-\d\d-\d\d$/.test(key.slice(prefix.length)))continue;
   let saved;try{saved=JSON.parse(storage.getItem(key)||'null')?.saved_at;}catch(_){continue;}
   if(typeof saved==='string'&&saved>newest){newest=saved;best=key;}
  }
 }catch(_){return own;}
 return best;
}
/**
 * The id under which work on these files is kept in this browser: that of the folder itself or, with no transcript under it, that of
 * another name of the folder that has one.
 * @param {() => Storage} getStorage gives the browser storage; with site data blocked, even naming it throws
 * @param {string} contents the id of the files whatever their folder is called @param {string} identity @param {boolean} [remember]
 */
function earlierIdentity(getStorage,contents,identity,remember=true){
 const key='vdrreview4:'+contents+'_same';
 try{
  const storage=getStorage(),known=storage.getItem(key)||'',kept=new Set();
  for(let i=0;i<storage.length;i++)kept.add(/^vdrreview4:([0-9a-f]{64}):\d{4}-\d\d-\d\d$/.exec(storage.key(i)||'')?.[1]);
  if(kept.has(known)&&!kept.has(identity))return known;
  if(remember&&known!==identity)storage.setItem(key,identity);
 }catch(_){/* a browser that keeps nothing: the names decide */}
 return identity;
}
/**
 * A split recording can use different channels for the very same files. Keep each layout under its own content id.
 * Older browser copies live under the file id. Only use one after checking the layout, never write over it on Cancel.
 * @param {() => Storage} getStorage @param {string} contents @param {string} identity
 * @param {(() => boolean) | null} verify null for a read-only preview
 */
function splitIdentity(getStorage,contents,identity,verify){
 try{
  const storage=getStorage(),alias='vdrreview4:'+contents+'_same',stored=id=>storage.getItem(copyKey(getStorage,id,''));
  if(stored(contents)!==null)return contents;
  const previous=JSON.parse(stored(identity)||'null'),known=storage.getItem(alias);
  const matches=copy=>copy?.content_id_version===2&&copy.content_id===contents;
  // A copy upgraded under the original name is usable from a parent folder only after saving the channel mapping.
  if(!matches(previous)&&known&&known!==identity&&/^[0-9a-f]{64}$/.test(known)&&matches(JSON.parse(stored(known)||'null')))return known;
  const older=previous&&(previous.version===4||previous.version===5)&&previous.recording_id===identity&&previous.content_id_version==null;
  if(matches(previous)||older&&(!verify||verify())){
   if(verify&&known!==identity)try{storage.setItem(alias,identity);}catch(_){/* optional */ }
   return identity;
  }
 }catch(_){/* a browser without a readable copy */}
 return contents;
}
/**
 * The recordings with lines in this browser, the last one worked on first: of each the newest copy with any line. A copy that is damaged,
 * of another format or larger than can be read holds nothing that would come back.
 * @param {() => Storage} getStorage gives the browser storage; with site data blocked, even naming it throws
 * @param {(copy:any)=>{state:Record<string,any[]>,t0_utc:string}} check gives the copy as the editor would open it, and throws where it would refuse
 * @returns {{recording:string,count:number,start:number,saved:number}[]}
 */
function keptLines(getStorage,check){
 const kept=/** @type {Map<string,{recording:string,count:number,start:number,saved:number}>} */(new Map());
 try{
  const storage=getStorage();
  for(let i=0;i<storage.length;i++){
   const key=storage.key(i)||'',recording=/^vdrreview4:([0-9a-f]{64}):\d{4}-\d\d-\d\d$/.exec(key)?.[1];if(!recording)continue;
   try{
    const raw=JSON.parse(storage.getItem(key)||'null'),saved=Date.parse(raw.saved_at),{state,t0_utc}=check(raw);
    const count=Object.values(state).reduce((n,lines)=>n+lines.length,0);
    if(count&&saved>(kept.get(recording)?.saved??-Infinity))kept.set(recording,{recording,count,start:Date.parse(t0_utc),saved});
   }catch(_){/* nothing to promise */}
  }
 }catch(_){/* a browser that keeps nothing */}
 return [...kept.values()].sort((a,b)=>b.saved-a.saved);
}
/**
 * Whether a line begins before the recording or ends after it. Times restored from an exported sound are whole milliseconds and samples. The
 * recording can begin and end between two of them: a line at its very beginning or end then lies less than a millisecond outside.
 * @param {number} start @param {number} end s from the beginning of the recording @param {number} length s
 */
const leavesRecording=(start,end,length)=>start<-.001||end>length+.001;
/**
 * A line and a piece of the recording: whether it is heard there, and whether some of it lies outside. The room around its words counts for neither.
 * @param {{ start: number, end: number }} c @param {number} from s @param {number} to s
 */
const inPiece=(c,from,to)=>{const all=c.end-c.start,there=Math.min(c.end,to)-Math.max(c.start,from),room=Math.min(.2,all/2);return{heard:there>room,cut:all-there>room};};
const api={leavesRecording,inPiece,copyKey,earlierIdentity,splitIdentity,keptLines,parseDateTime,withColons,timeWithin,noteStamp,eventNotes,clipCues,validProgress,shiftState};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ReviewState=api;
})(typeof self!=='undefined'?self:this);
