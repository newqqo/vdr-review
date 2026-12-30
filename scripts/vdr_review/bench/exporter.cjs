// SPDX-License-Identifier: MIT
// audioEntries() of export_wav.js without its page, for the benchmark and the tests. `text` is that file or the program of a
// built page, `given` what the case is about; whatever else the module takes from the page does nothing here, so a name it
// newly takes needs no change in the callers. The receipt is the real one unless a `manifest` is given.
'use strict';
module.exports=(text,given)=>{
  const at=text.indexOf('const VDRExportWav ='),source=text.slice(at,text.indexOf('\nreturn { create };',at));
  const taken=/const \{([^}]+)\} = deps;/.exec(source)[1].match(/[$\w]+/g);
  let history=[];
  const page={...Object.fromEntries(taken.map(name=>[name,()=>null])),
    NAME:'SYNTHETIC',au:{pause(){}},decoderLimit:4,tr:key=>key,tz:()=>0,ofs:()=>0,ofsBasis:()=>'',clearArchive(){},
    fmtDT:t=>new Date(t).toISOString().slice(0,23).replace('T',' ').replace('.000',''),uiError:(key,params)=>Object.assign(Error(key),{uiKey:key,params}),
    exportHistory:()=>history,setExportHistory:list=>{history=list},...given};
  const body=source.slice(source.indexOf(page.manifest?'  let exportBusy = false;':'  function screenSelection('),source.indexOf('  return { downloadArchive,'));
  return Function(...Object.keys(page),body+'\nreturn audioEntries;')(...Object.values(page));
};
