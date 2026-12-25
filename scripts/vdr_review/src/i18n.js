// UI-only language resources. Never translate evidence, cue text, speakers or
// project fields. Importing this module performs no DOM, storage or network work.
(function(root){
'use strict';
const DEFAULT_LOCALE='zh-TW',FALLBACK_LOCALE='en';
const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const MESSAGES=Object.freeze({
 'zh-TW':Object.freeze({
  'app.title':'VDR 核聽工具',
  'action.play':'播放','action.pause':'暫停',
  'action.playCue':'播放本句','action.chooseCue':'先點選一句',
  'action.save':'儲存案件','action.load':'開啟案件','action.delete':'刪除',
  'action.confirmDeleteCue':'刪除這一句？','action.exportResults':'匯出調查成果（ZIP）',
  'playback.playing':'▶ 播放中','playback.currentPosition':'⏸ 目前位置','playback.typing':'✎ 打字中',
  'playback.error':'播放未完成：{message}','playback.fault':'有個面板更新時出錯，可能停在先前的時間。請儲存案件，再重新整理頁面。',
  'playback.playingReplayLabel':'播放中，重播本句：{time}',
  'playback.playCueLabel':'播放本句：{time}',
  'review.title':'逐字稿','review.new':'還沒聽過','review.unclear':'聽不清楚','review.confirm':'確認',
  'review.unsaved':'尚未儲存','review.unassignedSpeaker':'未指定講者',
  'review.timingPending':'起訖待確認','review.progress':'{channel}　{total} 句','review.progressOne':'{channel}　{total} 句',
  'workbench.typePlaceholder':'輸入聽到的內容…','workbench.finishCue':'記下一句 ↵',
  'workbench.inputPlaceholder':'輸入內容',
  'workbench.inputTitle':'點選從這句繼續播放；已在輸入時可直接修字',
  'workbench.showAdvanced':'顯示進階工具','workbench.filterAll':'全部',
  'workbench.searchPlaceholder':'搜尋內容／講者／原文',
  'wave.pending':'未分析','wave.ready':'波形已處理','wave.loading':'正在建立波形…','wave.missing':'缺段','wave.range':'範圍',
  'srt.import':'匯入 SRT','srt.exportSegment':'音檔 WAV（ZIP）','srt.exportWhole':'整份錄音 WAV（ZIP）',
  'common.cancel':'取消'
 }),
 en:Object.freeze({
  'app.title':'VDR Audio Review',
  'action.play':'Play','action.pause':'Pause',
  'action.playCue':'Play line','action.chooseCue':'Select a line first',
  'action.save':'Save case','action.load':'Open case','action.delete':'Delete',
  'action.confirmDeleteCue':'Delete this line?','action.exportResults':'Export investigation results (ZIP)',
  'playback.playing':'▶ Playing','playback.currentPosition':'⏸ Current position','playback.typing':'✎ Typing',
  'playback.error':'Playback failed: {message}','playback.fault':'A panel ran into an error and may have stopped at an earlier time. Save the case, then reload the page.',
  'playback.playingReplayLabel':'Playing, replay line: {time}',
  'playback.playCueLabel':'Play line: {time}',
  'review.title':'Transcript','review.new':'Not listened yet','review.unclear':'Unclear','review.confirm':'Confirm',
  'review.unsaved':'Unsaved','review.unassignedSpeaker':'Unassigned speaker',
  'review.timingPending':'Timing needs review','review.progress':'{channel} · {total} lines','review.progressOne':'{channel} · {total} line',
  'workbench.typePlaceholder':'Type what you hear…','workbench.finishCue':'Add line ↵',
  'workbench.inputPlaceholder':'Enter transcript',
  'workbench.inputTitle':'Click to play from this line; click again while typing to edit',
  'workbench.showAdvanced':'Show advanced tools','workbench.filterAll':'All',
  'workbench.searchPlaceholder':'Search transcript / speaker / original text',
  'wave.pending':'Not analyzed','wave.ready':'Waveforms processed','wave.loading':'Building waveforms…','wave.missing':'Missing segment','wave.range':'Range',
  'srt.import':'Import SRT','srt.exportSegment':'Audio (WAV in a ZIP)','srt.exportWhole':'Whole recording (WAV in a ZIP)',
  'common.cancel':'Cancel'
 }),
 ja:Object.freeze({
  'app.title':'VDR 音声確認ツール',
  'action.play':'再生','action.pause':'一時停止',
  'action.playCue':'この文を再生','action.chooseCue':'文を選択してください',
  'action.save':'案件を保存','action.load':'案件を開く','action.delete':'削除',
  'action.confirmDeleteCue':'この文を削除しますか？','action.exportResults':'調査成果を出力（ZIP）',
  'playback.playing':'▶ 再生中','playback.currentPosition':'⏸ 現在位置','playback.typing':'✎ 入力中',
  'playback.error':'再生できませんでした：{message}','playback.fault':'パネルの更新中にエラーが起きました。前の時刻のまま止まっている可能性があります。案件を保存し、ページを再読み込みしてください。',
  'playback.playingReplayLabel':'再生中。この文をもう一度再生：{time}',
  'playback.playCueLabel':'この文を再生：{time}',
  'review.title':'文字起こし','review.new':'未聴取','review.unclear':'聞き取り困難','review.confirm':'確認',
  'review.unsaved':'未保存','review.unassignedSpeaker':'話者未指定',
  'review.timingPending':'開始・終了の確認が必要','review.progress':'{channel}　{total} 件','review.progressOne':'{channel}　{total} 件',
  'workbench.typePlaceholder':'聞こえた内容を入力…','workbench.finishCue':'文を確定 ↵',
  'workbench.inputPlaceholder':'文字起こしを入力',
  'workbench.inputTitle':'クリックでこの文から再生。入力中はそのまま修正できます',
  'workbench.showAdvanced':'詳細ツールを表示','workbench.filterAll':'すべて',
  'workbench.searchPlaceholder':'内容／話者／原文を検索',
  'wave.pending':'未解析','wave.ready':'波形解析済み','wave.loading':'波形を作成中…','wave.missing':'欠落区間','wave.range':'表示範囲',
  'srt.import':'SRT を読み込む','srt.exportSegment':'音声 WAV（ZIP）','srt.exportWhole':'録音全体 WAV（ZIP）',
  'common.cancel':'キャンセル'
 }),
 'zh-CN':Object.freeze({
  'app.title':'VDR 核听工具',
  'action.play':'播放','action.pause':'暂停',
  'action.playCue':'播放本句','action.chooseCue':'请先选择一句',
  'action.save':'保存案件','action.load':'打开案件','action.delete':'删除',
  'action.confirmDeleteCue':'删除这一句？','action.exportResults':'导出调查成果（ZIP）',
  'playback.playing':'▶ 播放中','playback.currentPosition':'⏸ 当前位置','playback.typing':'✎ 输入中',
  'playback.error':'播放未完成：{message}','playback.fault':'有个面板更新时出错，可能停在先前的时间。请保存案件，再刷新页面。',
  'playback.playingReplayLabel':'播放中，重播本句：{time}',
  'playback.playCueLabel':'播放本句：{time}',
  'review.title':'逐字稿','review.new':'还没听过','review.unclear':'听不清楚','review.confirm':'确认',
  'review.unsaved':'尚未保存','review.unassignedSpeaker':'未指定说话人',
  'review.timingPending':'起止待确认','review.progress':'{channel}　{total} 句','review.progressOne':'{channel}　{total} 句',
  'workbench.typePlaceholder':'输入听到的内容…','workbench.finishCue':'记下一句 ↵',
  'workbench.inputPlaceholder':'输入内容',
  'workbench.inputTitle':'点击从这句继续播放；已在输入时可直接改字',
  'workbench.showAdvanced':'显示高级工具','workbench.filterAll':'全部',
  'workbench.searchPlaceholder':'搜索内容／说话人／原文',
  'wave.pending':'未分析','wave.ready':'波形已处理','wave.loading':'正在生成波形…','wave.missing':'缺失段','wave.range':'范围',
  'srt.import':'导入 SRT','srt.exportSegment':'音频 WAV（ZIP）','srt.exportWhole':'整份录音 WAV（ZIP）',
  'common.cancel':'取消'
 })
});
function localeName(value){
 if(typeof value!=='string'||!/^\s*[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*\s*$/i.test(value))throw new TypeError('Invalid UI locale');
 return value.trim().replace(/_/g,'-').split('-').map((part,index)=>index===0?part.toLowerCase():
  part.length===2?part.toUpperCase():part.length===4?part[0].toUpperCase()+part.slice(1).toLowerCase():part.toLowerCase()).join('-');
}
// First visit only (no saved choice): the first language the tool has, in the browser's order of preference.
// Chinese goes by script, then region: Hant, TW, HK and MO open in Traditional, Hans, CN, SG and MY in
// Simplified, and plain zh keeps the original Traditional default. Nothing the tool has: English.
function browserLocale(languages){
 for(const tag of Array.isArray(languages)?languages:[]){
  if(typeof tag!=='string')continue;
  const parts=tag.trim().toLowerCase().replace(/_/g,'-').split('-');
  if(parts[0]==='zh')return parts.includes('hant')?'zh-TW':parts.some(part=>['hans','cn','sg','my'].includes(part))?'zh-CN':'zh-TW';
  if(parts[0]==='ja')return 'ja';
  if(parts[0]==='en')return 'en';
 }
 return FALLBACK_LOCALE;
}
function flatMessages(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError('UI messages must be a flat dictionary');
 const copy=Object.create(null);
 for(const [key,text] of Object.entries(value)){
  if(!/^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$/i.test(key)||
   key.split('.').some(part=>['__proto__','prototype','constructor'].includes(part))||typeof text!=='string')throw new TypeError('Invalid UI message');
  copy[key]=text;
 }
 return copy;
}
// Many successive reports use the same templates with different values.
// Cache the parse only. Look up each argument and retain unbound tokens
// just as a fresh substitution would, including repeated parameters.
const templates=new Map();
function interpolate(text,params){
 if(!params||typeof params!=='object')return text;
 let parts=templates.get(text);
 if(!parts){
  parts=[];let from=0;
  for(const m of text.matchAll(/\{([a-z][a-z0-9_]*)\}/gi)){
   parts.push(text.slice(from,m.index),m[1],m[0]);from=m.index+m[0].length;
  }
  parts.push(text.slice(from));
  if(text.length<=4096){
   if(templates.size===512)templates.clear();
   templates.set(text,parts);
  }
 }
 let result=parts[0];
 for(let i=1;i<parts.length;i+=3){
  const name=parts[i],value=own(params,name)?params[name]:undefined;
  result+=(['string','number','boolean','bigint'].includes(typeof value)?String(value):parts[i+1])+parts[i+2];
 }
 return result;
}
function create(options={}){
 if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Invalid UI language options');
 let locale=localeName(options.locale===undefined?DEFAULT_LOCALE:options.locale);
 const listeners=new Set();
 const fallback=localeName(options.fallbackLocale===undefined?FALLBACK_LOCALE:options.fallbackLocale),catalog=Object.create(null);
 for(const [name,entries] of Object.entries(MESSAGES))catalog[name]=flatMessages(entries);
 function addMessages(name,entries){const normalized=localeName(name),copy=flatMessages(entries);
  catalog[normalized]=Object.assign(Object.create(null),catalog[normalized]||{},copy);return api;}
 // Thousands of cue labels normally request the same language in a row.
 // Retain only the last validated fallback order. Resolve entries against
 // the live dictionaries so addMessages takes effect immediately.
 let lastRequest,order;
 function lookup(key,requested){
  if(!order||lastRequest!==requested){
   const names=[],add=name=>{if(!names.includes(name))names.push(name);const base=name.split('-')[0];if(!names.includes(base))names.push(base);};
   add(localeName(requested));add(fallback);add(FALLBACK_LOCALE);add(DEFAULT_LOCALE);
   lastRequest=requested;order=names;
  }
  for(const name of order){
   const text=catalog[name]?.[key]; // null-prototype dictionaries of strings
   if(text!==undefined)return text;
  }
 }
 // An export can still be writing rows after the reviewer switches UI
 // language. Scope default substitutions to one synchronous batch without
 // changing getLocale(), notifying listeners, or retaining a callback.
 let messageLocale;
 const api={
  withMessageLocale(name,render){
   const previous=messageLocale;
   messageLocale=localeName(name);
   try{return render();}finally{messageLocale=previous;}
  },
  t(key,params={},requested=messageLocale??locale){if(typeof key!=='string')throw new TypeError('UI message key must be a string');
   const text=lookup(key,requested);return text===undefined?key:text.includes('{')?interpolate(text,params):text;},
  /** An error with the words of a message, which errorText gives again in the language of the moment. paramKeys: parameters that are texts themselves, by their keys. */
  error(key,params={},paramKeys){
   const error=/** @type {Error&{i18nKey?:string,i18nParams?:object,i18nParamKeys?:object}} */(new Error(api.t(key,params)));
   error.i18nKey=key;error.i18nParams={...params};if(paramKeys)error.i18nParamKeys=paramKeys;
   return error;
  },
  // A file the browser can no longer read: its disk was taken out, or it was moved or changed. The browser says so in
  // English and without the file; this is the tool's own reason, with the path where it is known. Any other error is returned as it is.
  lostFile(error,path){
   if(!/^Not(?:Readable|Found)Error$/.test(error?.name)||!api.has('core.fileLost'))return error;
   return api.error('core.fileLost',{path:path?' '+path:''});
  },
  // An error as a worker sends it to the page: posted as it is, it loses its message key, and its name, by which a lost file is recognized.
  plainError(error,path){
   const {message,i18nKey,i18nParams,i18nParamKeys}=api.lostFile(error,path);
   return {message,i18nKey,i18nParams,i18nParamKeys};
  },
  errorText(error){
   error=api.lostFile(error);
   if(error&&typeof error.i18nKey==='string'&&api.has(error.i18nKey)){
    const params={...(error.i18nParams||{})};
    for(const [name,key] of Object.entries(error.i18nParamKeys||{}))if(typeof key==='string'&&api.has(key))params[name]=api.t(key,params);
    return api.t(error.i18nKey,params);
   }
   return String(error?.message??error??'');
  },
  has(key,requested=locale){return typeof key==='string'&&lookup(key,requested)!==undefined;},
  getLocale:()=>locale,
  setLocale(name){const next=localeName(name);if(next!==locale){const previous=locale;locale=next;for(const listener of [...listeners])listener(locale,previous);}return locale;},
  onChange(listener){if(typeof listener!=='function')throw new TypeError('UI language listener must be a function');listeners.add(listener);return ()=>listeners.delete(listener);},
  /** What is drawn by code is drawn anew, as after a change of the language: for new colours. */
  refresh(){for(const listener of [...listeners])listener(locale,locale);},
  getMessages(name=locale){return Object.freeze({...catalog[localeName(name)]});},
  apply(scope){
   if(!scope&&typeof document!=='undefined')scope=document;if(!scope)return 0;
   const attributes={'data-i18n':'textContent','data-i18n-title':'title','data-i18n-placeholder':'placeholder','data-i18n-aria-label':'aria-label'};
   const selector=Object.keys(attributes).map(name=>'['+name+']').join(','),nodes=[];
   if(typeof scope.matches==='function'&&scope.matches(selector))nodes.push(scope);
   if(typeof scope.querySelectorAll==='function')nodes.push(...scope.querySelectorAll(selector));
   const bindings=Object.entries(attributes);
   for(const node of nodes){let params={};const raw=node.getAttribute?.('data-i18n-params');if(raw){try{params=JSON.parse(raw);}catch(e){/* retain visible placeholders on malformed bindings */}}
    for(const [attribute,target] of bindings){
     const key=node.getAttribute?.(attribute);if(!key)continue;
     if(target==='textContent'){if(node.children?.length)continue;node.textContent=api.t(key,params);}
     else node.setAttribute(target,api.t(key,params));
    }
   }
   return nodes.length;
  },
  addMessages,
  availableLocales:()=>Object.keys(catalog).sort()
 };
 if(options.messages!==undefined){
  if(!options.messages||typeof options.messages!=='object'||Array.isArray(options.messages))throw new TypeError('Invalid UI locale dictionaries');
  const bundles=Object.entries(options.messages).map(([name,entries])=>[localeName(name),flatMessages(entries)]);
  for(const [name,entries] of bundles)addMessages(name,entries);
 }
 return Object.freeze(api);
}
const api=Object.freeze({...create(),create,browserLocale,DEFAULT_LOCALE,FALLBACK_LOCALE,messages:MESSAGES});
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.VDRI18n=api;
})(typeof self!=='undefined'?self:this);
