"""Synthetic synchronized activity-waveform UI; no source audio or network use."""

import json
import shutil

import pytest

from test_vdr_editor import HARNESS, SRC, run_node

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")


def in_multitrack(code, setup=""):
    before = r"""
ctx.channels=['A1','A2','A3','C1'];ctx.dur=600;
const changes=[],requests=[],known={},audioEvents={},pauses=[];
ctx.channelLabels={A1:'A1 駕駛臺',A2:'A2 左翼',A3:'A3 右翼',C1:'C1 VHF'};
for(const ch of ctx.channels){ctx.ENV[ch]=new Uint8Array(2400);known[ch]=new Uint8Array(2400);}
ctx.envKnown=ch=>known[ch];ctx.pending=()=>10;
ctx.requestWaveforms=(channels,a,b)=>{requests.push({channels,a,b});return Promise.resolve();};
Element.prototype.setAttribute=function(k,v){(this.attrs||(this.attrs={}))[k]=v;};
Element.prototype.dispatchEvent=function(e){if(this===sel)changes.push(this.value);if(this.events[e.type])this.events[e.type](e);};
Element.prototype.getContext=function(){
 if(this.graphics)return this.graphics;const operations=[];this.operations=operations;
 this.graphics=new Proxy({}, {get:(o,k)=>o[k]||((...args)=>operations.push({method:k,args,fill:o.fillStyle}))});return this.graphics;
};
document.body.classList.contains=k=>k==='editing';
au.addEventListener=(name,fn)=>(audioEvents[name]||(audioEvents[name]=[])).push(fn);
function audioEvent(name){for(const fn of audioEvents[name]||[])fn();}
let audioTime=0;
Object.defineProperty(au,'currentTime',{get:()=>audioTime,set:value=>{audioTime=value;audioEvent('seeked');audioEvent('timeupdate');}});
au.play=()=>{au.paused=false;audioEvent('play');return Promise.resolve();};
au.pause=()=>{pauses.push(audioTime);au.paused=true;audioEvent('pause');};
""" + setup
    harness = HARNESS.replace("const editor=Editor.init(ctx);", before + "\nconst editor=Editor.init(ctx);")
    helpers = r"""
const rows=()=> $('edwaveRows').children;
const row=ch=>rows().find(r=>r.dataset.channel===ch);
const label=ch=>row(ch).children[0],canvas=ch=>row(ch).children[1];
const range=()=>[+$('edwaveRows').dataset.start,+$('edwaveRows').dataset.end];
const clickWave=(ch,x)=>canvas(ch).events.click({clientX:x,target:canvas(ch)});
const settle=async()=>{await Promise.resolve();await Promise.resolve();};
function selectCue(id){$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(id)}})}});editor.refreshMedia();}
"""
    return run_node("const SRC=" + json.dumps(SRC) + ";\n" + harness + helpers + code)


def test_the_waveforms_go_on_while_their_panel_is_in_the_second_window():
    result = in_multitrack(r"""
(async()=>{
 await settle();
 // Moved there, its elements are no longer found in the document of the page.
 const rowsHere=$('edwaveRows'),line=$('edwaveLine'),here=document.getElementById;
 document.getElementById=id=>/^(edwave|vhfseg|waveDetails)/.test(id)?null:here(id);
 const seen=[];for(const t of [40,200]){au.currentTime=t;await settle();seen.push(rowsHere.children.map(r=>+r.children[1].dataset.cursor));}
 line.disabled='untouched';editor.refreshMedia();
 console.log(JSON.stringify({seen,line:line.disabled}));
})();
""")
    # Since 1.54.0 every redraw there ended in an error, which kept the sound from starting as well.
    assert result == {"seen": [[40] * 4, [200] * 4], "line": True}


