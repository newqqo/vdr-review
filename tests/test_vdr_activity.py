"""All-channel activity navigation is bounded and never labels unknown audio quiet."""

import json
import shutil

import pytest

from test_vdr_editor import SRC, run_node
from test_vdr_multitrack import in_multitrack

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")

KNOWN = "for(const ch of ctx.channels)known[ch].fill(1);ctx.pending=()=>0;"


def test_activity_window_clips_overlaps_excludes_touching_or_invalid_and_preserves_input():
    result = run_node("const E=require(" + json.dumps(SRC + "/editor.js") + r""");
const segments=[[-2,2],[4,7],[8,12],[12,14],[1,1],[3,2],['4',6],null];
const before=JSON.stringify(segments),out=E.activityWindow(segments,2,12);
console.log(JSON.stringify({out,unchanged:before===JSON.stringify(segments),invalid:E.activityWindow(segments,12,2)}));
""")
    assert result == {
        "out": {"segments": [
            {"start": 4, "end": 7, "visibleStart": 4, "visibleEnd": 7},
            {"start": 8, "end": 12, "visibleStart": 8, "visibleEnd": 12},
        ], "total": 2, "omitted": 0},
        "unchanged": True,
        "invalid": {"segments": [], "total": 0, "omitted": 0},
    }


def test_activity_window_clips_edges_and_caps_ten_thousand_segments_to_forty():
    result = run_node("const E=require(" + json.dumps(SRC + "/editor.js") + r""");
const many=Array.from({length:10000},(_,i)=>[i,i+0.5]),out=E.activityWindow(many,0,10000);
console.log(JSON.stringify({count:out.segments.length,total:out.total,omitted:out.omitted,
 edge:E.activityWindow([[-2,3],[8,12]],0,10)}));
""")
    assert result["count"] == 40 and result["total"] == 10000 and result["omitted"] == 9960
    assert result["edge"] == {"segments": [
        {"start": -2, "end": 3, "visibleStart": 0, "visibleEnd": 3},
        {"start": 8, "end": 12, "visibleStart": 8, "visibleEnd": 10},
    ], "total": 2, "omitted": 0}


def test_all_four_channels_have_activity_chips_and_top_bands_before_any_playback():
    result = in_multitrack(r"""
(async()=>{
 await settle();const views=[];
 for(const ch of ctx.channels){if(sel.value!==ch)label(ch).onclick();editor.refreshMedia();
  views.push({channel:sel.value,data:{...$('vhfseg').dataset},html:$('vhfseg').innerHTML,strip:{...$('edstrip').dataset}});}
 console.log(JSON.stringify({views,paused:au.paused,time:au.currentTime}));
})();
""", KNOWN + "ctx.VHF.A1=[[5,7],[20,23]];ctx.VHF.A2=[[10,12]];ctx.VHF.A3=[[15,16]];ctx.VHF.C1=[[10,12],[40,43]];")
    assert result["paused"] and result["time"] == 0
    for view, count in zip(result["views"], [2, 1, 1, 2]):
        channel = view["channel"]
        assert view["data"]["channel"] == channel
        assert view["data"]["shown"] == str(count)
        assert view["data"]["start"] == "0" and view["data"]["end"] == "60"
        assert view["html"].count("<button ") == count
        assert "聲音活動段 " + channel in view["html"] and "僅目前可視範圍" in view["html"]
        assert 'data-channel="' + channel + '"' in view["html"]
        assert view["strip"]["activityChannel"] == channel
        assert view["strip"]["activityStart"] == "-30" and view["strip"]["activityEnd"] == "30"
        assert int(view["strip"]["activityCount"]) == (1 if channel == "C1" else count)


def test_visible_scope_clips_chip_start_and_limits_dom_with_explicit_overflow():
    result = in_multitrack(r"""
(async()=>{
 await settle();au.currentTime=200;editor.refreshMedia();
 console.log(JSON.stringify({range:range(),data:{...$('vhfseg').dataset},html:$('vhfseg').innerHTML}));
})();
""", KNOWN + "ctx.VHF.A1=[[180,190],...Array.from({length:60},(_,i)=>[190+i*0.5,190.25+i*0.5]),[248,250]];")
    assert result["range"] == [188, 248]
    assert result["data"]["total"] == "61" and result["data"]["shown"] == "40"
    assert result["html"].count("<button ") == 40
    assert 'data-t="188" data-start="180" data-end="190"' in result["html"]
    assert 'data-t="248"' not in result["html"]
    assert "另有 21 段未列出" in result["html"] and "僅目前可視範圍" in result["html"]


