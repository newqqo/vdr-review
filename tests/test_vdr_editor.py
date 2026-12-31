"""Synthetic editor contracts; no case files, browser services or Python at end user."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

SRC = (Path(__file__).resolve().parents[1] / "scripts/vdr_review/src").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def run_node(code):
    result = subprocess.run(
        [NODE, "-e", code], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(result.stdout)


def test_file_session_reuses_handle_and_only_success_clears_dirty():
    result = run_node(f"""
const E=require('{SRC}/editor.js');
(async()=>{{
 const calls=[],handle={{name:'唯一主檔.json'}};
 let response={{saved:false,cancelled:true}},bad=false;
 const s=E.createFileSession(async o=>{{calls.push(o.handle);if(bad)throw Error('disk');return response;}});
 s.changed();const cancelled=await s.save('case',{{}}),afterCancel=s.dirty();
 // The browser shows a download itself. The next one is a file of its own.
 response={{saved:false,downloaded:true}};await s.save('case',{{}});const afterDownload=[s.dirty(),s.handle()];s.changed();afterDownload.push(s.dirty());
 response={{saved:true,handle}};await s.save('case',{{}});const afterSave=s.dirty();
 s.changed();await s.save('case',{{}});const reused=calls.at(-1)===handle;
 s.changed();bad=true;let error='';try{{await s.save('case',{{}})}}catch(e){{error=e.message;}}
 console.log(JSON.stringify({{cancelled,afterCancel,afterDownload,afterSave,reused,error,afterError:s.dirty()}}));
}})();
""")
    assert result == {
        "cancelled": {"saved": False, "cancelled": True},
        "afterCancel": True,
        "afterDownload": [False, None, True],
        "afterSave": False,
        "reused": True,
        "error": "disk",
        "afterError": True,
    }


def test_file_session_does_not_hide_edits_made_during_async_write_or_replace():
    result = run_node(f"""
const E=require('{SRC}/editor.js');
(async()=>{{
 let finish;const old={{name:'old'}},newer={{name:'new'}};
 const s=E.createFileSession(()=>new Promise(resolve=>finish=resolve));
 s.changed();const first=s.save('case',{{}}),busy=await s.save('case',{{}});
 s.changed();finish({{saved:true,handle:old}});await first;
 const laterDirty=s.dirty(),reused=s.handle()===old;
 const next=s.save('case',{{}});s.replace(newer);finish({{saved:true,handle:old}});
 const superseded=await next;
 console.log(JSON.stringify({{busy,laterDirty,reused,superseded:superseded.superseded,
  afterReplaceDirty:s.dirty(),preservedNewHandle:s.handle()===newer}}));
}})();
""")
    assert result == {
        "busy": {"saved": False, "busy": True},
        "laterDirty": True,
        "reused": True,
        "superseded": True,
        "afterReplaceDirty": False,
        "preservedNewHandle": True,
    }


@pytest.mark.parametrize("field,value", [("text", "new"), ("spk", "B"), ("start", 1), ("end", 4)])
def test_editing_words_speaker_or_timing_leaves_the_line_as_it_is(field, value):
    result = run_node(f"""
const E=require('{SRC}/editor.js');
const previous={{A1:[{{id:1,start:0,end:3,text:'old',spk:'A',st:1}}]}};
const state=JSON.parse(JSON.stringify(previous));state.A1[0][{json.dumps(field)}]={json.dumps(value)};
const changed=E.settleTimings(previous,state);
console.log(JSON.stringify({{status:state.A1[0].st,changed:changed.length,previous:previous.A1[0].st}}));
""")
    assert result == {"status": 1, "changed": 0, "previous": 1}


def test_indexed_timing_snapshot_detects_changes_after_reordering():
    result = run_node(f"""
const E=require('{SRC}/editor.js');
const a={{id:10,start:0,end:0.1,text:'A',spk:'A',st:0,timing_review:{{reason:'srt_zero_duration'}}}},b={{...a,id:20,start:2,end:2.1}};
const prior={{A1:new Map([[10,a],[20,b]])}},state={{A1:[{{...b}},{{...a,end:1}}]}};
const changed=E.settleTimings(prior,state);
console.log(JSON.stringify([changed.map(c=>c.id),state.A1.map(c=>c.st),a.st,b.st]));
""")
    assert result == [[10], [0, 1], 0, 0]


def test_confirming_a_line_without_content_edits_is_kept():
    result = run_node(f"""
const E=require('{SRC}/editor.js');
const previous={{A1:[{{id:1,start:0,end:3,text:'old',spk:'A',st:0}}]}};
const state=JSON.parse(JSON.stringify(previous));state.A1[0].st=1;
E.settleTimings(previous,state);
console.log(JSON.stringify(state.A1[0].st));
""")
    assert result == 1


@pytest.mark.parametrize("field,value", [("text", "文字修正"), ("spk", "B"), ("st", 1)])
def test_pending_timing_is_not_resolved_by_text_speaker_or_review_status(field, value):
    result = run_node(f"""
const E=require('{SRC}/editor.js');
const marker={{reason:'legacy_zero_duration',original_start:20,original_end:20,placeholder_seconds:0.1,origin_t0_utc:'2026-01-01T00:00:00.000Z'}};
const previous={{A1:[{{id:1,start:20,end:20.1,text:'原文',spk:'A',st:0,timing_review:marker}}]}};
const state=JSON.parse(JSON.stringify(previous));state.A1[0][{json.dumps(field)}]={json.dumps(value)};
E.settleTimings(previous,state);
console.log(JSON.stringify({{cue:state.A1[0],markerSame:JSON.stringify(state.A1[0].timing_review)===JSON.stringify(marker)}}));
""")
    assert result["markerSame"] and result["cue"]["st"] == 0
    assert "timing_origin" not in result["cue"]


@pytest.mark.parametrize("field,value", [("start", 19.8), ("end", 22)])
def test_only_time_edits_resolve_pending_timing_and_leave_an_origin_record(field, value):
    result = run_node(f"""