def test_four_tracks_show_same_range_cursor_and_explicit_active_channel_before_playback():
    result = in_multitrack(r"""
(async()=>{
 await settle();console.log(JSON.stringify({channels:rows().map(r=>r.dataset.channel),
  ranges:rows().map(r=>[r.children[1].dataset.start,r.children[1].dataset.end]),
  cursors:rows().map(r=>r.children[1].dataset.cursor),active:rows().filter(r=>r.dataset.active==='true').map(r=>r.dataset.channel),
  requests,paused:au.paused,firstCanvas:canvas('A1').id,label:label('A2').children[0].textContent,nameClass:label('A2').children[0].className}));
})();
""")
    assert result["channels"] == ["A1", "A2", "A3", "C1"]
    assert result["ranges"] == [["0", "60"]] * 4 and result["cursors"] == ["0"] * 4
    assert result["active"] == ["A1"] and result["paused"]
    assert result["requests"] == [{"channels": result["channels"], "a": 0, "b": 60}]
    # The name is its own one-line span (#78).
    assert result["firstCanvas"] == "edwave" and result["label"] == "A2 左翼" and result["nameClass"] == "wave-name"


def test_six_tracks_are_created_without_fixed_four_track_assumptions():
    result = in_multitrack(r"""
(async()=>{await settle();console.log(JSON.stringify({channels:rows().map(r=>r.dataset.channel),requested:requests[0].channels}));})();
""", "ctx.channels.push('A4','C2');for(const ch of ['A4','C2']){ctx.ENV[ch]=new Uint8Array(2400);known[ch]=new Uint8Array(2400);}")
    assert result["channels"] == ["A1", "A2", "A3", "C1", "A4", "C2"]
    assert result["requested"] == result["channels"]


@pytest.mark.parametrize("playing", [False, True])
def test_label_switch_keeps_time_viewport_and_playing_state(playing):
    result = in_multitrack(r"""
(async()=>{
 await settle();au.currentTime=25;const before=range();label('A2').onclick();await settle();
 console.log(JSON.stringify({selected:sel.value,time:au.currentTime,paused:au.paused,before,after:range(),changes,
 active:rows().filter(r=>r.dataset.active==='true').map(r=>r.dataset.channel),pauses}));
})();
""", "au.paused=" + ("false" if playing else "true") + ";")
    assert result["selected"] == "A2" and result["time"] == 25
    assert result["paused"] is (not playing) and result["pauses"] == []
    assert result["before"] == result["after"] == [0, 60]
    assert result["changes"] == ["A2"] and result["active"] == ["A2"]


@pytest.mark.parametrize("playing", [False, True])
def test_click_same_x_on_different_tracks_selects_same_time_without_mixing_or_autoplay(playing):
    result = in_multitrack(r"""
(async()=>{
 await settle();clickWave('A3',150);const first=au.currentTime;clickWave('C1',150);await settle();
 console.log(JSON.stringify({first,last:au.currentTime,selected:sel.value,paused:au.paused,changes,pauses,
 cursor:rows().map(r=>r.children[1].dataset.cursor)}));
})();
""", "au.paused=" + ("false" if playing else "true") + ";")
    assert result["first"] == result["last"] == 30
    assert result["selected"] == "C1" and result["paused"] is (not playing)
    assert result["changes"] == ["A3", "C1"] and result["pauses"] == []
    assert result["cursor"] == ["30"] * 4


def test_selecting_far_sentence_while_paused_frames_its_boundaries_without_seeking_then_label_preserves_frame():
    result = in_multitrack(r"""
(async()=>{
 await settle();editor.state().A1.push({...cue,start:100,end:104});editor.changed();selectCue(1);
 const framed=range();editor.refreshMedia();const repaint=range();label('A2').onclick();
 const switched=range();au.currentTime=200;const sought=range();
 console.log(JSON.stringify({framed,repaint,switched,sought,time:au.currentTime,paused:au.paused,
  shared:rows().map(r=>[r.children[1].dataset.start,r.children[1].dataset.end])}));
})();
""")
    assert result["framed"] == result["repaint"] == result["switched"] == [98, 106]
    assert result["sought"] == [188, 248] and result["time"] == 200 and result["paused"]
    assert result["shared"] == [["188", "248"]] * 4


