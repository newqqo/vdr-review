"""Simple listen/type workbench contracts; synthetic audio, no evidence or network."""

import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

import pytest

from test_vdr_editor import SRC
from test_vdr_multitrack import in_multitrack
from test_vdr_stream import run_node as run_player_node

sys.path.insert(0, str(Path(SRC).parent))
from build import page_template  # noqa: E402


class WorkbenchMarkup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.stack = []
        self.nodes = {}
        self.elements = []
        self.duplicates = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        identity = attrs.get("id")
        node = {
            "tag": tag, "attrs": attrs,
            "details": [a.get("id") for t, a in self.stack if t == "details"],
            "ancestor_ids": [a["id"] for _, a in self.stack if a.get("id")],
            "ancestor_classes": [c for _, a in self.stack for c in a.get("class", "").split()],
            "parent": self.stack[-1] if self.stack else None,
        }
        self.elements.append(node)
        if identity:
            if identity in self.nodes:
                self.duplicates.append(identity)
            self.nodes[identity] = node
        if tag not in {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}:
            self.stack.append((tag, attrs))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break


def in_workbench(code, setup=""):
    return in_multitrack(r"""
const composer=$('edcompose');
function type(value){composer.value=value;composer.events.input({target:composer});}
function key(props={}){const event={target:composer,key:'Enter',prevented:false,stopped:false,
 preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...props};
 composer.events.keydown(event);return event;}
""" + code, r"""
document.body.classList.contains=()=>false;
const offStates=[];$('edtool').classList.toggle=(name,value)=>{if(name==='off')offStates.push(value);};
$('tcpanel').hidden=true;  // as in the page markup; Esc closes it first when open
""" + setup)


def in_row_workbench(code, setup=""):
    """Local DOM extension for real delegated row handlers, not shared mocks."""
    return in_workbench(r"""
const subtitleRow=id=>$('edlist').children.find(r=>+r.dataset.id===id);
const subtitleText=id=>subtitleRow(id).querySelector('.tx');
async function rowFixture(){const data=doc();data.state.A1=[
 {...cue,id:1,start:10,end:12,text:'第一句'},
 {...cue,id:2,start:30,end:35,text:'第二句'},
 {...cue,id:3,start:10.5,end:13,text:'重疊句'}];data.uid=4;await load(data);await settle();}
function rowEvent(name,target,props={}){const e={target,button:0,pointerId:7,clientX:10,clientY:10,detail:1,
 preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},...props};
 const handler=$('edlist').events[name];if(handler)handler(e);return e;}
function clickSubtitle(id,{alreadyFocused=false,selectedText='',kind='text',drag=false}={}){
 const r=subtitleRow(id),target=kind==='text'?r.querySelector('.tx'):kind==='card'?r:r.querySelector(kind);
 document.activeElement=alreadyFocused?target:{tagName:'BODY'};
 selectionText='';if(target.tagName==='TEXTAREA'){target.selectionStart=0;target.selectionEnd=0;}
 rowEvent('pointerdown',target);
 if(target.tagName==='TEXTAREA'){document.activeElement=target;rowEvent('focusin',target);}
 if(drag)rowEvent('pointermove',target,{clientX:50,clientY:10});
 selectionText=selectedText;if(target.tagName==='TEXTAREA'&&selectedText)target.selectionEnd=selectedText.length;
 rowEvent('click',target);return target;
}
function cueIndicators(){return $('edlist').children.filter(r=>r.dataset.id).map(r=>{
 const badge=r.querySelector('.cue-playstate');return {id:+r.dataset.id,active:r.classList.contains('act'),
  playing:r.classList.contains('is-playing'),current:r.classList.contains('cur'),data:r.dataset.playing,
  badge:badge?.textContent,hidden:badge?.hidden};});}
""" + code, r"""
let selectionText='';window.getSelection=()=>({isCollapsed:!selectionText,toString:()=>selectionText});
const scrollCalls=[],outerScrollCalls=[];
const originalCreate=document.createElement,baseQuery=Element.prototype.querySelector;
function tracked(el){if(el._rowTracked)return el;el._rowTracked=true;
 el.classList={contains:k=>(el.className||'').split(/\s+/).includes(k),
  toggle(k,on){const set=new Set((el.className||'').split(/\s+/).filter(Boolean));
   if(on===undefined)on=!set.has(k);if(on)set.add(k);else set.delete(k);el.className=[...set].join(' ');return on;},
  add(...names){for(const k of names)this.toggle(k,true);},remove(...names){for(const k of names)this.toggle(k,false);}};
 return el;
}
document.createElement=tag=>tracked(originalCreate(tag));
Element.prototype.matches=function(selector){return selector.split(',').some(s=>{s=s.trim();
 if(s.startsWith('.'))return this.classList.contains(s.slice(1));if(s==='[data-a=play]')return this.dataset.a==='play';
 if(s==='[data-a=acc]')return this.dataset.a==='acc';return this.tagName===s.toUpperCase();});};
Element.prototype.closest=function(selector){for(let el=this;el;el=el.parentNode)if(el.matches?.(selector))return el;return null;};
Element.prototype.querySelector=function(selector){
 if(this.id==='edlist'){
  const found=/^\.er(?:\[data-id=["']?(\d+)["']?\])?(\.act)?(?: (.*))?$/.exec(selector);
  if(found){const r=this.children.find(n=>n.dataset.id&&(!found[1]||+n.dataset.id===+found[1])&&(!found[2]||n.classList.contains('act')));
   return found[3]?r?.querySelector(found[3])||null:r||null;}
 }
 if(selector==='.tx'){const t=tracked(baseQuery.call(this,selector));t.tagName='TEXTAREA';t.className='tx';t.parentNode=this;return t;}
 if(selector==='.cue-playstate'){
  if(!this._badge){const b=tracked(new Element());b.className='cue-playstate';b.tagName='SPAN';b.parentNode=this;
   const match=/<span[^>]*class="cue-playstate"[^>]*>([^<]*)<\/span>/.exec(this.innerHTML);
   b.textContent=match?match[1]:'';b.hidden=match?/\bhidden\b/.test(match[0].split('>')[0]):true;this._badge=b;}
  return this._badge;
 }
 if(selector==='.etime'||selector==='[data-a=play]'||selector==='[data-a=acc]'){
  const action=selector==='[data-a=acc]'?'acc':'play',key='_button_'+action;
  if(!this[key]){const b=tracked(new Element());b.tagName='BUTTON';b.className=action==='play'?'etime':'esug';b.dataset.a=action;
   b.parentNode=this;b.firstChild={nodeValue:'▶ 00:10'};this[key]=b;}return this[key];
 }
 return baseQuery.call(this,selector);
};
Element.prototype.querySelectorAll=function(selector){if(this.id==='edlist'){
 const rs=this.children.filter(r=>r.dataset.id);
 if(selector==='.er')return rs;if(selector==='.etime')return rs.map(r=>r.querySelector('.etime'));
 if(selector==='.cue-playstate')return rs.map(r=>r.querySelector('.cue-playstate'));
 }return [];};
Element.prototype.scrollIntoView=function(options){outerScrollCalls.push({id:this.id,cue:this.dataset.id,options});};
Element.prototype.scrollTo=function(options){scrollCalls.push({id:this.id,...options});this.scrollTop=options.top;};
Element.prototype.getBoundingClientRect=function(){if(this.id==='edlist')return {left:0,top:100,bottom:300,width:300,height:200};
 if(this.parentNode?.id==='edlist'){const i=this.parentNode.children.indexOf(this),top=100+i*120-this.parentNode.scrollTop;
  return {left:0,top,bottom:top+80,width:300,height:80};}
 return {left:0,top:0,bottom:100,width:300,height:100};};
Object.defineProperty(Element.prototype,'offsetTop',{get(){return this.parentNode?.id==='edlist'?this.parentNode.children.indexOf(this)*120:0;}});
Object.defineProperty(Element.prototype,'offsetHeight',{get(){return this.parentNode?.id==='edlist'?80:this.clientHeight;}});
$('edlist').clientHeight=200;$('edlist').scrollHeight=1000;
const realPlay=au.play;let playCalls=0;au.play=()=>{playCalls++;return realPlay();};
""" + setup)


def test_primary_map_composer_and_save_are_visible_without_modes_or_consent():
    source = page_template()
    markup = WorkbenchMarkup()
    markup.feed(source)
    assert markup.duplicates == []
    for identity in ["map", "edcompose", "edcomposeAdd", "saveP", "loadP", "playbtn", "seek"]:
        assert markup.nodes[identity]["details"] == []
        assert "hidden" not in markup.nodes[identity]["attrs"]
    for identity in ["exportOptions", "importOptions", "navigationDetails", "viewOptions", "speakerOptions", "about"]:
        assert markup.nodes[identity]["tag"] == "details"
        assert "open" not in markup.nodes[identity]["attrs"]
    # The few keys are on the page itself, not behind a button.
    assert markup.nodes["keyHints"]["details"] == [] and "hidden" not in markup.nodes["keyHints"]["attrs"]
    assert markup.nodes["edundo"]["details"] == []
    assert "navigationDetails" in markup.nodes["cv"]["details"]
    assert "navigationDetails" in markup.nodes["events"]["details"]
    assert all("viewOptions" in markup.nodes[identity]["details"] for identity in ["edq", "edcompact", "editmode", "edadd"])
    assert "speakerOptions" in markup.nodes["spkbar"]["details"]
    # Every export in one panel; what is read in or cleared in the other.
    assert all(markup.nodes[identity]["details"] == ["exportOptions"] for identity in ["exBundle", "exSheet", "exCopy", "reviewHandoff"])
    assert all(markup.nodes[identity]["details"] == ["exportOptions", "exportMore"] for identity in ["exCsv", "exSrt", "exportStart", "exportRange", "exportCopy", "exportVideo", "exportWhole", "exportAsr"])
    assert all(markup.nodes[identity]["details"] == ["importOptions"] for identity in ["imSrtBtn", "imSugBtn", "edreset", "edclearcache"])
    assert not {"showAux", "tileConsent", "tips", "tipsok"}.intersection(markup.nodes)
    assert "body:not(.auxiliary)" not in source
    assert "#edtool.off{display:none}" in source
    # A narrow window puts the areas one after another, the transcript first.
    assert "@media (max-width:900px)" in source and ".workbench>#edpanel{order:-1!important}" in source


def test_export_opens_with_what_is_handed_in_and_no_two_buttons_have_one_name():
    markup = WorkbenchMarkup()
    markup.feed(Path(SRC, "app.html").read_text(encoding="utf-8"))
    buttons = [node for node in markup.elements if "exportOptions" in node["details"] and node["tag"] == "button" and "pbtn" in node["attrs"].get("class", "")]
    first, other = ([node for node in buttons if ("exportMore" in node["details"]) == inside] for inside in (False, True))
    # Three at first, and beside each whom it is for, for a screen reader too; then the check before one of them is handed in.
    assert [node["attrs"]["id"] for node in first] == ["exSheet", "exCopy", "exBundle", "reviewHandoff"]
    beside = [markup.nodes[node["attrs"]["aria-describedby"]] for node in first]
    assert [node["attrs"]["data-i18n"] for node in beside] == ["ui.sheetFor", "ui.copyFor", "ui.bundleFor", "ui.reviewFor"]
    assert all(node["parent"] is button["parent"] for node, button in zip(beside, first))
    # Everything else is one press away: closed, not hidden, and no advanced tool that has to be turned on.
    assert [node["attrs"]["id"] for node in other] == ["exCsv", "exSrt", "exportRange", "exportCopy", "exportVideo", "exportWhole", "exportAsr"]
    more = markup.nodes["exportMore"]
    assert more["tag"] == "details" and more["details"] == ["exportOptions"] and "open" not in more["attrs"] and "hidden" not in more["attrs"]
    assert all("adv" not in node["ancestor_classes"] + node["attrs"].get("class", "").split() and "hidden" not in node["attrs"] for node in [more, *buttons])
    # The times and the channels are in one group, with a name, with the five buttons that go by them.
    part = markup.nodes["exHeadPart"]["parent"][1]
    assert part["role"] == "group" and part["aria-labelledby"] == "exHeadPart"
    assert [part["class"] in node["ancestor_classes"] for node in other] == [False, False, True, True, True, True, True]
    assert all(part["class"] in markup.nodes[identity]["ancestor_classes"] for identity in ("exportStart", "exportEnd", "exportChannels"))
    # What became of an export stands above the part that scrolls, and in the hand-over check beside its buttons.
    assert markup.nodes["exportSaid"]["details"] == ["exportOptions"] and "sheet-body" not in markup.nodes["exportSaid"]["ancestor_classes"]
    assert markup.nodes["handoffSaid"]["attrs"]["role"] == "status" and "handoffDialog" in markup.nodes["handoffSaid"]["ancestor_ids"]
    texts = in_workbench(r"""
const keys=['ui.sheet','ui.copyTranscript','action.exportResults','ui.reviewHandoff','ui.csvExport','ui.srtExport','srt.exportSegment','ui.copyPart','ui.exportVideo','srt.exportWhole','ui.exportAsr'];
console.log(JSON.stringify({keys,said:['zh-TW','en','ja','zh-CN'].map(locale=>keys.map(key=>VDRI18n.t(key,{},locale))),
 imports:['zh-TW','en','ja','zh-CN'].map(locale=>VDRI18n.t('ui.import',{},locale))}));
""")
    assert texts["keys"] == [node["attrs"]["data-i18n"] for node in buttons]
    for said in texts["said"]:
        # Each says what comes out: Word for what is pasted, ZIP where it is one.
        assert len(set(said)) == len(said) and all("Word" in said[i] for i in (1, 7)) and all("ZIP" in said[i] for i in (2, 6, 9, 10))
    assert texts["imports"] == ["匯入", "Import", "読み込み", "导入"] and markup.nodes["edreset"]["attrs"]["data-i18n"] == "ui.clearChannel"


def test_transcription_is_named_before_opening_other_formats_and_the_next_steps_follow_the_language():
    source = Path(SRC, "app.html").read_text(encoding="utf-8")
    summary = source.split('<details id="exportMore">', 1)[1].split("</summary>", 1)[0]
    assert 'data-i18n="ui.asrFormat"' in summary and "WAV · SRT · CSV · MP4" in summary
    result = in_workbench(r"""
const name='VDR-ASR_A1_0123456789abcdef.zip';
editor.downloaded(name,'appui.asrDownloaded');
const items=['zh-TW','en','ja','zh-CN'].map(locale=>{
 VDRI18n.setLocale(locale);
 return [VDRI18n.t('ui.asrFormat'),VDRI18n.t('ui.exportAsr'),$('exportSaid').textContent];
});
editor.downloaded('SYNTHETIC_A1.zip');
console.log(JSON.stringify({items,plain:$('exportSaid').textContent,name}));
""")
    for (label, button, message), save in zip(result["items"], ["儲存案件", "Save", "案件を保存", "保存案件"], strict=True):
        assert "WAV" in label and label in button
        assert all(word in message for word in [result["name"], save, "Ctrl+S", "WAV", "SRT"])
    assert "SYNTHETIC_A1.zip" in result["plain"] and "SRT" not in result["plain"]


def test_newer_file_selection_wins_while_first_handle_is_still_reading():
    result = in_workbench(r"""
(async()=>{
 await load(doc());
 const selected=text=>({name:text+'.json',text:async()=>{
  const data=doc();data.state.A1[0].text=text;return JSON.stringify(data);
 }});
 let release;
 window.showOpenFilePicker=async()=>[{getFile:()=>new Promise(resolve=>release=resolve)}];
 const first=$('loadP').onclick();await settle();
 window.showOpenFilePicker=async()=>[{getFile:async()=>selected('newer')}];
 await $('loadP').onclick();release(selected('older'));await first;
 const name=$('projectImportFilename').textContent;
 $('projectImportReplace').onclick();
 console.log(JSON.stringify({name,text:editor.state().A1[0].text,alerts}));
})();
""")
    assert result == {"name": "newer.json", "text": "newer", "alerts": []}


def test_replacing_project_during_pending_write_aborts_before_old_handle_commit():
    result = in_workbench(r"""
(async()=>{
 let release,aborts=0,closes=0;
 global.showSaveFilePicker=async()=>({name:'old.json',createWritable:async()=>({
  write:()=>new Promise(resolve=>release=resolve),abort:async()=>aborts++,close:async()=>closes++})});
 type('original');key();const pending=$('saveP').onclick();await settle();await settle();
 await load(doc());release();await pending;
 console.log(JSON.stringify({text:editor.state().A1[0].text,aborts,closes,dirty:editor.dirty(),alerts}));
})();
""")
    assert result == {"text": "loaded", "aborts": 1, "closes": 0, "dirty": False, "alerts": []}


