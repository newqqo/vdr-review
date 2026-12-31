// SPDX-License-Identifier: MIT
'use strict';
// Time the log loading and grouping code extracted from the built page.
// Source data, including every AIS bit and UTC stamp, is generated here.
function makeLogs({series,epoch,digest}){
  const pad=n=>String(n).padStart(2,'0');
  function report(seed){
    let bits='';
    const put=(n,v)=>{bits+=v.toString(2).padStart(n,'0')};
    put(6,1);put(2,0);put(30,seed%32+1);put(12,0);put(10,seed%40);put(1,0);
    put(28,600000+seed%200);put(27,600000+seed%300);put(12,120);put(9,2);put(31,0);
    let data='';
    for(let i=0;i<bits.length;i+=6){
      const value=parseInt(bits.slice(i,i+6),2);
      data+=String.fromCharCode(48+value+(value>=40?8:0));
    }
    return '!AIVDM,1,1,,A,'+data+',0';
  }
  function nmea(str) {
    let check=0;
    for(let i=1;i<str.length;i++)check^=str.charCodeAt(i);
    return str+'*'+check.toString(16).toUpperCase().padStart(2,'0')+'\r\n';
  }
  const payloads=series(4000,i=>nmea(report(i)));
  function log(j){
    const start=epoch+j*60000,frame=Buffer.alloc(1024*100);
    let p=0;
    for(let sec=0;sec<60;sec++){
      const s=j*60+sec;
      const t=pad(Math.floor(j/60)%24)+pad(j%60)+pad(sec);
      const lines=[
        '$GPRMC,'+t+',A,0100.000,N,00100.000,E,3.0,12.4,010100,,,A',
        '$GPZDA,'+t+',01,01,2000,00,00','$GPHDT,12.4,T','$GPGGA,'+t+',0100.000,N,00100.000,E,1,5',
        '$GPROT,0.12,A','$GPRSA,2.5,A,0,V','$GPMWV,351,R,4.1,N,A','$GPHDT,12.5,T',
        '$GPVBW,1.2,3.1,A','$GPDBT,22.2,f,6.7,M,3.6,F'
      ].map(nmea);
      for(let i=0;i<6;i++)lines.push(payloads[(s*6+i)%payloads.length]);
      for(let i=0;i<lines.length;i++){
        frame.writeUInt16BE(65535,p);
        frame.writeUInt16BE(sec*256+i*10,p+2);
        frame.writeUInt16BE(Math.min(i,10),p+4);
        p+=6;p+=frame.write(lines[i],p,'ascii');
      }
    }
    const buf=frame.subarray(0,p);
    return {file:new Blob([buf]),sha256:digest(buf),path:'Log/'+j+'.dat',format:'offset',start};
  }
  return log;
}
module.exports=async function navigation(hours,{measure,now,epoch,outputs,times,counts,series,digest,stamp,section}){
  const log=makeLogs({series,epoch,digest});
  const logs=series(hours*60,log),S={cls:{logs}};
  const load=Function('S','W0','W1','time',[
    'return (async()=>{const sha256=VDRProject.sha256,uiError=key=>Error(key),blocks=null,read=S,{cls}=S,wanted=()=>{},pause=()=>VDRProject.yieldTask();',
    section('const recs = []; read.logSources = [];','read.screens = null;'),
    "time('logs');",
    section('read.extras = extras;','read.jrcConfig = null;'),
    "time('series');return {recs,nav,ais};})()"
  ].join('\n'));
  for(const key of ['navSeries','decodeAis','conningSeries','sourceIndex','streamSummary','jrcVersionSentences']){
    const f=VDR[key];
    VDR[key]=(...args)=>{
      const start=now(),out=f(...args);
      const record=x=>{times[key]=(times[key]||0)+now()-start;return x};
      return out instanceof Promise?out.then(record):record(out);
    };
  }
  let start=now();
  let last=start,worst=0;
  const pulse=()=>{const t=now();worst=Math.max(worst,t-last);last=t};
  const timer=setInterval(pulse,5);
  const {nav,ais,recs}=await measure('navigation',()=>load(S,epoch,epoch+hours*3600000,name=>{times[name]=now()-start;start=now()}));
  pulse();clearInterval(timer);times.navigationTickMax=worst;
  counts.sentences=recs.length;
  require('node:assert/strict').equal(recs.length,hours*3600*16);
  outputs.navigation=[recs,nav,ais,S.conning,S.raw,S.streams,S.logSources].map(stamp);
  await search(S,{times,now,epoch,hours,stamp,outputs,section});
};