def test_only_active_track_can_drag_selected_sentence_and_the_edit_leaves_no_mark():
    result = in_multitrack(r"""
(async()=>{
 await settle();editor.state().A1.push({...cue,start:100,end:104});editor.changed();selectCue(1);
 const inactive=canvas('A2');inactive.events.mousedown({clientX:75,target:inactive,preventDefault(){}});
 listeners.mousemove({clientX:94});listeners.mouseup();const ignored=editor.state().A1[0].start;
 const activeCanvas=canvas('A1');activeCanvas.events.mousedown({clientX:75,target:activeCanvas,preventDefault(){}});
 listeners.mousemove({clientX:93.75});listeners.mouseup();
 console.log(JSON.stringify({ignored,start:editor.state().A1[0].start,status:editor.state().A1[0].st,
  time:au.currentTime,selected:sel.value,range:range(),dirty:editor.dirty()}));
})();
""")
    assert result == {"ignored": 100, "start": 100.5, "status": 1, "time": 0,
                      "selected": "A1", "range": [98, 106], "dirty": True}


def test_visible_range_requests_are_deduplicated_and_obsolete_completion_cannot_clear_new_status():
    result = in_multitrack(r"""
(async()=>{
 editor.refreshMedia();editor.refreshMedia();const initial=requests.length;
 au.currentTime=200;au.currentTime=400;const afterSeek=requests.length;
 deferred[0].resolve();await settle();const stillWorking=$('edwaveStatus').textContent;
 deferred[2].resolve();await settle();const done=$('edwaveStatus').textContent;
 editor.refreshMedia();console.log(JSON.stringify({initial,afterSeek,final:requests.length,range:range(),stillWorking,done}));
})();
""", "const deferred=[];ctx.requestWaveforms=(channels,a,b)=>{requests.push({channels,a,b});return new Promise((resolve,reject)=>deferred.push({resolve,reject}));};")
    assert result["initial"] == 1 and result["afterSeek"] == result["final"] == 3
    assert result["range"] == [388, 448]
    assert "正在建立" in result["stillWorking"] and "已處理" in result["done"]


def test_zoom_and_resize_share_range_and_decode_failure_is_visible_not_silence():
    result = in_multitrack(r"""
(async()=>{
 await settle();$('edwaveScale').value='300';$('edwaveScale').onchange();await settle();listeners.resize();
 console.log(JSON.stringify({range:range(),shared:rows().map(r=>[r.children[1].dataset.start,r.children[1].dataset.end]),
  status:$('edwaveStatus').textContent,unknown:rows().map(r=>+r.dataset.unknown),requests:requests.length}));
})();
""", "ctx.requestWaveforms=(channels,a,b)=>{requests.push({channels,a,b});return Promise.reject(Error('synthetic codec failure'));};")
    assert result["range"] == [0, 300] and result["shared"] == [["0", "300"]] * 4
    assert "synthetic codec failure" in result["status"] and all(result["unknown"])
    assert result["requests"] == 2


def test_the_range_menu_names_what_is_shown_and_any_length_widens_a_framed_line():
    result = in_multitrack(r"""
(async()=>{
 await settle();const seen=[],see=()=>seen.push([$('edwaveScale').value,...range(),$('edwaveLine').disabled]);
 const pick=async v=>{$('edwaveScale').value=v;$('edwaveScale').onchange();await settle();see();};
 see();await pick('30');
 editor.state().A1.push({...cue,start:100,end:102});editor.changed();selectCue(1);await settle();see();
 await pick('30');await pick('line');
 au.currentTime=200;await settle();see();
 console.log(JSON.stringify(seen));
})();
""")
    whole, half, framed = result[0], result[1], ["line", 98, 104, False]
    assert whole[0] == "60" and whole[2] - whole[1] == 60 and whole[3] is True
    assert half[0] == "30" and half[2] - half[1] == 30
    assert result[2] == framed
    assert result[3][0] == "30" and result[3][2] - result[3][1] == 30
    assert result[4] == framed
    assert result[5][0] == "30" and result[5][1] <= 200 <= result[5][2]