def test_unknown_pending_gap_and_analyzed_empty_states_do_not_assert_silence():
    result = in_multitrack(r"""
(async()=>{
 await settle();const unknown={data:{...$('vhfseg').dataset},html:$('vhfseg').innerHTML};
 known.A1.fill(1);ctx.pending=()=>0;editor.refreshMedia();
 const analyzed={data:{...$('vhfseg').dataset},html:$('vhfseg').innerHTML};
 known.A1.fill(0);ctx.gaps=ch=>ch==='A1'?[[0,60]]:[];editor.refreshMedia();
 console.log(JSON.stringify({unknown,analyzed,gap:{data:{...$('vhfseg').dataset},html:$('vhfseg').innerHTML}}));
})();
""")
    assert int(result["unknown"]["data"]["unknown"]) > 0 and result["unknown"]["data"]["analyzed"] == "0"
    assert "仍待分析" in result["unknown"]["html"] and "尚有未分析區段" in result["unknown"]["html"]
    assert "已分析部分未找到" not in result["unknown"]["html"]
    assert result["analyzed"]["data"]["unknown"] == "0" and int(result["analyzed"]["data"]["analyzed"]) > 0
    assert "已分析部分未找到明顯聲音活動" in result["analyzed"]["html"]
    # The activity summary reports what was analyzed and never states that a range is silent.
    assert all("無聲" not in state["html"] and "靜音" not in state["html"] for state in result.values())
    assert result["gap"]["data"]["unknown"] == result["gap"]["data"]["analyzed"] == "0"
    assert result["gap"]["data"]["gaps"] == "1" and "缺段（見斜線）" in result["gap"]["html"]
    assert "已分析部分未找到" not in result["gap"]["html"]


def test_activity_chip_seeks_current_channel_and_cancels_old_sentence_stop_bound():
    result = in_multitrack(r"""
(async()=>{
 await settle();editor.state().A1.push({...cue,start:20,end:22});editor.changed();selectCue(1);
 $('edlist').events.click({target:{closest:s=>s==='.er'?{dataset:{id:'1'}}:s==='[data-a=play]'?{}:null}});
 const before=au.currentTime;
 await $('vhfseg').events.click({target:{closest:()=>({dataset:{t:'23.5',channel:'A1'}})}});
 au.currentTime=23.6;
 const after={time:au.currentTime,paused:au.paused,channel:sel.value,changes:changes.slice(),pauses:pauses.slice()};
 await $('vhfseg').events.click({target:{closest:()=>({dataset:{t:'100',channel:'C1'}})}});
 console.log(JSON.stringify({before,after,ignoredTime:au.currentTime}));
})();
""", KNOWN + "ctx.VHF.A1=[[23.5,24]];")
    assert result["before"] == 19.85
    assert result["after"] == {"time": 23.6, "paused": False, "channel": "A1", "changes": [], "pauses": []}
    assert result["ignoredTime"] == 23.6


def test_activity_list_stays_under_the_mouse_while_its_part_is_heard():
    result = in_multitrack(r"""
(async()=>{
 await settle();au.currentTime=200;editor.refreshMedia();
 const box=$('vhfseg'),first=()=>/data-t="([^"]*)" data-start="([^"]*)" data-end="([^"]*)"/.exec(box.innerHTML).slice(1).map(Number),out={};
 const click=()=>{const [t,,end]=first();return box.events.click({target:{closest:()=>({dataset:{t:String(t),end:String(end),channel:'A1'}})}});};
 const reach=t=>{audioTime=t;audioEvent('timeupdate');editor.refreshMedia();};
 out.start=first();box.events.pointerenter();
 await click();editor.refreshMedia();out.heard=[au.currentTime,first(),range()];
 reach(190.31);out.stopped=[au.paused,first()];
 await click();out.again=au.currentTime;
 box.events.pointerleave();out.left=first();
 box.events.pointerenter();reach(190.31);await au.play();reach(236);out.goesOn=[first(),range()];
 console.log(JSON.stringify(out));
})();
""", KNOWN + "ctx.VHF.A1=[[176,178],[186,190],[230,233],[260,262]];ctx.VHF.C1=[];")
    assert result["start"] == [188, 186, 190]
    # The player starts half a second earlier, so that the waveform turns back a page; the button is still the same one.
    assert result["heard"] == [187.5, [188, 186, 190], [175.5, 235.5]]
    assert result["stopped"] == [True, [188, 186, 190]] and result["again"] == 187.5
    assert result["left"] == [176, 176, 178]
    # Played on past the part, the list follows again, with the mouse still there.
    assert result["goesOn"][0] == [230, 230, 233] and result["goesOn"][1] == [224, 284]