@pytest.mark.parametrize("shift", [0.0, 2.5, -1.25])
def test_recovered_source_table_with_matching_and_shifted_time_origins(shift):
    result = in_workbench(r"""
const [a,b]=editor.state().A1;
a.text='edited';editor.changed();
const cached=JSON.parse(storage.get(ctx.KEY));
console.log(JSON.stringify({
 times:[a.start,a.end,b.start,b.end],signed:[a.start,b.end].map(v=>Object.is(v,-0)),
 shared:a.srt_source===b.srt_source,
 keys:Object.keys(a),edited:cached.state.A1[0].text,unchanged:cached.state.A1[1].text,
 references:cached.state.A1.map(c=>c.srt_source_ref),sources:cached.srt_sources,alerts}));
""", "const shift=" + str(shift) + r""";
const t0_utc=new Date((ctx.T0+shift)*1000).toISOString();
const data={version:5,t0_utc,recording_id:ctx.recordingId,uid:3,srt_sources:[{file:'in.srt'}],
 state:{A1:[{srt_source_ref:0,id:1,start:0,end:1,spk:'',text:'line 1',st:0},
            {id:2,start:-1,end:0,spk:'',srt_source_ref:0,text:'line 2',st:0}]}};
storage.set(ctx.KEY,JSON.stringify(data).replace('"start":0','"start":-0').replace('"end":0','"end":-0'));
""")
    assert result == {
        "times": [shift, 1 + shift, shift - 1, shift], "signed": [False, False],
        "shared": True, "keys": ["id", "start", "end", "spk", "text", "st", "srt_source"],
        "edited": "edited", "unchanged": "line 2", "references": [0, 0],
        "sources": [{"file": "in.srt"}], "alerts": [],
    }


def test_shared_receipt_never_expanded_in_editor_dirty_checks():
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.srt_sources=[{metadata:'x'.repeat(8192)}];
 data.state.C1=Array.from({length:256},(_,i)=>({...cue,id:i+2,start:i,end:i+1,srt_source_ref:0}));
 data.uid=258;
 const stringify=JSON.stringify;
 let maximum=0;
 JSON.stringify=function(...args){
  const text=stringify.apply(this,args);maximum=Math.max(maximum,text?.length||0);return text;
 };
 await load(data);const clean=!editor.dirty();
 editor.state().C1[255].text='updated';editor.changed();
 const cache=JSON.parse(storage.get('bound-key'));
 console.log(stringify({clean,dirty:editor.dirty(),text:cache.state.C1[255].text,
  sources:cache.srt_sources.length,maximum,alerts}));
})();
""")
    assert result["clean"] and result["dirty"] and result["text"] == "updated"
    assert result["sources"] == 1 and result["maximum"] < 100_000 and not result["alerts"]


def test_elapsed_editor_inputs_round_rollover_and_reject_invalid_ranges():
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.state.A1[0]={...cue,start:59.999,end:180};await load(data);selectCue(1);
 const edit=value=>{$('ts').value=value;$('ts').events.change({target:$('ts')});};
 const initial=$('ts').value;
 const attempts=['1:02:03:04','1::03','00:60.00','1e2','0x20','3155760001','-3155760001'];
 const starts=attempts.map(value=>{edit(value);return editor.state().A1[0].start;});
 edit('-00:01,25');const negative=[editor.state().A1[0].start,$('ts').value];
 edit('00:01:02.125');
 console.log(JSON.stringify({initial,starts,negative,valid:editor.state().A1[0].start,alerts}));
})();
""")
    assert result["initial"] == "01:00.00" and result["starts"] == [59.999] * 7
    assert result["negative"] == [-1.25, "-00:01.25"]
    assert result["valid"] == 62.125 and not result["alerts"]


def test_a_time_typed_for_a_line_lies_in_the_period_or_where_the_line_already_was():
    # A later end made the waveform endless and moved the line behind all others. An imported line may reach over the edge.
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[{...cue,id:1,start:100,end:110},{...cue,id:2,start:598,end:640},{...cue,id:3,start:-3,end:4},{...cue,id:4,start:590,end:599.998}];data.uid=5;await load(data);
 const edit=(id,field,...values)=>values.map(value=>{selectCue(id);$(field).value=value;$(field).events.change({target:$(field)});const c=editor.state().A1.find(x=>x.id===id);return [c.start,c.end];});
 console.log(JSON.stringify({end:edit(1,'te','20:00','10:00'),start:edit(1,'ts','10:00','09:59'),over:edit(2,'te','10:41','10:30'),before:edit(3,'te','-00:01','00:03'),said:$('edsave').textContent,
  shown:(ctx.dur=599.998,edit(4,'te','09:58','10:00.00','10:00.01'))}));
})();
""")
    assert result["end"] == [[100, 110], [100, 600]] and result["start"] == [[100, 600], [599, 600]]
    assert result["over"] == [[598, 640], [598, 630]] and result["before"] == [[-3, 4], [-3, 3]]
    # The end of the recording as the field shows it is its end.
    assert result["shown"] == [[590, 598], [590, 599.998], [590, 599.998]]


def test_reviewed_textarea_survives_automatic_save_and_selection_stays_intact():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.state.A1[0].orig='loaded';await load(data);
 const target=subtitleText(1);document.activeElement=target;rowEvent('focusin',target);
 const timers=[];global.setTimeout=(fn,delay)=>{if(delay===250)timers.push(fn);return timers.length;};
 target.value='updated';target.selectionStart=2;target.selectionEnd=5;
 rowEvent('input',target);timers.pop()();
 const stored=JSON.parse(storage.get('bound-key')).state.A1[0];
 console.log(JSON.stringify({same:target===subtitleText(1),selection:[target.selectionStart,target.selectionEnd],
  text:stored.text,status:stored.st,alerts}));
})();
""", r"""
const htmlProperty=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
Object.defineProperty(Element.prototype,'innerHTML',{get:htmlProperty.get,set(value){
 if(this.tx)this.tx.parentNode=null;delete this.tx;htmlProperty.set.call(this,value);
}});
""")
    assert result == {"same": True, "selection": [2, 5], "text": "updated", "status": 1, "alerts": []}


def test_unchanged_case_skips_repeated_cache_writes_but_retries_after_failure():
    result = in_workbench(r"""
(async()=>{
 let writes=0;
 const updates=[];ctx.onChange=()=>updates.push(editor.state().A1[0].text);
 // The second change finds no room, not even with the notes of the last save out of the way.
 localStorage.setItem=(key,value)=>{if(key==='bound-key'&&(++writes===2||writes===3))throw Error('quota');storage.set(key,value);};
 await load(doc());editor.changed();const initial=writes;
 editor.state().A1[0].text='updated';editor.changed();const failed=!editor.caching();
 editor.changed();editor.changed();
 const cached=JSON.parse(storage.get('bound-key')).state.A1[0].text;
 console.log(JSON.stringify({initial,writes,failed,ok:editor.caching(),cached,alerts,updates}));
})();
""")
    assert result == {"initial": 1, "writes": 4, "failed": True, "ok": True, "cached": "updated", "alerts": [],
                      "updates": ["loaded", "updated"]}


def test_a_copy_without_room_is_not_written_again_at_every_change_but_when_shorter_saved_or_left():
    result = in_workbench(r"""
(async()=>{
 await load(doc());
 // Room for so many characters and no more, as in a browser: each attempt is two writes, the second without the notes of the last save.
 let tries=0,room=4000;const out={},long='長'.repeat(5000),line=()=>editor.state().A1[0];
 localStorage.setItem=(key,value)=>{if(key==='bound-key'&&++tries&&value.length>room)throw Object.assign(Error('full'),{name:'QuotaExceededError'});storage.set(key,value);};
 const step=(name,todo)=>{const was=tries;todo();out[name]=[tries-was,editor.caching(),$('edsave').title.includes('cacheFailureHelp')||$('edsave').textContent.length>0];};
 line().text=long;step('refused',()=>editor.changed());
 step('typed on',()=>{for(let k=0;k<5;k++){line().text+='字';editor.changed();}});
 step('put away',()=>listeners.pagehide());step('saved',()=>{$('saveP').onclick();});
 step('shorter',()=>{line().text='短';editor.changed();});
 line().text=long;editor.changed();room=Infinity;step('room, typed on',()=>{line().text+='字';editor.changed();});step('room, put away',()=>listeners.pagehide());
 console.log(JSON.stringify({out,kept:JSON.parse(storage.get('bound-key')).state.A1[0].text.length}));
})();
""")
    assert {name: row[:2] for name, row in result["out"].items()} == {"refused": [2, False], "typed on": [0, False], "put away": [2, False], "saved": [2, False],
        "shorter": [1, True], "room, typed on": [0, False], "room, put away": [1, True]}
    assert result["kept"] == 5001


def test_a_copy_without_room_is_tried_again_after_a_minute_but_never_in_the_middle_of_typing():
    result = in_workbench(r"""
(async()=>{
 await load(doc());
 const minute=[],pauses=[];global.setTimeout=(f,ms)=>(ms===60000?minute:ms===250?pauses:[]).push(f);
 let tries=0,room=4000;const out={},line=()=>editor.state().A1[0],kept=()=>JSON.parse(storage.get('bound-key')).state.A1[0].text.length;
 localStorage.setItem=(key,value)=>{if(key==='bound-key'&&++tries&&value.length>room)throw Object.assign(Error('full'),{name:'QuotaExceededError'});storage.set(key,value);};
 const step=(name,todo)=>{const was=tries;todo();out[name]=[tries-was,editor.caching(),minute.length];};
 line().text='長'.repeat(5000);step('refused',()=>editor.changed());step('typed on',()=>{line().text+='一';editor.changed();});
 step('a minute, no room',()=>minute.shift()());step('typed again',()=>{line().text+='二';editor.changed();});
 room=1e6;step('a minute, room',()=>minute.shift()());out.kept=[kept()];
 room=4000;line().text+='三';editor.changed();step('left',()=>{line().text+='四';editor.changed();listeners.beforeunload({preventDefault(){}});listeners.pagehide();});
 // A pause in typing is due, or an input method is open: the minute itself writes nothing, the pause after it does.
 room=1e6;type('五');step('a minute, typing',()=>minute.at(-1)());step('the pause',()=>pauses.at(-1)());
 room=4000;line().text+='六';editor.changed();room=1e6;composer.events.compositionstart({});step('a minute, input method',()=>minute.at(-1)());
 composer.events.compositionend({});step('the pause after it',()=>pauses.at(-1)());out.kept.push(kept(),line().text.length);
 step('nothing owed',()=>minute.at(-1)());
 console.log(JSON.stringify(out));
})();
""")
    kept = result.pop("kept")
    # Attempts to write (two each when refused, the second without the notes of the last save), whether the copy is good, and the minutes waited for.
    assert result == {"refused": [2, False, 1], "typed on": [0, False, 1], "a minute, no room": [2, False, 1], "typed again": [0, False, 1], "a minute, room": [1, True, 0],
        "left": [2, False, 2], "a minute, typing": [0, False, 2], "the pause": [1, True, 2], "a minute, input method": [0, False, 3], "the pause after it": [1, True, 3], "nothing owed": [0, True, 3]}
    assert kept[0] == 5002 and kept[1] == kept[2]


def test_the_copy_of_the_lines_comes_before_the_notes_of_the_last_save_when_room_is_short():
    result = in_workbench(r"""
(async()=>{
 await load(doc());const noted=storage.has('bound-key_left');
 localStorage.setItem=(key,value)=>{if(key==='bound-key'&&storage.has('bound-key_left'))throw Error('quota');storage.set(key,value);};
 editor.state().A1[0].text='updated';editor.changed();
 console.log(JSON.stringify({noted,left:storage.has('bound-key_left'),ok:editor.caching(),cached:JSON.parse(storage.get('bound-key')).state.A1[0].text}));
})();
""")
    assert result == {"noted": True, "left": False, "ok": True, "cached": "updated"}


def test_every_panel_is_placed_by_the_layout_and_none_above_the_subtitle_list():
    source = Path(SRC, "app.html").read_text(encoding="utf-8")
    markup = WorkbenchMarkup()
    markup.feed(source)
    wave = markup.nodes["waveDetails"]
    assert wave["tag"] == "details" and "open" not in wave["attrs"]
    # The panels are children of the workbench and stay there: layout.js only gives them a place. The second window
    # (second.js) takes panels over whole, on request, and never the transcript.
    panels = ["mapPanel", "toolDock", "edpanel"] + [name + "Details" for name in
              ("radar", "wave", "event", "conning", "target", "digital", "raw", "navigation", "stream")]
    for identity in panels:
        assert markup.nodes[identity]["parent"][1]["id"] == "workbench", identity
    for identity in panels[3:]:
        assert markup.nodes[identity]["tag"] == "details" and "open" not in markup.nodes[identity]["attrs"]
    layout = Path(SRC, "layout.js").read_text(encoding="utf-8")
    for move in ("moveBefore", "insertBefore", "replaceChildren", "before(", "after("):
        assert move not in layout, "moving a panel rebuilds it and interrupts typing"
    assert "id === VDRAreas.FIXED ? '' : id;" in layout and "p !== 'tools' && p !== VDRAreas.FIXED" in layout
    assert "edpanel" not in wave["ancestor_ids"]
    for identity in ["edwaves", "edwaveRows", "edwave", "edwaveScale", "vhfseg"]:
        assert "workbench" in markup.nodes[identity]["ancestor_ids"]
        assert markup.nodes[identity]["details"] == ["waveDetails"]
        assert "edhead" not in markup.nodes[identity]["ancestor_classes"]
    # Keep the map first, then the on-demand four/six-channel waveform slot.
    order = list(markup.nodes)
    assert order.index("map") < order.index("waveDetails") < order.index("navigationDetails")


def test_delete_button_is_a_direct_nonadvanced_selected_sentence_control():
    source = Path(SRC, "app.html").read_text(encoding="utf-8")
    markup = WorkbenchMarkup()
    markup.feed(source)
    buttons = [node for node in markup.elements if node["attrs"].get("data-a") == "del"]
    assert len(buttons) == 1
    button = buttons[0]
    assert button["tag"] == "button" and button["parent"][1]["id"] == "edtool"
    assert "adv" not in button["attrs"].get("class", "").split() and "adv" not in button["ancestor_classes"]
    assert button["details"] == [] and "hidden" not in button["attrs"]
    assert button["attrs"]["data-i18n"] == "action.delete" and button["attrs"]["title"] == "刪除本句，可復原"


def test_primary_runtime_transcription_labels_are_not_tied_to_a_specific_service():
    for name in ["app.html", "app.js", "editor.js", "handin.js"]:
        source = Path(SRC, name).read_text(encoding="utf-8")
        assert not re.search(r"meeting\s*ink", source, re.IGNORECASE), name
    markup = WorkbenchMarkup()
    markup.feed(Path(SRC, "app.html").read_text(encoding="utf-8"))
    assert markup.nodes["imSrtBtn"]["attrs"]["data-i18n"] == "srt.import"
    assert markup.nodes["imSrtBtn"]["details"] == ["importOptions"]