const E=require('{SRC}/editor.js');
const marker={{reason:'legacy_zero_duration',original_start:20,original_end:20,placeholder_seconds:0.1,origin_t0_utc:'2026-01-01T00:00:00.000Z'}};
const previous={{A1:[{{id:1,start:20,end:20.1,text:'原文',spk:'A',st:0,timing_review:marker}}]}};
const state=JSON.parse(JSON.stringify(previous));state.A1[0][{json.dumps(field)}]={json.dumps(value)};
const changed=E.settleTimings(previous,state);
console.log(JSON.stringify({{cue:state.A1[0],count:changed.length,marker}}));
""")
    assert result["count"] == 1 and result["cue"]["st"] == 1 and "timing_review" not in result["cue"]
    assert result["cue"]["timing_origin"] == {**result["marker"], "resolution": "time_adjusted_in_editor"}


# A tiny DOM implements only the editor's display/event surface. It lets the real
# import/save/bundle handlers run with the real project validator and ZIP writer.
HARNESS = r"""
global.VDRI18n=require(SRC+'/i18n.js');
require(SRC+'/i18n_core.js');
require(SRC+'/i18n_ui.js');
require(SRC+'/i18n_editor.js');
require(SRC+'/i18n_app.js');
global.ReviewState=require(SRC+'/review_state.js');
global.VDRProject=require(SRC+'/project.js');
const Editor=require(SRC+'/editor.js'),elements={},listeners={},alerts=[],downloads=[];
const storage=new Map();global.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
global.setTimeout=()=>0;
class Element {
 constructor(id=''){this.id=id;this.value='';this.children=[];this.dataset={};this.style={setProperty(){}};
  this.classList={contains:()=>false,toggle(){}};this.clientWidth=300;this.clientHeight=100;this.scrollTop=0;
  this.scrollHeight=20;this.selectionStart=0;this.selectionEnd=0;this.tagName='DIV';this.hidden=false;this.events={};}
 set id(value){if(this._id&&elements[this._id]===this)delete elements[this._id];this._id=value;if(value)elements[value]=this;}
 get id(){return this._id||'';}
 set innerHTML(value){this.html=value;this.children=[];}
 get innerHTML(){return this.html||'';}
 setAttribute(name,value){(this.attributes||(this.attributes={}))[name]=String(value);}
 addEventListener(name,fn){this.events[name]=fn;}
 appendChild(el){this.children.push(el);el.parentNode=this;return el;}
 removeChild(el){const i=this.children.indexOf(el);if(i<0)throw Error('missing row');this.children.splice(i,1);el.parentNode=null;return el;}
 prepend(el){this.children.unshift(el);el.parentNode=this;}
 replaceChildren(...nodes){this.children=[];for(const node of nodes)this.appendChild(node);}
 insertAdjacentElement(_,el){this.adjacent=el;}
 querySelector(selector){if(selector==='.tx')return this.tx||(this.tx=new Element());if(selector==='.edhead')return this.head||(this.head=new Element());return null;}
 querySelectorAll(){return [];}
 getContext(){return new Proxy({measureText:t=>({width:9*String(t).length})}, {get:(o,k)=>o[k]||(()=>{})});}
 getBoundingClientRect(){return {left:0,top:0,bottom:100,width:300,height:100};}
 scrollIntoView(){} focus(){} setSelectionRange(){} click(){downloads.push(this.download);}
}
global.document={getElementById:id=>elements[id]||(elements[id]=new Element(id)),
 createElement:tag=>{const n=new Element();n.tagName=tag.toUpperCase();return n;},
 createTextNode:text=>{const n=new Element();n.nodeType=3;n.nodeValue=n.textContent=text;return n;},
 querySelectorAll:()=>[],addEventListener:(k,fn)=>listeners[k]=fn,
 body:new Element(),activeElement:{tagName:'BODY'}};
global.window={addEventListener:(k,fn)=>listeners[k]=fn};
global.confirm=()=>true;global.alert=m=>alerts.push(m);global.prompt=()=>null;
global.URL={createObjectURL:()=> 'blob:test',revokeObjectURL(){}};
const $=document.getElementById;
$('edflt').value='all';$('edrate').value='1';
const au={currentTime:0,paused:true,addEventListener(){},play(){},pause(){}},sel=new Element();sel.value='A1';
let extra={events:'',other:'',fixed:false,time_offset_s:0,time_offset_basis:'',own_dims:[null,null,null,null],other_dims:[null,null,null,null]};
const ctx={au,sel,T0:1767225600,LT:28800,ENV:{},ENVR:4,VHF:{},KEY:'bound-key',NAME:'SYNTHETIC',channels:['A1'],
 recordingId:'a'.repeat(64),dur:60,extra:{get:()=>extra,set:x=>{extra=x}},defaultExtra:extra,
 investigationEventsCsv:()=>'"Time","Event"\r\n"00:01","Synthetic entry"',
 bundleEntries:async(channels,deliver)=>deliver([{name:'A1_原音.wav',data:new Uint8Array([1,2])},{name:'A1_來源清單.json',data:'{}'}],()=>{},channels.map(channel=>({channel})),[]),
 exportClip:async()=>{}};