// Time the actual debounced handler, excluding the deliberate 200 ms delay.
// Compare rendered rows before/within/after the recording with context open.
async function search(S,{times,now,epoch,hours,stamp,outputs,section}) {
  // The separate Raw view ends before the Events module's wrapper.
  // Earlier monolithic builds used the next panel's heading as the boundary.
  const source=section('  const rawAll = S.raw', typeof VDRRawView === 'undefined'
    ? '  // ---- 警報與事件' : '  return { tick: rawTick');
  const start=epoch,end=start+hours*3600000,mid=(start+end)/2,fields={};
  const get=k=>fields[k]??={};
  get('rawDetails').open=true;
  const body=Function('S','$','start','end','mid',
    "const tNow=()=>mid,queryMs=x=>x,reviewStart=()=>start,reviewEnd=()=>end,"+
    "fmtClock=String,fmtDT=String,sourceLabel=String,esc=String,infoNote=String,tr=(k,p)=>k+JSON.stringify(p),"+
    "html=(k,f)=>$(k).innerHTML=f(),clearTimeout=()=>{},setTimeout=f=>f;\n"+
    source+"\nfor(const g of rawAll)rawOpen.add(rawKey(g.port));"+
    "return {apply:()=>{ $('rawFilter').oninput(); return rawTimer() },rawBody};")(S,get,start,end,mid);
  let sum=0,max=0,lag=0;
  const rows=[];
  for(const q of ['g','Gp','GPR','gprm','GPRMC','GPS','AI','aiV','AIVD','AIVDM','AIVDM,1','Hdt','HDT,12.4','~NONE~','01','010','0100','']){
    get('rawFilter').value=q;
    let last=now();
    const pulse=()=>{const t=now();lag=Math.max(lag,t-last);last=t};
    const timer=setInterval(pulse,4),from=now();
    await body.apply();
    const elapsed=now()-from;pulse();clearInterval(timer);
    max=Math.max(max,elapsed);sum+=elapsed;
    rows.push([get('rawBody').innerHTML,...[start-1,start+1111,mid-7333,end+3].map(body.rawBody)]);
  }
  times.searchRaw=sum;times.searchRawMax=max;times.searchRawTickMax=lag;
  outputs.raw=stamp(rows);
}
module.exports.csv=async function csv(n,{epoch,measure,series,stamp,outputs,counts}){
  const header='timestamp,mmsi,latitude,longitude,sog,cog,hdg,name';
  const input=header+'\r\n'+series(n,i=>{
    const j=i-i%2,t=new Date(epoch+500*j).toISOString();
    return [t,'SYN'+(j%34),1+j/1e7,1+j/2e7,3,7,8,'"Synthetic, '+(j%34)+'"'].join(','); // two copies of one report say the same
  }).join('\r\n');
  const table=({zones,ships,stations,said,conflicts,...table})=>table; // `zones` tells how the times were read, and these rows hold no particulars, no stations and no contradictions
  const data=await measure('gatehouse',()=>AISCSV.parseCsvText(input,8));
  counts.csvRows=data.rows;
  require('node:assert/strict').equal(data.rows,Math.ceil(n/2));
  outputs.gatehouse=stamp(table(data));
  const merged=await measure('merge',()=>AISCSV.merge([data]));
  outputs.merged=stamp(table(merged));
};
module.exports.makeLogs=makeLogs;
