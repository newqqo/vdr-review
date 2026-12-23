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
        "same": True, "hidden": False, "name": "公司後段.json", "summary": "新增 1 句 · 重複 0 句",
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
 window.showOpenFilePicker=async()=>[incomingHandle];await $('loadP').onclick();const beforeCount=editor.state().A1.length;
 merge();const dirtyAfterMerge=editor.dirty();await $('saveP').onclick();
 console.log(JSON.stringify({beforeCount,cues:editor.state().A1,picks,writes,foreignWrites,dirtyAfterMerge,dirty:editor.dirty(),extra}));
})();
""")
    assert result["beforeCount"] == 1 and result["dirtyAfterMerge"] and not result["dirty"]
    assert [(c["text"], c["start"], c["end"], c["st"]) for c in result["cues"]] == [
        ("前段已核", 0, 2, 1), ("公司後段", 10, 12, 0),
    ]
    assert len({c["id"] for c in result["cues"]}) == 2
    assert result["picks"] == 1 and result["writes"] == 2 and result["foreignWrites"] == 0
    assert result["extra"]["events"] == "" and result["extra"]["time_offset_s"] == 0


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
    assert result == {"preview": "新增 0 句 · 重複 1 句", "same": True, "count": 2, "dirty": False, "hidden": True}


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
    assert result["preview"]["summary"] == "新增 1 句 · 重複 0 句 · 重疊 1 處"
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
    assert result["t0"] == "2026-01-01T00:00:00.000Z" and result["offset"] == 0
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


def test_blank_session_opens_the_whole_case_and_merge_says_what_it_keeps():
    result = ui(r"""
(async()=>{
 const prompts=[];global.confirm=m=>{prompts.push(m);return true;};
 const saved=doc();saved.extra={...extra,events:'SYNTHETIC saved event',time_offset_s:30,time_offset_basis:'SYNTHETIC clock'};
 await openImport(saved);
 const blank={first:$('projectImportReplace').parentNode===$('projectImportCancel').parentNode,primary:$('projectImportReplace').className,
  label:$('projectImportReplace').textContent,mergeIn:$('projectImportMerge').parentNode.tagName,scope:$('projectImportScope').textContent};
 $('projectImportReplace').onclick();
 const opened={prompts:prompts.length,events:extra.events,offset:extra.time_offset_s,basis:extra.time_offset_basis,cues:editor.state().A1.length};
 await openImport(back());
 const busy={primary:$('projectImportMerge').className,label:$('projectImportReplace').textContent,replaceIn:$('projectImportReplace').parentNode.tagName};
 $('projectImportReplace').onclick();
 console.log(JSON.stringify({blank,opened,busy,prompts:prompts.length}));
})();
""")
    assert result["blank"] == {
        "first": True, "primary": "pbtn", "label": "開啟案件（含事件筆記與校時）", "mergeIn": "DETAILS",
        "scope": "「合併」只加入句子；事件筆記、校時與其他設定維持目前的值。",
    }
    # Nothing to protect in a blank session, so no confirmation; notes and the time offset come back.
    assert result["opened"] == {"prompts": 0, "events": "SYNTHETIC saved event", "offset": 30,
                                "basis": "SYNTHETIC clock", "cues": 1}
    assert result["busy"] == {"primary": "pbtn", "label": "取代目前內容", "replaceIn": "DETAILS"}
    assert result["prompts"] == 1


def test_setting_start_at_the_end_keeps_an_entry_that_still_saves():
    result = ui(r"""
(async()=>{
 await load(front());const c=editor.state().A1[0];selectId(c.id);au.currentTime=c.end;
 $('edtool').events.click({target:{closest:()=>({dataset:{a:'setS'}})}});
 console.log(JSON.stringify({start:c.start,end:c.end,cached:JSON.parse(storage.get('bound-key')).state.A1[0]}));
})();
""", setup="document.body.classList.contains=k=>k==='editing';")
    assert (result["start"], result["end"]) == (2, 3)
    assert (result["cached"]["start"], result["cached"]["end"]) == (2, 3)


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
 localStorage.setItem=(k,v)=>{writes++;storage.set(k,v);};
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
 for(const k of [prefix+'2026-01-01',prefix+'2026-01-02_sugg',keep])storage.set(k,'copy');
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
 const notes=await opening('notes',{...full,extra:{...extra,events:'another note'}}),colleague=await opening('colleague',back());
 const changed=own();changed.state.A1[0].text='另一種聽法';const text=await opening('text',changed);
 const earlier=await opening('earlier',first);await $('saveP').onclick();const saved=editor.dirty();
 // Now there is a file to save to, so another one is asked about as before.
 const later=await opening('later',full);
 console.log(JSON.stringify({notes,colleague,text,earlier,saved,later,picks,written,count:editor.state().A1.length}));
})();
""")
    # Other notes, another text, or a colleague's part that was merged in: the choice stays with the person.
    assert [result[k][0] for k in ("notes", "colleague", "text", "later")] == [True] * 4
    # The file saved earlier, with one line less: nothing to ask, and the rest is still to be saved.
    assert result["earlier"] == [False, True] and not result["saved"]
    assert result["picks"] == 0 and result["written"] == ["earlier"] and result["count"] == 2
