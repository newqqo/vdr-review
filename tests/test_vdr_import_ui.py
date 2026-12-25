"""Progress import previews, merges and explicit replacements use synthetic cases."""

import json

import pytest

from test_vdr_editor import HARNESS, SRC, run_node


def ui(code, setup=""):
    harness = HARNESS.replace("const editor=Editor.init(ctx);", setup + "\nconst editor=Editor.init(ctx);")
    helpers = r"""
function front(){const d=doc();d.state.A1=[{...cue,text:'前段已核'}];return d;}
function back(){const d=doc();d.t0_utc='2026-01-01T00:00:10.000Z';d.state.A1=[{...cue,text:'公司後段',st:0}];return d;}
function snapshot(){return JSON.stringify({state:editor.state(),extra,dirty:editor.dirty(),cache:storage.get('bound-key')});}
function merge(){return $('projectImportMerge').onclick();}
function zeroProgress(count=1){const d=doc();d.version=2;delete d.recording_id;delete d.t0_utc;d.t0_utc_s=0;
 d.state.A1=Array.from({length:count},(_,i)=>({...cue,id:i+1,start:20+i,end:20+i,text:'零長度原文'+i,st:i?0:1}));d.uid=count+1;return d;}
async function importZero(){const d=zeroProgress();await openImport(d);$('projectLegacyDate').value='2026-01-01';$('projectLegacyDate').onchange();
 $('projectLegacyConfirm').checked=true;$('projectLegacyZero').checked=true;$('projectLegacyZero').onchange();$('projectLegacyPrepare').onclick();merge();return d;}
function selectId(id){$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(id)}})}});}
"""
    return run_node("const SRC=" + json.dumps(SRC) + ";\n" + harness + helpers + code)


def test_old_split_case_waits_for_the_channel_check_and_new_copies_stay_separate():
    result = ui(r"""
(async()=>{
 const before=snapshot();await openImport(front());const kept=before===snapshot();
 agree=true;await openImport(front());
 const first=JSON.parse(storage.get('bound-key'));
 const key=id=>'vdrreview4:'+id+':2026-01-01';
 storage.set(key(ctx.recordingId),'earlier');storage.set(key(ctx.keptAs),JSON.stringify(first));
 Object.defineProperty(localStorage,'length',{get:()=>storage.size});localStorage.key=i=>[...storage.keys()][i];
 const lines=editor.state().A1.map(c=>c.text);
 await $('edclearcache').onclick();
 console.log(JSON.stringify({kept,asked,lines,version:first.content_id_version,
  earlier:storage.get(key(ctx.recordingId)),cleared:!storage.has(key(ctx.keptAs))}));
})();
""", "let agree=false,asked=0;ctx.contentId=ctx.keptAs='b'.repeat(64);ctx.confirmLayout=()=>{asked++;return agree;};")
    assert result == {"kept": True, "asked": 2, "lines": ["前段已核"], "version": 2, "earlier": "earlier", "cleared": True}


def test_dynamic_panel_is_real_registered_dom_and_preview_cancel_are_read_only():
    result = ui(r"""
(async()=>{
 await load(front());const before=snapshot();await openImport(back(),'公司後段.json');
 const preview={same:before===snapshot(),hidden:$('projectImportPanel').hidden,name:$('projectImportFilename').textContent,
  summary:$('projectImportSummary').textContent,mergeDisabled:$('projectImportMerge').disabled,
  replaceTag:$('projectImportReplace').parentNode.tagName,replaceMenuOpen:!!$('projectImportReplace').parentNode.open,
  realPanel:$('edpanel').querySelector('.edhead').adjacent===$('projectImportPanel')};
 $('projectImportCancel').onclick();merge();
 console.log(JSON.stringify({preview,cancelSame:before===snapshot(),hidden:$('projectImportPanel').hidden,alerts}));
})();
""")
    assert result["preview"] == {
        "same": True, "hidden": False, "name": "公司後段.json", "summary": "新增 1 句 · 重複 0 句 · 只在畫面上 1 句",
        "mergeDisabled": False, "replaceTag": "DETAILS", "replaceMenuOpen": False, "realPanel": True,
    }
    assert result["cancelSame"] and result["hidden"] and result["alerts"] == []


def test_primary_merge_keeps_front_review_and_current_file_handle_not_incoming_handle():
    result = ui(r"""
(async()=>{
 await load(front());let picks=0,writes=0,foreignWrites=0;
 const currentHandle={name:'目前主檔.json',createWritable:async()=>({write:async()=>writes++,close:async()=>{}})};
 global.showSaveFilePicker=async()=>{picks++;return currentHandle;};await $('saveP').onclick();
 const incoming=back();incoming.extra={...extra,events:'只在公司副檔',time_offset_s:30,time_offset_basis:'公司校時'};
 const incomingHandle={name:'公司後段.json',getFile:async()=>({name:'公司後段.json',text:async()=>JSON.stringify(incoming)}),
  createWritable:async()=>({write:async()=>foreignWrites++,close:async()=>{}})};
 window.showOpenFilePicker=async()=>[incomingHandle];await $('loadP').onclick();const beforeCount=editor.state().A1.length,summary=$('projectImportSummary').textContent;
 merge();const dirtyAfterMerge=editor.dirty();await $('saveP').onclick();
 console.log(JSON.stringify({beforeCount,cues:editor.state().A1,picks,writes,foreignWrites,dirtyAfterMerge,dirty:editor.dirty(),extra,summary}));
})();
""")
    assert result["beforeCount"] == 1 and result["dirtyAfterMerge"] and not result["dirty"]
    assert [(c["text"], c["start"], c["end"], c["st"]) for c in result["cues"]] == [
        ("前段已核", 0, 2, 1), ("公司後段", 10, 12, 0),
    ]
    assert len({c["id"] for c in result["cues"]}) == 2
    assert result["picks"] == 1 and result["writes"] == 2 and result["foreignWrites"] == 0
    # Its notes and its time correction come along, as neither was touched here, and the preview says so.
    assert result["extra"]["events"] == "只在公司副檔" and result["extra"]["time_offset_s"] == 30
    assert "事件筆記 1 行 · 校時或設定有更新" in result["summary"]


@pytest.mark.parametrize("version,expected_picks,expected_opened_writes", [(2, 1, 0), (3, 1, 0), (4, 0, 1)])
def test_replace_saves_converted_legacy_progress_to_a_new_file_not_over_the_opened_one(
        version, expected_picks, expected_opened_writes):
    result = ui(r"""
(async()=>{
 await load(front());let picks=0,openedWrites=0,saved=null;
 const opened=doc();opened.version=%d;opened.state.A1=[{...cue,start:20,end:22,text:'開啟的進度'}];
 if(opened.version===2){delete opened.recording_id;delete opened.t0_utc;opened.t0_utc_s=0;}
 if(opened.version===3)delete opened.recording_id;
 const openedHandle={name:'開啟的進度.json',getFile:async()=>({name:'開啟的進度.json',text:async()=>JSON.stringify(opened)}),
  createWritable:async()=>({write:async()=>openedWrites++,close:async()=>{}})};
 window.showOpenFilePicker=async()=>[openedHandle];await $('loadP').onclick();
 if(opened.version===2){$('projectLegacyDate').value='2026-01-01';$('projectLegacyDate').onchange();
  $('projectLegacyConfirm').checked=true;$('projectLegacyPrepare').onclick();}
 $('projectImportReplace').onclick();
 global.showSaveFilePicker=async()=>{picks++;return {name:'另存主檔.json',createWritable:async()=>({
  write:async b=>{saved=JSON.parse(await b.text());},close:async()=>{}})};};
 await $('saveP').onclick();
 console.log(JSON.stringify({picks,openedWrites,text:editor.state().A1.map(c=>c.text),savedVersion:saved&&saved.version}));
})();
""" % version)
    assert result["text"] == ["開啟的進度"]
    assert result["picks"] == expected_picks and result["openedWrites"] == expected_opened_writes
    assert result["savedVersion"] == (4 if expected_picks else None)


def test_repeated_merge_deduplicates_without_changing_already_saved_case():
    result = ui(r"""
(async()=>{
 await load(front());await openImport(back());merge();
 global.showSaveFilePicker=async()=>({name:'case.json',createWritable:async()=>({write:async()=>{},close:async()=>{}})});
 await $('saveP').onclick();const before=snapshot();await openImport(back());const preview=$('projectImportSummary').textContent;
 merge();console.log(JSON.stringify({preview,same:before===snapshot(),count:editor.state().A1.length,dirty:editor.dirty(),hidden:$('projectImportPanel').hidden}));
})();
""")
    assert result == {"preview": "新增 0 句 · 重複 1 句 · 只在畫面上 1 句", "same": True, "count": 2, "dirty": False, "hidden": True}


def test_stale_preview_recomputes_and_requires_second_merge_without_overwriting_new_edits():
    result = ui(r"""
(async()=>{
 await load(front());await openImport(back());editor.state().A1[0].text='前段最新修正';editor.changed();
 const before=snapshot();merge();const first={same:before===snapshot(),count:editor.state().A1.length,
  summary:$('projectImportSummary').textContent,hidden:$('projectImportPanel').hidden};
 merge();console.log(JSON.stringify({first,cues:editor.state().A1,hidden:$('projectImportPanel').hidden,dirty:editor.dirty()}));
})();
""")
    assert result["first"]["same"] and result["first"]["count"] == 1 and not result["first"]["hidden"]
    assert "目前內容已更新，請再確認" in result["first"]["summary"]
    assert [(c["text"], c["st"]) for c in result["cues"]] == [("前段最新修正", 1), ("公司後段", 0)]
    assert result["hidden"] and result["dirty"]


def test_merge_preview_accounts_for_composer_created_after_preview_before_any_commit():
    result = ui(r"""
(async()=>{
 await load(front());await openImport(back());au.currentTime=5;
 $('edcompose').value='預覽後聽打';$('edcompose').events.input({target:$('edcompose')});
 merge();const first={count:editor.state().A1.length,summary:$('projectImportSummary').textContent,hidden:$('projectImportPanel').hidden};
 merge();console.log(JSON.stringify({first,cues:editor.state().A1,value:$('edcompose').value}));
})();
""")
    assert result["first"]["count"] == 2 and not result["first"]["hidden"]
    assert "目前內容已更新" in result["first"]["summary"]
    assert [(c["text"], c["start"], c["end"]) for c in result["cues"]] == [
        ("前段已核", 0, 2), ("預覽後聽打", 5, 7), ("公司後段", 10, 12),
    ]
    assert result["value"] == ""


def test_overlapping_progress_is_previewed_as_plain_text_and_both_versions_survive():
    result = ui(r"""
(async()=>{
 await load(front());const incoming=doc();incoming.state.A1[0]={...cue,text:'<img onerror=alert(1)>',start:1,end:3};
 await openImport(incoming);const conflict=$('projectImportConflictList').children[0],before=editor.state().A1[0].text;
 const preview={summary:$('projectImportSummary').textContent,hidden:$('projectImportConflicts').hidden,
  closed:!$('projectImportConflicts').open,text:conflict.textContent,html:conflict.innerHTML};merge();
 console.log(JSON.stringify({before,preview,cues:editor.state().A1,alerts}));
})();
""")
    assert result["before"] == "前段已核"
    assert result["preview"]["summary"] == "新增 1 句 · 重複 0 句 · 重疊 1 處 · 只在畫面上 1 句"
    assert not result["preview"]["hidden"] and result["preview"]["closed"]
    assert "<img onerror=alert(1)>" in result["preview"]["text"] and result["preview"]["html"] == ""
    assert [c["text"] for c in result["cues"]] == ["前段已核", "<img onerror=alert(1)>"]
    assert result["alerts"] == []


def test_foreign_source_or_malformed_progress_only_alerts_and_cannot_mutate_current_case():
    result = ui(r"""
(async()=>{
 await load(front());const before=snapshot(),foreign=back();foreign.recording_id='b'.repeat(64);
 await openImport(foreign);const first={same:before===snapshot(),hidden:$('projectImportPanel').hidden};
 const bad=back();bad.state.A1[0].st=99;await openImport(bad);merge();$('projectImportReplace').onclick();
 console.log(JSON.stringify({first,same:before===snapshot(),hidden:$('projectImportPanel').hidden,alerts}));
})();
""")
    assert result["first"] == {"same": True, "hidden": True}
    assert result["same"] and result["hidden"] and len(result["alerts"]) == 2
    assert "錄音來源不同" in result["alerts"][0] and "核聽狀態無效" in result["alerts"][1]