def test_playing_on_from_the_buttons_of_a_line_is_no_edit():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();clickSubtitle(2);await settle();
 const lines=()=>JSON.stringify([...editor.state().A1].sort((a,b)=>a.id-b.id)),before=lines(),press=a=>$('edtool').events.click({target:{closest:()=>({dataset:a})}}),was=au.paused;
 // The button that plays on stands among those that edit the line, and has no edit of its own.
 $('edpp').onclick();press({});const played=was!==au.paused;
 $('edundo').onclick();const none=$('edsave').textContent;
 // One that edits it leaves a step to take back.
 press({a:'del'});const left=editor.state().A1.length;$('edundo').onclick();
 console.log(JSON.stringify({played,none,left,same:lines()===before,alerts}));
})();
""")
    assert result == {"played": True, "none": "沒有可復原的動作", "left": 2, "same": True, "alerts": []}


def test_subtitle_list_fills_the_panel_between_header_and_composer_footer():
    source = page_template()
    markup = WorkbenchMarkup()
    markup.feed(source)
    subtitles = markup.nodes["edlist"]
    assert subtitles["parent"][1]["id"] == "edpanel"
    assert not {"edhead", "edfoot"}.intersection(subtitles["ancestor_classes"])
    assert subtitles["attrs"]["tabindex"] == "0" and subtitles["attrs"]["aria-label"] == "逐字稿句子清單"
    for identity in ["edcomposer", "exportOptions", "importOptions"]:
        node = markup.nodes[identity]
        assert "edpanel" in node["ancestor_ids"] and "edfoot" in node["ancestor_classes"]
        assert "edhead" not in node["ancestor_classes"]
        assert node["parent"][1]["class"] == "edfoot"
    assert "edhead" in markup.nodes["edtool"]["ancestor_classes"]
    assert "edfoot" not in markup.nodes["edtool"]["ancestor_classes"]
    order = list(markup.nodes)
    assert order.index("edtool") < order.index("edlist") < order.index("edcomposer") < order.index("keyHints")

    def rules(selector):
        blocks = re.findall(r"(?<![\w>.#-])" + re.escape(selector) + r"\s*\{([^{}]*)\}", source)
        return [dict(part.strip().split(":", 1) for part in block.split(";") if ":" in part) for block in blocks]

    panel = {**rules("#edpanel,.mapcell")[0], **rules("#edpanel")[0]}
    assert panel["flex-direction"] == "column"
    assert panel["display"] == "flex" and panel["min-height"] == "0" and panel["min-width"] == "0"
    assert panel.get("overflow") != "hidden"
    header = rules("#edpanel>.edhead")[0]
    assert header["flex"] == "0 1 auto" and header["overflow"] == "auto"
    assert rules(".edfoot")[0]["flex"] == "none"
    subtitle_rules = rules("#edlist")
    base = subtitle_rules[0]
    assert base["box-sizing"] == "border-box"
    assert base["overflow-y"] == "auto" and base["overscroll-behavior"] == "contain"
    assert base["scrollbar-gutter"] == "stable"
    # The workbench shares remaining height after the actual player/status rows.
    # No fixed offset should bury the composer on a laptop.
    assert rules(".reviewing main")[0]["height"] == "100dvh"
    desk = rules(".workbench")[0]
    assert desk["position"] == "relative" and desk["flex"] == "1 1 0"
    every = rules(".workbench>*")[0]
    assert every["position"] == "absolute" and every["min-height"] == "0" and every["min-width"] == "0"
    assert not rules(".workbench")[1:] or all("grid" not in rule.get("display", "") for rule in rules(".workbench"))
    assert rules("#edpanel>*")[0]["flex"] == "none"
    fill, short, stacked = rules("#edpanel>#edlist")
    assert fill["flex"] == "1 0 140px" and int(fill["min-height"].removesuffix("px")) >= 140
    assert stacked["flex"] == "none" and stacked["height"] == "clamp(300px,45dvh,640px)"
    assert short["flex-basis"] == "80px" and short["min-height"] == "80px"
    assert rules("#edpanel")[-1]["max-height"] == "none"
    assert ".reviewing main{height:auto}" in source
    assert source.index("#edpanel>#edlist{flex:1 0 140px") < source.index("@media (min-width:901px) and (max-height:600px)") < source.rindex("@media (max-width:900px)")


def test_workspace_separators_are_keyboard_operable_and_outside_case_data():
    source = Path(SRC, "app.html").read_text(encoding="utf-8")
    markup = WorkbenchMarkup()
    markup.feed(source)
    assert markup.nodes["areaTools"]["parent"][1]["id"] == "workbench"
    assert markup.nodes["resetLayout"]["tag"] == "button"
    assert markup.nodes["resetLayout"]["details"] == []
    layout = Path(SRC, "layout.js").read_text(encoding="utf-8")
    # Every divider is made by one function: a separator with a name, a value and keys, out of the tab order when locked.
    divider = layout[layout.index("function describe("):layout.index("// ---- The two buttons of an area")]
    assert "setAttribute('role', 'separator')" in divider and "label(bar, 'layout.areaSplit', 'aria-label')" in divider
    for part in ("orientation:", "valuemin:", "valuemax:", "valuenow:", "bar.tabIndex = locked() ? -1 : 0", "'aria-disabled'"):
        assert part in divider, part
    for key in ("ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter"):
        assert key in divider, key
    assert "'vdrreview:layout'" in layout and "localStorage.removeItem(has.key)" in layout
    # The layouts' names, the lock and the file are buttons in one menu; nothing of it reaches the case.
    for identity in ("layoutSave", "layoutLock", "layoutExport", "layoutImport", "layoutSecond"):
        assert markup.nodes[identity]["tag"] == "button" and markup.nodes[identity]["details"] == ["layoutMenu"]
    for name in ("editor.js", "handin.js", "case_file.js", "merge.js", "package.js", "project.js", "report.js", "stream.js"):
        assert "vdrreview:layout" not in Path(SRC, name).read_text(encoding="utf-8")


@pytest.mark.parametrize("playing", [False, True])
def test_waveform_fold_redraw_preserves_live_composer_cues_channel_playback_and_cache(playing):
    result = in_workbench(r"""
(async()=>{
 await settle();await load(doc());au.currentTime=25;PLAY
 type('收合仍保留的聽打');await settle();
 const savedRows=rows().slice(),savedCanvases=savedRows.map(r=>r.children[1]);
 const snapshot=()=>JSON.stringify({state:editor.state(),extra,cache:[...storage.entries()],dirty:editor.dirty(),
  text:composer.value,channel:sel.value,time:au.currentTime,paused:au.paused,range:range(),changes,pauses});
 const before=snapshot(),requestsBefore=requests.length,paintBefore=savedCanvases.map(c=>c.operations.length);
 $('waveDetails').open=false;$('waveDetails').events.toggle();
 const closed={same:before===snapshot(),paint:savedCanvases.map(c=>c.operations.length)};
 for(const c of savedCanvases){c.clientWidth=420;c.clientHeight=44;}
 $('waveDetails').open=true;$('waveDetails').events.toggle();await settle();
 console.log(JSON.stringify({closed,paintBefore,same:before===snapshot(),
  reusedRows:rows().every((r,i)=>r===savedRows[i]&&r.children[1]===savedCanvases[i]),
  painted:savedCanvases.map((c,i)=>c.operations.length>paintBefore[i]),
  dimensions:savedCanvases.map(c=>[c.width,c.height]),requestsBefore,requestsAfter:requests.length,
  channels:rows().map(r=>r.dataset.channel),cues:editor.state().A1,text:composer.value,paused:au.paused}));
})();
""".replace("PLAY", "await au.play();" if playing else ""))
    assert result["closed"]["same"] and result["closed"]["paint"] == result["paintBefore"]
    assert result["same"] and result["reusedRows"] and all(result["painted"])
    assert result["dimensions"] == [[840, 88]] * 4
    assert result["requestsBefore"] == result["requestsAfter"]
    assert result["channels"] == ["A1", "A2", "A3", "C1"]
    assert [(c["text"], c["st"]) for c in result["cues"]] == [("loaded", 1), ("收合仍保留的聽打", 0)]
    assert result["text"] == "收合仍保留的聽打" and result["paused"] is (not playing)


@pytest.mark.parametrize("kind", ["text", "card"])
def test_first_click_of_subtitle_seeks_and_plays_continuously_without_editing_progress(kind):
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();await au.play();playCalls=0;const before=JSON.stringify({state:editor.state(),cache:[...storage.entries()],dirty:editor.dirty()});
 clickSubtitle(1,{kind:KIND});await settle();const jumped={time:au.currentTime,paused:au.paused,playCalls};
 audioTime=14;audioEvent('timeupdate');await settle();
 console.log(JSON.stringify({jumped,paused:au.paused,time:au.currentTime,pauses,
  same:before===JSON.stringify({state:editor.state(),cache:[...storage.entries()],dirty:editor.dirty()}),
  active:cueIndicators().filter(c=>c.active).map(c=>c.id)}));
})();
""".replace("KIND", json.dumps(kind)))
    assert result["jumped"] == {"time": 9.85, "paused": False, "playCalls": 1}
    assert not result["paused"] and result["time"] == 14 and result["pauses"] == []
    assert result["same"] and result["active"] == [1]


@pytest.mark.parametrize("kind", ["text", "card"])
def test_click_while_paused_moves_to_the_line_without_playing(kind):
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();const before=JSON.stringify(editor.state());
 clickSubtitle(2,{kind:KIND});await settle();
 console.log(JSON.stringify({time:au.currentTime,paused:au.paused,playCalls,same:before===JSON.stringify(editor.state()),
  active:cueIndicators().filter(c=>c.active).map(c=>c.id)}));
})();
""".replace("KIND", json.dumps(kind)))
    assert result["time"] == 29.85 and result["paused"] and result["playCalls"] == 0
    assert result["same"] and result["active"] == [2]


def test_row_replay_clears_an_old_sentence_end_stop_and_zero_start_does_not_go_negative():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();clickSubtitle(1,{kind:'[data-a=play]'});const boundedCalls=playCalls;
 clickSubtitle(2,{kind:'card'});await settle();const jumped=au.currentTime;
 audioTime=36;audioEvent('timeupdate');await settle();const continued=!au.paused;
 const data=doc();await load(data);clickSubtitle(1,{kind:'text'});await settle();
 console.log(JSON.stringify({boundedCalls,jumped,continued,pauses,start:au.currentTime,paused:au.paused,playCalls}));
})();
""")
    assert result["boundedCalls"] == 1 and result["jumped"] == 29.85 and result["continued"]
    assert result["pauses"] == [] and result["start"] == 0 and not result["paused"] and result["playCalls"] == 3


def test_reclick_in_focused_textarea_moves_cursor_without_replaying_or_seeking():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();await au.play();playCalls=0;clickSubtitle(1);await settle();audioTime=11.7;audioEvent('timeupdate');
 const before={time:au.currentTime,playCalls};clickSubtitle(1,{alreadyFocused:true});await settle();
 console.log(JSON.stringify({before,time:au.currentTime,playCalls,paused:au.paused,pauses}));
})();
""")
    assert result["before"] == {"time": 11.7, "playCalls": 1}
    assert result["time"] == 11.7 and result["playCalls"] == 1 and not result["paused"] and result["pauses"] == []


@pytest.mark.parametrize("selected_text,drag", [("選取字句", False), ("", True)])
def test_selecting_text_or_pointer_drag_does_not_start_subtitle_playback(selected_text, drag):
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();au.currentTime=50;const before=JSON.stringify(editor.state());
 clickSubtitle(1,{selectedText:TEXT,drag:DRAG});await settle();
 console.log(JSON.stringify({time:au.currentTime,paused:au.paused,playCalls,same:before===JSON.stringify(editor.state()),pauses}));
})();
""".replace("TEXT", json.dumps(selected_text)).replace("DRAG", json.dumps(drag)))
    assert result == {"time": 50, "paused": True, "playCalls": 0, "same": True, "pauses": []}


def test_next_to_confirm_cycles_in_time_order_over_imported_and_unresolved_cues_only():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[
  {...cue,id:1,start:600,end:601,st:0,origNo:1},{...cue,id:2,start:-2,end:0,st:0,origNo:2},
  {...cue,id:3,start:5,end:8,st:1,origNo:3},{...cue,id:4,start:8,end:10,st:0},
  {...cue,id:5,start:12,end:13,st:3,origNo:4},{...cue,id:6,start:-3,end:1,st:0,origNo:5},
  {...cue,id:7,start:12,end:13,st:0,repetition_review:{reason:'missing',previous_id:41}},
  {...cue,id:8,start:9,end:9.1,st:0,timing_review:{reason:'srt_zero_duration',original_start:9,
      original_end:9,placeholder_seconds:0.1,origin_t0_utc:data.t0_utc}}];
 data.state.C1=[{...cue,id:9,start:11,end:12,st:0,origNo:6}];data.uid=10;
 await load(data);await settle();outerScrollCalls.length=0;au.currentTime=8.5;await au.play();
 const before=JSON.stringify(editor.state()),dirty=editor.dirty(),seen=[];
 for(let i=0;i<4;i++){
  $('nextReview').onclick();const active=cueIndicators().find(c=>c.active);
  seen.push([active.id,au.currentTime,document.activeElement===subtitleText(active.id),$('edsave').textContent]);
 }
 console.log(JSON.stringify({seen,paused:au.paused,playCalls,channel:sel.value,alerts,
  unchanged:before===JSON.stringify(editor.state())&&dirty===editor.dirty(),outerScrollCalls,focusOptions}));
})();
""", r"""
const focusOptions=[];Element.prototype.focus=function(options){document.activeElement=this;focusOptions.push(options);};
""")
    assert [row[:3] for row in result["seen"]] == [
        [8, 9, True], [7, 12, True], [6, 0, True], [8, 9, True]]
    assert "3" in result["seen"][0][3] and "回到" in result["seen"][2][3]
    assert result["paused"] and result["playCalls"] == 1 and result["channel"] == "A1"
    assert result["unchanged"] and not result["alerts"] and not result["outerScrollCalls"]
    assert result["focusOptions"][-1]["preventScroll"]


def test_review_play_stops_for_corrections_and_only_explicit_confirmation_plays_the_next_pending_line():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=4;data.state.A1=[1,2,3].map(id=>({...cue,id,start:id*10,end:id*10+2,origNo:id,st:id===2?1:0}));
 await load(data);selectCue(1);
 const button=$('reviewPlay'),lines=editor.state().A1;
 const enter=(target,repeat=false)=>listeners.keydown({target,key:'Enter',repeat,preventDefault(){}});
 const playing=()=>[cueIndicators().find(c=>c.active)?.id,au.currentTime,au.paused,playCalls,button.attrs['aria-pressed']];
 button.onclick();await settle();const first=playing();
 audioTime=12;audioEvent('timeupdate');await settle();
 const tx=subtitleText(1),stopped=[au.paused,document.activeElement===tx,lines[0].st];
 rowEvent('compositionstart',tx);tx.value='改字';rowEvent('input',tx);enter(tx);rowEvent('compositionend',tx);
 const edited=[lines[0].text,lines[0].st,playCalls,!$('edConfirm').hidden];
 enter(tx);await settle();const next=playing();
 audioTime=32;audioEvent('timeupdate');await settle();enter(subtitleText(3),true);
 const held=[au.paused,lines[0].st,lines[2].st,playCalls];
 $('edtool').events.click({target:{closest:()=>({dataset:{mark:'confirm'}})}});await settle();
 console.log(JSON.stringify({first,stopped,edited,next,held,end:[lines[2].st,au.paused,playCalls,button.hidden,$('nextReview').hidden]}));
})();
""", "Element.prototype.focus=function(){document.activeElement=this;};")
    assert result["first"] == [1, 9.85, False, 1, "true"]
    assert result["stopped"] == [True, True, 0]
    assert result["edited"] == ["改字", 0, 1, True]
    assert result["next"] == [3, 29.85, False, 2, "true"]
    assert result["held"] == [True, 1, 0, 2]
    assert result["end"] == [1, True, 2, True, True]


def test_review_play_from_playhead_can_be_stopped_or_left_for_silent_navigation():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=4;data.state.A1=[1,2,3].map(id=>({...cue,id,start:id*10,end:id*10+2,origNo:id,st:0}));
 await load(data);au.currentTime=18;const before=JSON.stringify(editor.state()),button=$('reviewPlay');
 const seen=[],see=()=>seen.push([cueIndicators().find(c=>c.active)?.id,au.paused,button.attrs['aria-pressed']]);
 button.onclick();await settle();see();
 button.onclick();await settle();see();
 button.onclick();await settle();$('nextReview').onclick();await settle();see();
 button.onclick();await settle();clickSubtitle(1);await settle();see();
 console.log(JSON.stringify({seen,unchanged:before===JSON.stringify(editor.state())}));
})();
""")
    assert result["seen"] == [[2, False, "true"], [2, True, "false"], [3, True, "false"], [1, False, "false"]]
    assert result["unchanged"]


def test_review_play_remembers_an_unconfirmed_line_after_hearing_it_or_ending_the_review():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=3;data.state.A1=[1,2].map(id=>({...cue,id,start:id*10,end:id*10+2,origNo:id,st:0}));
 await load(data);const button=$('reviewPlay'),place=()=>{listeners.pagehide();return JSON.parse(storage.get('bound-key_at'));};
 button.onclick();await settle();audioTime=12.02;audioEvent('timeupdate');await settle();
 const heard=place();button.onclick();const stopped=place();
 selectCue(2);au.currentTime=20;const moved=place();
 storage.set('bound-key_at',JSON.stringify(stopped));editor.goBack();await settle();
 const back=[cueIndicators().find(c=>c.active)?.id,au.currentTime,au.paused,button.attrs['aria-pressed'],playCalls];
 button.onclick();await settle();const resumed=[au.currentTime,au.paused,playCalls];
 console.log(JSON.stringify({heard,stopped,moved,back,resumed}));
})();
""")
    assert result["heard"]["line"] == result["stopped"]["line"] == {"id": 1, "start": 10}
    assert "line" not in result["moved"]
    assert result["back"] == [1, 10, True, "false", 1]
    assert result["resumed"] == [9.85, False, 2]