def test_activity_chip_plays_only_its_part_and_another_click_plays_it_again():
    result = in_multitrack(r"""
(async()=>{
 await settle();const click=()=>$('vhfseg').events.click({target:{closest:()=>({dataset:{t:'23.5',end:'25',channel:'A1'}})}});
 const see=()=>({time:au.currentTime,paused:au.paused}),reach=t=>{audioTime=t;audioEvent('timeupdate');},out={};
 await click();out.start=see();reach(25);out.inside=see();reach(25.31);out.end=see();
 await au.play();reach(40);out.goesOn=see();                    // after the stop playback simply continues
 await click();out.again=see();
 $('edcompose').value='Port ten';$('edcompose').events.input();reach(25.31);out.typing=see();
 await click();au.currentTime=60;reach(61);out.jumped=see();    // a jump away leaves the part
 console.log(JSON.stringify(out));
})();
""", KNOWN + "ctx.VHF.A1=[[23.5,25]];")
    assert result["start"] == {"time": 23, "paused": False} and result["inside"] == {"time": 25, "paused": False}
    assert result["end"]["paused"] and result["goesOn"] == {"time": 40, "paused": False}
    assert result["again"] == {"time": 23, "paused": False}
    assert result["typing"]["paused"], "Typing must not let the part play on"
    assert result["jumped"] == {"time": 61, "paused": False}


def test_a_jump_leaves_a_line_being_played_and_a_line_typed_at_the_end_is_heard_again():
    result = in_multitrack(r"""
(async()=>{
 await settle();editor.state().A1.push({...cue,start:20,end:22});editor.changed();selectCue(1);
 const line=()=>$('edlist').events.click({target:{closest:s=>s==='.er'?{dataset:{id:'1'}}:s==='[data-a=play]'?{}:null}});
 const see=()=>({time:au.currentTime,paused:au.paused}),reach=t=>{audioTime=t;audioEvent('timeupdate');},out={};
 line();out.line=see();reach(22.01);out.end=see();
 line();au.currentTime=100;reach(101);out.later=see();au.pause();
 line();au.currentTime=5;reach(23);out.before=see();au.pause();
 line();editor.nudge(-3);out.step=see();reach(22.01);out.stepEnd=see();     // a step back still ends with the line
 out.top=au.again();
 au.currentTime=590;await au.play();reach(599);$('edcompose').value='Port ten';$('edcompose').events.input();au.pause();
 const c=editor.state().A1.find(c=>c.text==='Port ten'),t=au.again();out.again=[Math.round((c.start-t)*100)/100,t>500];
 au.currentTime=t;out.open=$('edcompose').value;
 console.log(JSON.stringify(out));
})();
""", KNOWN)
    assert result["line"] == {"time": 19.85, "paused": False} and result["end"]["paused"]
    assert result["later"] == {"time": 101, "paused": False} and result["before"] == {"time": 23, "paused": False}
    assert result["step"] == {"time": 16.85, "paused": False} and result["stepEnd"]["paused"]
    assert result["top"] == 0 and result["again"] == [0.3, True] and result["open"] == "Port ten"


def test_repeat_plays_a_part_again_and_again_and_a_step_back_makes_it_begin_earlier():
    result = in_multitrack(r"""
(async()=>{
 await settle();const click=()=>$('vhfseg').events.click({target:{closest:()=>({dataset:{t:'23.5',end:'25',channel:'A1'}})}});
 const see=()=>({time:au.currentTime,paused:au.paused,on:$('edcRepeat').attrs?.['aria-pressed']}),reach=t=>{audioTime=t;audioEvent('timeupdate');},out={};
 const repeat=()=>$('edcRepeat').onclick();
 await click();repeat();reach(25.31);out.again=see();reach(25.31);out.third=see();
 editor.nudge(-3);out.back=see();reach(25.31);out.earlier=see();
 repeat();reach(24);out.lastRound=see();reach(25.31);out.off=see();
 repeat();out.afterTheEnd=see();reach(25.31);out.goesRound=see();
 await click();out.otherPart=see();
 au.currentTime=60;out.jumped=see();reach(61);out.playsOn=see();
 console.log(JSON.stringify(out));
})();
""", KNOWN + "ctx.VHF.A1=[[23.5,25]];")
    looping = {"time": 23, "paused": False, "on": "true"}
    assert result["again"] == result["third"] == looping
    assert result["back"] == result["earlier"] == {**looping, "time": 20}
    assert result["lastRound"] == {"time": 24, "paused": False, "on": "false"}
    assert result["off"] == {"time": 25.31, "paused": True, "on": "false"}
    # Pressed when the part has just ended, it is that part again.
    assert result["afterTheEnd"] == result["goesRound"] == {**looping, "time": 20}
    assert result["otherPart"] == looping
    assert result["jumped"] == {"time": 60, "paused": False, "on": "false"}
    assert result["playsOn"] == {"time": 61, "paused": False, "on": "false"}