def test_replace_remains_explicit_and_declining_confirm_retains_preview_and_case():
    result = ui(r"""
(async()=>{
 await load(front());let prompts=[];global.confirm=message=>{prompts.push(message);return false;};
 await openImport(back());const before=snapshot(),noPromptYet=prompts.length===0;
 $('projectImportReplace').onclick();const declined={same:before===snapshot(),hidden:$('projectImportPanel').hidden};
 global.confirm=message=>{prompts.push(message);return true;};$('projectImportReplace').onclick();
 console.log(JSON.stringify({noPromptYet,declined,prompts,cues:editor.state().A1,hidden:$('projectImportPanel').hidden,dirty:editor.dirty()}));
})();
""")
    assert result["noPromptYet"] and result["declined"] == {"same": True, "hidden": False}
    assert len(result["prompts"]) == 2 and all("確定取代目前全部聽打內容" in prompt for prompt in result["prompts"])
    assert [c["text"] for c in result["cues"]] == ["公司後段"]
    assert result["cues"][0]["start"] == 10 and result["hidden"] and not result["dirty"]


def test_v2_requires_valid_full_date_and_manual_source_check_before_preview_and_merge():
    result = ui(r"""
(async()=>{
 await load(front());const old=doc();old.version=2;delete old.recording_id;delete old.t0_utc;
 old.t0_utc_s=3600;old.state.A1[0].text='舊版中後段';const before=snapshot();await openImport(old);
 const initial={legacyHidden:$('projectLegacy').hidden,disabled:$('projectImportMerge').disabled,same:before===snapshot()};
 $('projectLegacyPrepare').onclick();const unchecked=$('projectImportSummary').textContent;
 $('projectLegacyDate').value='';$('projectLegacyDate').onchange();$('projectLegacyConfirm').checked=true;$('projectLegacyPrepare').onclick();
 const invalid={same:before===snapshot(),disabled:$('projectImportMerge').disabled,message:$('projectImportSummary').textContent};
 $('projectLegacyDate').value='2026-01-02';$('projectLegacyDate').onchange();const resetCheck=$('projectLegacyConfirm').checked;
 merge();const beforeCheck=before===snapshot();$('projectLegacyConfirm').checked=true;$('projectLegacyConfirm').onchange();
 $('projectLegacyPrepare').onclick();const ready={disabled:$('projectImportMerge').disabled,summary:$('projectImportSummary').textContent,time:$('projectLegacyTime').textContent};
 merge();console.log(JSON.stringify({initial,unchecked,invalid,resetCheck,beforeCheck,ready,cues:editor.state().A1,alerts}));
})();
""")
    assert result["initial"] == {"legacyHidden": False, "disabled": True, "same": True}
    assert "勾選" in result["unchecked"]
    assert result["invalid"]["same"] and result["invalid"]["disabled"]
    assert result["invalid"]["message"] and not result["resetCheck"] and result["beforeCheck"]
    assert not result["ready"]["disabled"] and "新增 1 句" in result["ready"]["summary"]
    assert "2026-01-02 09:00:00" in result["ready"]["time"]
    assert [(c["text"], c["start"], c["end"]) for c in result["cues"]] == [
        ("前段已核", 0, 2), ("舊版中後段", 90000, 90002),
    ]
    assert result["alerts"] == []


def test_v2_changing_date_or_unchecking_source_invalidates_prepared_preview():
    result = ui(r"""
(async()=>{
 await load(front());const old=doc();old.version=2;delete old.recording_id;delete old.t0_utc;old.t0_utc_s=0;
 await openImport(old);$('projectLegacyDate').value='2026-01-01';$('projectLegacyDate').onchange();
 $('projectLegacyConfirm').checked=true;$('projectLegacyPrepare').onclick();const prepared=!$('projectImportMerge').disabled;
 $('projectLegacyConfirm').checked=false;$('projectLegacyConfirm').onchange();const before=snapshot();merge();
 const unchecked={same:before===snapshot(),disabled:$('projectImportMerge').disabled};
 $('projectLegacyConfirm').checked=true;$('projectLegacyPrepare').onclick();$('projectLegacyDate').value='2026-01-02';$('projectLegacyDate').onchange();merge();
 console.log(JSON.stringify({prepared,unchecked,same:before===snapshot(),disabled:$('projectImportMerge').disabled,checked:$('projectLegacyConfirm').checked}));
})();
""")
    assert result["prepared"] and result["unchecked"] == {"same": True, "disabled": True}
    assert result["same"] and result["disabled"] and not result["checked"]


def test_fourteen_v2_zero_duration_notes_require_separate_opt_in_and_preserve_originals_as_unreviewed():
    result = ui(r"""
(async()=>{
 await load(front());const old=zeroProgress(14),original=JSON.stringify(old),before=snapshot();await openImport(old);
 const initial={hidden:$('projectLegacyZeroLabel').hidden,checked:!!$('projectLegacyZero').checked};
 $('projectLegacyDate').value='2026-01-01';$('projectLegacyDate').onchange();$('projectLegacyConfirm').checked=true;
 $('projectLegacyPrepare').onclick();merge();const denied={same:before===snapshot(),disabled:$('projectImportMerge').disabled,message:$('projectImportSummary').textContent};
 $('projectLegacyZero').checked=true;$('projectLegacyZero').onchange();const stillDisabled=$('projectImportMerge').disabled;merge();
 const beforePrepare=before===snapshot();$('projectLegacyPrepare').onclick();const ready=!$('projectImportMerge').disabled;merge();
 console.log(JSON.stringify({initial,denied,stillDisabled,beforePrepare,ready,cues:editor.state().A1,sourceUnchanged:original===JSON.stringify(old)}));
})();
""")
    assert result["initial"] == {"hidden": False, "checked": False}
    assert result["denied"]["same"] and result["denied"]["disabled"] and "零長度" in result["denied"]["message"]
    assert result["stillDisabled"] and result["beforePrepare"] and result["ready"] and result["sourceUnchanged"]
    assert len(result["cues"]) == 15
    assert result["cues"][0]["text"] == "前段已核" and result["cues"][0]["st"] == 1
    for i, cue in enumerate(result["cues"][1:]):
        assert cue["text"] == "零長度原文" + str(i) and cue["st"] == 0
        assert cue["start"] == 20 + i and abs(cue["end"] - cue["start"] - 0.1) < 1e-8
        assert cue["timing_review"] == {
            "reason": "legacy_zero_duration", "original_start": 20 + i, "original_end": 20 + i,
            "placeholder_seconds": 0.1, "origin_t0_utc": "2026-01-01T00:00:00.000Z",
        }


def test_zero_duration_opt_in_is_hidden_for_normal_legacy_and_invalidates_preview_when_changed():
    result = ui(r"""
(async()=>{
 await importZero();await openImport(zeroProgress());$('projectLegacyDate').value='2026-01-01';$('projectLegacyDate').onchange();
 $('projectLegacyConfirm').checked=true;$('projectLegacyZero').checked=true;$('projectLegacyPrepare').onclick();
 const prepared=!$('projectImportMerge').disabled,before=snapshot();$('projectLegacyZero').checked=false;$('projectLegacyZero').onchange();merge();
 const unchecked={same:before===snapshot(),disabled:$('projectImportMerge').disabled};
 const normal=zeroProgress();normal.state.A1[0].end=22;await openImport(normal);
 console.log(JSON.stringify({prepared,unchecked,normalHidden:$('projectLegacyZeroLabel').hidden,normalChecked:!!$('projectLegacyZero').checked}));
})();
""")
    assert result["prepared"] and result["unchecked"] == {"same": True, "disabled": True}
    assert result["normalHidden"] and not result["normalChecked"]


def test_timing_review_survives_text_edit_and_blocks_marks_and_enter():
    result = ui(r"""
(async()=>{
 await importZero();const c=editor.state().A1[0],marker=JSON.stringify(c.timing_review);selectId(c.id);
 const row=$('edlist').children.find(r=>+r.dataset.id===c.id),rowHasFlag=row.innerHTML.includes('>起訖待確認</span>');
 $('edlist').events.input({target:{value:'原文人工修正',classList:{contains:()=>true},style:{},scrollHeight:20,
  closest:()=>({dataset:{id:String(c.id)}})}});
 const afterText={text:c.text,markerSame:marker===JSON.stringify(c.timing_review),st:c.st};const blocked=[];
 for(const mark of ['confirm','unclear']){$('edtool').events.click({target:{closest:()=>({dataset:{mark}})}});blocked.push(c.st);}
 listeners.keydown({target:{tagName:'TEXTAREA',classList:{contains:k=>k==='tx'},closest:s=>s==='.er'?{dataset:{id:String(c.id)}}:null},key:'Enter',preventDefault(){}});
 console.log(JSON.stringify({rowHasFlag,afterText,blocked,afterAlt:c.st,message:$('edsave').textContent,origin:c.timing_origin||null}));
})();
""")
    assert result["rowHasFlag"]
    assert result["afterText"] == {"text": "原文人工修正", "markerSame": True, "st": 0}
    assert result["blocked"] == [0, 0] and result["afterAlt"] == 0 and result["origin"] is None
    assert "先調整本句起迄時間" in result["message"]


def test_adjusting_time_clears_pending_flag_preserves_origin_and_settles_the_line():
    result = ui(r"""
(async()=>{
 await importZero();const c=editor.state().A1[0],marker=JSON.parse(JSON.stringify(c.timing_review));selectId(c.id);
 $('te').value='00:22.00';$('te').events.change({target:$('te')});
 const adjusted={start:c.start,end:c.end,st:c.st,hasPending:Object.hasOwn(c,'timing_review'),origin:c.timing_origin};
 $('edtool').events.click({target:{closest:()=>({dataset:{mark:'confirm'}})}});
 console.log(JSON.stringify({marker,adjusted,reviewed:c.st,cached:JSON.parse(storage.get('bound-key')).state.A1[0]}));
})();
""")
    assert result["adjusted"] == {
        "start": 20, "end": 22, "st": 1, "hasPending": False,
        "origin": {**result["marker"], "resolution": "time_adjusted_in_editor"},
    }
    assert result["reviewed"] == 1 and result["cached"]["st"] == 1
    assert "timing_review" not in result["cached"] and result["cached"]["timing_origin"] == result["adjusted"]["origin"]


def test_pending_timing_is_explicit_in_srt_csv_and_case_export_not_a_fake_review():
    result = ui(r"""
(async()=>{
 await importZero();let entries;VDRProject.zipEntries=async list=>{entries=list;return new Blob(['synthetic']);};
 await $('exBundle').onclick();const saved=JSON.parse(entries[0].data);
 console.log(JSON.stringify({srt:entries[2].data,csv:entries[1].data,cue:saved.state.A1[0],dirty:editor.dirty()}));
})();
""")
    assert "零長度原文0〔起訖待確認〕" in result["srt"] and "00:00:20,000 --> 00:00:20,100" in result["srt"]
    assert "起訖待確認（舊檔零長度，0.1秒暫置）" in result["csv"]
    assert result["cue"]["text"] == "零長度原文0" and result["cue"]["st"] == 0 and result["cue"]["timing_review"]
    assert result["dirty"]


def test_v4_merge_history_preserves_source_t0_and_fractional_time_shift_not_display_correction():
    result = ui(r"""
(async()=>{
 await load(front());const incoming=back();incoming.t0_utc='2026-01-01T00:00:10.250Z';
 incoming.state.A1[0].start=1;incoming.state.A1[0].end=3;
 incoming.extra={...extra,time_offset_s:600,time_offset_basis:'副檔顯示校時'};
 const before=snapshot();await openImport(incoming);const previewUnchanged=before===snapshot();merge();
 const cached=JSON.parse(storage.get('bound-key')),history=cached.import_history;
 await openImport(incoming);merge();const repeated=JSON.parse(storage.get('bound-key'));
 console.log(JSON.stringify({previewUnchanged,t0:cached.t0_utc,history,cues:cached.state.A1,
  offset:cached.extra.time_offset_s,repeatedHistory:repeated.import_history,alerts}));
})();
""")
    assert result["previewUnchanged"] and result["alerts"] == []
    # The correction is that of the file, as none was set here; the lines are placed by the source clock.
    assert result["t0"] == "2026-01-01T00:00:00.000Z" and result["offset"] == 600
    assert [(c["start"], c["end"]) for c in result["cues"]] == [(0, 2), (11.25, 13.25)]
    assert result["history"] == [{
        "t0_utc": "2026-01-01T00:00:10.250Z", "timeShiftSeconds": 10.25,
        "added": 1, "duplicates": 0, "conflicts": 0,
    }]
    assert result["repeatedHistory"] == result["history"]