def test_review_play_keeps_the_text_field_after_a_speaker_change_and_accepts_the_pending_badge():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=3;data.state.A1=[1,2].map(id=>({...cue,id,start:id*10,end:id*10+2,origNo:id,st:0}));
 await load(data);$('reviewPlay').onclick();await settle();
 const anchor={dataset:{a:'spk'},getBoundingClientRect:()=>({left:0,top:0,right:60,bottom:20})};
 rowEvent('click',{closest:s=>s==='.er'?subtitleRow(1):s.includes('data-a=spk')?anchor:null});
 $('edRowMenu').events.click({detail:1,target:{closest:()=>({dataset:{v:'B'}})}});
 const c=editor.state().A1[0],speaker=[c.spk,c.st,document.activeElement===subtitleText(1)];
 rowEvent('click',{closest:s=>s==='.er'?subtitleRow(1):s.startsWith('.est')?{dataset:{a:'new'}}:null});
 await settle();
 console.log(JSON.stringify({speaker,next:[c.st,au.currentTime,au.paused,document.activeElement===subtitleText(2)]}));
})();
""", "Element.prototype.focus=function(){document.activeElement=this;};")
    assert result["speaker"] == ["B", 0, True]
    assert result["next"] == [1, 19.85, False, True]


def test_review_play_cancelling_a_join_keeps_it_pending_and_changing_channel_stops_playback():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=3;data.state.A1=[1,2].map(id=>({...cue,id,start:id*10,end:id*10+2,origNo:id,st:0}));
 await load(data);
 const c=editor.state().A1[0];
 c.timing_review={reason:'srt_join',original_start:10,original_end:12,origin_t0_utc:doc().t0_utc};
 editor.render();const button=$('reviewPlay');button.onclick();await settle();
 const full=[au.currentTime,au.paused,$('edJoin').hidden]; // no reliable map: hear the original
 audioTime=12;audioEvent('timeupdate');await settle();
 let prompts=0;global.confirm=()=>{prompts++;return false;};
 $('edtool').events.click({target:{closest:()=>({dataset:{mark:'confirm'}})}});await settle();
 const pending=[prompts,!!c.timing_review,c.st,document.activeElement===subtitleText(1),playCalls];
 $('edpp').onclick();await settle();const again=[au.currentTime,au.paused];
 sel.value='C1';sel.events.change();await settle();
 console.log(JSON.stringify({full,pending,again,left:[au.paused,button.attrs['aria-pressed'],c.st,!!c.timing_review]}));
})();
""", "Element.prototype.focus=function(){document.activeElement=this;};")
    assert result["full"] == [9.85, False, True]
    assert result["pending"] == [1, True, 0, True, 1]
    assert result["again"] == [9.85, False]
    assert result["left"] == [True, "false", 0, True]


def test_review_play_adjusting_the_end_settles_timing_but_leaves_the_words_to_confirm():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=3;data.state.A1=[1,2].map(id=>({...cue,id,start:id*10,end:id*10+2,origNo:id,st:0}));
 await load(data);const lines=editor.state().A1;
 lines[0].timing_review={reason:'srt_join',original_start:10,original_end:12,origin_t0_utc:doc().t0_utc};
 editor.render();$('reviewPlay').onclick();await settle();
 const edited=[];
 for(const c of lines){
  audioTime=c.end-.2;au.pause();
  $('edtool').events.click({target:{closest:()=>({dataset:{a:'setE'}})}});
  edited.push([c.end,c.st,!!c.timing_review,document.activeElement===subtitleText(c.id),!$('edConfirm').hidden]);
  listeners.keydown({key:'Enter',target:subtitleText(c.id),preventDefault(){}});await settle();
 }
 console.log(JSON.stringify({edited,done:lines.map(c=>c.st),plays:playCalls}));
})();
""", "Element.prototype.focus=function(){document.activeElement=this;};")
    assert result["edited"] == [[11.8, 0, False, True, True], [21.8, 0, False, True, True]]
    assert result["done"] == [1, 1] and result["plays"] == 2


def test_next_review_preserves_matching_filters_and_releases_only_blocking_filters():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=4;data.state.A1=[
  {...cue,id:1,text:'match',st:0,origNo:1},{...cue,id:2,start:4,end:6,text:'match',st:3,repetition_review:{reason:'missing',previous_id:41}},
  {...cue,id:3,start:10,end:13,text:'different',st:3,repetition_review:{reason:'missing',previous_id:41}}];
 await load(data);$('edflt').value='new';$('edq').value='match';$('edq').oninput();
 const first=subtitleText(1),seen=[];
 for(let i=0;i<3;i++){
  $('nextReview').onclick();const active=cueIndicators().find(c=>c.active);
  seen.push([active.id,$('edflt').value,$('edq').value,first===subtitleText(1),$('edsave').textContent]);
 }
 console.log(JSON.stringify({seen,playCalls,alerts}));
})();
""")
    assert [row[:4] for row in result["seen"]] == [
        [1, "new", "match", True], [2, "all", "match", False], [3, "all", "", False]]
    assert all("篩選" in row[4] for row in result["seen"][1:])
    assert not result["playCalls"] and not result["alerts"]


def test_next_review_does_not_disturb_ime_or_move_playback_when_nothing_is_pending():
    result = in_row_workbench(r"""
(async()=>{
 await settle();au.currentTime=14;await au.play();$('nextReview').onclick();const empty=$('edsave').textContent;
 await rowFixture();$('nextReview').onclick();const done=$('edsave').textContent;
 const before=[au.currentTime,au.paused,pauses.length];composer.events.compositionstart();type('句');
 $('nextReview').onclick();const draft=composer.value;composer.events.compositionend();key();
 const tx=subtitleText(1);rowEvent('compositionstart',tx);$('nextReview').onclick();
 const during=[au.currentTime,au.paused,pauses.length];rowEvent('compositionend',tx);
 editor.state().A1.find(c=>c.id===4).origNo=7;editor.changed();
 $('nextReview').onclick();const messages=['en','ja','zh-CN','zh-TW'].map(locale=>{
  VDRI18n.setLocale(locale);return $('edsave').textContent;
 });
 console.log(JSON.stringify({empty,done,draft,before,during,messages,playCalls,paused:au.paused,
  active:cueIndicators().find(c=>c.active)?.id,alerts}));
})();
""")
    assert result["empty"] and result["done"] != result["empty"] and "沒有待確認" in result["done"]
    assert result["draft"] == "句" and result["before"] == result["during"]
    assert result["before"][:2] == [14, False] and result["playCalls"] == 1
    assert result["paused"] and result["active"] == 4 and not result["alerts"]
    assert len(set(result["messages"])) == 4 and all("1" in m for m in result["messages"])


def test_next_to_confirm_flags_an_unresolved_readback_until_it_is_confirmed():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.state.A1[0].repetition_review={previous_id:82,reason:'missing'};
 await load(data);$('nextReview').onclick();
 const selected=cueIndicators().find(c=>c.active)?.id,before=[$('edbar').style.width,$('edbarBox').hidden,$('nextReview').hidden];
 const pending=editor.state().A1[0].repetition_review;
 $('edtool').events.click({target:{closest:()=>({dataset:{mark:'confirm'}})}});
 $('nextReview').onclick();const c=editor.state().A1[0];
 console.log(JSON.stringify({selected,before,pending,after:[$('edbarBox').hidden,$('nextReview').hidden],origin:c.repetition_origin,
  cleared:!c.repetition_review,done:$('edsave').textContent,alerts}));
})();
""")
    assert result["selected"] == 1 and result["before"] == ["0%", False, False] and result["after"] == [True, True]
    assert result["origin"] == result["pending"] == {"previous_id": 82, "reason": "missing"}
    assert result["cleared"] and "沒有待確認" in result["done"] and not result["alerts"]


def test_next_review_cancels_an_active_bounded_loop_before_seeking_forward():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.uid=3;data.state.A1=[
  {...cue,id:1,start:4,end:7,st:0,origNo:1},{...cue,id:2,start:24,end:26,st:0,origNo:2}];await load(data);
 clickSubtitle(1,{kind:'[data-a=play]'});await settle();$('edcRepeat').onclick();
 $('nextReview').onclick();await settle();audioEvent('timeupdate');
 console.log(JSON.stringify({time:au.currentTime,paused:au.paused,playCalls,
  selected:cueIndicators().find(c=>c.active)?.id,loop:$('edcRepeat').attrs['aria-pressed']}));
})();
""")
    assert result == {"time": 24, "paused": True, "playCalls": 1, "selected": 2, "loop": "false"}


def test_tab_style_focusin_selects_a_subtitle_without_playing():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();au.currentTime=50;const target=subtitleText(1);document.activeElement=target;
 rowEvent('focusin',target);await settle();
 console.log(JSON.stringify({time:au.currentTime,paused:au.paused,playCalls,active:cueIndicators().filter(c=>c.active).map(c=>c.id)}));
})();
""")
    assert result == {"time": 50, "paused": True, "playCalls": 0, "active": [1]}


@pytest.mark.parametrize("kind", ["text", "card"])
def test_showing_advanced_tools_does_not_disable_first_click_subtitle_playback(kind):
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();au.currentTime=50;await au.play();playCalls=0;clickSubtitle(1,{kind:KIND});await settle();
 console.log(JSON.stringify({time:au.currentTime,paused:au.paused,playCalls,active:cueIndicators().filter(c=>c.active).map(c=>c.id)}));
})();
""".replace("KIND", json.dumps(kind)), "document.body.classList.contains=k=>k==='editing';")
    assert result == {"time": 9.85, "paused": False, "playCalls": 1, "active": [1]}


def test_sentence_play_button_runs_once_and_keeps_its_bounded_end_in_advanced_mode():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();clickSubtitle(1,{kind:'[data-a=play]'});await settle();
 const first={time:au.currentTime,paused:au.paused,playCalls};audioTime=12.1;audioEvent('timeupdate');await settle();
 console.log(JSON.stringify({first,time:au.currentTime,paused:au.paused,pauses,playCalls}));
})();
""", "document.body.classList.contains=k=>k==='editing';")
    assert result["first"] == {"time": 9.85, "paused": False, "playCalls": 1}
    assert result["paused"] and result["time"] == 12.1 and result["pauses"] == [12.1] and result["playCalls"] == 1


def test_a_subtitle_without_a_length_is_heard_with_room_on_both_sides_until_its_times_are_set():
    result = in_row_workbench(r"""
(async()=>{await settle();
 Element.prototype.focus=function(){document.activeElement=this;};
 for(let k=81;k<85;k++)ctx.ENV.A1[k]=k%2?180:140;
 const data=doc();data.uid=3;data.state.A1=[{...cue,id:1,start:20,end:20.1,text:'Midships',st:0,origNo:1,timing_review:
   {reason:'srt_zero_duration',original_start:20,original_end:20,placeholder_seconds:0.1,origin_t0_utc:data.t0_utc}},
  {...cue,id:2,start:40,end:42,st:0,origNo:2}];await load(data);
 const reach=async t=>{audioTime=t;audioEvent('timeupdate');await settle();return au.paused;},hear=async()=>[au.currentTime,await reach(20.2),await reach(22.2)];
 const set=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}}),out={};
 clickSubtitle(1,{kind:'[data-a=play]'});await settle();out.alone=await hear();
 // The words heard just after that moment are those of this line: the cursor stays in it for a correction.
 clickSubtitle(1);await settle();await reach(22);au.pause();await settle();out.cursor=document.activeElement===subtitleText(1);
 $('edlist').contains=n=>!!n?.closest?.('.er');
 au.currentTime=50;$('edcRepeat').onclick();await settle();out.repeat=[au.currentTime,await reach(20.4),await reach(22.3)];$('edcRepeat').onclick();au.pause();
 selectCue(1);$('reviewPlay').onclick();await settle();out.review=await hear();
 au.currentTime=19;set('setS');au.currentTime=20;set('setE');const c=editor.state().A1[0];out.times=[c.start,c.end,!!c.timing_review];
 clickSubtitle(1,{kind:'[data-a=play]'});await settle();out.settled=[au.currentTime,await reach(19.5),await reach(20.1)];
 console.log(JSON.stringify(out));
})();
""", "for(const ch in known)known[ch].fill(1);ctx.pending=()=>0;")
    assert result["alone"] == result["review"] == [18, False, True] and result["cursor"]
    assert result["repeat"] == [17.7, False, False]
    assert result["times"] == [19, 20, False] and result["settled"] == [18.85, False, True]


def test_bounded_loop_remains_bound_to_played_cue_after_focusing_a_different_row():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();clickSubtitle(1,{kind:'[data-a=play]'});await settle();$('edcRepeat').onclick();
 rowEvent('focusin',subtitleText(2));const stateBefore=JSON.stringify(editor.state());
 audioTime=12.1;audioEvent('timeupdate');await settle();
 const first={time:au.currentTime,paused:au.paused,active:cueIndicators().filter(c=>c.active).map(c=>c.id)};
 audioTime=12.2;audioEvent('timeupdate');await settle();
 console.log(JSON.stringify({first,time:au.currentTime,paused:au.paused,playCalls,pauses,
  same:stateBefore===JSON.stringify(editor.state()),active:cueIndicators().filter(c=>c.active).map(c=>c.id)}));
})();
""")
    assert result["first"] == {"time": 9.85, "paused": False, "active": [2]}
    assert result["time"] == 9.85 and not result["paused"] and result["playCalls"] == 1 and result["pauses"] == []
    assert result["same"] and result["active"] == [2]


def test_speaker_suggestion_button_is_not_also_a_row_play_command():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.state.A1[0]={...cue,start:10,end:12,spk:''};await load(data);au.currentTime=50;
 $('imSug').onchange({target:{files:[{text:async()=>JSON.stringify({suggestions:{A1:{1:{spk:'引水人',score:0.9,margin:0.4,confident:true}}}})}],value:'x'}});await settle();
 clickSubtitle(1,{kind:'[data-a=acc]'});await settle();
 console.log(JSON.stringify({time:au.currentTime,paused:au.paused,playCalls,spk:editor.state().A1[0].spk,pauses}));
})();
""")
    assert result == {"time": 50, "paused": True, "playCalls": 0, "spk": "引水人", "pauses": []}


def test_playing_badges_follow_all_overlaps_pause_and_gap_independently_from_selected_row():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();au.currentTime=10.75;await au.play();
 rowEvent('focusin',subtitleText(2));const playing=cueIndicators(),playingIds=$('edlist').dataset.playingCues;
 au.pause();const paused=cueIndicators(),pausedIds=$('edlist').dataset.playingCues,currentIds=$('edlist').dataset.currentCues;
 await au.play();audioTime=20;audioEvent('timeupdate');await settle();
 console.log(JSON.stringify({playing,playingIds,paused,pausedIds,currentIds,gap:cueIndicators(),
  gapPlaying:$('edlist').dataset.playingCues,gapCurrent:$('edlist').dataset.currentCues}));
})();
""")
    assert result["playingIds"] == result["currentIds"] == "1,3" and result["pausedIds"] == ""
    for row in result["playing"]:
        assert row["active"] is (row["id"] == 2)
        assert row["playing"] is (row["id"] in [1, 3]) and row["data"] == str(row["playing"]).lower()
        if row["playing"]:
            assert not row["hidden"] and row["badge"] == "▶ 播放中"
    for row in result["paused"]:
        assert not row["playing"] and row["current"] is (row["id"] in [1, 3])
        if row["current"]:
            assert not row["hidden"] and row["badge"] == "⏸ 目前位置"
    assert result["gapPlaying"] == result["gapCurrent"] == ""
    assert all(not row["playing"] and not row["current"] and row["hidden"] for row in result["gap"])
    assert [row["id"] for row in result["gap"] if row["active"]] == [2]


