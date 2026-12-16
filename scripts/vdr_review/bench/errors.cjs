// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');

// Compare both the message at the time of failure and what the reviewer sees
// after a language switch. Preserve the order of warnings for rejected files.
module.exports=async function diagnostics({epoch,measure,record,outputs,counts,stamp,digest}){
  const locales=['zh-TW','en','ja','zh-CN'],initial=VDRI18n.getLocale();
  const path='test/missing & damaged.dat',bad=new Uint8Array(64);
  const data=Buffer.alloc(96);
  data.write('VoyageDtRec ');data.set([255,255,1,0],44);data.writeUInt32BE(16,48);
  const time=new Date(epoch).toISOString().replace(/\D/g,'').slice(0,16);
  data.write(time,12);data.write(time+'A1',52);
  for(const p of [72,80])data.set([255,241,96,64,1,31,252,0],p);
  data.set([0,0,13,10,0,0,13,10],88);
  const aac=pos=>{const b=new Uint8Array(data);b[pos]^=255;return b};
  const hash='a'.repeat(64);
  const cue={id:1,start:0,end:1,text:'test',st:0,spk:''};
  const project=(patch={})=>VDRProject.validateImport({version:4,recording_id:hash,t0_utc:new Date(epoch).toISOString(),
    state:{A1:[cue,...(Array.isArray(patch)?patch:[])]},...(Array.isArray(patch)?{}:patch)},hash);
  const ok=record('A1',0);
  const broken=new Uint8Array(await ok.file.arrayBuffer());broken[broken.length-1]=1;
  const wrong={...ok,file:new Blob([broken]),codec:'g726',rate:14000,duration:60,start:epoch,sha256:digest(broken)};
  const second={...wrong,path:'test/changed.dat',start:epoch+60000,sha256:hash};
  const opts={audio:{A1:[wrong,second]},W0:epoch,W1:epoch+120000};
  const cases=[
    ()=>VDR.readAudioRecord(bad.subarray(20,40),'A1'),
    ()=>VDR.readAudioRecord(bad,'?'),
    ()=>VDR.parseAudioRecord(broken),
    ...[46,48,52,69,80,82,84].map(pos=>()=>VDR.readAudioRecord(aac(pos),'A1')),
    ()=>VDR.indexEntries([{...ok,size:34}]),
    ()=>VDR.indexEntries([ok,{...ok,path:'other/'+ok.path}]),
    ()=>VDR.indexEntries([{path:'s/Internal_Storage/audio/'+time.slice(0,12)+'/A1_'+time+'.dat',file:new Blob([aac(80)])}]),
    ()=>VDR.parseLog(bad,epoch,{format:'stamped',path}),
    ()=>VDR.parseScreen(bad,path),
    ()=>VDRHldb.parseHlv(bad,path),
    ()=>VDRFuruno.oggPages(new Uint8Array(Buffer.from('OggS'+'\0'.repeat(23))),path),
    ()=>VDRItu.parseWave(bad,path),
    ()=>AISCSV.parseCsvText(''),
    ()=>AISCSV.parseCsvText('"invalid, header",speed\n1,2'),
    ()=>AISCSV.unzipEntries(bad),
    ()=>project({recording_id:'b'.repeat(64)}),
    ()=>project({t0_utc:'invalid'}),
    ()=>project([{...cue}]),
    ...[{start:NaN},{end:0},{st:-1},{text:'x\0y'},{srt_source_ref:0},{extra:{value:Infinity}},
      {extra:JSON.parse('{"constructor":42}')}].map(fields=>()=>project([{...cue,id:2,...fields}])),
    ()=>VDRStream.createStore({...opts,audio:{}}),
    ()=>VDRStream.createStore({...opts,maxCacheBytes:-1}),
    ()=>VDRStream.createStore({...opts,audio:{A1:[wrong,{...second,codec:'pcm'}]}})
  ];
  counts.diagnostics=0;
  try{
    await measure('diagnostics',async()=>{
      for(const locale of locales){
        VDRI18n.setLocale(locale);
        const store=VDRStream.createStore(opts),messages=[];
        async function fail(fn){
          let error;
          try{await fn()}catch(e){error=e}
          assert.ok(error?.i18nKey,'expected a localized rejection for '+fn+' got '+error);
          const translations=locales.map(language=>{
            VDRI18n.setLocale(language);
            return VDRI18n.errorText(error);
          });
          VDRI18n.setLocale(locale);
          assert.ok(new Set(translations).size>1,error.i18nKey);
          messages.push([error.name,error.message,error.i18nKey,error.i18nParams,error.i18nParamKeys,translations]);
        }
        for(const fn of cases)await fail(fn);
        await fail(()=>store.readRange('test',0,1));
        await fail(()=>store.ensureEnvelopes(['A1'],3,1));
        await fail(()=>store.readRange('A1',60,61));
        const clip=await store.readRange('A1',0,1);
        assert.equal(clip.qa.bad.length,1);
        const repeat=await store.ensureEnvelopes(['A1'],0,59);
        const qa=store.channels.A1.qa;
        store.destroy();
        await fail(()=>store.readRange('A1',0,1));
        outputs[locale]=stamp([messages,qa,clip.qa,digest(clip.pcm),repeat]);
        counts.diagnostics+=messages.length;
      }
    });
  }finally{VDRI18n.setLocale(initial)}
};