def test_v2_merge_history_keeps_confirmed_source_day_and_nonzero_utc_day_seconds():
    result = ui(r"""
(async()=>{
 await load(front());const incoming=doc();incoming.version=2;delete incoming.recording_id;delete incoming.t0_utc;
 incoming.t0_utc_s=3600.125;incoming.state.A1[0]={...cue,start:5,end:7,text:'次日公司段'};
 await openImport(incoming);$('projectLegacyDate').value='2026-01-02';$('projectLegacyDate').onchange();
 $('projectLegacyConfirm').checked=true;$('projectLegacyPrepare').onclick();merge();
 const cached=JSON.parse(storage.get('bound-key'));
 console.log(JSON.stringify({t0:cached.t0_utc,cues:cached.state.A1,history:cached.import_history,alerts}));
})();
""")
    assert result["alerts"] == [] and result["t0"] == "2026-01-01T00:00:00.000Z"
    assert [(c["start"], c["end"]) for c in result["cues"]] == [(0, 2), (90005.125, 90007.125)]
    assert len(result["history"]) == 1
    entry = result["history"][0]
    assert entry["t0_utc"] == "2026-01-02T01:00:00.125Z" and entry["timeShiftSeconds"] == 90000.125
    assert (entry["added"], entry["duplicates"], entry["conflicts"]) == (1, 0, 0)
    assert entry["migration"]["from_version"] == 2
    assert entry["migration"]["confirmed_utc_date"] == "2026-01-02"
    assert entry["migration"]["original_t0_utc_s"] == 3600.125


@pytest.mark.parametrize("action", ["dup", "auto"])
def test_pending_timing_cannot_be_recreated_without_flag_then_confirmed(action):
    result = ui(r"""
(async()=>{
 await importZero();const c=editor.state().A1[0];c.text='第一句。第二句。';editor.changed();selectId(c.id);
 const before=snapshot();$('edtool').events.click({target:{closest:()=>({dataset:{a:ACTION}})}});
 const blocked={same:before===snapshot(),message:$('edsave').textContent};
 $('edtool').events.click({target:{closest:()=>({dataset:{mark:'confirm'}})}});
 listeners.keydown({target:{tagName:'TEXTAREA',classList:{contains:k=>k==='tx'},closest:s=>s==='.er'?{dataset:{id:String(c.id)}}:null},key:'Enter',preventDefault(){}});
 console.log(JSON.stringify({blocked,cues:editor.state().A1,cached:JSON.parse(storage.get('bound-key')).state.A1,
  message:$('edsave').textContent}));
})();
""".replace("ACTION", json.dumps(action)), setup="document.body.classList.contains=k=>k==='editing';")
    assert result["blocked"]["same"] and "先調整起訖待確認的句子" in result["blocked"]["message"]
    assert len(result["cues"]) == 1 and result["cached"] == result["cues"]
    assert result["cues"][0]["text"] == "第一句。第二句。" and result["cues"][0]["st"] == 0
    assert result["cues"][0]["timing_review"]["reason"] == "legacy_zero_duration"
    assert "先調整本句起迄時間" in result["message"]


@pytest.mark.parametrize("action,selected", [("merge", 1), ("mergeP", 100)])
def test_merging_normal_neighbor_cannot_absorb_pending_timing_and_drop_its_flag(action, selected):
    result = ui(r"""
(async()=>{
 await load(front());await importZero();
 editor.state().A1.push({...cue,id:100,start:30,end:32,text:'右側正常句',st:1});editor.changed();selectId(SELECTED);
 const before=snapshot();$('edtool').events.click({target:{closest:()=>({dataset:{a:ACTION}})}});
 const blocked={same:before===snapshot(),message:$('edsave').textContent};
 const pending=editor.state().A1.find(c=>c.timing_review);selectId(pending.id);
 $('edtool').events.click({target:{closest:()=>({dataset:{mark:'confirm'}})}});
 console.log(JSON.stringify({blocked,cues:editor.state().A1,cached:JSON.parse(storage.get('bound-key')).state.A1,
  message:$('edsave').textContent}));
})();
""".replace("ACTION", json.dumps(action)).replace("SELECTED", str(selected)),
                setup="document.body.classList.contains=k=>k==='editing';")
    assert result["blocked"]["same"] and "先調整起訖待確認的句子" in result["blocked"]["message"]
    assert result["cached"] == result["cues"] and len(result["cues"]) == 3
    assert [(c["text"], c["st"]) for c in result["cues"]] == [
        ("前段已核", 1), ("零長度原文0", 0), ("右側正常句", 1),
    ]
    assert result["cues"][1]["timing_review"]["original_start"] == 20
    assert "先調整本句起迄時間" in result["message"]


def test_editor_reports_each_saved_change_to_the_page():
    result = ui(r"""
(async()=>{
 await load(front());const before=changes;
 $('edadd').onclick();
 console.log(JSON.stringify({before,after:changes}));
})();
""", "let changes=0;ctx.onChange=()=>changes++;")
    assert result["after"] > result["before"]


def test_other_panels_follow_open_merge_restore_and_notes():
    result = ui(r"""
(async()=>{
 const updates=[];
 ctx.onChange=()=>updates.push([editor.state().A1.map(c=>c.text),extra.events]);
 await load(front());
 await openImport(back());merge();
 $('edsave').adjacent.onclick();
 extra.events='核對雷達';editor.changed();
 console.log(JSON.stringify({updates,dirty:editor.dirty(),alerts}));
})();
""")
    assert result == {"updates": [
        [["前段已核"], ""],
        [["前段已核", "公司後段"], ""],
        [["前段已核"], ""],
        [["前段已核"], "核對雷達"],
    ], "dirty": True, "alerts": []}


def test_blank_session_opens_the_whole_case_and_merge_says_what_it_keeps():
    result = ui(r"""
(async()=>{
 const prompts=[];global.confirm=m=>{prompts.push(m);return true;};
 const saved=doc();saved.extra={...extra,events:'SYNTHETIC saved event',time_offset_s:30,time_offset_basis:'SYNTHETIC clock'};
 // A readback whose order is not in the file is repaired on the way in: that is said before the file is opened.
 const broken=JSON.parse(JSON.stringify(saved));broken.state.A1[0].repOf=88;await openImport(broken);
 const repaired={hidden:$('projectImportPanel').hidden,cues:editor.state().A1.length,said:$('projectImportSummary').textContent.includes('覆誦'),
  first:$('projectImportReplace').parentNode===$('projectImportCancel').parentNode,primary:$('projectImportReplace').className,
  label:$('projectImportReplace').textContent,mergeIn:$('projectImportMerge').parentNode.tagName,scope:$('projectImportScope').textContent};
 $('projectImportCancel').onclick();
 // Any other file is opened at once: nothing is on screen to weigh it against.
 await openImport(saved);
 const opened={hidden:$('projectImportPanel').hidden,said:$('edsave').textContent,back:!$('edsave').adjacent.hidden,dirty:editor.dirty(),
  events:extra.events,offset:extra.time_offset_s,basis:extra.time_offset_basis,cues:editor.state().A1.length};
 await openImport(back());
 const busy={title:$('projectImportPanel').children[0].textContent,primary:$('projectImportMerge').className,label:$('projectImportReplace').textContent,
  replaceIn:$('projectImportReplace').parentNode.tagName,prompts:prompts.length};
 $('projectImportReplace').onclick();
 console.log(JSON.stringify({repaired,opened,busy,prompts:prompts.length}));
})();
""")
    assert result["repaired"] == {
        "hidden": False, "cues": 0, "said": True,
        "first": True, "primary": "pbtn", "label": "開啟案件（含事件筆記與校時）", "mergeIn": "DETAILS",
        "scope": "「合併」加入檔案多出來的，更新那邊改過的；兩邊把同一句改成不同字句時，兩份都保留。",
    }
    # Nothing to protect in a blank session: no preview and no confirmation; notes and the time offset come back.
    assert result["opened"] == {"hidden": True, "said": "已載入案件進度", "back": True, "dirty": False,
                                "events": "SYNTHETIC saved event", "offset": 30, "basis": "SYNTHETIC clock", "cues": 1}
    assert result["busy"] == {"title": "開啟案件", "primary": "pbtn", "label": "取代目前內容", "replaceIn": "DETAILS", "prompts": 0}
    assert result["prompts"] == 1


def test_setting_start_at_the_end_keeps_an_entry_that_still_saves():
    result = ui(r"""
(async()=>{
 await load(front());const c=editor.state().A1[0];selectId(c.id);au.currentTime=c.end;
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'setS'}})}});
 console.log(JSON.stringify({start:c.start,end:c.end,cached:JSON.parse(storage.get('bound-key')).state.A1[0]}));
})();
""", setup="document.body.classList.contains=k=>k==='editing';")
    # The whole line has moved there, two seconds long as before.
    assert (result["start"], result["end"]) == (2, 4)
    assert (result["cached"]["start"], result["cached"]["end"]) == (2, 4)


def test_speaker_suggestions_are_checked_before_they_replace_the_current_ones():
    result = ui(r"""
(async()=>{
 await load(front());const first=alerts.length;
 const file=d=>({target:{files:[{size:100,text:async()=>typeof d==='string'?d:JSON.stringify(d)}],value:'x'}});
 await $('imSug').onchange(file({method:'synthetic',suggestions:{A1:{1:{spk:'引水人',score:0.9,margin:0.4,confident:true}}}}));
 const good=storage.get('bound-key_sugg'),imported=$('edsave').textContent;
 for(const bad of [{method:'synthetic',suggestions:{A1:{1:{score:1}}}},{suggestions:{A1:{1:{spk:' ',score:1}}}},
  {suggestions:{A1:{x:{spk:'B',score:1}}}},{suggestions:{A1:{1:{spk:'B',score:'high'}}}},{suggestions:[]},'{not json',{other:1}])
  await $('imSug').onchange(file(bad));
 console.log(JSON.stringify({imported,kept:storage.get('bound-key_sugg')===good,messages:alerts.slice(first),
  count:Editor.checkSuggestions({suggestions:{A1:{1:{spk:'B',score:1,margin:null},2:{spk:'C',score:0}},C1:{}}})}));
})();
""")
    assert "已匯入講者建議 1 句" in result["imported"] and result["kept"]
    messages = result["messages"]
    assert len(messages) == 7 and messages[-1] == "不是講者建議檔"
    assert [m.split("（")[-1] for m in messages[:5]] == [
        "suggestions.A1.1.spk）", "suggestions.A1.1.spk）", "suggestions.A1.x）", "suggestions.A1.1.score）", "suggestions）"]
    assert messages[5].startswith("講者建議檔格式不符，未匯入（")
    assert result["count"] == 2


def test_clearing_this_case_copy_removes_it_and_stops_caching():
    result = ui(r"""
(async()=>{
 await load(front());storage.set('bound-key_sugg','{}');
 const before={cached:storage.has('bound-key'),caching:editor.caching()};
 editor.state().A1[0].text='SYNTHETIC unsaved';editor.changed();
 $('edclearcache').onclick();
 editor.state().A1[0].text='SYNTHETIC later edit';editor.changed();
 const unload={preventDefault(){this.prevented=true;}};listeners.beforeunload(unload);
 editor.leave();const leaving={preventDefault(){this.prevented=true;}};listeners.beforeunload(leaving);
 console.log(JSON.stringify({before,cached:storage.has('bound-key'),sugg:storage.has('bound-key_sugg'),caching:editor.caching(),
  status:$('edsave').textContent,title:$('edsave').title,warned:!!unload.prevented,leftQuietly:!leaving.prevented}));
})();
""")
    assert result["before"] == {"cached": True, "caching": True}
    # Later edits are not written back, and leaving with unsaved work still warns until the page is told it is leaving.
    assert not result["cached"] and not result["sugg"] and not result["caching"]
    assert result["warned"] and result["leftQuietly"]
    assert "本次不暫存到瀏覽器" in result["title"]