def test_row_reuse_matches_a_full_render_after_filter_edit_reorder_and_undo():
    result = in_row_workbench(r"""
(async()=>{
 const list=$('edlist'),q=$('edq'),data=doc();
 const html=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
 Object.defineProperty(Element.prototype,'innerHTML',{...html,set(s){
  this.tx=this.number=this._badge=this._button_play=null;
  html.set.call(this,s);
 }});
 list.removeChild=function(row){const i=this.children.indexOf(row);if(i<0)throw Error('missing');this.children.splice(i,1)};
 list.insertBefore=function(row,target){
  if(this.children.includes(row))this.removeChild(row);
  this.children.splice(this.children.indexOf(target),0,row);row.parentNode=this;
 };
 const query=Element.prototype.querySelector;
 Element.prototype.querySelector=function(s){
  if(s==='.eno')return this.number||(this.number={textContent:this.innerHTML.match(/class="eno">([^<]+)/)[1]});
  return query.call(this,s);
 };
 data.state.A1=Array.from({length:80},(_,i)=>({...cue,id:i+1,start:2*i,end:2*i+3,text:'word '+i,st:i%4}));
 data.uid=81;await load(data);await settle();
 const snapshot=()=>JSON.stringify([cueIndicators(),list.children.map(r=>!r.dataset.id?['note',r.textContent]:[
  r.dataset.id,r.querySelector('.tx').value,r.querySelector('.eno').textContent,r.attrs['aria-current'],
  r.querySelector('.etime').textContent,r.querySelector('.etime').attrs,
  r.innerHTML.replace(/class="eno">#\d+/,'class="eno">#')])]);
 const all=[],check=()=>{const view=snapshot();editor.render();all.push(snapshot()===view)};
 const untouched=subtitleText(20),edit=subtitleText(15);
 document.activeElement=edit;rowEvent('focusin',edit);edit.value='word fifteen';rowEvent('input',edit);
 document.activeElement=document.body;rowEvent('focusout',edit);q.value='word';q.oninput();
 const kept=untouched===subtitleText(20),reset=edit!==subtitleText(15);check();
 const beforeSelection=subtitleText(20);
 document.getSelection=()=>({isCollapsed:false,anchorNode:document.body,focusNode:beforeSelection});
 list.contains=()=>false;q.oninput();
 const selectionReset=beforeSelection!==subtitleText(20);
 delete document.getSelection;
 for(const val of ['word 2','word 20','missing','word','']){q.value=val;q.oninput();check()}
 au.currentTime=37;await settle();$('edadd').onclick();check();$('edundo').onclick();check();
 const arr=editor.state().A1;
 arr.reverse();arr[4].orig='&<original>';arr[16].ovl=true;arr[32].spk='B';arr[62].repetition_review={};
 q.oninput();check();
 arr[2].start=-30;arr[2].end=-29;q.oninput();check();
 const partial=subtitleText(20);
 q.value='word';q.oninput();
 const reused=partial===subtitleText(20),notice=list.children[0].className;
 const stable=()=>{const value=snapshot();editor.render();return snapshot()===value};
 const withNote=stable();
 const first=list.children[0].textContent;
 arr[3].start=-5;arr[3].end=-4;q.oninput();
 const counted=first!==list.children[0].textContent&&stable();
 arr[2].start=8;arr[2].end=9;arr[3].start=10;arr[3].end=11;q.oninput();
 const removed=list.children[0].className!=='note'&&stable();
 console.log(JSON.stringify({all,kept,reset,selectionReset,first:notice,reused,withNote,counted,removed}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result["all"] == [True] * 10
    assert result["selectionReset"]
    assert result["kept"] and result["reset"] and result["first"] == "note"
    assert result["reused"] and result["withNote"] and result["counted"] and result["removed"]


KEPT_ROWS = r"""
 const list=$('edlist'),q=$('edq'),data=doc();
 const html=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');let written=0;
 Object.defineProperty(Element.prototype,'innerHTML',{...html,set(s){
  if(s.includes('class="tx"'))written++;
  this.tx=this.number=this._badge=this._button_play=null;
  html.set.call(this,s);
 }});
 list.removeChild=function(row){const i=this.children.indexOf(row);if(i<0)throw Error('missing');this.children.splice(i,1)};
 list.insertBefore=function(row,target){
  if(this.children.includes(row))this.removeChild(row);
  this.children.splice(this.children.indexOf(target),0,row);row.parentNode=this;
 };
 const query=Element.prototype.querySelector;
 Element.prototype.querySelector=function(s){
  if(s==='.eno')return this.number||(this.number={textContent:this.innerHTML.match(/class="eno">([^<]+)/)[1]});
  return query.call(this,s);
 };
 const snapshot=()=>JSON.stringify([cueIndicators(),list.children.map(r=>[
  r.dataset.id,r.dataset.ch,r.className,r.querySelector('.tx').value,r.querySelector('.eno').textContent,r.attrs['aria-current'],
  r.querySelector('.etime').textContent,r.querySelector('.etime').attrs,r.innerHTML.replace(/class="eno">#\d+/,'class="eno">#')])]);
 const fresh=()=>{const view=snapshot();editor.render();return snapshot()===view;};
"""


def test_rows_come_back_after_a_filter_and_another_choice_of_channels():
    result = in_row_workbench("(async()=>{" + KEPT_ROWS + r"""
 data.state.A1=Array.from({length:60},(_,i)=>({...cue,id:i+1,start:4*i,end:4*i+3,text:'word '+i,st:i%8===3?2:1}));
 data.state.C1=Array.from({length:40},(_,i)=>({...cue,id:i+61,start:5*i+1,end:5*i+3,text:'reply '+i}));
 data.uid=101;au.mix={extra:['C1']};await load(data);await settle();
 const out={};
 // What a step does and undoes again: how many rows were written, and whether the list is as one made anew.
 const there=async(name,go,back)=>{
  const before=new Map(list.children.map(r=>[r.dataset.id,r]));go();await settle();
  const less=list.children.length;written=0;back();await settle();
  out[name]=[less,written,list.children.length,list.children.filter(r=>before.get(r.dataset.id)===r).length,fresh()];
 };
 await there('search',()=>{q.value='word 2';q.oninput();},()=>{q.value='';q.oninput();});
 await there('nothing found',()=>{q.value='nowhere';q.oninput();},()=>{q.value='';q.oninput();});
 await there('mark',()=>{$('edflt').value='unclear';$('edflt').onchange();},()=>{$('edflt').value='all';$('edflt').onchange();});
 // Another one of the channels heard is the chosen one: the same lines are listed.
 written=0;const first=subtitleRow(20);
 au.mix={extra:['A1']};sel.value='C1';sel.events.change({});await settle();
 out.chosen=[written,first===subtitleRow(20),fresh()];
 // Only the channel chosen: its rows no longer name it. The rows of the other one come back as they were.
 const theirs=subtitleRow(20);
 au.mix={extra:[]};audioEvent('mixchange');await settle();
 out.only=[list.children.length,list.children.some(r=>r.dataset.ch||r.innerHTML.includes('class="ech"')),fresh()];
 editor.render();au.mix={extra:['A1']};audioEvent('mixchange');await settle();
 const again=subtitleRow(20);au.mix={extra:[]};audioEvent('mixchange');au.mix={extra:['A1']};written=0;audioEvent('mixchange');await settle();
 out.all=[written,theirs!==again&&again===subtitleRow(20),fresh()];
 console.log(JSON.stringify(out));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    # Listed again without being written, but for the line at the playhead: it showed more than its line.
    assert result == {
        "search": [11, 1, 100, 100, True],
        "nothing found": [0, 1, 100, 100, True],
        "mark": [8, 1, 100, 100, True],
        "chosen": [1, True, True],
        "only": [40, False, True],
        "all": [41, True, True],
    }


def test_a_row_that_showed_more_than_its_line_comes_back_plain():
    result = in_row_workbench("(async()=>{" + KEPT_ROWS + r"""
 ctx.ENV.A1.fill(200,40,50);ctx.ENV.A1.fill(200,60,72);known.A1.fill(1);
 data.state.A1=Array.from({length:12},(_,i)=>({...cue,id:i+1,start:100+4*i,end:103+4*i,text:'word '+i,st:1}));data.uid=13;
 await load(data);await settle();
 const search=async text=>{q.value=text;q.oninput();await settle();};
 // The line being played, then the one selected, each hidden by a search and past it when the search ends.
 au.currentTime=101;await au.play();await settle();
 const played=subtitleRow(1).className;await search('word 7');audioTime=110;audioEvent('timeupdate');await search('');
 const after=subtitleRow(1).className,now=subtitleRow(3).className;au.pause();
 selectCue(5);const chosen=subtitleRow(5).className;await search('word 7');selectCue(8);await search('');
 const left=[subtitleRow(5).className,subtitleRow(8).className];
 // A line typed for the same speech has moved the one before: that lights up once, not again after a search.
 document.activeElement=composer;au.currentTime=9;await settle();await au.play();audioTime=19;audioEvent('timeupdate');au.pause();
 type('one two');key();type('three four');key();await settle();
 const lit=()=>list.children.filter(r=>/\bmoved\b/.test(r.querySelector('.etime').className||'')).length;
 const before=lit();await search('word');await search('');
 console.log(JSON.stringify({played,after,now,chosen,left,lit:[before,lit()],rows:list.children.length}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result["played"].split() == ["er", "cur", "is-playing"] and result["after"] == "er"
    assert result["now"].split() == ["er", "cur", "is-playing"]
    assert result["chosen"].split() == ["er", "act"] and [x.split() for x in result["left"]] == [["er"], ["er", "act"]]
    assert result["lit"] == [1, 0] and result["rows"] == 14


def test_rows_stay_at_another_width_where_the_browser_fits_the_text_boxes():
    code = "(async()=>{" + KEPT_ROWS + r"""
 data.state.A1=Array.from({length:60},(_,i)=>({...cue,id:i+1,start:4*i,end:4*i+3,text:'word '+i,st:1}));data.uid=61;await load(data);await settle();
 let compact=false;const has=list.classList.contains;list.classList.contains=name=>name==='compact'?compact:has.call(list.classList,name);
 // A line put in among the others: how many rows are written, and whether the list is as one made anew.
 const out={},step=async(name,go)=>{written=0;go();await settle();out[name]=[written,fresh()];},add=()=>{au.currentTime=37;$('edadd').onclick();au.currentTime=150;};
 await step('line',add);
 list.clientWidth-=40;await step('width',add);
 compact=true;await step('compact',add);await step('line in compact rows',add);
 q.value='word 2';q.oninput();await step('filter cleared',()=>$('edClearFilter').onclick());
 console.log(JSON.stringify(out));
})().catch(e=>{console.error(e);process.exitCode=1});
"""
    measured = in_row_workbench(code)
    fitted = in_row_workbench(code, "global.CSS={supports:(name,value)=>name==='field-sizing'&&value==='content'};")
    assert all(same for _, same in [*measured.values(), *fitted.values()])
    # Heights that were measured are measured again; in compact rows the width of the number is part of them.
    assert all(measured[name][0] > 50 for name in ("width", "compact", "line in compact rows"))
    assert all(n < 8 for n, _ in [measured["line"], measured["filter cleared"], *fitted.values()])


def test_long_transcript_playback_and_middle_composition_match_full_render():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc(),list=$('edlist');
 data.state.A1=Array.from({length:200},(_,i)=>({...cue,id:i+1,start:2*i,end:2*i+3,text:'line '+i}));
 data.uid=201;
 list.insertBefore=function(row,target){this.children.splice(this.children.indexOf(target),0,row);row.parentNode=this};
 const query=Element.prototype.querySelector;
 Element.prototype.querySelector=function(s){
  if(s==='.eno')return this.number||(this.number={textContent:this.innerHTML.match(/class="eno">([^<]+)/)[1]});
  return query.call(this,s);
 };
 await load(data);await settle();
 const far=subtitleRow(190),before=subtitleText(190);
 let writes=0;
 for(const r of list.children){
  const set=r.setAttribute;
  r.setAttribute=function(k,v){if(k==='aria-current')writes++;set.call(this,k,v)};
 }
 await au.play();
 for(let i=1;i<=50;i++){audioTime=2*i;audioEvent('timeupdate')}
 const playing=list.dataset.playingCues;
 document.activeElement=composer;
 type('first');type('first draft');key();
 const snapshot=()=>JSON.stringify([cueIndicators(),list.children.map(r=>[
   r.dataset.id,r.querySelector('.tx').value,r.querySelector('.eno').textContent,r.attrs['aria-current'],
   r.querySelector('.etime').textContent,r.querySelector('.etime').attrs])]);
 const kept=far===subtitleRow(190)&&before===subtitleText(190),incremental=snapshot();
 const order=list.children.slice(49,53).map(r=>+r.dataset.id);
 editor.render();
 const same=incremental===snapshot();
 $('edq').value='draft';$('edq').oninput();type('outside');key();
 console.log(JSON.stringify({same,kept,writes,order,playing,filtered:list.children.map(r=>+r.dataset.id)}));
})();
""")
    assert result["same"] and result["kept"]
    assert result["order"] == [50, 201, 51, 52]
    assert result["playing"] == "50,51" and result["writes"] < 200
    assert result["filtered"] == [201]


def test_playback_highlight_and_visible_badge_are_distinct_from_selection_outline():
    source = page_template()
    playing = re.search(r"\.er\.is-playing\s*\{([^{}]*)\}", source)
    selected = re.search(r"\.er\.act\s*\{([^{}]*)\}", source)
    badge = re.search(r"\.cue-playstate\s*\{([^{}]*)\}", source)
    assert playing and selected and badge
    assert all(property_name in playing[1] for property_name in ["background:", "border-color:", "box-shadow:"])
    assert "outline:" in selected[1] and selected[1] != playing[1]
    assert "display:inline-block" in badge[1] and "font-weight:700" in badge[1]
    # Hidden, it is gone, although the badge sets its own display.
    assert "\n[hidden]{display:none!important}\n" in source
    assert 'data-i18n="workbench.showAdvanced">顯示進階工具</span></label>' in source


def test_follow_playback_and_next_to_confirm_scroll_only_subtitle_container():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();for(const c of editor.state().A1)Object.assign(c,{st:0,origNo:c.id});
 rowEvent('focusin',subtitleText(1));$('edfollow').checked=true;
 document.activeElement={tagName:'BODY'};outerScrollCalls.length=0;scrollCalls.length=0;
 await au.play();audioTime=31;audioEvent('timeupdate');await settle();const following=scrollCalls.slice();
 scrollCalls.length=0;const before=JSON.stringify(editor.state());
 const order=editor.state().A1.slice().sort((a,b)=>a.start-b.start).map(c=>c.id),nextId=order[order.indexOf(1)+1];
 $('nextReview').onclick({});
 const next=editor.state().A1.find(c=>c.id===nextId);
 console.log(JSON.stringify({following,navigation:scrollCalls,outer:outerScrollCalls,scrollTop:$('edlist').scrollTop,
  same:before===JSON.stringify(editor.state()),time:au.currentTime,expectedTime:next.start,
  active:cueIndicators().filter(c=>c.active).map(c=>c.id),nextId}));
})();
""")
    assert result["following"] and result["navigation"] and result["outer"] == []
    assert all(call["id"] == "edlist" for call in result["following"] + result["navigation"])
    assert result["same"] and result["time"] == result["expectedTime"] and result["active"] == [result["nextId"]]


def test_playback_boundary_during_drag_refreshes_the_selected_inactive_cue():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();selectCue(1);await settle();
 const wave=canvas('A1'),[a,b]=range(),x=t=>(t-a)/(b-a)*300;
 const label=()=>{const btn=subtitleRow(1).querySelector('.etime');return [btn.textContent,btn.attrs['aria-label']]};
 const old=label();
 wave.events.mousedown({clientX:x(10),target:wave,preventDefault(){}});
 listeners.mousemove({clientX:x(11)});
 const pending=label();
 audioTime=31;audioEvent('timeupdate');
 const changed=label(),current=$('edlist').dataset.currentCues;
 listeners.mouseup();
 console.log(JSON.stringify({old,pending,changed,final:label(),current,start:editor.state().A1.find(c=>c.id===1).start}));
})();
""")
    assert result["current"] == "2" and result["start"] == 11
    assert result["pending"] == result["old"]
    assert result["changed"] != result["old"] and result["changed"] == result["final"]


def test_a_line_dragged_past_another_one_takes_its_place_and_typing_in_it_goes_on():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();clickSubtitle(1);await settle();Element.prototype.focus=function(){document.activeElement=this;};
 Element.prototype.setSelectionRange=function(a,b){this.selectionStart=a;this.selectionEnd=b;};
 const wave=canvas('A1'),[a,b]=range(),x=t=>(t-a)/(b-a)*300,order=()=>$('edlist').children.filter(r=>r.dataset.id).map(r=>+r.dataset.id);
 const drag=(from,to)=>{wave.events.mousedown({clientX:x(from),target:wave,preventDefault(){}});listeners.mousemove({clientX:x(to)});listeners.mouseup();};
 drag(10,10.25);const near=order();
 const field=subtitleText(1);document.activeElement=field;field.selectionStart=field.selectionEnd=2;drag(10.25,11);
 console.log(JSON.stringify({near,after:order(),typing:document.activeElement===subtitleText(1),
  at:subtitleText(1).selectionStart,start:editor.state().A1.find(c=>c.id===1).start}));
})();
""")
    assert result["near"] == [1, 3, 2]
    assert result["start"] == 11 and result["after"] == [3, 1, 2]
    assert result["typing"] and result["at"] == 2


def test_sentence_end_can_be_dragged_without_showing_advanced_tools_and_changes_only_that_cue():
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[{...cue,start:10,end:14,text:'人工修正文',orig:'原始逐字稿'},
  {...cue,id:2,start:30,end:33,text:'其他已核句',orig:'另一原文'}];data.uid=3;await load(data);selectCue(1);
 const other=JSON.stringify(editor.state().A1[1]),activeCanvas=canvas('A1'),before=range();
 activeCanvas.events.mousedown({clientX:225,target:activeCanvas,preventDefault(){}});
 listeners.mousemove({clientX:187.5});listeners.mouseup();
 console.log(JSON.stringify({before,cue:editor.state().A1[0],otherSame:other===JSON.stringify(editor.state().A1[1]),
  dirty:editor.dirty(),time:au.currentTime,paused:au.paused,advanced:document.body.classList.contains('editing')}));
})();
""")
    assert result["before"] == [8, 16] and not result["advanced"]
    assert result["cue"] == {
        "id": 1, "start": 10, "end": 13, "text": "人工修正文", "spk": "A", "st": 1,
        "orig": "原始逐字稿", "origNo": None, "ovl": False,
    }
    assert result["otherSame"] and result["dirty"] and result["time"] == 0 and result["paused"]