def test_a_repeated_line_follows_its_times_a_step_back_and_another_channel():
    result = in_multitrack(r"""
(async()=>{
 await settle();const own={...cue,start:20,end:22};editor.state().A1.push(own);editor.changed();selectCue(1);
 const line=()=>$('edlist').events.click({target:{closest:s=>s==='.er'?{dataset:{id:'1'}}:s==='[data-a=play]'?{}:null}}),repeat=()=>$('edcRepeat').onclick();
 const see=()=>[Math.round(au.currentTime*100)/100,au.paused,$('edcRepeat').attrs?.['aria-pressed']],reach=t=>{audioTime=t;audioEvent('timeupdate');},round=t=>{reach(t);return see();},out={};
 line();repeat();out.first=round(22.01);
 own.start=20.5;own.end=23;out.corrected=[round(22.01),round(23.01),round(23.01)];      // the end that was corrected counts from the next round on
 editor.nudge(-3);out.back=see();out.earlier=[round(23.01),round(23.01)];
 own.end=24;round(23.01);out.end=[round(23.5),round(24.01)];own.start=15;out.start=round(24.01);own.start=20.5;
 sel.value='A2';sel.events.change();out.other=[round(24.01),round(24.01)];
 $('edcompose').value='Port ten';$('edcompose').events.input();const c=editor.state().A2.find(c=>c.text==='Port ten');out.typed=[c.start>=17.35,c.start<24,round(24.01)];
 repeat();out.off=round(24.01);
 sel.value='A1';sel.events.change();line();editor.nudge(-3);out.once=round(24.01);repeat();out.again=see();repeat();round(24.01);
 line();sel.value='A2';sel.events.change();out.notRepeated=round(24.01);
 console.log(JSON.stringify(out));
})();
""", KNOWN)
    at = lambda t: [t, False, "true"]
    assert result["first"] == at(19.85) and result["corrected"] == [at(20.35)] * 3
    assert result["back"] == at(17.35) and result["earlier"] == [at(17.35)] * 2
    assert result["end"] == [at(23.5), at(17.35)] and result["start"] == at(14.85)
    # The line is on another channel than the one heard now: the same time goes on there, for what is typed on it too.
    assert result["other"] == [at(17.35)] * 2 and result["typed"] == [True, True, at(17.35)]
    assert result["off"] == [24.01, True, "false"]
    assert result["once"] == [24.01, True, "false"] and result["again"] == at(17.35)
    assert result["notRepeated"] == [24.01, False, "false"]


def test_activity_chip_play_rejection_is_shown_instead_of_unhandled():
    result = in_multitrack(r"""
(async()=>{
 await settle();au.play=()=>Promise.reject(Error('synthetic playback blocked'));
 await $('vhfseg').events.click({target:{closest:()=>({dataset:{t:'8',channel:'A1'}})}});
 console.log(JSON.stringify({time:au.currentTime,message:$('edsave').textContent,channel:sel.value}));
})();
""", KNOWN + "ctx.VHF.A1=[[8,10]];")
    assert result["time"] == 7.5 and result["channel"] == "A1"
    assert "活動段播放未完成" in result["message"] and "synthetic playback blocked" in result["message"]


def test_time_correction_invalidates_activity_clock_cache_without_moving_raw_seek():
    result = in_multitrack(r"""
(async()=>{
 await settle();const before=$('vhfseg').innerHTML;offset=30;editor.render();
 const after=$('vhfseg').innerHTML;
 await $('vhfseg').events.click({target:{closest:()=>({dataset:{t:'10',channel:'A1'}})}});
 console.log(JSON.stringify({before,after,time:au.currentTime}));
})();
""", KNOWN + "let offset=0;ctx.ofs=()=>offset;ctx.VHF.A1=[[10,12]];")
    assert "08:00:10" in result["before"] and "08:00:40" in result["after"]
    assert result["before"] != result["after"] and result["time"] == 9.5