def test_the_times_on_the_waveform_are_clock_times_that_do_not_cover_each_other():
    result = in_multitrack(r"""
(async()=>{
 editor.state().A1.push({...cue,id:11,start:0,end:.5},{...cue,id:12,start:20.26,end:21});editor.changed();await settle();
 const times=id=>{canvas('A1').operations.length=0;selectCue(id);
  return canvas('A1').operations.filter(o=>o.method==='fillText'&&/^[起迄]/.test(o.args[0])).slice(-2).map(o=>o.args.slice(0,2));};
 console.log(JSON.stringify([times(11),times(12)]));
})();
""", "const plain=Element.prototype.getContext;Element.prototype.getContext=function(){const g=plain.call(this);g.measureText=t=>({width:9*t.length});return g;};")
    edge, middle = result
    # No room before the start of the recording: the end is written after the start.
    assert [t for t, x in edge] == ["起08:00:00.0", "迄08:00:00.5"] and edge[1][1] >= edge[0][1] + 9 * len(edge[0][0])
    assert [t for t, x in middle] == ["起08:00:20.3", "迄08:00:21.0"] and middle[1][1] >= middle[0][1] + 9 * len(middle[0][0])


def test_known_gaps_are_painted_after_unknown_and_keep_hatched_missing_record_label():
    result = in_multitrack(r"""
(async()=>{
 await settle();const c=canvas('A1'),texts=c.operations.filter(o=>o.method==='fillText').map(o=>o.args[0]);
 console.log(JSON.stringify({texts,gaps:row('A1').dataset.gaps,unknown:row('A1').dataset.unknown}));
})();
""", "ctx.gaps=ch=>ch==='A1'?[[10,40]]:[];")
    assert "尚未分析" in result["texts"] and "缺段" in result["texts"]
    assert result["texts"].index("尚未分析") < result["texts"].index("缺段")
    assert result["gaps"] == "1" and int(result["unknown"]) > 0


def test_wave_helpers_clamp_edges_without_negative_time_or_mismatched_x_mapping():
    result = run_node("const E=require(" + json.dumps(SRC + "/editor.js") + r""");
console.log(JSON.stringify({start:E.waveWindow(0,60,600),end:E.waveWindow(599,60,600),short:E.waveWindow(0,60,20),
 left:E.waveTimeAt([98,106],-50,0,300,600),middle:E.waveTimeAt([98,106],150,0,300,600),right:E.waveTimeAt([98,106],400,0,300,600)}));
""")
    assert result == {"start": [0, 60], "end": [540, 600], "short": [0, 20],
                      "left": 98, "middle": 102, "right": 106}


def test_sorted_gap_and_activity_windows_match_arbitrary_lists_including_endpoints():
    setup = """
ctx.VHF={A1:Array.from({length:120},(_,i)=>[5*i,5*i+2])};
const holes=Array.from({length:1200},(_,i)=>[.5*i,.5*i+.12]);
ctx.gaps=()=>holes;
for(let i=0;i<known.A1.length;i+=3)known.A1[i]=1;
"""
    run = r"""
(async()=>{
 const log=[];
 for(const s of [0,30,55.25,70,315,530.1,599.99,25]){
  audioTime=s;audioEvent('timeupdate');await settle();
  log.push(JSON.parse(JSON.stringify([$('edstrip').dataset,$('vhfseg').dataset,$('vhfseg').innerHTML,
    row('A1').dataset,range()])));
 }
 console.log(JSON.stringify(log));
})();
"""
    linear = in_multitrack(run, setup)
    assert in_multitrack(run, setup + "ctx.orderedIntervals=true;") == linear
    assert all(int(frame[1]["gaps"]) and int(frame[1]["total"]) for frame in linear)


def test_hours_long_dropouts_keep_every_visible_hatch_at_its_original_coordinate():
    result = in_multitrack(r"""
(async()=>{
 const strip=$('edstrip'),g=strip.getContext();g.canvas=strip;
 const assert=require('node:assert/strict');
 const [start,end]=holes[0];let count=0;
 for(const t of [start-30,start,start+.5,start+29.99999,start+30.4,start+32.8,
                 start+35+1e-8,start+35-1e-8,90000.125,end-.5,end,end+30]){
  strip.operations.length=0;audioTime=t;audioEvent('timeupdate');
  const W=strip.width,H=strip.height,a=t-30,b=t+30,X=s=>(s-a)/(b-a)*W;
  const wanted=[];
  if(start<=b&&end>=a)for(let x=X(start)-H;x<X(end);x+=12){
   if(x+H>=-4&&x<=W+4)wanted.push([x,H]);
  }
  const lines=strip.operations.filter(o=>o.method==='moveTo').map(o=>o.args);
  assert.deepEqual(lines,wanted);count+=lines.length;
 }
 console.log(JSON.stringify(count));
})();
""", "const holes=[[18000.12345,194400.6789]];ctx.dur=216000;ctx.gaps=()=>holes;")
    assert 0 < result < 2000