def test_wave_split_uses_the_known_waveform_without_enabling_advanced_tools():
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[{...cue,start:10,end:20,text:'第一句。第二句。',orig:'完整原始逐字稿'},
  {...cue,id:2,start:30,end:33,text:'其他已核句'}];data.uid=3;await load(data);selectCue(1);
 const other=JSON.stringify(editor.state().A1[1]);
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'wsplit'}})}});
 console.log(JSON.stringify({cues:editor.state().A1,otherSame:other===JSON.stringify(editor.state().A1.find(c=>c.id===2)),
  dirty:editor.dirty(),advanced:document.body.classList.contains('editing'),message:$('edsave').textContent}));
})();
""", "known.A1.fill(1);ctx.pending=()=>0;ctx.ENV.A1.fill(180,44,48);ctx.ENV.A1.fill(180,64,68);")
    assert not result["advanced"] and result["dirty"] and result["otherSame"]
    split = [c for c in result["cues"] if c["id"] != 2]
    assert len(split) == 2 and [(c["text"], c["st"]) for c in split] == [("第一句。", 1), ("第二句。", 1)]
    assert all(c["orig"] == "完整原始逐字稿" for c in split)
    assert [(c["start"], c["end"]) for c in split] == [(10.9, 12.15), (15.9, 17.15)]
    assert "依波形拆成 2 句" in result["message"]


def test_wave_split_and_end_here_buttons_work_without_tools_mode():
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[{...cue,start:10,end:20,text:'第一句。第二句。',orig:'原始全文'}];await load(data);selectCue(1);
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'wsplit'}})}});
 const split=editor.state().A1.map(c=>({...c}));au.currentTime=11.5;
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'setE'}})}});
 console.log(JSON.stringify({split,cues:editor.state().A1,advanced:document.body.classList.contains('editing')}));
})();
""", "known.A1.fill(1);ctx.pending=()=>0;ctx.ENV.A1.fill(180,44,48);ctx.ENV.A1.fill(180,64,68);")
    assert not result["advanced"]
    assert len(result["split"]) == 2 and result["split"][0]["end"] == 12.15
    assert result["cues"][0]["end"] == 11.5 and result["cues"][0]["st"] == 1
    assert result["cues"][0]["orig"] == result["cues"][1]["orig"] == "原始全文"
    assert result["cues"][1] == result["split"][1]


@pytest.mark.parametrize("ime_event", [{"isComposing": True}, {"keyCode": 229}])
def test_ime_key_events_never_trigger_a_shortcut(ime_event):
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.state.A1[0]={...cue,start:10,end:14,text:'第一句。第二句。'};await load(data);selectCue(1);au.currentTime=12;
 const before=JSON.stringify({state:editor.state(),cache:[...storage.entries()],dirty:editor.dirty()});let prevented=0;
 selectCue(1);const row={tagName:'TEXTAREA',classList:{contains:k=>k==='tx'},closest:s=>s==='.er'?{dataset:{id:'1'}}:null},page={tagName:'BODY',closest:()=>null};
 for(const [target,props] of [[row,{key:'Enter',code:'Enter'}],[row,{key:'Escape',code:'Escape'}],[page,{key:'я',code:'KeyZ',ctrlKey:true}],
  [row,{key:'ArrowLeft',code:'ArrowLeft',altKey:true}],[page,{key:' ',code:'Space'}]])listeners.keydown({target,...props,preventDefault(){prevented++;},...IME});
 console.log(JSON.stringify({same:before===JSON.stringify({state:editor.state(),cache:[...storage.entries()],dirty:editor.dirty()}),prevented,
  advanced:document.body.classList.contains('editing')}));
})();
""".replace("IME", json.dumps(ime_event)))
    assert result == {"same": True, "prevented": 0, "advanced": False}


def test_delete_is_available_without_tools_mode_and_physical_ctrl_z_undo_restores_exact_cue():
    result = in_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[{...cue,start:10,end:14,text:'刪除後可復原',orig:'原始字幕'},
  {...cue,id:2,start:30,end:33,text:'保留句'}];data.uid=3;await load(data);selectCue(1);
 const before=JSON.stringify(editor.state()),prompts=[];global.confirm=message=>{prompts.push(message);return true;};let prevented=0;
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'del'}})}});
 const afterDelete=editor.state().A1.map(c=>({...c}));
 // In a line's text, Ctrl+Z is the browser's own undo of what was typed there.
 listeners.keydown({target:{tagName:'TEXTAREA',closest:()=>null},key:'z',code:'KeyZ',ctrlKey:true,preventDefault(){prevented++;}});
 const still=editor.state().A1.length;
 listeners.keydown({target:{tagName:'BODY',closest:()=>null},key:'я',code:'KeyZ',ctrlKey:true,preventDefault(){prevented++;}});
 console.log(JSON.stringify({afterDelete,still,same:before===JSON.stringify(editor.state()),prompts,prevented,
  advanced:document.body.classList.contains('editing')}));
})();
""")
    assert [cue["text"] for cue in result["afterDelete"]] == ["保留句"]
    assert result["same"] and result["prompts"] == ["刪除這一句？\n08:00:10 刪除後可復原"] and result["still"] == result["prevented"] == 1 and not result["advanced"]


def test_first_input_is_a_real_channel_bound_cue_without_advanced_mode():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=12;type('左舵十度');
 const cached=JSON.parse(storage.get('bound-key'));
 console.log(JSON.stringify({cue:editor.state().A1[0],cached:cached.state.A1[0],dirty:editor.dirty(),
  label:$('edcomposeTime').textContent,data:{...$('edcomposer').dataset},toolHidden:offStates.at(-1),paused:au.paused}));
})();
""")
    assert result["cue"] == result["cached"]
    assert result["cue"]["text"] == "左舵十度" and result["cue"]["st"] == 0
    assert result["cue"]["start"] == 12 and result["cue"]["end"] == 14
    assert result["dirty"] and result["paused"] and result["toolHidden"]
    assert result["data"] == {"channel": "A1", "start": "12", "end": "14"}
    assert result["label"] == "記在 08:00:12 → 08:00:14"


def test_the_cursor_leaves_a_line_clicked_to_hear_it_again_once_more_than_that_line_was_heard():
    result = in_row_workbench(r"""
const sound=(...ranges)=>{for(const [a,b] of ranges)for(let k=a*4;k<b*4;k++)ctx.ENV.A1[k]=k%2?180:140;};
const play=to=>{while(audioTime<to){audioTime=Math.min(to,audioTime+.25);audioEvent('timeupdate');}};
const listen=async(from,to)=>{au.currentTime=from;await au.play();play(to);au.pause();await settle();};
(async()=>{await settle();
 Element.prototype.focus=function(){document.activeElement=this;};
 const at=()=>document.activeElement===composer?'box':document.activeElement===subtitleText(1)?'line':'?',seen=[];
 const see=()=>seen.push([au.currentTime,at()]),again=async to=>{clickSubtitle(1);await listen(au.currentTime,to);see();};
 sound([10,12],[14,16],[18,20]);
 await listen(9,12.5);type('Hard to port');key();
 // The line alone, or also the beginning of what comes after it: the cursor stays for a correction.
 await again(12.5);await again(13.75);await again(15);
 // Once the next one was heard out, what is typed is about that.
 await again(16.5);
 // Not while the line is being changed.
 clickSubtitle(1);await au.play();play(13);
 const text=subtitleText(1);text.value='Hard to port now';rowEvent('input',text);play(16.5);au.pause();await settle();see();
 // What comes after has its line too: the cursor stays where it was put.
 composer.focus();await listen(13.5,16.5);type('Midships');key();
 await again(17);
 console.log(JSON.stringify({seen,lines:editor.state().A1.map(c=>c.text)}));
})();""", "for(const ch in known)known[ch].fill(1);ctx.pending=()=>0;")
    assert result["seen"] == [[12.5, "line"], [13.75, "line"], [15, "line"], [16.5, "box"], [16.5, "line"], [17, "line"]]
    assert result["lines"] == ["Hard to port now", "Midships"]


def test_enter_completes_shift_enter_keeps_multiline_and_ime_enter_is_not_hijacked():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=15;type('第一行\n第二行');
 const shift=key({shiftKey:true}),before=editor.state().A1.length;
 composer.events.compositionstart();type('第一行\n第二行引');
 const ime=key({isComposing:true,keyCode:229});listeners.keydown(ime);
 const during={value:composer.value,length:editor.state().A1.length,paused:au.paused,disabled:$('edcomposeAdd').disabled};
 composer.events.compositionend();const enter=key();
 console.log(JSON.stringify({shiftPrevented:shift.prevented,imePrevented:ime.prevented,before,during,
  value:composer.value,text:editor.state().A1[0].text,count:editor.state().A1.length,enterPrevented:enter.prevented,stopped:enter.stopped}));
})();
""")
    assert not result["shiftPrevented"] and not result["imePrevented"]
    assert result["during"] == {"value": "第一行\n第二行引", "length": 1, "paused": True, "disabled": True}
    assert result["before"] == result["count"] == 1 and result["value"] == ""
    assert result["text"] == "第一行\n第二行引" and result["enterPrevented"] and result["stopped"]


def test_only_the_few_keys_act_and_escape_can_pause_while_typing():
    result = in_workbench(r"""
(async()=>{
 await settle();type('核聽中');const enter=key({ctrlKey:true});
 listeners.keydown({target:composer,key:'Enter',altKey:true,preventDefault(){throw Error('hijacked Alt+Enter');}});
 listeners.keydown({target:composer,key:'w',altKey:true,preventDefault(){throw Error('hijacked Alt+W');}});
 const state=JSON.stringify(editor.state()),row={tagName:'TEXTAREA',classList:{contains:()=>false},closest:()=>null};
 for(const target of [composer,row])for(const code of [...'ACHJKMNPRSUWXZ'].map(k=>'Key'+k).concat('Delete','PageUp','PageDown','ArrowUp','ArrowDown','Comma','Period','BracketLeft','BracketRight','Digit1'))
  listeners.keydown({target,key:code.replace(/^(Key|Digit)/,'').toLowerCase(),code,altKey:true,preventDefault(){throw Error('hijacked Alt+'+code);}});
 if(state!==JSON.stringify(editor.state()))throw Error('a removed key changed the transcript');
 listeners.keydown({target:composer,key:'Escape',preventDefault(){}});
 const playing=!au.paused;listeners.keydown({target:composer,key:'Escape',preventDefault(){}});
 console.log(JSON.stringify({count:editor.state().A1.length,status:editor.state().A1[0].st,playing,paused:au.paused,pauses}));
})();
""")
    assert result["count"] == 1 and result["status"] == 0
    assert result["playing"] and result["paused"] and result["pauses"] == [0]


def test_escape_toggles_playback_from_composer_without_finishing_text():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=9;type('仍在輸入的聽打');const before=JSON.stringify(editor.state());let prevented=0;
 const event=()=>({target:composer,key:'Escape',code:'Escape',preventDefault(){prevented++;}});
 listeners.keydown(event());const playing=!au.paused;listeners.keydown(event());
 console.log(JSON.stringify({playing,paused:au.paused,prevented,text:composer.value,same:before===JSON.stringify(editor.state()),pauses}));
})();
""")
    assert result == {"playing": True, "paused": True, "prevented": 2, "text": "仍在輸入的聽打", "same": True, "pauses": [9]}


def test_completing_during_playback_uses_last_playback_time_without_pausing():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=10;await au.play();type('請備便');
 audioTime=17;audioEvent('timeupdate');await settle();$('edcomposeAdd').onclick();
 console.log(JSON.stringify({cue:editor.state().A1[0],paused:au.paused,pauses,value:composer.value}));
})();
""")
    assert result["cue"]["start"] == 10 and result["cue"]["end"] == 17
    assert not result["paused"] and result["pauses"] == [] and result["value"] == ""


def test_playing_same_chunk_seek_timeupdate_before_seeked_does_not_extend_to_target():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=50;await au.play();type('舵正');
 audioTime=51;audioEvent('timeupdate');await settle();
 audioTime=70;audioEvent('timeupdate');audioEvent('seeked');await settle();
 console.log(JSON.stringify({cue:editor.state().A1[0],time:au.currentTime,value:composer.value,paused:au.paused}));
})();
""")
    assert result["cue"]["start"] == 50 and result["cue"]["end"] == 51
    assert result["time"] == 70 and result["value"] == "" and not result["paused"]


def test_paused_seek_and_channel_switch_keep_old_channel_and_timestamp():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=40;type('A1記錄');label('C1').onclick();await settle();
 au.currentTime=50;type('C1記錄');au.currentTime=70;await settle();
 console.log(JSON.stringify({a:editor.state().A1[0],c:editor.state().C1[0],selected:sel.value,
  value:composer.value,data:{...$('edcomposer').dataset},changes,paused:au.paused}));
})();
""")
    assert result["a"]["text"] == "A1記錄" and result["a"]["start"] == 40 and result["a"]["end"] == 42
    assert result["c"]["text"] == "C1記錄" and result["c"]["start"] == 50 and result["c"]["end"] == 52
    assert result["selected"] == "C1" and result["changes"] == ["C1"] and result["paused"]
    assert result["value"] == "" and result["data"] == {"channel": "C1", "start": "70", "end": ""}


def test_save_without_enter_captures_current_cue_and_reopen_preserves_it():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=12;type('無須先按新增');await $('saveP').onclick();
 const saved=written[0],dirty=editor.dirty(),cleared=composer.value;
 const loaded=JSON.parse(JSON.stringify(saved));loaded.state.A1[0].text='重開後';await load(loaded);
 console.log(JSON.stringify({saved:saved.state.A1[0],dirty,cleared,reopened:editor.state().A1[0],count:written.length}));
})();
""", "const written=[];VDRProject.saveProject=async args=>{written.push(JSON.parse(JSON.stringify(args.data)));return {saved:true,handle:{name:'case.vdr.json'}};};")
    assert result["saved"]["text"] == "無須先按新增" and result["saved"]["start"] == 12 and result["saved"]["end"] == 14
    assert not result["dirty"] and result["cleared"] == "" and result["count"] == 1
    assert result["reopened"] == {**result["saved"], "text": "重開後"}


def test_undo_removes_one_composer_cue_and_existing_row_edits_keep_their_state():
    result = in_workbench(r"""
(async()=>{
 await settle();editor.state().A1.push({...cue,id:100,text:'既有',st:1});editor.changed();
 au.currentTime=20;type('新增');$('edundo').onclick();
 const afterUndo=JSON.parse(JSON.stringify(editor.state().A1));
 $('edlist').events.input({target:{value:'既有修正',classList:{contains:()=>true},style:{},scrollHeight:20,
  closest:()=>({dataset:{id:'100'}})}});
 console.log(JSON.stringify({afterUndo,edited:editor.state().A1[0],value:composer.value}));
})();
""")
    assert len(result["afterUndo"]) == 1 and result["afterUndo"][0]["text"] == "既有" and result["afterUndo"][0]["st"] == 1
    assert result["edited"]["text"] == "既有修正" and result["edited"]["st"] == 1
    assert result["value"] == ""


def test_ime_blur_defers_completion_until_composition_end_without_losing_final_text():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=9;composer.events.compositionstart();type('引');composer.events.blur();
 const before=composer.value;composer.value='引水人';composer.events.compositionend();
 console.log(JSON.stringify({before,value:composer.value,cue:editor.state().A1[0],count:editor.state().A1.length}));
})();
""")
    assert result["before"] == "引" and result["value"] == "" and result["count"] == 1
    assert result["cue"]["text"] == "引水人" and result["cue"]["start"] == 9 and result["cue"]["end"] == 11


def test_ime_inputs_and_blur_on_own_new_row_keep_the_original_textarea_target_alive():
    result = in_row_workbench(r"""
(async()=>{
 await settle();au.currentTime=9;document.activeElement=composer;composer.events.compositionstart();type('引');
 const originalRow=subtitleRow(1),target=subtitleText(1),writesBefore=htmlWrites.length;
 type('引水');type('引水人');
 const during={sameRow:subtitleRow(1)===originalRow,sameText:subtitleText(1)===target,text:target.value};
 rowEvent('pointerdown',target);document.activeElement=document.body;composer.events.blur();composer.value='引水人，左滿舵';composer.events.compositionend();
 const afterEnd={sameRow:subtitleRow(1)===originalRow,sameText:subtitleText(1)===target,
  connected:originalRow.parentNode===$('edlist')&&target.parentNode===originalRow,text:target.value};
 document.activeElement=target;rowEvent('focusin',target);rowEvent('click',target);await settle();
 console.log(JSON.stringify({during,afterEnd,sameFinal:subtitleText(1)===target,writes:htmlWrites.slice(writesBefore),
  cue:editor.state().A1[0],cached:JSON.parse(storage.get('bound-key')).state.A1[0],value:composer.value,playCalls,time:au.currentTime}));
})();
""", r"""
// Replacing innerHTML must destroy old native targets; the base shared mock
// intentionally lacks that behavior, so this regression installs it locally.
const htmlProperty=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML'),htmlWrites=[];
Object.defineProperty(Element.prototype,'innerHTML',{get:htmlProperty.get,set(value){
 if(this.id==='edlist'||this.dataset.id)htmlWrites.push({id:this.id,cue:this.dataset.id||null});
 if(this.tx)this.tx.parentNode=null;delete this.tx;delete this._badge;delete this._button_play;delete this._button_acc;
 for(const child of this.children)child.parentNode=null;htmlProperty.set.call(this,value);
}});
""")
    assert result["during"] == {"sameRow": True, "sameText": True, "text": "引水人"}
    assert result["afterEnd"] == {"sameRow": True, "sameText": True, "connected": True, "text": "引水人，左滿舵"}
    assert result["sameFinal"] and result["writes"] == [] and result["value"] == ""
    assert result["cue"]["text"] == "引水人，左滿舵" and result["cue"]["start"] == 9 and result["cue"]["end"] == 11
    # The click comes while paused, so it moves to the line without playing (#22).
    assert result["cached"] == result["cue"] and result["playCalls"] == 0 and result["time"] == 8.85