def test_removed_readback_sources_round_trip_and_structural_undo_restores_all_channels():
    result = ui(r"""
(async()=>{
 const d=front();
 d.state.C1=[{...cue,id:2,repOf:1},{...cue,id:3,repOf:2}]; d.uid=4;
 await load(d);selectId(1);
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'del'}})}});
 const stored=JSON.parse(storage.get('bound-key'));
 const copy=VDRProject.validateImport(stored,ctx.recordingId);
 const valid=VDRProject.checkRepetitions(copy.state);
 $('edundo').onclick();
 const undone=JSON.parse(JSON.stringify(editor.state()));
 await load(stored);
 console.log(JSON.stringify({copy:copy.state,valid,undone,reopened:editor.state(),alerts}));
})();
""")
    assert not result["alerts"] and result["valid"] == 0
    assert result["copy"] == result["reopened"]
    assert result["copy"]["A1"] == []
    child, grandchild = result["copy"]["C1"]
    assert child["st"] == 1 and "repOf" not in child
    assert child["repetition_review"] == {"previous_id": 1, "reason": "deleted"}
    assert grandchild["repOf"] == 2
    assert result["undone"]["A1"][0]["id"] == 1
    assert result["undone"]["C1"][0]["repOf"] == 1
    assert result["undone"]["C1"][0]["st"] == 1


def test_older_broken_readbacks_recover_text_with_warning_and_save_to_new_file():
    result = ui(r"""
(async()=>{
 const d=front();d.state.A1[0].repOf=88;
 let picks=0,writes=0,stored;
 window.showOpenFilePicker=async()=>[{getFile:async()=>({name:'old.json',text:async()=>JSON.stringify(d)}),
  createWritable:async()=>({write:async()=>writes++,close:async()=>{}})}];
 global.showSaveFilePicker=async()=>{picks++;return {name:'repaired.json',createWritable:async()=>
  ({write:async b=>{stored=JSON.parse(await b.text());},close:async()=>{}})};};
 await $('loadP').onclick(); const preview=$('projectImportSummary').textContent;
 $('projectImportReplace').onclick(); const dirty=editor.dirty();
 await $('saveP').onclick(); await load(stored);
 console.log(JSON.stringify({preview,dirty,picks,writes,cue:editor.state().A1[0],alerts}));
})();
""")
    assert not result["alerts"] and result["dirty"] and "覆誦" in result["preview"]
    assert result["picks"] == 1 and result["writes"] == 0
    assert result["cue"]["text"] == "前段已核" and result["cue"]["st"] == 1
    assert result["cue"]["repetition_review"] == {"previous_id": 88, "reason": "missing"}


@pytest.mark.parametrize("action,selected", [("merge", 1), ("mergeP", 2)])
def test_merge_keeps_source_parts_and_relinks_descendants_in_both_directions(action, selected):
    result = ui(r"""
(async()=>{
 const d=front();d.state.A1=[1,2,3].map(id=>({...cue,id,start:2*id,end:2*id+2,
  ...(id>1?{repOf:id-1}:{}),srt_source:{file:'s'+id},srt_range:[id,id+1]}));
 d.uid=4;await load(d);selectId(SELECTED);
 $('edtool').events.click({target:{closest:()=>({dataset:{a:ACTION}})}});
 const stored=VDRProject.validateImport(JSON.parse(storage.get('bound-key')),ctx.recordingId);
 console.log(JSON.stringify({stored:stored.state.A1,valid:VDRProject.checkRepetitions(stored.state),alerts}));
})();
""".replace("SELECTED", str(selected)).replace("ACTION", json.dumps(action)))
    assert not result["alerts"] and result["valid"] == 0
    merged, child = result["stored"]
    assert child["repOf"] == merged["id"] == 1 and child["st"] == 1
    assert [part["srt_source"]["file"] for part in merged["srt_parts"]] == ["s1", "s2"]
    assert [part["srt_range"] for part in merged["srt_parts"]] == [[1, 2], [2, 3]]


def test_punctuation_split_keeps_srt_provenance_after_serialize_and_open():
    result = ui(r"""
(async()=>{
 const d=front();Object.assign(d.state.A1[0],{text:'Alpha! Bravo!',orig:'Alpha! Bravo!',origNo:3,
  srt_source:{srt_sha256:'b'.repeat(64),method:'manual_local_time'},srt_range:[0,2]});
 await load(d);selectId(1);
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'auto'}})}});
 const stored=JSON.parse(storage.get('bound-key'));await load(stored);
 console.log(JSON.stringify({cues:editor.state().A1,alerts}));
})();
""")
    assert not result["alerts"] and [c["text"] for c in result["cues"]] == ["Alpha!", "Bravo!"]
    for cue in result["cues"]:
        assert cue["srt_source"] == {"srt_sha256": "b" * 64, "method": "manual_local_time"}
        assert cue["srt_range"] == [0, 2] and cue["origNo"] == 3


def test_undo_timing_fix_restores_pending_flag_and_blocks_review():
    result = ui(r"""
(async()=>{
 await importZero();const original=JSON.parse(JSON.stringify(editor.state().A1[0]));
 selectId(original.id);au.currentTime=22;
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'setE'}})}});
 const resolved=JSON.parse(JSON.stringify(editor.state().A1[0]));
 $('edundo').onclick();
 $('edtool').events.click({target:{closest:()=>({dataset:{mark:'confirm'}})}});
 console.log(JSON.stringify({original,resolved,restored:editor.state().A1[0],
  cached:JSON.parse(storage.get('bound-key')).state.A1[0],alerts}));
})();
""")
    assert not result["alerts"] and result["resolved"]["end"] == 22
    assert "timing_origin" in result["resolved"] and "timing_review" not in result["resolved"]
    assert result["original"] == result["restored"] == result["cached"]
    assert result["restored"]["st"] == 0 and "timing_review" in result["restored"]


def test_typing_is_debounced_and_undo_keeps_each_independent_edit():
    result = ui(r"""
(async()=>{
 await load(front());au.currentTime=3;$('edadd').onclick();selectId(1);
 const row={dataset:{id:'1'}}, t={style:{},classList:{contains:()=>true},closest:()=>row};
 let writes=0;
 // Where playback stopped is kept beside the lines and is not one of their writes.
 localStorage.setItem=(k,v)=>{if(k!=='bound-key_at')writes++;storage.set(k,v);};
 for(const value of ['中','中文','中文輸入']){t.value=value;$('edlist').events.input({target:t});}
 const before={writes,dirty:editor.dirty(),text:editor.state().A1[0].text,st:editor.state().A1[0].st};
 listeners.pagehide();
 const after={writes,cached:JSON.parse(storage.get('bound-key')).state.A1};
 $('edundo').onclick();const undo1=JSON.parse(JSON.stringify(editor.state().A1));
 $('edundo').onclick();const undo2=editor.state().A1;
 console.log(JSON.stringify({before,after,undo1,undo2,alerts}));
})();
""")
    assert not result["alerts"]
    assert result["before"] == {"writes": 0, "dirty": True, "text": "中文輸入", "st": 1}
    assert result["after"]["writes"] == 1 and result["after"]["cached"][0]["text"] == "中文輸入"
    assert len(result["undo1"]) == 2 and len(result["undo2"]) == 1
    assert result["undo1"][0] == result["undo2"][0]
    assert result["undo1"][0]["text"] == "前段已核" and result["undo1"][0]["st"] == 1


def test_case_clear_checks_all_dates_and_waits_for_index_verification():
    result = ui(r"""
(async()=>{
 await load(front());
 const prefix='vdrreview4:'+ctx.recordingId+':';
 const keep='vdrreview4:'+'f'.repeat(64)+':2026-02-01';
 // Work on the same files under the folder's earlier name goes too.
 ctx.keptAs='c'.repeat(64);
 for(const k of [prefix+'2026-01-01',prefix+'2026-01-02_sugg','vdrreview4:'+ctx.keptAs+':2026-01-03',keep])storage.set(k,'copy');
 Object.defineProperty(localStorage,'length',{get:()=>storage.size});
 localStorage.key=i=>[...storage.keys()][i];
 let reject;
 ctx.forgetLocal=()=>new Promise((_,no)=>{reject=no;});
 const clearing=$('edclearcache').onclick();
 const status=$('edsave').textContent;
 reject(Error('storage error'));await clearing;
 console.log(JSON.stringify({remaining:[...storage.keys()],keep,status,final:$('edsave').textContent}));
})();
""")
    assert result["remaining"] == [result["keep"]]
    assert "無法確認" not in result["status"] and "無法確認" in result["final"]
    assert "資料夾與索引" in result["final"]


def test_composition_defers_persistence_but_keeps_edit_and_updates_on_commit():
    result = ui(r"""
(async()=>{
 await load(front());au.currentTime=3;const timers=[];
 global.setTimeout=(callback,delay)=>{if(delay===250)timers.push(callback);return timers.length;};
 const composer=$('edcompose'), before=storage.get('bound-key');
 composer.events.compositionstart();
 composer.value='組字中';composer.events.input({target:composer,isComposing:true});
 const during={timers:timers.length,same:before===storage.get('bound-key'),dirty:editor.dirty()};
 composer.value='組字完成';composer.events.compositionend();timers.pop()();
 const words=JSON.parse(storage.get('bound-key')).state.A1[1].text;
 composer.events.blur();selectId(1);
 const list=$('edlist'), t={style:{},classList:{contains:()=>true},closest:()=>({dataset:{id:'1'}})};
 list.events.compositionstart();t.value='甲';list.events.input({target:t,isComposing:true});
 const count=timers.length;
 list.events.compositionend();timers.pop()();
 console.log(JSON.stringify({during,words,count,edit:JSON.parse(storage.get('bound-key')).state.A1[0].text}));
})();
""")
    assert result == {"during": {"timers": 0, "same": True, "dirty": True},
                      "words": "組字完成", "count": 0, "edit": "甲"}


def test_the_case_on_screen_opened_again_only_becomes_the_file_to_save_to():
    result = ui(r"""
(async()=>{
 let picks=0;const written=[];
 global.showSaveFilePicker=async()=>{picks++;return null;};
 const opening=async(name,data)=>{window.showOpenFilePicker=async()=>[{name,getFile:async()=>({name,text:async()=>JSON.stringify(data)}),
  createWritable:async()=>({write:async()=>written.push(name),close:async()=>{}})}];await $('loadP').onclick();
  const asked=!$('projectImportPanel').hidden;$('projectImportCancel').onclick();return [asked,editor.dirty()];};
 // The page as it is after a reload: the lines are there, no file is known. Lines 1 and 2; the second came from a colleague.
 await load(front());await openImport(back());merge();
 const own=()=>{const d=front();d.state.A1=editor.state().A1.map(c=>({...c}));d.uid=3;return d;};
 const full=own(),first=own();first.state.A1.pop();
 const colleague=await opening('colleague',back());
 const changed=own();changed.state.A1[0].text='另一種聽法';const text=await opening('text',changed);
 const fewer=await opening('fewer',first),same=await opening('same',full);
 editor.state().A1[0].text='改過';editor.changed();await $('saveP').onclick();const saved=editor.dirty();
 // Now there is a file to save to, so another one is asked about as before.
 const later=await opening('later',full);
 console.log(JSON.stringify({colleague,text,fewer,same,saved,later,picks,written,count:editor.state().A1.length}));
})();
""")
    # Another text, a colleague's part that was merged in, or one line less: the choice stays with the person.
    assert [result[k][0] for k in ("colleague", "text", "fewer", "later")] == [True] * 4
    # The same lines, notes and all: nothing to ask, and saving goes to that file.
    assert result["same"][0] is False and not result["saved"]
    assert result["picks"] == 0 and result["written"] == ["same"] and result["count"] == 2


# A file as the browser hands it out: what is written can be read again, and somebody else can write into it.
DISK = r'''
function onDisk(data,name='case.json'){const d={text:typeof data==='string'?data:JSON.stringify(data),writes:0};
 d.lines=()=>JSON.parse(d.text).state.A1.map(c=>c.text);
 d.handle={name,getFile:async()=>{if(d.error)throw Object.assign(new Error(d.error),{name:d.error});const text=d.text;return {name,text:async()=>text};},
  createWritable:async()=>{let next;return {write:async b=>{next=await b.text();},close:async()=>{d.text=next;d.writes++;},abort:async()=>{d.aborted=(d.aborted||0)+1;}};}};
 return d;}
async function openDisk(d){window.showOpenFilePicker=async()=>[d.handle];await $('loadP').onclick();}
const typed=text=>{const line={...cue,id:Math.max(0,...editor.state().A1.map(c=>c.id))+1,start:40,end:41,st:0,text};editor.state().A1.push(line);editor.changed();};
const texts=()=>editor.state().A1.map(c=>c.text),said=()=>$('edsave').textContent,asked=()=>!$('projectImportPanel').hidden;
'''


def on_disk(code, setup=""):
    return ui(DISK + code, setup)