const editor=Editor.init(ctx);
const cue={id:1,start:0,end:2,text:'existing',spk:'A',st:1,orig:'',origNo:null,ovl:false};
function doc(){return {version:4,recording_id:'a'.repeat(64),t0_utc:'2026-01-01T00:00:00.000Z',tz_hours:8,
 state:{A1:[{...cue,text:'loaded'}]},spks:['A'],spkColor:{A:'#123456'},uid:2,extra};}
function openImport(data,name='案件.json'){return $('imJson').onchange({target:{files:[{name,text:async()=>JSON.stringify(data)}],value:'x'}});}
async function confirmScopedBundle(){
 const dialog=$('handoffDialog'),before=downloads.length;
 dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;dialog.onclose();};
 await $('exBundle').onclick();
 if(!dialog.open||downloads.length!==before||!$('handoffPreview').innerHTML.includes('CSV'))throw Error('expected scope check before download');
 await $('packNow').onclick();
 if(dialog.open||downloads.length!==before+1)throw Error('expected exactly one download');
}
// With another note on screen even the case that is there already is opened anew, not only taken as the file to save to.
async function load(data){$('projectImportCancel').onclick();const failures=alerts.length,own=extra,busy=Object.values(editor.state()).some(lines=>lines.length);
 if(busy)extra={...extra,events:(extra.events||'')+' '};await openImport(data);
 if(alerts.length===failures&&!$('projectImportPanel').hidden&&!$('projectImportReplace').disabled)$('projectImportReplace').onclick();else if(busy)extra=own;}
"""


def in_editor(code):
    return run_node("const SRC=" + json.dumps(SRC) + ";\n" + HARNESS + code)


def test_import_is_transactional_source_bound_and_preserves_in_memory_recovery():
    result = in_editor(r"""
(async()=>{
 editor.state().A1.push({...cue});editor.changed();
 const before=JSON.stringify(editor.state()),bad=doc();bad.recording_id='b'.repeat(64);
 await load(bad);const unchanged=before===JSON.stringify(editor.state());
 const malformed=doc();malformed.state.A1[0].st=99;await load(malformed);
 const stillUnchanged=before===JSON.stringify(editor.state());
 const good=doc();good.t0_utc='2026-01-01T00:00:10.000Z';await load(good);
 const loaded=editor.state().A1[0],loadedDirty=editor.dirty(),recover=$('edsave').adjacent;
 recover.onclick();
 console.log(JSON.stringify({unchanged,stillUnchanged,errors:alerts.length,loadedText:loaded.text,loadedStart:loaded.start,
  loadedDirty,recovered:editor.state().A1[0].text,recoveredDirty:editor.dirty(),recoveryVisible:!recover.hidden}));
})();
""")
    assert result == {
        "unchanged": True,
        "stillUnchanged": True,
        "errors": 2,
        "loadedText": "loaded",
        "loadedStart": 10,
        "loadedDirty": False,
        "recovered": "existing",
        "recoveredDirty": True,
        "recoveryVisible": True,
    }


def test_editor_real_save_handler_uses_same_file_and_never_marks_cancel_as_saved():
    result = in_editor(r"""
(async()=>{
 editor.state().A1.push({...cue});editor.changed();
 let picks=0,writes=0,closes=0,cancel=true;
 const handle={name:'my-case.json',createWritable:async()=>({write:async b=>{JSON.parse(await b.text());writes++;},close:async()=>closes++})};
 global.showSaveFilePicker=async()=>{picks++;if(cancel)throw Object.assign(Error(),{name:'AbortError'});return handle;};
 await $('saveP').onclick();const cancelDirty=editor.dirty();cancel=false;
 await $('saveP').onclick();const savedDirty=editor.dirty();
 editor.state().A1[0].text='edited';editor.changed();await $('saveP').onclick();
 console.log(JSON.stringify({picks,writes,closes,cancelDirty,savedDirty,dirty:editor.dirty(),status:editor.state().A1[0].st}));
})();
""")
    assert result == {
        "picks": 2, "writes": 2, "closes": 2, "cancelDirty": True,
        "savedDirty": False, "dirty": False, "status": 1,
    }


def test_saving_notifies_other_panels_only_for_a_new_edit():
    result = in_editor(r"""
(async()=>{
 const input=$('edcompose'),type=text=>{input.value=text;input.events.input();};
 const updates=[],written=[];
 ctx.onChange=()=>updates.push(editor.state().A1.map(c=>c.text));
 global.showSaveFilePicker=async()=>({name:'my-case.json',createWritable:async()=>({
  write:async blob=>written.push(JSON.parse(await blob.text()).state.A1.map(c=>c.text)),close:async()=>{}
 })});
 async function save(){
  await $('saveP').onclick();
  const cached=JSON.parse(storage.get('bound-key'));
  return {updates:updates.splice(0),dirty:editor.dirty(),saved:cached.as_in_file};
 }
 type('第一句');$('edcomposeAdd').onclick();
 const typed=updates.splice(0),first=await save(),again=await save();
 au.currentTime=12;type('第二句');
 const draft=await save();
 console.log(JSON.stringify({typed,first,again,draft,written}));
})();
""")
    one, both = ["第一句"], ["第一句", "第二句"]
    assert result["typed"] == [one]
    assert result["first"] == result["again"] == {"updates": [], "dirty": False, "saved": True}
    assert result["draft"] == {"updates": [both], "dirty": False, "saved": True}
    assert result["written"] == [one, one, both]


def test_typing_while_saving_keeps_the_written_lines_as_the_file_baseline():
    result = in_editor(r"""