def test_corrected_clock_can_cross_midnight_without_changing_raw_cue_seconds():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=5;type('跨日記錄');const label=$('edcomposeTime').textContent,title=$('edcomposeTime').title;
 key();console.log(JSON.stringify({label,title,cue:editor.state().A1[0]}));
})();
""", "ctx.T0=Date.parse('2026-10-23T15:59:50Z')/1000;ctx.ofs=()=>30;")
    assert result["label"] == "記在 00:00:25 → 00:00:27" and "2026-10-24" in result["title"]
    assert result["cue"]["start"] == 5 and result["cue"]["end"] == 7


def test_step_nudge_and_alt_arrows_keep_the_draft_and_end_at_the_furthest_point():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=10;await au.play();type('請備便');
 audioTime=15;audioEvent('timeupdate');await settle();
 editor.nudge(-3);await settle();
 const nudged={value:composer.value,count:editor.state().A1.length,time:au.currentTime};
 let prevented=0;
 listeners.keydown({target:composer,key:'ArrowLeft',code:'ArrowLeft',altKey:true,preventDefault(){prevented++;}});await settle();
 const arrowed={value:composer.value,time:au.currentTime};
 type('請備便左舵');audioTime=14;audioEvent('timeupdate');await settle();key();
 console.log(JSON.stringify({nudged,arrowed,prevented,cue:editor.state().A1[0],count:editor.state().A1.length,value:composer.value}));
})();
""")
    assert result["nudged"] == {"value": "請備便", "count": 1, "time": 12}
    assert result["arrowed"] == {"value": "請備便", "time": 9} and result["prevented"] == 1
    assert result["count"] == 1 and result["value"] == ""
    assert result["cue"]["text"] == "請備便左舵" and result["cue"]["start"] == 10 and result["cue"]["end"] == 15


def test_speed_menu_works_while_typing_and_survives_a_new_chunk():
    result = in_workbench(r"""
(async()=>{
 await settle();
 const r=$('edrate');r.options=['0.5','0.75','1','1.25','1.5','2','4','8'].map(v=>({value:v,textContent:v+'×'}));r.selectedIndex=2;r.value='1';
 const pick=v=>{r.value=v;r.onchange({target:r});};
 type('合成');
 const seen=[];
 for(const v of ['1.25','1.5','2','4','8']){pick(v);seen.push(au.playbackRate);}
 pick('4');const slower=au.playbackRate;
 // A new chunk reloads the audio element at 1x; the editor puts the chosen speed back.
 au.playbackRate=1;audioEvent('loadedmetadata');
 console.log(JSON.stringify({seen,slower,restored:au.playbackRate,value:r.value,draft:composer.value,count:editor.state().A1.length}));
})();
""")
    assert result["seen"] == [1.25, 1.5, 2, 4, 8]
    assert result["slower"] == 4 and result["restored"] == 4 and result["value"] == "4"
    assert result["draft"] == "合成" and result["count"] == 1


def test_emptied_draft_leaves_no_line_and_no_undo_step():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=20;type('草稿');const created=editor.state().A1.length;
 type('');const dropped=editor.state().A1.length;
 au.currentTime=30;type('新句');key();const cue={...editor.state().A1[0]};
 const undo=()=>listeners.keydown({target:composer,key:'z',code:'KeyZ',ctrlKey:true,preventDefault(){}});
 undo();const first=editor.state().A1.length;undo();
 console.log(JSON.stringify({created,dropped,cue,first,second:editor.state().A1.length}));
})();
""")
    assert result["created"] == 1 and result["dropped"] == 0
    assert result["cue"]["text"] == "新句" and result["cue"]["start"] == 30 and result["cue"]["end"] == 32
    assert result["first"] == 0 and result["second"] == 0


def test_speaker_menu_and_the_marks_on_a_line():
    result = in_workbench(r"""
(async()=>{
 await load(doc());await settle();
 let top=0;const anchor={getBoundingClientRect:()=>({left:0,top,right:60,bottom:top+20})};
 const target=kind=>({closest:s=>s==='.er'?{dataset:{id:'1'}}:s.includes('data-a='+kind)?Object.assign(anchor,{dataset:{a:kind}}):null});
 const pick=v=>$('edRowMenu').events.click({target:{closest:()=>({dataset:{v}})}});
 $('edlist').events.click({target:target('spk')});const speakerMenu={hidden:$('edRowMenu').hidden,html:$('edRowMenu').innerHTML};
 // The list moved just before the menu opened, which is told afterwards; the menu closes only when its label moves away.
 const scrolls=$('edlist').events.scroll,open=()=>!$('edRowMenu').hidden,moved=[];
 const scrolled=()=>{for(const f of [scrolls].flat())f();moved.push(open());};
 scrolled();top=-40;scrolled();top=0;$('edlist').events.click({target:target('spk')});
 pick('');const cleared=editor.state().A1[0].spk;
 const hidden=$('edRowMenu').hidden,cueNow=()=>editor.state().A1[0],states=[cueNow().st];
 const tag=a=>$('edlist').events.click({target:{closest:s=>s==='.er'?{dataset:{id:'1'}}:s.startsWith('.est')?{dataset:{a}}:null}});
 const unclear=()=>{$('edtool').events.click({target:{closest:()=>({dataset:{mark:'unclear'}})}});states.push(cueNow().st);};
 unclear();unclear();unclear();tag('unclear');states.push(cueNow().st);
 Object.assign(cueNow(),{st:0,origNo:4});tag('new');states.push(cueNow().st);
 cueNow().ovl=true;tag('ovl');
 console.log(JSON.stringify({speakerMenu,moved,cleared,states,cue:cueNow(),hidden}));
})();
""")
    assert not result["speakerMenu"]["hidden"] and 'aria-checked="true" data-v="A"' in result["speakerMenu"]["html"]
    assert result["moved"] == [True, False]
    assert result["cleared"] == "" and result["hidden"]
    # Unclear goes on and off by its button and off again on its mark; a click on the import mark confirms the line.
    assert result["states"] == [1, 2, 0, 2, 0, 1]
    assert result["cue"]["text"] == "loaded" and not result["cue"]["ovl"]


def test_the_speaker_menu_names_all_lines_of_a_number_or_only_this_one():
    result = in_workbench(r"""
(async()=>{
 const d=doc(),number={spk:'A1 講者 1',srt_speaker:'Guest-1',srt_speaker_group:'A1 講者 1'};
 d.state.A1=[1,2,3,4].map(id=>({...cue,id,start:id*10,end:id*10+2,text:'line '+id,st:0,origNo:id,...(id<4?number:{spk:'B'})}));d.uid=5;d.spks=['A','B'];
 await load(d);await settle();
 const menu=$('edRowMenu'),label={dataset:{a:'spk'},getBoundingClientRect:()=>({left:0,top:0,right:60,bottom:20})};
 const open=id=>{$('edlist').events.click({target:{closest:s=>s==='.er'?{dataset:{id:String(id)}}:s.includes('data-a=spk')?label:null}});
  return [[...menu.innerHTML.matchAll(/aria-checked="(\w+)" data-all="(\w+)">([^<]*)/g)].map(m=>m[3]+' '+m[1]),/<input /.test(menu.innerHTML)];};
 const click=dataset=>menu.events.click({detail:1,target:{closest:()=>({dataset,setAttribute(){}})}});
 const now=()=>[editor.state().A1.map(c=>c.spk),$('edsave').textContent],back=()=>{$('edundo').onclick();return now();},seen={};
 seen.first=open(1);click({v:'A'});seen.all=now();
 seen.named=open(2);click({v:'B'});seen.one=now();
 open(1);click({all:'true'});click({v:'B'});seen.again=now();
 // A name typed at the bottom, in other letters than the one in the list, is that speaker.
 const press=(value,props={})=>{const e={key:'Enter',target:{tagName:'INPUT',value},preventDefault(){},stopPropagation(){},...props};menu.events.keydown(e);};
 open(3);click({all:'true'});press('ａ');seen.known=now();
 open(3);press('Tug',{isComposing:true});seen.composing=[menu.hidden,now()[0]];press('Tug');seen.added=[now(),[...$('spkbar').innerHTML.matchAll(/data-spk="([^"]+)"/g)].map(m=>m[1])];
 open(1);click({all:'true'});click({v:''});seen.cleared=now();
 seen.typed=open(4);click({v:''});
 seen.undo=[back(),back(),back(),back()];
 console.log(JSON.stringify(seen));
})();
""")
    # Without a name yet, a choice is for all of them; with one, for this line, unless all are asked for.
    assert result["first"] == [["A1 講者 1：全部 3 句 true", "只有這一句 false"], True]
    assert result["all"] == [["A", "A", "A", "B"], "A1 講者 1 的 3 句改成 A"]
    assert result["named"] == [["A1 講者 1：全部 3 句 false", "只有這一句 true"], True]
    assert result["one"][0] == ["A", "B", "A", "B"]
    # The line corrected by itself stays as it is.
    assert result["again"] == [["B", "B", "B", "B"], "A1 講者 1 的 2 句改成 B"]
    assert result["known"][0] == ["A", "B", "A", "B"] and result["composing"] == [False, ["A", "B", "A", "B"]]
    assert result["added"] == [[["A", "B", "Tug", "B"], result["added"][0][1]], ["A", "B", "Tug"]]
    # Cleared for all of them, they are shown by their number again; the third one was given its name by itself.
    assert result["cleared"] == [["A1 講者 1", "B", "Tug", "B"], "A1 講者 1 的 1 句改回編號"]
    assert result["typed"] == [[], True]
    assert [x[0] for x in result["undo"]] == [["A1 講者 1", "B", "Tug", "B"], ["A", "B", "Tug", "B"], ["A", "B", "A", "B"], ["B", "B", "B", "B"]]
    assert result["undo"][-1][1] == "已復原 2 句的講者"


def test_enter_finishes_a_line_an_imported_one_leads_to_the_next_to_confirm():
    result = in_row_workbench(r"""
(async()=>{
 composer.focus=()=>{document.activeElement=composer;};await rowFixture();const at=id=>editor.state().A1.find(c=>c.id===id),order=[];
 for(const id of [1,2])Object.assign(at(id),{st:0,origNo:id});editor.changed();
 const enter=(id,props={})=>{let prevented=false;const target=subtitleText(id);
  target.closest=s=>s==='.er'?subtitleRow(id):null;
  listeners.keydown({target,key:'Enter',preventDefault(){prevented=true;},...props});
  order.push([prevented,at(id).st,cueIndicators().find(c=>c.active)?.id,document.activeElement===composer]);};
 rowEvent('focusin',subtitleText(1));enter(1,{shiftKey:true});enter(1);enter(2);
 rowEvent('focusin',subtitleText(3));document.activeElement=subtitleText(3);enter(3);
 console.log(JSON.stringify({order,count:editor.state().A1.length}));
})();
""")
    # Shift+Enter is a new line; the first Enter confirms line 1 and goes to line 2; the last ones return to typing.
    assert result["order"][0] == [False, 0, 1, False]
    assert result["order"][1] == [True, 1, 2, False]
    assert result["order"][2][:2] == [True, 1] and result["order"][2][3]
    assert result["order"][3][0] and result["order"][3][3] and result["count"] == 3


def test_auto_buffer_seek_events_leave_composer_text_and_channel_open():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=58;await au.play();type('跨緩衝繼續輸入');
 audioTime=59.8;audioEvent('timeupdate');await settle();
 for(const fn of audioEvents.seeking||[])fn({type:'seeking',reason:'buffer'});
 audioTime=60;audioEvent('timeupdate');
 for(const fn of audioEvents.seeked||[])fn({type:'seeked',reason:'buffer'});
 await settle();const preserved=composer.value;type('跨緩衝繼續輸入完成');
 audioTime=63;audioEvent('timeupdate');await settle();key();
 console.log(JSON.stringify({preserved,cue:editor.state().A1[0],count:editor.state().A1.length,paused:au.paused}));
})();
""")
    assert result["preserved"] == "跨緩衝繼續輸入" and result["count"] == 1 and not result["paused"]
    assert result["cue"]["text"] == "跨緩衝繼續輸入完成" and result["cue"]["start"] == 58 and result["cue"]["end"] == 63


def test_late_repeat_of_a_seek_keeps_the_line_typed_after_it_but_a_new_seek_ends_it():
    # On a busy machine the media element can report a finished seek again after typing began (#54).
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=58;await au.play();type('跳轉後開始打字');
 audioTime=58.6;audioEvent('timeupdate');await settle();
 for(const fn of audioEvents.seeked||[])fn({type:'seeked',reason:'user',repeat:true});
 await settle();const kept=composer.value;
 audioTime=59;audioEvent('timeupdate');await settle();
 au.currentTime=30;await settle();
 console.log(JSON.stringify({kept,after:composer.value,cue:editor.state().A1[0],count:editor.state().A1.length,paused:au.paused}));
})();
""")
    assert result["kept"] == "跳轉後開始打字" and not result["paused"]
    assert result["after"] == "" and result["count"] == 1
    assert result["cue"]["text"] == "跳轉後開始打字" and result["cue"]["start"] == 58 and result["cue"]["end"] == 59


def test_a_line_typed_while_the_sound_of_a_jump_is_read_stays_one_line():
    # The player tells such a jump twice: at once, and when its sound is there. When the sound cannot be read there is no second time.
    result = in_workbench(r"""
(async()=>{
 const tell=(type,reason)=>{for(const fn of audioEvents[type]||[])fn({type,reason});};
 await settle();au.currentTime=58;await au.play();
 audioTime=130;tell('seeking','user');audioEvent('timeupdate');type('右舵');await settle();
 audioTime=129.999999;tell('seeked','user');audioEvent('timeupdate');await settle();const open=composer.value;
 type('右舵十五');audioTime=132;audioEvent('timeupdate');await settle();key();
 const one=editor.state().A1.map(c=>[c.text,Math.round(c.start)]);
 audioTime=200;tell('seeking','user');tell('error');type('回舵');await settle();au.currentTime=30;await settle();
 console.log(JSON.stringify({open,one,after:composer.value,lines:editor.state().A1.map(c=>c.text)}));
})();
""")
    assert result["open"] == "右舵" and result["one"] == [["右舵十五", 130]]
    # A jump that comes after the failed one ends the line as ever.
    assert result["after"] == "" and sorted(result["lines"]) == ["右舵十五", "回舵"]


def test_player_seek_reason_distinguishes_user_channel_and_automatic_buffer():
    result = run_player_node("""
const st=store([record(0),record(1),record(2)],180);st.channels.C2=st.channels.C1;
const read=st.readRange;st.readRange=(ch,...args)=>read('C1',...args);
const native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'}),events=[];
await p.ready;
function changed(e){events.push({type:e.type,reason:e.reason,repeat:e.repeat===true,target:e.target===p,current:e.currentTarget===p,bound:this===p});}
p.addEventListener('seeking',changed);p.addEventListener('seeked',changed);
await p.prepare(10);const same=events.splice(0);
await p.prepare(75);const across=events.splice(0);
await p.setChannel('C2');const channel=events.splice(0);
await p.play();native.currentTime=59.9;native.fire('timeupdate');native.fire('ended');
for(let i=0;i<20&&p.seeking;i++)await tick();const buffer=events.splice(0);
native.fire('seeked');const forwarded=events.splice(0);
console.log(JSON.stringify({same,across,channel,buffer,forwarded,paused:p.paused,time:p.currentTime}));p.destroy();
""")
    assert [(e["type"], e["reason"]) for e in result["same"]] == [("seeked", "user")]
    for name, reason in [("across", "user"), ("channel", "channel"), ("buffer", "buffer")]:
        assert [(e["type"], e["reason"]) for e in result[name]] == [("seeking", reason), ("seeked", reason)]
    assert [(e["type"], e["reason"]) for e in result["forwarded"]] == [("seeked", "buffer")]
    # Only the native element's later report of a seek already announced is a repeat.
    assert [e["repeat"] for e in result["forwarded"]] == [True]
    assert not any(e["repeat"] for name in ["same", "across", "channel", "buffer"] for e in result[name])
    assert all(e["target"] and e["current"] and e["bound"] for name in ["same", "across", "channel", "buffer", "forwarded"] for e in result[name])
    assert not result["paused"] and result["time"] == 120


def test_player_seek_event_listener_once_remove_and_rapid_seek_latest_reason_are_preserved():
    result = run_player_node("""
const st=store([record(0),record(1),record(2),record(3)],240,
 {decodeG726:async(ch,job)=>{await new Promise(r=>setTimeout(r,5));return decoder(ch,job)}});