def test_a_case_file_saved_by_somebody_else_is_shown_before_it_is_written_over():
    result = on_disk(r"""
(async()=>{
 const d=onDisk(front()),out={};await openDisk(d);$('projectImportReplace').onclick();
 // Twice in a row, with nobody else in between: written as ever.
 typed('甲');await $('saveP').onclick();typed('乙');await $('saveP').onclick();out.plain=[d.writes,asked(),editor.dirty()];
 const others=text=>{const f=JSON.parse(d.text);f.state.A1.push({...cue,id:f.uid++,start:50,end:51,st:0,text});d.text=JSON.stringify(f);};
 others('同事的一句');typed('丙');await $('saveP').onclick();
 out.found={writes:d.writes,aborted:d.aborted,asked:asked(),main:$('projectImportMerge').textContent,first:$('projectImportMerge').className,
  summary:$('projectImportSummary').textContent,said:said(),dirty:editor.dirty(),lines:d.lines()};
 $('projectImportMerge').onclick();for(let i=0;i<100000&&editor.dirty();i++)await new Promise(r=>setImmediate(r));
 out.merged={writes:d.writes,asked:asked(),lines:d.lines(),screen:texts(),dirty:editor.dirty()};
 // Left alone: said so, and saving once more is then meant.
 others('同事的第二句');typed('丁');await $('saveP').onclick();$('projectImportCancel').onclick();out.left={writes:d.writes,said:said(),dirty:editor.dirty()};
 await $('saveP').onclick();out.again={writes:d.writes,lines:d.lines()};
 // Emptied by a sync program, or moved away: written anew. Not to be read for the moment: nothing is written.
 d.text='';typed('戊');await $('saveP').onclick();d.error='NotFoundError';typed('己');await $('saveP').onclick();out.anew=[d.writes,d.lines().slice(-2)];
 d.error='NotReadableError';typed('辛');await $('saveP').onclick();out.unread=[d.writes,editor.dirty(),said()];d.error='';
 // Half of it is there yet: the next save looks again.
 const whole=d.text;d.text=whole.slice(0,200);await $('saveP').onclick();out.half=[d.writes,said()];d.text=whole;await $('saveP').onclick();out.whole=[d.writes,d.lines().slice(-1)];
 // No longer this case: it is not touched, and the next save asks for a file.
 d.text='{"note":"SYNTHETIC other file"}';typed('庚');await $('saveP').onclick();out.other={text:d.text,said:said(),dirty:editor.dirty()};
 let picked=0;const e=onDisk('');global.showSaveFilePicker=async()=>{picked++;return e.handle;};await $('saveP').onclick();out.next=[picked,e.lines().length,d.text.length];
 console.log(JSON.stringify(out));
})();
""")
    assert result["plain"] == [2, False, False]
    found = result["found"]
    assert found["writes"] == 2 and found["aborted"] == 1 and found["asked"] and found["dirty"]
    assert found["main"] == "合併並儲存" and found["first"] == "pbtn" and found["lines"][-1] == "同事的一句"
    assert found["summary"].startswith("新增 1 句") and "只在畫面上 1 句" in found["summary"] and "在別處更新" in found["said"]
    merged = result["merged"]
    assert merged["writes"] == 3 and not merged["asked"] and not merged["dirty"]
    assert sorted(merged["lines"]) == sorted(["前段已核", "甲", "乙", "丙", "同事的一句"]) == sorted(merged["screen"])
    assert result["left"]["writes"] == 3 and result["left"]["dirty"] and "會蓋掉" in result["left"]["said"]
    assert result["again"]["writes"] == 4 and "同事的第二句" not in result["again"]["lines"]
    assert result["anew"] == [6, ["戊", "己"]]
    assert result["unread"][:2] == [6, True] and "儲存失敗" in result["unread"][2]
    assert result["half"][0] == 6 and "讀不完整" in result["half"][1] and result["whole"] == [7, ["辛"]]
    assert result["other"]["text"] == '{"note":"SYNTHETIC other file"}' and result["other"]["dirty"] and "已不是這個案件" in result["other"]["said"]
    assert result["next"][0] == 1 and result["next"][1] > 5


def test_after_a_crash_the_file_last_saved_does_not_bring_old_lines_back():
    first = on_disk(r"""
(async()=>{
 const f=front();f.state.A1=[{...cue,id:1,text:'左舵十'},{...cue,id:2,start:10,end:12,text:'右滿舵'},{...cue,id:3,start:20,end:22,text:'雜音'}];f.uid=4;
 const d=onDisk(f);await openDisk(d);$('projectImportReplace').onclick();typed('存檔前');await $('saveP').onclick();
 const lines=editor.state().A1;lines[0].text='左舵二十';lines.splice(2,1);editor.changed();typed('新打的');
 console.log(JSON.stringify({file:d.text,storage:[...storage],first:storage.get('bound-key').slice(0,16)}));
})();
""")
    assert first["first"] == '{"opened_file":"'
    setup = "for(const [k,v] of " + json.dumps(first["storage"]) + ")storage.set(k,v);"
    # The browser copy is taken up again, and the case file opened as the page advises.
    again = "const FILE=" + json.dumps(first["file"]) + r""";
(async()=>{
 const was=texts(),d=onDisk(FILE);await openDisk(d);
 const kept={now:texts(),asked:asked(),dirty:editor.dirty(),said:said()};await $('saveP').onclick();
 console.log(JSON.stringify({was,kept,lines:d.lines(),dirty:editor.dirty(),replaced:JSON.parse(d.text).replaced}));
})();
"""
    result = on_disk(again, setup)
    # The same when only the copy of the lines was left: what was changed since the last save is seen from the file itself.
    short = on_disk(again, "for(const [k,v] of " + json.dumps([x for x in first["storage"] if not x[0].endswith("_left")]) + ")storage.set(k,v);")
    assert short == result and len(result["replaced"]) == 2
    assert result["was"] == ["左舵二十", "右滿舵", "存檔前", "新打的"]
    assert result["kept"] == {"now": result["was"], "asked": False, "dirty": True, "said": "已開啟主檔，內容都在畫面上"}
    assert result["lines"] == result["was"] and not result["dirty"]
    # A colleague's file with one line taken out is not that file: nothing is taken over unseen.
    fewer = json.loads(first["file"])
    fewer["state"]["A1"] = fewer["state"]["A1"][:2]
    result = on_disk("const FILE=" + json.dumps(json.dumps(fewer)) + r""";
(async()=>{
 const d=onDisk(FILE);await openDisk(d);
 console.log(JSON.stringify({asked:asked(),keep:$('projectImportKeep').hidden,summary:$('projectImportSummary').textContent}));
})();
""", setup)
    assert result["asked"] and result["keep"] and "只在畫面上" in result["summary"]


OTHERS = r"""
// A colleague takes up the case file, changes it and saves it.
const colleague=(d,change)=>{const was=JSON.parse(d.text),now=JSON.parse(d.text);delete now.replaced;change(now.state.A1,now);
 const list=VDRProject.replacedSince(was.replaced||[],VDRProject.contents(was),VDRProject.contents(now));if(list.length)now.replaced=list;d.text=JSON.stringify(now);};
const three=()=>{const f=front();f.state.A1=[{...cue,id:1,text:'左舵十'},{...cue,id:2,start:10,end:12,text:'右滿舵'},{...cue,id:3,start:20,end:22,text:'雜音'}];f.uid=4;return f;};
// Reading, checking and writing take their time, and longer on a busy machine.
const settled=async()=>{for(let i=0;i<300||i<100000&&editor.dirty();i++)await new Promise(r=>setImmediate(r));};
"""


def test_taking_turns_with_one_file_brings_nothing_old_back():
    result = on_disk(OTHERS + r"""
(async()=>{
 const d=onDisk(three()),out={};await openDisk(d);$('projectImportReplace').onclick();typed('我的一句');await $('saveP').onclick();
 colleague(d,(l,f)=>{l[0].text='左舵二十';l.splice(2,1);l.push({...cue,id:f.uid++,start:50,end:51,text:'同事的一句'});f.extra.events='00:01 同事的筆記';});
 // Nothing here since the last save: the file is simply what counts.
 await openDisk(d);out.opened={asked:asked(),lines:texts(),events:extra.events,dirty:editor.dirty(),said:said()};
 colleague(d,(l,f)=>{l.push({...cue,id:f.uid++,start:60,end:61,text:'再一句'});});
 await $('saveP').onclick();out.saved={asked:asked(),lines:texts(),said:said(),writes:d.writes};
 // Work here and there: asked, and what was changed there follows.
 typed('我的第二句');colleague(d,l=>{l[1].text='右滿舵！';});await $('saveP').onclick();
 out.both={asked:asked(),summary:$('projectImportSummary').textContent,details:$('projectImportConflictList').children.map(x=>x.textContent)};
 $('projectImportMerge').onclick();await settled();out.after={lines:d.lines().sort(),screen:texts().sort(),dirty:editor.dirty()};
 console.log(JSON.stringify(out));
})();
""")
    lines = ["左舵二十", "右滿舵", "我的一句", "同事的一句"]
    assert result["opened"]["lines"] == lines and not result["opened"]["asked"] and not result["opened"]["dirty"]
    assert result["opened"]["events"] == "00:01 同事的筆記"
    assert result["saved"] == {"asked": False, "lines": lines + ["再一句"], "said": "案件檔已在別處更新，已載入新的內容", "writes": 1}
    assert result["both"]["asked"] and "更新 1 句" in result["both"]["summary"] and "只在畫面上 1 句" in result["both"]["summary"]
    assert any("右滿舵" in x and "右滿舵！" in x for x in result["both"]["details"])
    assert result["after"]["lines"] == sorted(["左舵二十", "右滿舵！", "我的一句", "同事的一句", "再一句", "我的第二句"]) == result["after"]["screen"]
    assert not result["after"]["dirty"]


def test_a_setting_changed_on_both_sides_is_shown_with_both_values_and_the_one_on_screen_stays():
    result = on_disk(OTHERS + r"""
(async()=>{
 const out={},clock=s=>(l,f)=>{f.extra.time_offset_s=s;f.extra.time_offset_basis='對過 AIS';};
 const d=onDisk(three());await openDisk(d);$('projectImportReplace').onclick();
 // Only there: taken over, and it is said.
 colleague(d,clock(12));await $('saveP').onclick();out.there=[asked(),extra.time_offset_s,said()];
 // Both: the panel shows the two values. A line dragged on both sides is told in the same way.
 extra.time_offset_s=5;extra.time_offset_basis='甲';editor.state().A1[0].end=1.5;editor.changed();colleague(d,(l,f)=>{clock(7)(l,f);l[0].start=0.4;});
 await $('saveP').onclick();out.both=[asked(),$('projectImportSummary').textContent,$('projectImportConflictList').children.map(x=>x.textContent)];
 $('projectImportMerge').onclick();await settled();const f=JSON.parse(d.text);out.after=[f.extra.time_offset_s,f.state.A1[0].start,f.state.A1[0].end,editor.dirty()];
 // Nothing new on either side: the file stays as it is, but for the time it was saved.
 const body=()=>d.text.replace(/"saved_at":"[^"]*"/,''),before=body();await $('saveP').onclick();out.same=body()===before;out.history=(f.import_history||[]).length;
 console.log(JSON.stringify(out));
})();
""")
    assert result["there"] == [False, 12, "案件檔已在別處更新，已載入新的內容 · 校時或設定有更新"]
    assert result["both"][0] and "2 項兩邊不同，保留畫面上的" in result["both"][1]
    assert any("+5 s 甲" in x and "+7 s 對過 AIS" in x for x in result["both"][2]) and any("左舵十" in x and "00.400" in x for x in result["both"][2])
    assert result["after"] == [5, 0, 1.5, False] and result["same"] and result["history"] == 0


def test_an_older_version_that_saved_a_setting_is_followed_too():
    result = on_disk(OTHERS + r"""
(async()=>{
 const d=onDisk(three());await openDisk(d);$('projectImportReplace').onclick();typed('我的一句');await $('saveP').onclick();
 // Saved by version 1.50.0: without a word about what was replaced.
 const f=JSON.parse(d.text);delete f.replaced;Object.assign(f.extra,{time_offset_s:12,time_offset_basis:'對過 AIS'});d.text=JSON.stringify(f);
 await $('saveP').onclick();console.log(JSON.stringify([asked(),extra.time_offset_s,JSON.parse(d.text).extra.time_offset_s,texts().length]));
})();
""")
    assert result == [False, 12, 12, 4]