(async()=>{
 const input=$('edcompose'),add=text=>{input.value=text;input.events.input();$('edcomposeAdd').onclick();};
 const written=[],contents=VDRProject.contents;
 let scans=0;
 VDRProject.contents=data=>{scans++;return contents(data);};
 global.showSaveFilePicker=async()=>({name:'my-case.json',createWritable:async()=>({
  write:async blob=>written.push(JSON.parse(await blob.text())),
  close:async()=>{if(written.length===1){au.currentTime=12;add('第二句');}}
 })});
 async function save(){
  scans=0;
  await $('saveP').onclick();
  const file=written.at(-1),{filed,leftAs}=JSON.parse(storage.get('bound-key_left'));
  return {file:file.state.A1.map(c=>c.text),screen:editor.state().A1.map(c=>c.text),dirty:editor.dirty(),
   matches:JSON.stringify(filed||leftAs)===JSON.stringify(contents(file)),scans};
 }
 add('第一句');
 console.log(JSON.stringify([await save(),await save()]));
})();
""")
    both = ["第一句", "第二句"]
    assert result == [
        {"file": ["第一句"], "screen": both, "dirty": True, "matches": True, "scans": 1},
        {"file": both, "screen": both, "dirty": False, "matches": True, "scans": 1},
    ]


def test_only_a_blocked_save_picker_offers_a_copy_and_only_accepting_downloads_it():
    result = in_editor(r"""
(async()=>{
 let prompts=0,accept=false;
 global.confirm=()=>{prompts++;return accept;};
 editor.state().A1.push({...cue});editor.changed();
 const attempt=async name=>{
  global.showSaveFilePicker=async()=>{throw Object.assign(Error(),{name});};
  await $('saveP').onclick();return [prompts,downloads.length,editor.dirty()];
 };
 const cancel=await attempt('AbortError'),decline=await attempt('NotAllowedError');
 accept=true;const accepted=await attempt('NotAllowedError');
 console.log(JSON.stringify({cancel,decline,accepted,name:downloads[0],message:$('edsave').textContent}));
})();
""")
    assert result["cancel"] == [0, 0, True] and result["decline"] == [1, 0, True]
    assert result["accepted"] == [2, 1, False] and result["name"].endswith(".vdr.json")
    assert result["name"] in result["message"] and "開啟案件" in result["message"]


def test_open_with_file_input_only_when_the_picker_itself_is_blocked():
    result = in_editor(r"""
(async()=>{
 let picks=0;
 $('imJson').click=()=>picks++;
 const denied=async()=>{throw Object.assign(Error('denied'),{name:'NotAllowedError'});};
 const attempt=async picker=>{window.showOpenFilePicker=picker;await $('loadP').onclick();return [picks,alerts.length];};
 console.log(JSON.stringify([await attempt(async()=>{throw Object.assign(Error(),{name:'AbortError'});}),
  await attempt(denied),await attempt(async()=>[{getFile:denied}])]));
})();
""")
    assert result == [[0, 0], [1, 0], [1, 1]]


def test_saving_from_the_second_window_says_where_the_file_is_chosen():
    result = in_editor(r"""
(async()=>{
 // A click or a key in another window does not count for the browser: it refuses the file window, and the question whether the page may write.
 const refuse=async()=>{throw Object.assign(Error('Must be handling a user gesture'),{name:'SecurityError'});},said=[];
 const say=async()=>{await $('saveP').onclick();said.push([$('edsave').textContent,editor.dirty()]);};
 editor.state().A1.push({...cue});editor.changed();global.showSaveFilePicker=refuse;await say();
 const handle={name:'my-case.json',createWritable:async()=>({write:async()=>{},close:async()=>{}})};global.showSaveFilePicker=async()=>handle;await say();
 handle.requestPermission=refuse;editor.state().A1[0].text='edited';editor.changed();await say();
 console.log(JSON.stringify(said));
})();
""")
    where = "還沒存檔。請在主視窗按「儲存案件」選擇檔案"
    assert result == [[where, True], ["已儲存。載入原錄音後，若未自動接續，按「開啟案件」（my-case.json）", False], [where, True]]


def test_saving_says_how_to_go_on_the_next_day():
    # The lines come back with the recording. Where the browser holds no copy of them, the file has to be opened too.
    result = in_editor(r"""
(async()=>{
 const handle={name:'my-case.json',createWritable:async()=>({write:async()=>{},close:async()=>{}})},said=[],say=async()=>{await $('saveP').onclick();said.push($('edsave').textContent.split(' · ')[0]);};
 global.showSaveFilePicker=async()=>handle;editor.state().A1.push({...cue});editor.changed();await say();
 localStorage.setItem=()=>{throw Error('quota');};editor.state().A1[0].text='edited';editor.changed();await say();
 console.log(JSON.stringify(said));
})();
""")
    assert result == ["已儲存。載入原錄音後，若未自動接續，按「開啟案件」（my-case.json）", "已儲存。下次載入同一份錄音，再用「開啟案件」接著做（my-case.json）"]


def test_every_export_names_its_file_above_the_buttons_and_long_enough_to_be_read():
    result = in_editor(r"""