def test_unchanged_waveform_reuse_preserves_the_complete_paint_sequence():
    # Treat a full-size opaque copy as replay of the original draw operations.
    # Check every frame against the same actions with no backing canvas.
    setup = r"""
const crypto=require('node:crypto');
const holes=[[8,17]],frames=[];
let copies=0,offset=0;
ctx.gaps=ch=>ch==='A1'?holes:[];
ctx.ofs=()=>offset;
for(const ch of ctx.channels){
 known[ch].fill(1,0,180);
 for(let k=0;k<2400;k++)ctx.ENV[ch][k]=k&255;
}
Element.prototype.getContext=function(){
 if(this.graphics)return this.graphics;
 const el=this;
 const g={canvas:useCache?el:null,globalAlpha:1,measureText:()=>({width:90}),
  clearRect(){el.ops=[];this.globalAlpha=1},
  fillRect(...args){el.ops.push(['rect',this.fillStyle,this.globalAlpha,...args])},
  fillText(...args){el.ops.push(['text',this.font,this.fillStyle,...args])},
  drawImage(from,x,y,...extra){
   if(x||y||extra.length||el.width!==from.width||el.height!==from.height)throw Error('resampling');
   if(el.dataset.channel)copies++;
   el.ops=from.ops.slice();
  }};
 for(const name of ['save','restore','beginPath','rect','clip','moveTo','lineTo','stroke','strokeRect']){
  g[name]=(...args)=>el.ops.push([name,...args]);
 }
 return this.graphics=g;
};
"""
    actions = r"""
(async()=>{
 function capture(){
  frames.push(rows().map(r=>[r.dataset,r.children[1].dataset,r.children[1].ops]).map(data=>
   crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex')));
 }
 await settle();capture();
 for(let t=1;t<=6;t++){au.currentTime=t;capture();}
 ctx.ENV.A1[0]++;known.A3[239]=1;editor.refreshMedia();capture();
 holes[0][1]=12;offset=5.4;editor.refreshMedia();capture();
 ctx.ENV.A1=ctx.ENV.A1.slice(0,107);known.A1=known.A1.slice(0,200);editor.refreshMedia();capture();
 canvas('A3').clientWidth=501;listeners.resize();capture();
 editor.state().A1.push({...cue,start:6,end:9});selectCue(1);capture();
 editor.state().A1[0].end=10;editor.refreshMedia();capture();
 au.currentTime=9;capture();label('A2').onclick();capture();
 const sizes=rows().map(r=>[r.children[1].clientWidth,r.children[1].clientHeight]);
 for(const r of rows())r.children[1].clientWidth=r.children[1].clientHeight=0;
 editor.refreshMedia();capture();
 const before=copies;
 au.currentTime=12;capture();
 const folded=copies-before;
 ctx.ENV.A1[4]++;known.A2[121]=1;editor.refreshMedia();capture();
 rows().forEach((r,i)=>{[r.children[1].clientWidth,r.children[1].clientHeight]=sizes[i]});
 $('waveDetails').open=true;$('waveDetails').events.toggle();capture();
 au.currentTime=400;await settle();capture();
 console.log(JSON.stringify({frames,copies,folded,channels:rows().length}));
})();
"""
    cold = in_multitrack(actions, 'const useCache=false;\n' + setup)
    warm = in_multitrack(actions, 'const useCache=true;\n' + setup)
    assert cold['copies'] == 0 and warm['copies'] > 40
    assert cold['folded'] == 0 and warm['folded'] == warm['channels']
    assert warm['frames'] == cold['frames']