def test_exports_noted_there_are_kept_when_there_is_nothing_else_new():
    result = on_disk(OTHERS + r"""
(async()=>{
 ctx.exports=list=>{if(list)extra.transcription_exports=list;return extra.transcription_exports||[];};
 const d=onDisk(three());await openDisk(d);$('projectImportReplace').onclick();
 colleague(d,(l,f)=>{f.extra.transcription_exports=[{file:'b.wav'}];f.import_history=[{batch:1}];});typed('我的一句');
 await $('saveP').onclick();const f=JSON.parse(d.text);console.log(JSON.stringify([asked(),f.extra.transcription_exports,f.import_history,f.state.A1.length,editor.dirty()]));
})();
""")
    assert result == [False, [{"file": "b.wav"}], [{"batch": 1}], 4, False]


def test_an_order_taken_out_there_with_its_readback_takes_no_question_here():
    result = on_disk(OTHERS + r"""
(async()=>{
 const f=three();f.state.A1[1].repOf=1;const d=onDisk(f);await openDisk(d);$('projectImportReplace').onclick();
 colleague(d,l=>{l.shift();delete l[0].repOf;l[0].repetition_review={previous_id:1,reason:'deleted'};});
 await $('saveP').onclick();console.log(JSON.stringify([asked(),texts(),editor.dirty()]));
})();
""")
    assert result == [False, ["右滿舵", "雜音"], False]


def test_speakers_given_here_while_a_line_was_added_there_double_nothing():
    result = on_disk(OTHERS + r"""
(async()=>{
 const f=three();for(const c of f.state.A1)c.spk='';const d=onDisk(f);await openDisk(d);$('projectImportReplace').onclick();
 for(const c of editor.state().A1)c.spk='A';editor.state().A1[1].ovl=true;editor.changed();
 colleague(d,(l,x)=>{l.push({...cue,id:x.uid++,start:50,end:51,text:'同事的一句'});});
 await $('saveP').onclick();$('projectImportMerge').onclick();await settled();
 console.log(JSON.stringify({lines:d.lines(),speakers:JSON.parse(d.text).state.A1.map(c=>c.spk),dirty:editor.dirty()}));
})();
""")
    assert result["lines"] == ["左舵十", "右滿舵", "雜音", "同事的一句"] and result["speakers"] == ["A"] * 4 and not result["dirty"]


def test_a_readback_looked_at_there_does_not_wait_again():
    result = on_disk(OTHERS + r"""
(async()=>{
 const line=c=>[!!c.repetition_review,!!c.repetition_origin],out=[],look=c=>{c.repetition_origin=c.repetition_review;delete c.repetition_review;};
 const waiting=()=>{const f=three();f.state.A1[1].repetition_review={previous_id:9,reason:'deleted'};return f;};
 // Looked at there, saved by this version and by 1.50.0, which does not say what it replaced. Nothing new here.
 for(const older of [false,true]){
  const d=onDisk(waiting());await openDisk(d);$('projectImportReplace').onclick();
  colleague(d,l=>look(l[1]));if(older){const x=JSON.parse(d.text);delete x.replaced;d.text=JSON.stringify(x);}
  await $('saveP').onclick();out.push([asked(),line(editor.state().A1[1]),line(JSON.parse(d.text).state.A1[1]),editor.dirty()]);
 }
 // Looked at here, while its words were changed there.
 const d=onDisk(waiting());await openDisk(d);$('projectImportReplace').onclick();look(editor.state().A1[1]);editor.changed();colleague(d,l=>{l[1].text='右滿舵！';});
 await $('saveP').onclick();if(asked()){$('projectImportMerge').onclick();await settled();}
 const both=JSON.parse(d.text).state.A1;out.push([both.length,both[1].text,...line(both[1])]);console.log(JSON.stringify(out));
})();
""")
    assert result[0] == result[1] == [False, [False, True], [False, True], False]
    assert result[2] == [3, "右滿舵！", False, True]


def test_a_copy_opened_from_elsewhere_is_where_saving_goes_on():
    result = on_disk(OTHERS + r"""
(async()=>{
 const d=onDisk(three());await openDisk(d);$('projectImportReplace').onclick();
 const copy=onDisk(JSON.parse(d.text));copy.text=d.text;await openDisk(copy);const opened=[asked(),editor.dirty()];
 typed('我的一句');await $('saveP').onclick();console.log(JSON.stringify({opened,asked:asked(),copy:copy.lines().length,first:d.lines().length,dirty:editor.dirty()}));
})();
""")
    assert result == {"opened": [False, False], "asked": False, "copy": 4, "first": 3, "dirty": False}


def test_what_the_file_does_not_know_stays_unsaved_when_it_is_opened_again():
    result = on_disk(OTHERS + r"""
(async()=>{
 ctx.exports=list=>{if(list)extra.transcription_exports=list;return extra.transcription_exports||[];};
 const f=three();f.state.A1[1].repetition_review={previous_id:9,reason:'deleted'};const d=onDisk(f);await openDisk(d);$('projectImportReplace').onclick();const out=[editor.dirty()];
 extra.transcription_exports=[{file:'a.wav'}];editor.changed();await openDisk(d);out.push(asked(),editor.dirty());
 await $('saveP').onclick();out.push(JSON.parse(d.text).extra.transcription_exports.length,editor.dirty());
 const c=editor.state().A1[1];c.repetition_origin=c.repetition_review;delete c.repetition_review;editor.changed();await openDisk(d);out.push(asked(),editor.dirty());
 console.log(JSON.stringify(out));
})();
""")
    # A sound exported is no work to save: noted here, and in the file with the next save. The answer to a question about a line is.
    assert result == [False, False, False, 1, False, False, True]


def test_reopening_a_newer_case_preserves_unsaved_local_import_history_across_visits():
    # This browser merged two parts. The new version on disk contains both lines and a third,
    # but only this browser knows about the earlier merge.
    first = on_disk(OTHERS + r"""
(async()=>{
 const part=(start,end)=>{const d=three();d.state.A1=d.state.A1.slice(start,end);return d;};
 const d=onDisk(part(0,1));await openDisk(d);await openDisk(onDisk(part(1,2),'next.json'));merge();
 await $('saveP').onclick();
 const saved=JSON.parse(d.text);
 d.text=JSON.stringify(three());await openDisk(d);
 console.log(JSON.stringify({saved:saved.import_history,lines:texts(),preview:asked(),dirty:editor.dirty(),storage:[...storage]}));
})();
""")
    assert len(first["saved"]) == 1 and len(first["lines"]) == 3 and not first["preview"] and first["dirty"]
    setup = "for(const [k,v] of " + json.dumps(first["storage"]) + ")storage.set(k,v);"
    again = on_disk(OTHERS + r"""
(async()=>{
 const dirty=editor.dirty(),lines=texts();
 const d=onDisk(three());await openDisk(d);await $('saveP').onclick();
 console.log(JSON.stringify({dirty,lines,saved:JSON.parse(d.text).import_history,after:editor.dirty()}));
})();
""", setup)
    assert again == {"dirty": True, "lines": first["lines"], "saved": first["saved"], "after": False}


def test_sound_exported_while_a_merge_is_looked_at_stays_in_the_list():
    result = ui(r"""
(async()=>{
 await load(front());await openImport(back());extra={...extra,transcription_exports:[{file:'a.wav'}]};editor.changed();merge();
 console.log(JSON.stringify({closed:$('projectImportPanel').hidden,lines:editor.state().A1.length,sounds:extra.transcription_exports}));
})();
""")
    assert result == {"closed": True, "lines": 2, "sounds": [{"file": "a.wav"}]}


def test_a_line_taken_out_by_an_older_version_is_not_put_back_without_a_word():
    result = on_disk(OTHERS + r"""
(async()=>{
 const d=onDisk(three());await openDisk(d);$('projectImportReplace').onclick();
 // Saved by version 1.50.0: without a word about what was taken out.
 const f=JSON.parse(d.text);f.state.A1.splice(2,1);d.text=JSON.stringify(f);
 await $('saveP').onclick();const found={asked:asked(),writes:d.writes,dirty:editor.dirty(),summary:$('projectImportSummary').textContent};
 $('projectImportCancel').onclick();const left=[d.lines().length,editor.dirty()];await $('saveP').onclick();
 console.log(JSON.stringify({found,left,again:[asked(),d.lines().length,editor.dirty()]}));
})();
""")
    assert result["found"]["asked"] and result["found"]["writes"] == 0 and result["found"]["dirty"]
    assert "只在畫面上 1 句" in result["found"]["summary"]
    assert result["left"] == [2, True] and result["again"] == [False, 3, False]


def test_the_day_after_saving_goes_to_the_same_file_and_looks_at_it_first():
    first = on_disk(OTHERS + r"""
(async()=>{
 const d=onDisk(three());await openDisk(d);$('projectImportReplace').onclick();typed('我的一句');await $('saveP').onclick();
 colleague(d,(l,f)=>{l.push({...cue,id:f.uid++,start:50,end:51,text:'同事的一句'});});
 console.log(JSON.stringify({file:d.text,mark:kept.at(-1),count:kept.length,storage:[...storage]}));
})();
""", "const kept=[];ctx.caseFile={get:async()=>null,keep:(h,mark)=>{kept.push([h.name,mark]);}};")
    assert first["mark"][0] == "case.json" and first["count"] == 2
    setup = ("for(const [k,v] of " + json.dumps(first["storage"]) + ")storage.set(k,v);let last;"
             "ctx.caseFile={get:async()=>({mark:MARK,handle:{name:'case.json',getFile:()=>last.getFile(),createWritable:()=>last.createWritable()}}),keep(){}};")
    code = OTHERS + "const FILE=" + json.dumps(first["file"]) + r""";
(async()=>{
 let picks=0;global.showSaveFilePicker=async()=>{picks++;return null;};const d=onDisk(FILE);last=d.handle;await settled();
 const told=said();if(MORE)typed('今天的一句');
 await $('saveP').onclick();const found={asked:asked(),picks,writes:d.writes};if(found.asked){$('projectImportMerge').onclick();await settled();}
 console.log(JSON.stringify({told,found,screen:texts(),lines:d.lines(),picks}));
})();
"""
    lines = ["左舵十", "右滿舵", "雜音", "我的一句", "同事的一句"]
    result = on_disk("const MORE=true;" + code, setup.replace("MARK", json.dumps(first["mark"][1])))
    # Saved yesterday, and nothing changed since: nobody is told to save it again.
    assert result["found"] == {"asked": True, "picks": 0, "writes": 0} and result["picks"] == 0
    assert sorted(result["lines"]) == sorted(lines + ["今天的一句"]) and "和存好的案件主檔相同；「儲存案件」會存回 case.json" in result["told"]
    # Nothing typed since: what is in the file is taken up without a question.
    plain = on_disk("const MORE=false;" + code, setup.replace("MARK", json.dumps(first["mark"][1])))
    assert plain["found"] == {"asked": False, "picks": 0, "writes": 0} and sorted(plain["screen"]) == sorted(lines)
    # Not known what of it was on screen: then a file is asked for, as ever.
    other = on_disk("const MORE=false;" + code, setup.replace("MARK", json.dumps("0" * 64)))
    assert other["found"] == {"asked": False, "picks": 1, "writes": 0} and "存回" not in other["told"]


def test_what_was_saved_before_the_page_was_closed_is_still_saved_when_it_is_opened_again():
    # A visit: is anything unsaved, and what stands there for good? Then a line or not, saved by a download or not, and closed.
    visit = r"""
(async()=>{
 const seen=[editor.dirty(),said()],now=Date.now;Date.now=()=>now()+60000;editor.changed();seen.push(said());Date.now=now;
 if(LINE)typed(LINE);const typedIn=editor.dirty();if(SAVE)await $('saveP').onclick();
 console.log(JSON.stringify({seen,typedIn,left:editor.dirty(),storage:[...storage]}));
})();
"""
    def page(line, save, before=None):
        kept = "for(const [k,v] of " + json.dumps(before["storage"] if before else []) + ")storage.set(k,v);"
        return on_disk(f"const LINE={json.dumps(line)},SAVE={json.dumps(save)};" + visit, kept)
    first = page("左舵十", True)
    assert first["seen"][0] is False and first["typedIn"] and not first["left"]
    # Closed after saving; twice, as looking at it changes nothing.
    second = page("", False, first)
    third = page("右舵十", False, second)
    for again in (second, third):
        assert again["seen"][0] is False and "已帶回上次的 1 句，和存好的案件主檔相同" in again["seen"][1] and again["seen"][2].startswith("已儲存，之後沒有再改")
    # A line added and not saved: that is said, also the time after.
    assert third["left"]
    fourth = page("", True, third)
    assert fourth["seen"][0] is True and "2 句，還沒存檔" in fourth["seen"][1] and fourth["seen"][2].startswith("● 尚未儲存") and not fourth["left"]
    # A copy without the mark, as older versions leave it.
    old = {"storage": [[k, v.replace('"as_in_file":true,', "")] for k, v in fourth["storage"]]}
    assert old["storage"] != fourth["storage"] and page("", False, old)["seen"][0] is True and page("", False, fourth)["seen"][0] is False