(async()=>{
 let now=Date.now();Date.now=()=>now;const out={},said=()=>$('exportSaid').textContent,line=()=>$('edsave').textContent;
 editor.state().A1.push({...cue});editor.changed();
 for(const id of ['exSheet','exCsv','exSrt','exBundle']){const made=downloads.length;await $(id).onclick();out[id]=[...downloads.slice(made),said(),line()===said()];}
 // Sound and video come from other parts of the page, which give the name.
 editor.downloaded('SYNTHETIC_A1.mp4');out.video=said();
 // Twelve seconds in the line of messages; above the buttons until the next of them is pressed.
 now+=11500;editor.changed();out.later=line()===said();now+=1000;editor.changed();out.over=[line()===said(),said()===out.video];
 VDRI18n.setLocale('en');out.english=said();
 // Not a click between them, nor one that opens "Other formats".
 const press=closest=>{$('exportOptions').events.click({target:{closest}});return said();},inner=selector=>/(^|,)(#exportMore>)?summary/.test(selector)?{}:null;
 out.pressed=[press(()=>null)===out.english,press(inner)===out.english,press(()=>({}))];
 console.log(JSON.stringify(out));
})();
""")
    seen = "（見瀏覽器的下載清單）"
    assert result["exSheet"] == ["SYNTHETIC_核聽表.html", "已下載 SYNTHETIC_核聽表.html" + seen + "；用瀏覽器開啟，可列印或存成 PDF", True]
    for key in ("exCsv", "exSrt", "exBundle"):
        name, said, same = result[key]
        assert same and said == "已下載 " + name + seen
    assert [Path(result[key][0]).suffix for key in ("exCsv", "exSrt", "exBundle")] == [".csv", ".srt", ".zip"]
    assert result["video"] == "已下載 SYNTHETIC_A1.mp4" + seen
    assert result["later"] and result["over"] == [False, True]
    assert result["english"] == "Downloaded SYNTHETIC_A1.mp4 (see the browser’s downloads)" and result["pressed"] == [True, True, ""]


def test_the_handover_check_says_in_its_own_window_what_its_button_did():
    result = in_editor(r"""
const dialog=$('handoffDialog'),said=()=>$('handoffSaid').textContent||'',out=[];
dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};
editor.state().A1.push({...cue});editor.changed();
$('exSheet').onclick();out.push(said());
$('reviewHandoff').onclick();out.push(said());$('exReport').onclick();out.push(said());
VDRI18n.setLocale('en');out.push(said());
// Opened again, it says nothing about the time before.
$('closeHandoff').onclick();$('reviewHandoff').onclick();out.push(said());
console.log(JSON.stringify(out));
""")
    assert result == ["", "", "已下載 SYNTHETIC_核聽表.html（見瀏覽器的下載清單）；用瀏覽器開啟，可列印或存成 PDF",
                      "Downloaded SYNTHETIC_核聽表.html (see the browser’s downloads). Open it in a browser to print it or save it as PDF.", ""]


def test_a_sound_exported_is_kept_and_goes_into_the_file_but_is_no_unsaved_work():
    result = in_editor(r"""
(async()=>{
 let text;const handle={name:'my-case.json',createWritable:async()=>({write:async b=>{text=await b.text();},close:async()=>{}})};
 global.showSaveFilePicker=async()=>handle;
 const asks=()=>{let asked=false;listeners.beforeunload({preventDefault(){asked=true;}});return asked;},sounds=d=>JSON.parse(d).extra.transcription_exports;
 editor.state().A1.push({...cue});editor.changed();await $('saveP').onclick();const before=JSON.parse(text);
 extra={...extra,transcription_exports:[{audio_file:'a.wav'}]};editor.changed();
 const exported=[editor.dirty(),asks(),sounds(storage.get('bound-key')),sounds(text)??null];
 // Saved without any other change: the file is the one before with this list in it.
 await $('saveP').onclick();const after=JSON.parse(text);after.saved_at=before.saved_at;before.extra.transcription_exports=[{audio_file:'a.wav'}];
 const saved=[JSON.stringify(after)===JSON.stringify(before),editor.dirty()];
 // The next one after a change: the change is still to be saved.
 editor.state().A1[0].text='edited';editor.changed();extra={...extra,transcription_exports:[...extra.transcription_exports,{audio_file:'b.wav'}]};editor.changed();
 const edited=[editor.dirty(),asks(),sounds(storage.get('bound-key')).length];
 console.log(JSON.stringify({exported,saved,edited}));
})();
""")
    assert result == {"exported": [False, False, [{"audio_file": "a.wav"}], None], "saved": [True, False], "edited": [True, True, 2]}


def test_large_transcript_csv_preserves_click_snapshot_while_yielding_and_packaging():
    result = in_editor(r"""