st.channels.C2=st.channels.C1;const read=st.readRange;st.readRange=(ch,...args)=>read('C1',...args);
const native=new FakeAudio(),p=PLAYER.create({element:native,store:st,channel:'C1'});
await p.ready;let once=0,removed=0;const events=[],fn=()=>removed++;
p.addEventListener('seeked',()=>once++,{once:true});p.addEventListener('seeked',fn);p.removeEventListener('seeked',fn);
p.addEventListener('seeked',e=>events.push({reason:e.reason,time:p.currentTime}));
await Promise.all([p.prepare(65),p.setChannel('C2'),p.prepare(185.25)]);
console.log(JSON.stringify({once,removed,events,time:p.currentTime,paused:p.paused}));p.destroy();
""")
    assert result["once"] == 1 and result["removed"] == 0
    assert result["events"] == [{"reason": "user", "time": 185.25}]
    assert result["time"] == 185.25 and result["paused"]


def test_playback_index_preserves_list_order_at_boundaries_after_filter_and_edit():
    result = in_row_workbench(r"""
(async()=>{
 const arr=editor.state().A1, list=$('edlist');
 for(let i=0;i<150;i++)arr.push({...cue,id:i+1,start:i/2,end:(i+1)/2,text:i%2?'odd':'even'});
 arr[6].end=68;arr[1].start=60;arr[1].end=61;arr[3].start=60;arr[3].end=62;
 editor.render();await au.play();
 let touched=0;
 for(const row of list.children){
  const toggle=row.classList.toggle;
  row.classList.toggle=function(name,on){touched++;return toggle.call(this,name,on);};
 }
 const seek=t=>{audioTime=t;audioEvent('timeupdate');
  return [list.dataset.currentCues,cueIndicators().filter(r=>r.playing).map(r=>r.id)];};
 const atStart=seek(60),between=seek(60.25),atEnd=seek(61);
 $('edq').value='odd';$('edq').oninput();const filtered=seek(60);
 arr[1].start=68;arr[1].end=69;arr[6].end=59;editor.changed();
 const edited=seek(60),moved=seek(68);
 console.log(JSON.stringify({atStart,between,atEnd,touched,filtered,edited,moved}));
})();
""")
    assert result["atStart"] == result["between"] == ["2,4,7,121", [2, 4, 7, 121]]
    assert result["atEnd"] == ["4,7,123", [4, 7, 123]]
    assert result["filtered"] == ["2,4,7,121", [2, 4]]
    assert result["edited"] == ["4,121", [4]]
    assert result["moved"] == ["2,137", [2]]
    assert result["touched"] < 40


def test_reopening_the_same_period_goes_back_to_where_playback_stopped():
    kept = in_workbench(r"""
(async()=>{
 await settle();const out={};
 sel.value='C1';sel.events.change();await au.play();audioTime=75.5;audioEvent('timeupdate');au.pause();
 out.paused=JSON.parse(storage.get('bound-key_at'));
 au.currentTime=81.25;listeners.pagehide();out.left=JSON.parse(storage.get('bound-key_at'));
 out.file=/bound-key_at|81\.25/.test(storage.get('bound-key')||'');
 editor.stopCache();out.cleared=storage.has('bound-key_at');listeners.pagehide();out.after=storage.has('bound-key_at');
 console.log(JSON.stringify(out));
})();
""")
    assert kept["paused"]["ch"] == kept["left"]["ch"] == "C1"
    assert [kept["paused"]["t"], kept["left"]["t"]] == [75.5, 81.25]
    assert not kept["file"] and not kept["cleared"] and not kept["after"]

    def reopened(place):
        return in_workbench(r"""
(async()=>{
 await settle();editor.goBack();await settle();
 console.log(JSON.stringify([sel.value,au.currentTime,au.paused,$('edsave').textContent.includes('回到上次停下的 08:01:21')]));
})();
""", "storage.set('bound-key_at'," + json.dumps(json.dumps(place)) + ");")

    left, start = kept["left"], ["A1", 0, True, False]
    assert reopened(left) == ["C1", 81.25, True, True]
    # Another period, a channel that is not there, the very beginning or the end, or something else in its place.
    for other in ({**left, "period": "0,60"}, {**left, "ch": "X9"}, {**left, "t": 0.4}, {**left, "t": 1e9}, {**left, "t": "81"}, [], None, 5):
        assert reopened(other) == start, other


def test_a_line_half_typed_goes_on_after_another_program_was_used():
    result = in_workbench(r"""
(async()=>{
 await settle();au.currentTime=12;document.activeElement=composer;type('Tug one, take the line');
 // The window loses the focus, not the box in it.
 composer.events.blur();const away=[composer.value,JSON.parse(storage.get('bound-key')).state.A1.map(c=>c.text)];
 type(composer.value+' to the bollard aft');document.activeElement=document.body;composer.events.blur();
 console.log(JSON.stringify({away,lines:editor.state().A1.map(c=>c.text),box:composer.value}));
})();
""")
    assert result == {"away": ["Tug one, take the line", ["Tug one, take the line"]],
                      "lines": ["Tug one, take the line to the bollard aft"], "box": ""}


def test_space_plays_and_letters_are_typed_after_the_mouse_was_used_on_the_progress_bar_or_a_tick_box():
    result = in_workbench(r"""
(async()=>{
 await settle();
 const element=(tag,type)=>({tagName:tag.toUpperCase(),type,closest(s){return s.split(',').some(x=>x.trim()===tag||x.trim()===tag+'[type='+type+']')?this:null;}});
 let typed=0;composer.focus=()=>{typed++;};const out={};
 for(const [name,target,mouse] of [['bar',element('input','range'),true],['tick',element('input','checkbox'),true],['tickByKeys',element('input','checkbox'),false],['text',element('input','text'),true]]){
  for(const fn of many.pointerdown)fn({target,button:0});
  if(!mouse)for(const fn of many.keydown)fn({target,key:'Tab',code:'Tab',preventDefault(){},stopPropagation(){}});
  const press=key=>{let prevented=false;listeners.keydown({target,key,code:key===' '?'Space':'KeyM',preventDefault(){prevented=true;},stopPropagation(){}});return prevented;};
  const space=press(' ');au.pause();typed=0;press('m');out[name]=[space,typed>0];}
 console.log(JSON.stringify(out));
})();
""", "const many={};document.addEventListener=(k,fn)=>{(many[k]??=[]).push(fn);listeners[k]=fn;};")
    assert result == {"bar": [True, True], "tick": [True, True], "tickByKeys": [False, True], "text": [False, False]}


def test_the_next_line_to_check_keeps_a_search_in_capitals_or_full_width():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[1,2,3,4].map(id=>({...cue,id,start:id*10,end:id*10+4,text:id%2?'VTS, good morning':'Midships',orig:'',origNo:id,st:0,srt_source:{file:'made up.srt'}}));
 data.uid=5;await load(data);const seen=[],find=query=>{$('edq').value=query;$('edq').oninput();};
 for(const query of ['vts','VTS','ＶＴＳ']){find('');selectCue(4);find(query);$('nextReview').onclick();
  seen.push([$('edq').value,[1,2,3,4].filter(id=>$('edlist').querySelector('.er[data-id="'+id+'"]'))]);}
 console.log(JSON.stringify(seen));
})();
""")
    assert result == [[query, [1, 3]] for query in ("vts", "VTS", "ＶＴＳ")]


def test_lines_stay_in_the_order_of_their_times_after_a_readback_and_after_splitting():
    result = in_row_workbench(r"""
(async()=>{
 const act=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}}),order=()=>editor.state().A1.map(c=>[+c.start.toFixed(1),c.text]);
 const open=async(...list)=>{const data=doc();data.state.A1=list.map(([start,end,text],i)=>({...cue,id:i+1,start,end,text,orig:''}));data.uid=9;await load(data);selectCue(1);};
 await open([10,12,'Port ten'],[12.5,13.2,'Roger'],[20,22,'Midships']);au.currentTime=13.5;selectCue(1);act('rep');const readback=order();
 await open([10,20,'Port ten sir, port ten now'],[12,13,'Tug one ready']);const box=subtitleText(1);box.selectionStart=box.selectionEnd=14;au.currentTime=15;act('split');const split=order();
 await open([10,20,'Port ten. Port ten now.'],[12,13,'Tug one ready']);act('auto');
 console.log(JSON.stringify({readback,split,marks:order()}));
})();
""")
    assert result["readback"] == [[10, "Port ten"], [12.5, "Roger"], [13.5, "Port ten"], [20, "Midships"]]
    assert result["split"] == [[10, "Port ten sir,"], [12, "Tug one ready"], [15, "port ten now"]]
    assert result["marks"] == [[10, "Port ten."], [12, "Tug one ready"], [14.1, "Port ten now."]]


def test_a_line_is_split_where_the_cursor_is():
    result = in_row_workbench(r"""
(async()=>{
 const got=[];
 for(const [text,at] of [['左舵五度是左舵五度。',4],['停俥，收到停俥。',5],['停俥，收到',2],['取り舵十度取り舵十度。',5],['Port ten, port ten',8],
   ['Midships midships',4],['Midships midships',11],['收到停俥',0],['收到停俥。',4]]){
  const data=doc();data.state.A1=[{...cue,start:10,end:16,text,orig:''}];data.uid=2;await load(data);selectCue(1);
  const box=subtitleText(1);box.selectionStart=box.selectionEnd=at;au.currentTime=13;selectCue(1);
  $('edtool').events.click({target:{closest:()=>({dataset:{a:'split'}})}});got.push(editor.state().A1.map(c=>c.text));}
 console.log(JSON.stringify(got));
})();
""")
    # Never inside a word, and a comma stays with what was said before it.
    assert result == [["左舵五度", "是左舵五度。"], ["停俥，收到", "停俥。"], ["停俥，", "收到"], ["取り舵十度", "取り舵十度。"], ["Port ten,", "port ten"],
                      ["Midships", "midships"], ["Midships", "midships"], ["收到停俥"], ["收到停俥。"]]


def test_a_click_in_the_waveform_counts_after_a_drag_let_go_beside_it():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[{...cue,id:1,start:10,end:20,text:'Port ten',orig:''}];data.uid=2;await load(data);selectCue(1);
 const wave=canvas('A1'),box=wave.getBoundingClientRect(),x=t=>{const [a,b]=range();return box.left+(t-a)/(b-a)*box.width;};
 const down=clientX=>wave.events.mousedown({clientX,target:wave,button:0,preventDefault(){}});
 // Let go below the strip: the browser sends the click to what holds both places, not to the strip.
 down(x(20));listeners.mousemove({clientX:x(18)});listeners.mouseup({});
 const end=editor.state().A1[0].end,at=[];
 for(const t of [14,15]){const clientX=x(t);down(clientX);listeners.mouseup({});wave.events.click({clientX,target:wave});at.push(+au.currentTime.toFixed(1));}
 console.log(JSON.stringify({end:+end.toFixed(1),at}));
})();
""")
    assert result == {"end": 18, "at": [14, 15]}


def test_trimming_and_splitting_by_the_waveform_work_beside_a_gap():
    result = in_row_workbench(r"""
(async()=>{
 const data=doc();data.state.A1=[{...cue,start:10,end:20,text:'第一句。第二句。',orig:''}];data.uid=2;await load(data);
 const run=a=>{selectCue(1);$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
  const got=editor.state().A1.map(c=>[+c.start.toFixed(2),+c.end.toFixed(2),c.text]);if(got[0][0]!==10)$('edundo').onclick();return got;};
 const out=[run('trim'),run('wsplit')];known.A1[60]=0;out.push(run('trim'));
 console.log(JSON.stringify(out));
})();
""", "known.A1.fill(1);known.A1.fill(0,52,56);ctx.gaps=()=>[[13,14]];ctx.pending=()=>0;ctx.ENV.A1.fill(180,44,48);ctx.ENV.A1.fill(180,64,68);")
    assert result[0] == [[10.85, 17.05, "第一句。第二句。"]]
    assert result[1] == [[10.9, 12.15, "第一句。"], [15.9, 17.15, "第二句。"]]
    assert result[2] == [[10, 20, "第一句。第二句。"]]      # some of its sound is still to be read


def test_trimming_and_splitting_read_the_sound_that_was_not_played_yet():
    result = in_row_workbench(r"""
(async()=>{
 const asked=[],out={},press=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
 let blind=false;ctx.analyse=async(channels,from,to)=>{asked.push([channels.join(),+from.toFixed(1),+to.toFixed(1)]);await null;if(blind)throw Error('no such file');known.A1.fill(1);};
 const data=doc();data.state.A1=[{...cue,start:10,end:20,text:'第一句。第二句。',orig:''},{...cue,id:2,start:30,end:33,text:'Other',orig:''}];data.uid=3;await load(data);
 const lines=()=>editor.state().A1.filter(c=>c.id!==2).map(c=>[+c.start.toFixed(2),+c.end.toFixed(2),c.text]),before=JSON.stringify(lines());
 // What became of the line, what was said, and that one step takes it back.
 const run=async(name,a,meanwhile=()=>{})=>{known.A1.fill(0);selectCue(1);press(a);const says=[$('edsave').textContent];meanwhile();for(let i=0;i<50;i++)await null;says.push($('edsave').textContent);
  const got=lines();if(JSON.stringify(got)!==before)$('edundo').onclick();out[name]=[got,JSON.stringify(lines())===before,says];};
 await run('trim','trim');await run('split','wsplit');
 // Left for another line, or changed by hand, while the sound was read; pressed twice; a sound that cannot be read.
 await run('left','trim',()=>selectCue(2));await run('changed','trim',()=>{au.currentTime=18;press('setE');});await run('twice','trim',()=>press('trim'));
 blind=true;await run('unread','wsplit');
 console.log(JSON.stringify({...out,asked}));
})();
""", "ctx.gaps=()=>[];ctx.pending=()=>1;ctx.ENV.A1.fill(180,44,48);ctx.ENV.A1.fill(180,64,68);")
    whole, trimmed, reading = [[10, 20, "第一句。第二句。"]], [[10.85, 17.05, "第一句。第二句。"]], "讀取這句的聲音…"
    assert result["trim"] == result["twice"] == [trimmed, True, [reading, "已修剪頭尾靜音，可復原"]]
    assert result["split"][:2] == [[[10.9, 12.15, "第一句。"], [15.9, 17.15, "第二句。"]], True] and "依波形拆成 2 句" in result["split"][2][1]
    assert result["left"][0] == whole and result["changed"][:2] == [[[10, 18, "第一句。第二句。"]], True]
    assert result["unread"] == [whole, True, [reading, "這句的聲音有一段讀不出來，沒有修改"]]
    assert result["asked"][:2] == [["A1", 10, 20], ["A1", 9.4, 20.8]]


def test_a_line_added_or_taken_out_at_the_end_stays_inside_the_recording():
    result = in_row_workbench(r"""
(async()=>{
 const open=async text=>{const data=doc();data.state.A1=[{...cue,id:1,start:590,end:600,text,orig:''}];data.uid=2;await load(data);selectCue(1);};
 const last=()=>{const c=editor.state().A1.at(-1);return [+c.start.toFixed(1),+c.end.toFixed(1),c.text,!!$('edlist').querySelector('.er[data-id="'+c.id+'"]')];};
 await open('Port ten');au.currentTime=ctx.dur;$('viewOptions').open=true;$('edadd').onclick();const blank=last(),covered=$('viewOptions').open;
 await open('Port ten sir. Port ten now.');const box=subtitleText(1);box.selectionStart=14;box.selectionEnd=27;au.currentTime=ctx.dur;
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'extract'}})}});
 console.log(JSON.stringify({blank,covered,taken:last()}));
})();
""")
    # The open options do not stay over the line that was added.
    assert result == {"blank": [599.6, 600, "", True], "covered": False, "taken": [599.6, 600, "Port ten now.", True]}


def test_clicking_another_line_during_joined_playback_preserves_play_or_pause():
    result = in_row_workbench(r"""
(async()=>{
 await rowFixture();
 // The first line keeps 10–10.5 and 11.5–12 seconds. Its middle was omitted from the transcription WAV.
 const receipt={kind:'vdr-transcription-export',version:2,recording_id:ctx.recordingId,channel:'A1',
  source_start_utc:doc().t0_utc,source_end_utc:new Date((ctx.T0+ctx.dur)*1000).toISOString(),audio_sha256:'0'.repeat(64),
  display_tz_hours:8,time_correction:{offset_s:0,basis:''},
  time_map:{sample_rate:8000,output_samples:8000,intervals:[[80000,84000],[92000,96000]]}};
 receipt.audio_file=require(SRC+'/srt.js').compactName(receipt);ctx.exports=()=>[receipt];
 Object.assign(editor.state().A1.find(c=>c.id===1),{st:0,srt_range:[0,1],
  timing_review:{reason:'srt_join',original_start:10,original_end:12,origin_t0_utc:doc().t0_utc},
  srt_source:{method:'compact_receipt',audio_file:receipt.audio_file,audio_sha256:receipt.audio_sha256}});
 editor.render();
 const out=[],status=()=>[au.currentTime,au.paused,$('edJoin').hidden];
 for(const pause of [false,true]){
  selectCue(1);$('edJoin').onclick();await settle();
  if(pause)$('edpp').onclick();
  const before=status();clickSubtitle(2);await settle();
  out.push([before,status()]);
 }
 console.log(JSON.stringify(out));
})();
""")
    assert result == [
        [[10, False, False], [29.85, False, True]],
        [[10, True, False], [29.85, True, True]],
    ]