def test_back_to_before_loading_has_its_file_and_suggestions_and_saves_over_nothing_unseen():
    result = on_disk(OTHERS + r"""
(async()=>{
 const out={};global.confirm=()=>true;const d=onDisk(three());await openDisk(d);$('projectImportReplace').onclick();
 await $('imSug').onchange({target:{files:[{size:100,text:async()=>JSON.stringify({method:'synthetic',suggestions:{A1:{1:{spk:'引水人',score:0.9,margin:0.4,confident:true}}}})}],value:'x'}});
 const suggested=()=>storage.has('bound-key_sugg');out.before=suggested();
 const e=onDisk({...three(),state:{A1:[{...cue,id:1,text:'別的內容'}]}},'other.json');await openDisk(e);$('projectImportReplace').onclick();out.other=[suggested(),texts()];
 $('edsave').adjacent.onclick();out.back=[suggested(),texts(),editor.dirty()];
 colleague(d,(l,f)=>{l.push({...cue,id:f.uid++,start:50,end:51,text:'同事的一句'});});typed('我的一句');
 await $('saveP').onclick();out.saved=[asked(),d.writes,e.writes];
 // Taken up without a question, and then not wanted: the next save asks, though nothing was typed since.
 $('projectImportCancel').onclick();const f=onDisk({...three(),state:{A1:[{...cue,id:1,text:'左舵五'}]}});await openDisk(f);$('projectImportReplace').onclick();colleague(f,l=>{l[0].text='左舵二十';});await $('saveP').onclick();out.taken=[asked(),texts()[0]];
 $('edsave').adjacent.onclick();await $('saveP').onclick();out.again=[asked(),texts()[0],f.writes];
 console.log(JSON.stringify(out));
})();
""")
    lines = ["左舵十", "右滿舵", "雜音"]
    assert result["before"] and result["other"] == [False, ["別的內容"]]
    assert result["back"] == [True, lines, True] and result["saved"] == [True, 0, 0]
    assert result["taken"] == [False, "左舵二十"] and result["again"] == [True, "左舵五", 0]


def test_a_file_that_may_not_be_written_stays_the_case_file_and_is_asked_for_again():
    result = on_disk(OTHERS + r"""
(async()=>{
 // The picker of a browser empties a file that is there as soon as it is chosen: it must not be the way out.
 const d=onDisk(three());let answer='denied',picks=0;d.handle.requestPermission=async()=>answer;await openDisk(d);$('projectImportReplace').onclick();typed('我的一句');
 global.showSaveFilePicker=async()=>{picks++;return null;};
 await $('saveP').onclick();await $('saveP').onclick();const refused=[d.writes,said(),editor.dirty()];
 colleague(d,(l,f)=>{l.push({...cue,id:f.uid++,start:50,end:51,text:'同事的一句'});});
 answer='granted';await $('saveP').onclick();const found=[asked(),d.writes];$('projectImportMerge').onclick();await settled();
 console.log(JSON.stringify({refused,found,picks,lines:d.lines().sort(),dirty:editor.dirty()}));
})();
""")
    assert result["refused"][0] == 0 and "還沒允許寫入 case.json" in result["refused"][1] and result["refused"][2]
    assert result["found"] == [True, 0] and result["picks"] == 0 and not result["dirty"]
    assert result["lines"] == sorted(["左舵十", "右滿舵", "雜音", "我的一句", "同事的一句"])


def test_a_case_file_that_is_gone_is_followed_by_one_of_another_name():
    result = on_disk(OTHERS + r"""
(async()=>{
 const names=[],e=onDisk('');global.showSaveFilePicker=async o=>{names.push(o.suggestedName);e.handle.name=o.suggestedName;return e.handle;};
 typed('第一句');await $('saveP').onclick();
 const {getFile,createWritable}=e.handle,gone=async()=>{throw Object.assign(new Error('gone'),{name:'NotFoundError'});};Object.assign(e.handle,{getFile:gone,createWritable:gone});
 typed('第二句');await $('saveP').onclick();const told=[said(),editor.dirty(),names.length];Object.assign(e.handle,{getFile,createWritable});
 await $('saveP').onclick();const lines=e.lines();
 // Gone once more, and opened from its new place, where a colleague has saved: merged, and saving goes on in it without a picker.
 Object.assign(e.handle,{getFile:gone,createWritable:gone});typed('第三句');await $('saveP').onclick();
 const moved=onDisk(JSON.parse(e.text),'moved.json');colleague(moved,(l,f)=>{l.push({...cue,id:f.uid++,start:50,end:51,text:'同事的一句'});});
 await openDisk(moved);const there=asked();$('projectImportMerge').onclick();typed('第四句');await $('saveP').onclick();
 console.log(JSON.stringify({told,names,lines,moved:[there,moved.lines().sort(),asked(),said()],dirty:editor.dirty()}));
})();
""")
    first, second = result["names"]
    assert "找不到 " + first in result["told"][0] and "選既有的檔案會取代它" in result["told"][0] and result["told"][1:] == [True, 1]
    # Choosing a file that is there empties it: the name offered is not that of the case file.
    assert second == first.replace(".json", "_2.json").replace(".vdr_2.json", "_2.vdr.json")
    assert result["lines"] == ["第一句", "第二句"] and not result["dirty"] and len(result["names"]) == 2
    assert result["moved"][:3] == [True, sorted(["第一句", "第二句", "第三句", "第四句", "同事的一句"]), False] and "moved.json" in result["moved"][3]


def test_the_file_of_somebody_else_does_not_become_the_case_file_when_the_own_one_is_gone():
    result = on_disk(OTHERS + r"""
(async()=>{
 const e=onDisk(''),picked=[];global.showSaveFilePicker=async o=>{picked.push(o.suggestedName);return e.handle;};
 typed('第一句');await $('saveP').onclick();
 const gone=async()=>{throw Object.assign(new Error('gone'),{name:'NotFoundError'});};Object.assign(e.handle,{getFile:gone,createWritable:gone});
 typed('第二句');await $('saveP').onclick();
 // Another person's work on the same recording: it never held the line saved here, and says nothing of it.
 const other=onDisk(three(),'theirs.json'),was=other.text;await openDisk(other);$('projectImportMerge').onclick();
 const f=onDisk('','new.json');global.showSaveFilePicker=async o=>{picked.push(o.suggestedName);return f.handle;};await $('saveP').onclick();
 console.log(JSON.stringify({untouched:other.text===was,picked:picked.length,lines:f.lines().sort(),dirty:editor.dirty()}));
})();
""")
    assert result == {"untouched": True, "picked": 2, "lines": sorted(["第一句", "第二句", "左舵十", "右滿舵", "雜音"]), "dirty": False}


def test_a_browser_copy_that_cannot_be_read_is_put_aside_and_offered_later():
    copy = {"version": 4, "recording_id": "a" * 64, "t0_utc": "2026-01-01T00:00:00.000Z", "tz_hours": 8, "spks": [], "uid": 2, "extra": {},
            "state": {"A1": [{"id": 1, "start": 1, "end": 2, "text": "先前的一句", "spk": "", "st": 0, "orig": "", "origNo": None, "ovl": False}]}}
    newer = json.dumps({**copy, "version": 99})
    code = r"""
(async()=>{
 const start={texts:texts(),said:said(),asked:asked(),name:$('projectImportFilename').textContent};
 if(start.asked)$('projectImportMerge').onclick();typed('新的一句');
 console.log(JSON.stringify({start,now:texts(),kept:storage.get('bound-key_refused')??null,own:JSON.parse(storage.get('bound-key')).state.A1.map(c=>c.text)}));
})();
"""
    refused = on_disk(code, "storage.set('bound-key'," + json.dumps(newer) + ");")
    assert "原暫存保留" in refused["start"]["said"] and refused["start"]["texts"] == []
    assert refused["kept"] == newer and refused["own"] == ["新的一句"]
    # A version that can read it: with nothing else there it is simply taken up; beside later work it is offered.
    alone = on_disk(code, "storage.set('bound-key_refused'," + json.dumps(json.dumps(copy)) + ");")
    assert alone["start"]["texts"] == ["先前的一句"] and not alone["start"]["asked"] and alone["kept"] is None
    later = {**copy, "state": {"A1": [{**copy["state"]["A1"][0], "start": 5, "end": 6, "text": "後來的一句"}]}}
    both = on_disk(code, "storage.set('bound-key'," + json.dumps(json.dumps(later)) + ");storage.set('bound-key_refused',"
                   + json.dumps(json.dumps(copy)) + ");")
    assert both["start"]["asked"] and both["start"]["name"] == "先前未能載入的暫存" and both["start"]["texts"] == ["後來的一句"]
    assert sorted(both["now"]) == sorted(["先前的一句", "後來的一句", "新的一句"]) and both["kept"] is None


RECOVERY = r"""
const key=ctx.KEY,aside=key+'_refused';
const copy=(text,start=0)=>JSON.stringify({version:4,recording_id:ctx.recordingId,t0_utc:'2026-01-01T00:00:00.000Z',tz_hours:8,spks:[],uid:2,extra:{},
 state:{A1:[{id:1,start,end:start+2,text,spk:'',st:0,orig:'',origNo:null,ovl:false}]}});
const kept=copy('先前的一句'),later=copy('後來的一句',5);
storage.set(aside,kept);
"""


@pytest.mark.parametrize("action", ["Replace", "Merge"])
@pytest.mark.parametrize("error", ["unreadable", "QuotaExceededError", "SecurityError", ""])
def test_recovered_copy_stays_until_the_result_is_written(action, error):
    setup = RECOVERY + "const error=" + json.dumps(error) + r""";
const primary=error==='unreadable'?'{broken':later;
storage.set(key,primary);
localStorage.setItem=(k,v)=>{if(k===key&&error&&error!=='unreadable')throw Object.assign(Error(),{name:error});storage.set(k,v);};
"""
    result = on_disk(r"""
const offered=asked(),apply=$('projectImport%s');apply.onclick();
if(asked())apply.onclick(); // A changed preview asks for a second look.
console.log(JSON.stringify({offered,lines:texts(),active:editor.caching(),kept:storage.get(aside)===kept,
 same:storage.get(key)===primary,written:storage.get(key)===primary?[]:JSON.parse(storage.get(key)).state.A1.map(c=>c.text)}));
""" % action, setup)
    expected = ["先前的一句"] + (["後來的一句"] if action == "Merge" and error != "unreadable" else [])
    assert result == {"offered": True, "lines": expected, "active": not error, "kept": bool(error),
                      "same": bool(error), "written": [] if error else expected}


def test_cancelling_recovery_keeps_both_copies_until_explicitly_cleared():
    result = on_disk(r"""
$('projectImportCancel').onclick();
const cancelled=!asked()&&storage.get(key)===later&&storage.get(aside)===kept;
$('edclearcache').onclick();
console.log(JSON.stringify([cancelled,storage.has(key),storage.has(aside)]));
""", RECOVERY + "storage.set(key,later);")
    assert result == [True, False, False]


def test_a_large_copy_can_be_read_and_updated_with_room_for_only_one_copy():
    result = on_disk(r"""
const restored=texts()[0]===long;
if(restored){editor.state().A1[0].text='較短';editor.changed();}
console.log(JSON.stringify([restored,missing,editor.caching(),JSON.parse(storage.get(key)||storage.get(aside)||'null')?.state.A1[0].text==='較短']));
""", RECOVERY + r"""
const long='字'.repeat(100000);storage.set(aside,copy(long));let missing=false;
localStorage.removeItem=k=>{storage.delete(k);if(!storage.has(key)&&!storage.has(aside))missing=true;};
localStorage.setItem=(k,v)=>{if(k===key&&storage.has(aside)&&v.length>5000)throw Object.assign(Error(),{name:'QuotaExceededError'});storage.set(k,v);};
""")
    assert result == [True, False, True, True]