(async()=>{
 const table=editor.state().A1;
 const original=Array.from({length:771},(_,i)=>({...cue,id:i+1,start:i/20,end:(i+1)/20,
  text:i%128?'line '+i:'  +""長\n\u{1f6a2}',st:i%4,ovl:i%7===0}));
 const holes=[[8,12],[15,19]];let offset,pending,shifts=0,steps=0,blob,bundled;
 const cells=(time,o)=>[VDRI18n.t('review.unclear')+' '+time+' '+o];
 const ship={headers:()=>['description'],at:t=>cells(t,offset)};
 ctx.ofs=()=>offset;ctx.pending=()=>pending;ctx.gaps=()=>holes;ctx.shipState=ship;
 URL.createObjectURL=b=>{blob=b;return 'blob:export'};
 const reset=()=>{
  VDRI18n.setLocale('zh-TW');offset=2.25;pending=3;holes[0][1]=12;
  table.splice(0,table.length,...structuredClone(original));
 };
 const change=()=>{
  shifts++;offset=-1;pending=0;holes[0][1]=9;table[510].text='after';table[512].start=0;
  table[513].st=1;table[700].ovl=false;table.pop();
  VDRI18n.setLocale('en');
 };
 // A synchronous editor host with no atOffset hook is the control.
 reset();await $('exCsv').onclick();
 const expected=Buffer.from(await blob.arrayBuffer()),name=downloads[0];
 let clock=0;
 globalThis.performance={now:()=>clock+=10};
 globalThis.scheduler={yield:async()=>{if(steps++===0)change()}};
 ship.atOffset=cells;
 const progress=$('exCsv').onclick();
 const waiting=downloads.length===1;
 await progress;
 const same=Buffer.from(await blob.arrayBuffer()).equals(expected)&&downloads[1]===name;
 const after=[VDRI18n.getLocale(),table[510].text,offset];
 reset();
 const zip=VDRProject.zipEntries;
 VDRProject.zipEntries=async entries=>{
  if(typeof entries[1].data!=='string')throw Error('expected CSV text');
  bundled=Buffer.from(await new Blob([entries[1].data]).arrayBuffer());
  return zip(entries);
 };
 ctx.bundleEntries=async(channels,deliver)=>{change();await deliver([],async()=>{steps++},[],[])};
 await $('exBundle').onclick();
 console.log(JSON.stringify({waiting,steps,shifts,same,after,bundle:bundled?.equals(expected),
  locale:VDRI18n.getLocale(),alerts}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result["waiting"] and result["steps"] >= 6 and result["shifts"] == 2
    assert result["same"] and result["bundle"] and not result["alerts"]
    assert result["after"] == ["en", "after", -1] and result["locale"] == "en"


def test_editor_bundle_collects_one_archive_without_clearing_unsaved_changes():
    result = in_editor(r"""
(async()=>{
 editor.state().A1.push({...cue});editor.changed();
 let entries;const original=VDRProject.zipEntries;
 VDRProject.zipEntries=async e=>{entries=e;return original(e);};
 await $('exBundle').onclick();
 let warned=false;listeners.beforeunload({preventDefault(){warned=true;}});
 console.log(JSON.stringify({names:entries.map(e=>e.name),downloads,dirty:editor.dirty(),warned,
  version:JSON.parse(entries[0].data).version,recording:JSON.parse(entries[0].data).recording_id}));
})();
""")
    assert result["names"] == [
        "SYNTHETIC_核聽案件.vdr.json", "全部聲道核聽表.csv", "SYNTHETIC_A1_20260101080000-20260101080100.srt",
        "交接說明.txt", "核聽表.html", "完整事件序列.csv", "A1_原音.wav", "A1_來源清單.json", "SHA256SUMS.txt",
    ]
    assert result["downloads"] == ["SYNTHETIC_A1_核聽交接成果.zip"]
    assert result["dirty"] and result["warned"]
    assert result["version"] == 4 and result["recording"] == "a" * 64


def test_legacy_import_requires_confirmation_and_retains_migration_in_saved_project():
    result = in_editor(r"""
(async()=>{
 editor.state().A1.push({...cue});editor.changed();
 const old=doc();old.version=3;delete old.recording_id;
 let confirms=0;global.confirm=()=>{confirms++;return false;};
 await load(old);const rejectedText=editor.state().A1[0].text;
 global.confirm=()=>{confirms++;return true;};await load(old);
 const importedDirty=editor.dirty();let saved;
 global.showSaveFilePicker=async()=>({name:'converted.json',createWritable:async()=>({
  write:async b=>{saved=JSON.parse(await b.text());},close:async()=>{}})});
 await $('saveP').onclick();
 console.log(JSON.stringify({rejectedText,confirms,importedDirty,imported:editor.state().A1[0].text,
  migration:saved.migration,version:saved.version,recording:saved.recording_id}));
})();
""")
    assert result["rejectedText"] == "existing" and result["confirms"] == 3
    assert result["importedDirty"] and result["imported"] == "loaded"
    assert result["migration"]["from_version"] == 3
    assert result["migration"]["source_binding"] == "explicit_user_confirmation"
    assert result["version"] == 4 and result["recording"] == "a" * 64


def test_srt_import_requires_full_date_and_has_no_nearest_day_guess():
    result = in_editor(r"""
(async()=>{
 const srt='1\n00:00:01,1 --> 00:00:02,12\nhello';
 const bytes=new TextEncoder().encode(srt);
 await $('imSrt').onchange({target:{files:[{name:'syn.srt',size:bytes.byteLength,arrayBuffer:async()=>bytes.buffer}],value:'x'}});
 const panel=$('imSrtBtn').adjacent;
 function field(id,node=panel){if(node.id===id)return node;for(const c of node.children){const n=field(id,c);if(n)return n;}}
 const date=field('srtLocalStart'),apply=field('srtImportApply');
 date.value='08:00:00';date.oninput();apply.onclick();
 const rejected=editor.state().A1.length===0&&apply.disabled&&!!field('srtImportError').textContent;
 date.value='2026-01-02T08:00:00';date.oninput();apply.onclick();
 const c=editor.state().A1[0];
 console.log(JSON.stringify({rejected,alerts:alerts.length,start:c.start,end:c.end,status:c.st,dirty:editor.dirty(),panelHidden:panel.hidden}));
})();
""")
    assert result == {"rejected": True, "alerts": 0, "start": 86401.1, "end": 86402.12, "status": 0, "dirty": True, "panelHidden": True}


def test_csv_has_full_dates_and_escapes_spreadsheet_formulas_without_altering_main_file():
    result = in_editor(r"""
(async()=>{
 editor.state().A1.push({...cue,text:'=HYPERLINK("x")',start:86400,end:86402});
 // A course, a range and a time, which a spreadsheet would turn into 5, a date and a time; and what it leaves alone.
 for(const [i,text] of ['005','1-2','10:30','270','005 度','3.5'].entries())editor.state().A1.push({...cue,id:50+i,text,start:86410+i,end:86410.5+i});
 editor.changed();
 let entries;const original=VDRProject.zipEntries;VDRProject.zipEntries=async e=>{entries=e;return original(e);};
 await confirmScopedBundle();
 console.log(JSON.stringify({csv:entries[1].data,original:JSON.parse(entries[0].data).state.A1[0].text}));
})();
""")
    assert "2026-01-02 08:00:00.000 UTC+8" in result["csv"]
    # The place in the recording as well: from one hour on a spreadsheet would leave the hour out.
    assert '"\'1440:00.00","\'1440:02.00","2026-01-02 08:00:00.000 UTC+8"' in result["csv"]
    assert "未載入此時段，未檢查" in result["csv"]
    assert '"\'=HYPERLINK(""x"")"' in result["csv"]
    for text in ("'005", "'1-2", "'10:30", "270", "005 度", "3.5"):
        assert f',"{text}",' in result["csv"]
    assert result["original"] == '=HYPERLINK("x")'


def test_zero_length_srt_entries_import_flagged_for_timing_review():
    result = in_editor(r"""
(async()=>{
 // AI transcripts often give very short words the same start and end.
 const srt='1\n00:00:01,000 --> 00:00:02,000\nSYNTHETIC first\n\n2\n00:00:03,500 --> 00:00:03,500\nSYNTHETIC zero\n\n3\n00:00:04,000 --> 00:00:05,000\nSYNTHETIC third';
 const bytes=new TextEncoder().encode(srt);
 await $('imSrt').onchange({target:{files:[{name:'syn.srt',size:bytes.byteLength,arrayBuffer:async()=>bytes.buffer}],value:'x'}});
 const panel=$('imSrtBtn').adjacent;
 function field(id,node=panel){if(node.id===id)return node;for(const c of node.children){const n=field(id,c);if(n)return n;}}
 const date=field('srtLocalStart'),apply=field('srtImportApply');
 date.value='2026-01-01T08:00:00';date.oninput();
 const preview=field('srtImportPreview').textContent;
 apply.onclick();
 const cues=editor.state().A1,zero=cues[1],cached=JSON.parse(storage.get('bound-key')).state.A1[1];
 console.log(JSON.stringify({preview,count:cues.length,zero,cached,message:$('edsave').textContent,
  others:[cues[0].timing_review,cues[2].timing_review]}));
})();
""")
    assert "1 句的開始等於結束" in result["preview"] and result["count"] == 3
    zero = result["zero"]
    assert zero["start"] == 3.5 and abs(zero["end"] - 3.6) < 1e-9 and zero["st"] == 0 and zero["text"] == "SYNTHETIC zero"
    assert zero["timing_review"] == {"reason": "srt_zero_duration", "original_start": 3.5, "original_end": 3.5,
                                     "placeholder_seconds": 0.1, "origin_t0_utc": "2026-01-01T00:00:00.000Z"}
    # The flagged entry passes the case-file check, so the browser copy and saving keep working.
    assert result["cached"]["timing_review"]["reason"] == "srt_zero_duration"
    assert "其中 1 句起訖待確認" in result["message"] and result["others"] == [None, None]


@pytest.mark.parametrize("line,reason", [("00:00:01,000 --> 00:00:00,500", "結束早於開始"),
                                         ("00:00:60,000 --> 00:01:01,000", "分或秒超過 59")])
def test_other_bad_srt_times_still_stop_the_import_and_name_the_line(line, reason):
    result = run_node("const E=require(" + json.dumps(SRC + "/srt.js") + ");\n" + r"""
const srt='1\n00:00:00,000 --> 00:00:01,000\nok\n\n2\nLINE\nbad';
try{E.parseSrt(srt);console.log(JSON.stringify({imported:true}));}catch(e){console.log(JSON.stringify({key:e.i18nKey,message:e.message}));}
""".replace("LINE", line))
    assert result["key"] == "editor.srtTimeInvalid"
    assert result["message"] == f"第 2 段字幕起訖時間無效（{line}：{reason}），整份未匯入"


def test_case_file_accepts_only_known_timing_review_reasons():
    result = run_node("const P=require(" + json.dumps(SRC + "/project.js") + ");\n" + r"""
const cue=reason=>({id:1,start:3.5,end:3.6,text:'x',spk:'',st:0,timing_review:{reason,original_start:3.5,original_end:3.5,placeholder_seconds:0.1,origin_t0_utc:'2026-01-01T00:00:00.000Z'}});
const doc=reason=>({version:4,recording_id:'a'.repeat(64),t0_utc:'2026-01-01T00:00:00.000Z',tz_hours:8,state:{A1:[cue(reason)]},spks:[],uid:2,extra:{}});
const out={};for(const r of ['legacy_zero_duration','srt_zero_duration','made_up']){try{P.createProject(doc(r));out[r]='ok';}catch(e){out[r]=e.i18nKey;}}
console.log(JSON.stringify(out));""")
    assert result == {"legacy_zero_duration": "ok", "srt_zero_duration": "ok", "made_up": "core.project.timingFlag"}


def test_restoring_old_browser_progress_repairs_readbacks_to_deleted_cues_so_saving_works():
    # Deletes before v4 never cleaned up readbacks. Every other load path repairs them; this one must too.
    old = r"""
storage.set('vdrreview:SYNTHETIC:old',JSON.stringify({state:{A1:[
 {id:1,start:0,end:2,text:'kept',spk:'A',st:1,orig:'',origNo:null,ovl:false},
 {id:2,start:3,end:4,text:'readback',spk:'A',st:1,orig:'',origNo:null,ovl:false,repOf:99}]},uid:3}));
ctx.legacy=[{key:'vdrreview:SYNTHETIC:old',t0:1767225600}];
"""
    code = "const SRC=" + json.dumps(SRC) + ";\n" + HARNESS.replace(
        "const editor=Editor.init(ctx);", old + "const editor=Editor.init(ctx);") + r"""
(async()=>{
 $('legacyApply').onclick();
 const readback=editor.state().A1.find(c=>c.text==='readback');
 let writes=0;const handle={name:'case.json',createWritable:async()=>({write:async b=>{JSON.parse(await b.text());writes++;},close:async()=>{}})};
 global.showSaveFilePicker=async()=>handle;
 await $('saveP').onclick();
 console.log(JSON.stringify({alerts,writes,dirty:editor.dirty(),repOf:'repOf' in readback,st:readback.st,review:readback.repetition_review}));
})();
"""
    result = run_node(code)
    assert result["alerts"] == [] and result["writes"] == 1 and not result["dirty"]
    assert not result["repOf"] and result["st"] == 1
    assert result["review"] == {"previous_id": 99, "reason": "missing"}


def test_batch_height_measurement_and_synchronous_search_with_edits_and_resize():
    result = in_editor(r"""
const order=[], stable=Element.prototype.querySelector;
Element.prototype.querySelector=function(selector){
 const t=stable.call(this,selector);
 if(selector==='.tx'&&!t.measured){
   t.measured=true;
   Object.defineProperty(t,'scrollHeight',{get(){order.push('read');return 17*this.value.split('\n').length}});
   Object.defineProperty(t.style,'height',{set(v){if(v!=='auto')order.push(v);this.h=v}});
 }
 return t;
};
const arr=editor.state().A1,q=$('edq'),list=$('edlist');
for(let i=0;i<9;i++)arr.push({...cue,id:i+1,text:Array(i+1).fill('port '+i).join('\n')});
const steps=[];
function search(term){
 order.length=0;q.value=term;q.oninput();
 steps.push([list.children.map(r=>r.dataset.id),order.slice()]);
}
search('p');search('por');search('Port １');
list.clientWidth+=50;search('port 1');
arr[0].text='port 1';editor.changed();search('port 1');
q.onblur();search('port 1');search('');
console.log(JSON.stringify(steps));
""")
    all_rows = [list(range(1, 10)), ["read"] * 9 + [f"{i * 17 + 2}px" for i in range(1, 10)]]
    matching = [[2], ["read", "36px"]]
    edited = [[1, 2], ["read", "read", "19px", "36px"]]
    assert result == [all_rows, [all_rows[0], []], [[2], []], matching, edited, edited, all_rows]


def test_narrowing_search_keeps_order_heights_outside_note_and_original_matches():
    result = in_editor(r"""
const list=$('edlist'),q=$('edq'),arr=editor.state().A1;
arr.push({...cue,id:1,text:'turn',orig:'turn left'}, {...cue,id:2,text:'left',spk:'turn left'},
 {...cue,id:3,spk:'B',text:'turn right'}, {...cue,id:4,start:-10,end:-5,text:'turn left'});
const search=value=>{q.value=value;q.oninput()};
search('turn');
const [note,one,two]=list.children;
list.scrollTop=25;
search('turn left');
const narrowed=[list.children.length,list.children[0]===note,list.children[1]===one,
 list.children[2]===two,one.tx.value,one.tx.style.height,list.scrollTop];
search('turn right');
const replaced=list.children.map(row=>row.dataset.id);
search('absent');
const empty=[list.innerHTML.includes('noFilteredRecords'),list.children[0].dataset.i18n];
search('');
console.log(JSON.stringify([narrowed,replaced,empty,list.children.map(row=>row.dataset.id)]));
""")
    assert result == [[3, True, True, True, "turn", "22px", 25], [None, 3],
                      [True, "editor.outsideRecords"], [None, 1, 2, 3]]


def test_cue_index_matches_source_order_for_unsorted_overlaps_and_window_boundaries():
    source = Path(SRC, "editor.js").read_text(encoding="utf-8")
    index = source[source.index("function cueIndex("):source.index("function settleTimings(")]
    result = run_node(index + r"""
const assert=require('node:assert/strict');
let seed=751,checked=0;
const rand=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>4)%n;
for(const n of [0,1,5,180,4000]){
 const rows=Array.from({length:n},(_,i)=>{
   const start=rand(250)-30;
   return {start,end:start+(i%317?rand(38)+1:999),id:2*n-i};
 });
 for(const arr of [rows,rows.slice().sort((a,b)=>a.start-b.start)]){
  const before=JSON.stringify(arr),index=cueIndex(arr);
  for(let i=0;i<n;i++)assert.equal(index.positions.get(arr[i].id),i);
  for(let j=0;j<250;j++){
   const a=rand(330)-55,b=j%2?a+rand(40):a;
   const got=index.between(a,b);
   assert.deepEqual(got,arr.filter(c=>c.start<=b&&c.end>=a));
   assert.deepEqual(got.filter(c=>a<c.end&&c.start<=a),arr.filter(c=>c.start<=a&&a<c.end));
   checked++;
  }
  assert.equal(JSON.stringify(arr),before);
 }
}
console.log(JSON.stringify(checked));
""")
    assert result == 2500