@pytest.mark.parametrize("valid", [True, False])
def test_failed_move_keeps_the_only_copy_in_its_original_place(valid):
    result = on_disk(r"""
const before=texts();typed('新的一句');
console.log(JSON.stringify([before,storage.get(source)===original,editor.caching()]));
""", RECOVERY + "const valid=" + json.dumps(valid) + r""";
const source=valid?aside:key,original=valid?kept:'{broken';storage.clear();storage.set(source,original);
localStorage.setItem=(k,v)=>{if(k===key||k===aside)throw Error('blocked');storage.set(k,v);};
""")
    assert result == [["先前的一句"] if valid else [], True, False]


def test_a_line_has_the_same_time_from_the_browser_copy_as_from_the_file():
    # Both of a period that begins 10.123 s later; the end of a sentence is seldom a whole number of milliseconds.
    line = {"id": 1, "start": 20.982456140350877, "end": 23.19298245614035, "text": "先前的一句", "spk": "", "st": 0, "orig": "", "origNo": None, "ovl": False}
    copy = {"version": 4, "recording_id": "a" * 64, "t0_utc": "2026-01-01T00:00:10.123Z", "tz_hours": 8, "spks": [], "uid": 2, "extra": {}, "state": {"A1": [line]}}
    file = {**copy, "uid": 3, "state": {"A1": [line, {**line, "id": 2, "start": 40, "end": 41, "text": "同事的一句"}]}}
    result = on_disk(r"""
(async()=>{
 const before=editor.state().A1.map(c=>[c.start,c.end]);await openImport(FILE);console.log(JSON.stringify({before,asked:asked(),texts:texts(),start:editor.state().A1[0].start}));
})();
""".replace("FILE", json.dumps(file)), "storage.set('bound-key'," + json.dumps(json.dumps(copy)) + ");")
    assert result["before"] == [[20.982456140350877 + 10.123, 23.19298245614035 + 10.123]] and result["start"] == result["before"][0][0]
    # The file holds all that is kept here: it is opened without a question.
    assert result["texts"] == ["先前的一句", "同事的一句"] and not result["asked"]


def test_subtitles_two_people_read_in_and_corrected_before_saving_are_one_set():
    result = ui(r"""
(async()=>{
 const find=(id,node=$('imSrtBtn').adjacent)=>node.id===id?node:node.children.map(c=>find(id,c)).find(Boolean),left=()=>JSON.parse(storage.get('bound-key_left')||'{}').leftAs||[];
 const bytes=new TextEncoder().encode([1,2,3].map(n=>n+'\n00:00:'+n+'0,000 --> 00:00:'+n+'2,000\nline '+n+'\n').join('\n'));
 const read=async()=>{await $('imSrt').onchange({target:{files:[{name:'a.srt',size:bytes.length,arrayBuffer:async()=>bytes.buffer}],value:'x'}});find('srtImportApply').onclick();};
 const none=left().length;await read();const held=left().length;$('edundo').onclick();const undone=left().length;await read();
 // A colleague read in the same file, corrected another of the lines and saved.
 const theirs=doc();theirs.state=JSON.parse(JSON.stringify(editor.state()));const were=VDRProject.contents(theirs);theirs.uid=90;
 theirs.state.A1.forEach(c=>{c.id+=40;c.srt_source.imported_at_utc='2026-10-22T02:00:00Z';});theirs.state.A1[1].text='line two';
 theirs.replaced=VDRProject.replacedSince([],were,VDRProject.contents(theirs));
 editor.state().A1[0].text='line one';editor.changed();await openImport(theirs);merge();
 console.log(JSON.stringify({none,held,undone,texts:editor.state().A1.map(c=>c.text)}));
})();
""")
    assert (result["none"], result["held"], result["undone"]) == (0, 3, 0)
    assert result["texts"] == ["line one", "line two", "line 3"]


def test_suggestions_go_with_the_case_they_were_made_for():
    result = ui(r"""
(async()=>{
 await load(front());
 await $('imSug').onchange({target:{files:[{size:100,text:async()=>JSON.stringify({method:'synthetic',suggestions:{A1:{1:{spk:'引水人',score:0.9,margin:0.4,confident:true}}}})}],value:'x'}});
 const imported=storage.has('bound-key_sugg');await openImport(back());merge();const merged=storage.has('bound-key_sugg');
 const other=front();other.state.A1[0].text='別案';await load(other);
 console.log(JSON.stringify({imported,merged,replaced:storage.has('bound-key_sugg')}));
})();
""")
    assert result == {"imported": True, "merged": True, "replaced": False}


def test_words_typed_with_an_input_method_are_one_step_of_undo():
    result = ui(r"""
(async()=>{
 const d=front();d.state.A1.push({...cue,id:2,start:10,end:12,text:'重要的一句'});d.uid=3;await load(d);selectId(2);
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'del'}})}});const deleted=editor.state().A1.length;
 selectId(1);const list=$('edlist'),t={value:'前段已核',style:{},classList:{contains:()=>true},closest:()=>({dataset:{id:'1'}})};
 for(let i=0;i<45;i++){list.events.compositionstart();t.value+='字';list.events.input({target:t});list.events.compositionend();}
 list.events.focusout({target:t});const typed=editor.state().A1[0].text.length;
 $('edundo').onclick();const text=editor.state().A1[0].text;$('edundo').onclick();
 console.log(JSON.stringify({deleted,typed,text,back:editor.state().A1.map(c=>c.text)}));
})();
""")
    assert result == {"deleted": 1, "typed": 49, "text": "前段已核", "back": ["前段已核", "重要的一句"]}


@pytest.mark.parametrize("text,parts", [
    ("？？左舵十。穩住。", ["？？左舵十。", "穩住。"]), ("左舵十？！是。", ["左舵十？！", "是。"]), ("好。。。再來", ["好。。。", "再來"]),
    ("Tug one, port quarter. Tug one, port quarter, roger.", ["Tug one, port quarter.", "Tug one, port quarter, roger."]),
    ("At 10.5 knots. Capt. Lee, No. 1 tug.", ["At 10.5 knots.", "Capt. Lee, No. 1 tug."]), ("Steer 090. Steady", ["Steer 090.", "Steady"])])
def test_splitting_at_the_marks_keeps_every_character(text, parts):
    result = ui("const TEXT=" + json.dumps(text) + r""";
(async()=>{
 const d=front();d.state.A1[0].text=TEXT;await load(d);selectId(1);$('edtool').events.click({target:{closest:()=>({dataset:{a:'auto'}})}});
 console.log(JSON.stringify(editor.state().A1.map(c=>c.text)));
})();
""")
    assert result == parts


def test_joining_lines_keeps_the_overlap_mark_and_the_readback_of_the_second():
    result = ui(r"""
(async()=>{
 const out=[],act=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
 const line=(id,start,text,more)=>({...cue,id,start,end:start+2,text,spk:'',...more});
 const join=async(lines,id)=>{const d=front();d.state.A1=lines;d.uid=9;await load(d);selectId(id);act('merge');out.push(editor.state().A1.map(c=>[c.text,c.repOf??null,c.ovl]));};
 await join([line(1,0,'左舵十'),line(2,3,'是'),line(3,6,'左舵十',{repOf:1,ovl:true})],2);
 // The line it reads back is the one it is joined with, or reads back over the other: no line reads back itself.
 await join([line(1,0,'左舵十'),line(2,3,'左舵十 是',{repOf:1})],1);
 await join([line(1,0,'甲',{repOf:3}),line(2,3,'乙'),line(3,6,'丙',{repOf:2})],2);
 // Full-width punctuation at the join needs no space.
 await join([line(1,0,'左滿舵，'),line(2,3,'快')],1);
 await join([line(1,0,'好'),line(2,3,'（笑）')],1);
 await join([line(1,0,'航向２５０'),line(2,3,'２５１ 度')],1);
 console.log(JSON.stringify(out));
})();
""")
    assert result[0] == [["左舵十", None, False], ["是 左舵十", 1, True]]
    assert result[1] == [["左舵十 左舵十 是", None, False]]
    assert result[2][1][0] == "乙 丙" and result[2][1][1] is None and result[2][0][1] == 2
    assert [r[0][0] for r in result[3:]] == ["左滿舵，快", "好（笑）", "航向２５０ ２５１ 度"]


def test_a_line_that_is_not_on_the_page_is_not_joined():
    # Outside the period, or hidden by the filter: nobody would see what the line became.
    result = ui(r"""
(async()=>{
 const line=(id,start,text,st=1)=>({...cue,id,start,end:start+2,text,st,spk:''}),d=front(),act=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
 ctx.dur=10;d.state.A1=[line(1,-5,'before the period'),line(2,1,'first'),line(3,4,'unclear',2),line(4,7,'last'),line(5,20,'after the period')];d.uid=6;await load(d);
 const texts=()=>editor.state().A1.map(c=>c.text),out={};
 selectId(2);act('mergeP');selectId(4);act('merge');out.outside=texts();
 $('edflt').value='unclear';$('edflt').onchange();selectId(3);act('merge');act('mergeP');out.hidden=texts();
 $('edflt').value='all';$('edflt').onchange();selectId(3);act('merge');out.shown=texts();
 console.log(JSON.stringify(out));
})();
""")
    whole = ["before the period", "first", "unclear", "last", "after the period"]
    assert result["outside"] == result["hidden"] == whole and result["shown"] == ["before the period", "first", "unclear last", "after the period"]


def test_the_question_before_clearing_a_channel_says_how_many_lines_of_the_whole_case_go():
    # Most of them may lie outside the period on screen.
    result = ui(r"""
(async()=>{
 const line=(id,start)=>({...cue,id,start,end:start+2}),d=front();ctx.dur=10;d.state.A1=[line(1,1),line(2,20),line(3,40)];d.uid=4;await load(d);
 const asked=[];let answer=false;global.confirm=m=>{asked.push(m);return answer;};
 $('edreset').onclick();const kept=editor.state().A1.length;answer=true;$('edreset').onclick();const left=editor.state().A1.length;$('edundo').onclick();
 console.log(JSON.stringify({asked:asked[0],kept,left,back:editor.state().A1.length}));
})();
""")
    assert result == {"asked": "清空 A1 聲道全案 3 句？可復原", "kept": 3, "left": 0, "back": 3}


def test_a_file_that_is_no_case_file_is_refused_in_the_language_of_the_page():
    result = ui(r"""
(async()=>{
 const refuse=async text=>{const said=[];global.alert=m=>said.push(m);await $('imJson').onchange({target:{files:[{name:'x.json',size:text.length,text:async()=>text}],value:'x'}});return said;};
 console.log(JSON.stringify([await refuse('1\n00:00:01,000 --> 00:00:02,000\n'),await refuse('null'),await refuse('[1]')]));
})();
""")
    assert [len(said) for said in result] == [1, 1, 1] and len({said[0] for said in result}) == 1
    assert result[0][0].endswith("案件主檔格式不正確")


def test_the_question_before_deleting_a_line_says_which_one():
    result = ui(r"""
(async()=>{
 const d=front();d.state.A1=[{...cue,id:1,start:1,end:3,text:'甲',spk:''},{...cue,id:2,start:4,end:6,text:'左滿舵',spk:''}];d.uid=3;await load(d);selectId(2);
 const asked=[];let answer=false;global.confirm=m=>{asked.push(m);return answer;};
 const del=()=>{$('edtool').events.click({target:{closest:()=>({dataset:{a:'del'}})}});return editor.state().A1.length;};
 const kept=del();answer=true;console.log(JSON.stringify({kept,left:del(),asked:asked[0].split('\n')}));
})();
""")
    assert result["kept"] == 2 and result["left"] == 1
    assert result["asked"][0] == "刪除這一句？" and result["asked"][1].endswith(" 左滿舵")


def test_an_arrow_inside_a_subtitle_is_text_and_a_missing_empty_line_is_still_refused():
    result = ui(r"""
const good='1\n00:00:01,000 --> 00:00:02,000\n航向 270 --> 280\n\n2\n00:00:03,000 --> 00:00:04,000\n穩住\n';
const bad='1\n00:00:01,000 --> 00:00:02,000\n航向\n2\n00:00:03,000 --> 00:00:04,000\n穩住\n';
let refused='';try{require(SRC+'/srt.js').parseSrt(bad);}catch(e){refused=e.message;}
console.log(JSON.stringify({texts:require(SRC+'/srt.js').parseSrt(good).map(c=>c.text),refused:!!refused}));
""")
    assert result == {"texts": ["航向 270 --> 280", "穩住"], "refused": True}
