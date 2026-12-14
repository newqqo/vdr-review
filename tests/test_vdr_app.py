"""Source identity and delivery regressions; synthetic data only."""
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
from build import main  # noqa: E402


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_recording_identity_covers_middle_audio_and_all_logs_but_not_root_name():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("async function recordingIdentity(")
    end = source.index("\n$('loadbtn').onclick", start)
    code = "const VDR=require(" + json.dumps((ROOT / "scripts/vdr_review/src/vdr.js").as_posix()) + ");" + """
const crypto=require('node:crypto');
const sha256=async data=>crypto.createHash('sha256').update(Buffer.from(data)).digest('hex');
function file(path,text,start=0,codec='g726'){
 const b=Buffer.from(text);return {path,start,codec,size:b.length,file:{size:b.length,
 arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)}};
}
function recording(root='copy',middle='middle',log='navigation'){
 return {audio:{A1:[file(root+'/Audio/202610230900/A1000000.dat','first'),
 file(root+'/Audio/202610230900/A1010000.dat',middle,60000),
 file(root+'/Audio/202610230900/A1020000.dat','last',120000)]},
 logs:[file(root+'/Log/202610230900/L0000000.log',log,0,'log')]};
}
""" + source[start:end] + """
(async()=>{
 const progress=[],a=recording(),base=await recordingIdentity(a,(n,t)=>progress.push([n,t]));
 const renamed=await recordingIdentity(recording('different-copy-nameLog'),()=>{});
 const changed=await recordingIdentity(recording('copy','MIDDLE'),()=>{});
 const navChanged=await recordingIdentity(recording('copy','middle','NAVIGATION'),()=>{});
 const reversed=recording();reversed.audio.A1.reverse();
 const order=await recordingIdentity(reversed,()=>{});
 console.log(JSON.stringify({base,renamed,changed,navChanged,order,progress,
 allHashes:[...a.audio.A1,...a.logs].every(f=>/^[a-f0-9]{64}$/.test(f.sha256))}));
})();
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True,
                          text=True, encoding="utf-8")
    data = json.loads(proc.stdout)
    assert data["base"] == data["renamed"] == data["order"]
    assert data["base"] != data["changed"]
    assert data["base"] != data["navChanged"]
    assert data["allHashes"]
    assert data["progress"] == [[1, 4], [2, 4], [3, 4], [4, 4]]


def test_colleague_package_only_contains_local_html_and_instructions(tmp_path):
    html = tmp_path / "tool.html"
    package = tmp_path / "colleague.zip"
    assert main(["--out", str(html), "--package", str(package)]) == 0
    with zipfile.ZipFile(package) as zf:
        assert zf.testzip() is None
        assert set(zf.namelist()) == {"開啟VDR核聽工具.html", "使用說明.txt"}
        assert zf.read("開啟VDR核聽工具.html") == html.read_bytes()
        guide = zf.read("使用說明.txt").decode("utf-8-sig")
        assert "不需 Python" in guide
        # Updating means saving over this same file; a copy under another name stays the old version.
        assert "取代「開啟VDR核聽工具.html」" in guide and guide.count("save the new version over this HTML file") == 1
    text = html.read_text(encoding="utf-8")
    assert "VDRProject" in text and "VDRMedia" in text
    assert "evtdate" in text and "exBundle" in text
    assert "tileConsent" not in text
    assert "layers: [BY_KEY[baseKey]]" in text
    assert "https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}" in text
    assert 'value="8" min="-12" max="14"' in text


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_four_hour_multichannel_window_is_indexed_without_whole_pcm():
    stream = (ROOT / "scripts/vdr_review/src/stream.js").as_posix()
    code = f"""
global.DSP={{ENV_RATE:20}};
const M=require('{stream}'),audio={{}};
for(let i=1;i<=6;i++)audio['A'+i]=Array.from({{length:240}},(_,m)=>
 ({{start:m*60000,duration:60,rate:14000,codec:'g726',path:'A'+i+'/'+m,file:{{size:1}}}}));
const s=M.createStore({{audio,W0:0,W1:14400000}});
console.log(JSON.stringify({{duration:s.duration,channels:Object.keys(s.channels).length,
 hasPcm:Object.values(s.channels).some(c=>'pcm' in c||'blob' in c),stats:s.stats()}}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True,
                          text=True, encoding="utf-8")
    result = json.loads(proc.stdout)
    assert result["duration"] == 14400 and result["channels"] == 6
    assert result["hasPcm"] is False
    assert result["stats"]["cacheBytes"] == 0


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_visible_waveform_requests_deduplicate_and_cancel_obsolete_views():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("  let waveformRequest = null;")
    end = source.index("  function setCh()", start)
    code = """
const CHS={A1:{},A2:{}},DUR=120,calls=[],listeners={};
const window={addEventListener:(type,fn)=>listeners[type]=fn};
const store={ensureEnvelopes:(channels,start,end,options)=>{
 calls.push({channels,start,end,signal:options.signal});return Promise.resolve({});
}};
""" + source[start:end] + """
(async()=>{
 const first=requestWaveforms(['A2','A1','A1','invalid'],-10,20);
 const same=requestWaveforms(['A1','A2'],0,20);
 const second=requestWaveforms(['A2'],60,200);
 const invalid=await requestWaveforms(['invalid'],0,30);
 const beforeUnload=calls.map(c=>c.signal.aborted);
 listeners.pagehide();
 console.log(JSON.stringify({same:first===same,different:first!==second,invalid,
  beforeUnload,afterUnload:calls.map(c=>c.signal.aborted),
  ranges:calls.map(c=>({channels:c.channels,start:c.start,end:c.end}))}));
})();
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True,
                          text=True, encoding="utf-8")
    result = json.loads(proc.stdout)
    assert result["same"] and result["different"]
    assert result["invalid"] is None
    assert result["beforeUnload"] == [True, False]
    assert result["afterUnload"] == [True, True]
    assert result["ranges"] == [
        {"channels": ["A1", "A2"], "start": 0, "end": 20},
        {"channels": ["A2"], "start": 60, "end": 120},
    ]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_activity_candidates_include_mic_channels_and_only_refresh_changed_channel():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("  function refreshActivity(ch) {")
    end = source.index("  refreshActivity();", start)
    code = """
const CHS={},VHF={},calls=[];
for(const name of ['A1','A2','A3','C1'])
 CHS[name]={env:{name},envKnown:{name,known:true}};
const DSP={segments:(env,threshold,gap,minDur,known)=>{
 calls.push({name:env.name,threshold,gap,minDur,known:known===CHS[env.name].envKnown});
 return [[calls.length,calls.length+1]];
}};
""" + source[start:end] + """
refreshActivity();
const initial=Object.keys(VHF),before=Object.fromEntries(Object.entries(VHF));
refreshActivity('A2');refreshActivity('missing');
console.log(JSON.stringify({initial,calls,changed:Object.keys(VHF).filter(k=>VHF[k]!==before[k])}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True,
                          text=True, encoding="utf-8")
    result = json.loads(proc.stdout)
    assert result["initial"] == ["A1", "A2", "A3", "C1"]
    assert [c["name"] for c in result["calls"]] == ["A1", "A2", "A3", "C1", "A2"]
    assert all(c["known"] and c["threshold"] == 64 and c["gap"] == 1.5
               and c["minDur"] == 0.5 for c in result["calls"])
    assert result["changed"] == ["A2"]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_ais_files_are_read_once_and_parsed_again_when_the_zone_changes():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("$('tz').addEventListener('change'")
    end = source.index("// ---------- 4.", start)
    code = """
const crypto=require('node:crypto');
const AISCSV=require(""" + json.dumps((ROOT / "scripts/vdr_review/src/gatehouse.js").as_posix()) + """);
const sha256=async data=>crypto.createHash('sha256').update(Buffer.from(data)).digest('hex');
const nodes={},$=id=>nodes[id]||(nodes[id]={value:'',disabled:false,hidden:false,addEventListener(type,fn){this['on'+type]=fn;}});
const S={csv:null,csvNames:[],csvSources:[],canLoad:true};
let TZ=0;const html=(id,render)=>{$(id).html=render();},text=()=>{},esc=String,tr=k=>k,errHTML=String,errorText=e=>e.stack;
const parseDT=()=>null,fmtDT=String,setWindowFromEvent=()=>{};
""" + source[start:end] + """
(async()=>{
 const csv='MMSI,Timestamp,Latitude,Longitude\\n999000001,2026-01-01 08:00:00,22.5,120.25\\n';
 const bytes=Buffer.from(csv);let reads=0;
 const file={name:'track.csv',size:bytes.length,
  arrayBuffer:async()=>{reads++;return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);},
  text:async()=>{reads++;return csv;},stream:()=>{throw new Error('unexpected stream read');}};
 $('tz').value='0';await $('fcsv').onchange({target:{files:[file]}});
 const atZero=S.csv?.tracks['999000001'][0][0];
 $('tz').value='8';$('tz').onchange();
 const atEight=S.csv?.tracks['999000001'][0][0];
 console.log(JSON.stringify({reads,atZero,atEight,summary:$('csvsum').html,hash:S.csvSources[0]?.sha256,expected:await sha256(bytes)}));
})();
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    data = json.loads(proc.stdout)
    # The recorded hash must describe the very bytes that were parsed.
    assert data["reads"] == 1 and data["hash"] == data["expected"]
    # Zone-less timestamps follow the zone field, also after the file was imported.
    assert data["atZero"] == 1767254400000 and data["atEight"] == 1767254400000 - 8 * 3600000
    assert "csvSummary" in data["summary"]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_ais_source_choice_keeps_vdr_and_gatehouse_tracks_apart():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("function aisTrack(")
    end = source.index(chr(10) + "}" + chr(10), start) + 3
    code = source[start:end] + """
const v=[[0,1,1]],g=[[5,2,2]],sources={vdr:{'1':v,'2':v},gatehouse:{'1':g,'3':g}};
const pick=(m,mode)=>{const t=aisTrack(sources,m,mode);return t===v?'vdr':t===g?'gatehouse':t;};
console.log(JSON.stringify(Object.fromEntries(['1','2','3','4'].map(m=>[m,['vdr-first','vdr','gatehouse'].map(mode=>pick(m,mode))]))));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    # VDR shares the recording's clock, so it wins by default; the two are never merged.
    assert json.loads(proc.stdout) == {
        "1": ["vdr", "vdr", "gatehouse"], "2": ["vdr", "vdr", None],
        "3": ["gatehouse", None, "gatehouse"], "4": [None, None, None]}
    main = source[source.index("async function startMain("):]
    assert ".concat(inWin)" not in main and "aisTrack(aisSources" in main
    assert "ais_source: $('aisSource').value" in main



@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_other_vessel_track_keeps_the_report_on_each_side_of_the_window_for_interpolation():
    # Clipping to the window left the first and last seconds without a hull distance.
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("const OTHER_MAX_GAP_MS")
    end = source.index(chr(10) + "}" + chr(10), source.index("function windowTrack(")) + 3
    dsp = (ROOT / "scripts/vdr_review/src/dsp.js").as_posix()
    code = "const DSP=require(" + json.dumps(dsp) + ");\n" + source[start:end] + """
const W0=100000,W1=W0+600000,track=[];for(let t=W0-65000;t<=W1+65000;t+=10000)track.push([t,22+t/1e9,120,0,0,0]);
const kept=windowTrack(track,W0,W1),edge=t=>!!DSP.interp(kept,t,OTHER_MAX_GAP_MS);
const sparse=[[W0-120000,22,120],[W0+5000,22,120],[W1+200000,22,120]];
console.log(JSON.stringify({first:kept[0][0]-W0,last:kept.at(-1)[0]-W1,start:edge(W0),end:edge(W1),
 sparse:windowTrack(sparse,W0,W1).map(r=>r[0]-W0),before:windowTrack([[W0-1000,0,0]],W0,W1),
 apart:windowTrack([[W0-30000,0,0],[W1+30000,0,0]],W0,W1),
 short:windowTrack([[W0-10000,0,0],[W0+30000,0,0]],W0,W0+20000)?.length}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    result = json.loads(proc.stdout)
    assert result["first"] == -5000 and result["last"] == 5000   # one report on each side, no more
    assert result["start"] and result["end"]
    assert result["sparse"] == [5000]                            # reports over 60 s away cannot bracket the window
    # A lone report outside the window is not data for that source; a close pair around a short window is.
    assert result["before"] is None and result["apart"] is None and result["short"] == 2
    assert "VDR.navNearestAt(nav, 'hdg'" in source and "navSampleAt(nav, 'hdg', sec * 1000, 2000)" not in source


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_load_window_summary_names_the_full_recording_and_gates_the_event_span():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("function windowLength(")
    end = source.index(chr(10) + "}" + chr(10), source.index("function setWindowFromEvent(")) + 3
    code = """
const nodes={},$=id=>nodes[id]||(nodes[id]={value:'',disabled:false});
const t0=Date.UTC(2026,0,1,8,0,0),S={cover:[t0,t0+90*60000]};let TZ=8*3600;
const fmtDT=t=>new Date(t+TZ*1000).toISOString().slice(0,19).replace('T',' ');
const parseDT=s=>{const t=Date.parse(s.replace(' ','T')+'Z');return Number.isFinite(t)?t-TZ*1000:null;};
const tr=(k,p)=>k+'('+Object.values(p||{}).join(',')+')',esc=String,errHTML=String,errorText=e=>e.message;
let shown='';const text=(id,k,p)=>{shown=tr(k,p);},html=(id,render)=>{shown=render();};
const VDRMedia={eventWindow:()=>[t0+20*60000,t0+80*60000]};
""" + source[start:end] + """
const run=(evt,wend)=>{$('evt').value=evt;$('wstart').value=fmtDT(S.cover[0]);$('wend').value=wend??fmtDT(S.cover[1]);
 setWindowFromEvent();return {shown,spanDisabled:$('span').disabled};};
console.log(JSON.stringify({whole:run(''),custom:run('',fmtDT(t0+45*60000)),event:run('16:30')}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    data = json.loads(proc.stdout)
    # Without an incident time the whole recording loads, the summary says so, and the span is off.
    assert data["whole"] == {"shown": "loadWindowWhole(2026-01-01 16:00:00,2026-01-01 17:30:00,+8,hoursMinutes(1,30))", "spanDisabled": True}
    assert data["custom"] == {"shown": "loadWindowCustom(2026-01-01 16:00:00,2026-01-01 16:45:00,+8,minutesOnly(45))", "spanDisabled": True}
    assert data["event"]["shown"].startswith("loadWindowMinutes(") and data["event"]["spanDisabled"] is False


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_timeline_ticks_follow_the_local_clock_and_stay_readable():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("const SEEK_INSET")
    end = source.index(chr(10) + "}" + chr(10), start) + 3
    code = source[start:end] + """
const six=seekTicks(21600,1300,8*3600+7*60),short=seekTicks(5400,1300,0),narrow=seekTicks(5400,500,0);
console.log(JSON.stringify({six:{step:six.step,first:six.times[0],count:six.times.length},short:{step:short.step,first:short.times[0]},narrow:narrow.step}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    data = json.loads(proc.stdout)
    # A 6-hour recording starting 08:07 local gets half-hour ticks on the clock: 08:30, 09:00, ...
    assert data["six"] == {"step": 1800, "first": 23 * 60, "count": 12}
    assert data["short"] == {"step": 300, "first": 0} and data["narrow"] == 900


def test_transcript_panel_fits_the_window_and_has_a_compact_view():
    html = (ROOT / "scripts/vdr_review/src/app.html").read_text(encoding="utf-8")
    # The typing box must stay on screen on a 768-pixel-high laptop: the list shrinks, not the page.
    assert "#edpanel{max-height:calc(100vh - 108px)}" in html and "#edpanel>#edlist{flex:1 1 auto" in html
    assert 'id="edcompact"' in html and "#edlist.compact .er" in html
    assert '<canvas id="seekmap"' in html


@pytest.mark.skipif(not NODE, reason="node is not installed")
@pytest.mark.parametrize("name", sorted(path.name for path in (ROOT / "scripts/vdr_review/src").glob("*.js")))
def test_every_source_module_parses(name):
    # Most tests run extracted snippets, so a syntax error elsewhere in a module would otherwise go unnoticed.
    subprocess.run([NODE, "--check", str(ROOT / "scripts/vdr_review/src" / name)], check=True, capture_output=True)


def test_source_pickers_are_real_keyboard_buttons():
    import re
    html = (ROOT / "scripts/vdr_review/src/app.html").read_text(encoding="utf-8")
    app = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    # A label around a hidden file input cannot be reached with Tab, so each picker is a button.
    assert not re.search(r"<label[^>]*>(?:(?!</label>).)*type=\"file\"", html, re.S)
    for button in ("fdirBtn", "fcsvBtn"):
        assert f'<button type="button" id="{button}"' in html
    assert "$('fcsvBtn').onclick = () => $('fcsv').click();" in app
    # Chrome and Edge get the folder picker that can be remembered; other browsers keep the folder input.
    assert "$('fdirBtn').onclick = () => { if (VDRLocal.canRemember()) pickFolder(); else $('fdir').click(); };" in app


APP_STUBS = """
const storage=new Map(Object.entries(INITIAL));
const localStorage={get length(){return storage.size;},key:i=>[...storage.keys()][i]??null,getItem:k=>storage.has(k)?storage.get(k):null,
 setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
const nodes={},$=id=>nodes[id]||(nodes[id]={value:'photo'});
const prompts=[],confirm=m=>{prompts.push(m);return ANSWER;};
let shown='';const tr=(k,p)=>k+JSON.stringify(p||{}),text=(id,k,p)=>{shown=k+JSON.stringify(p||{});};
"""


def run_app_snippet(code, initial, answer=True):
    stubs = APP_STUBS.replace("INITIAL", json.dumps(initial)).replace("ANSWER", json.dumps(answer))
    proc = subprocess.run([NODE, "-e", stubs + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(proc.stdout)


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_basemap_is_chosen_before_loading_and_remembered():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    snippet = source[source.index("// 底圖在載入前選好並記住"):source.index("// 只清案件暫存")]
    code = snippet + """
const first=$('basemap').value;$('basemap').value='emap';$('basemap').onchange();
console.log(JSON.stringify({first,stored:storage.get('vdrreview:basemap')}));
"""
    assert run_app_snippet(code, {"vdrreview:basemap": "blank"}) == {"first": "blank", "stored": "emap"}
    assert run_app_snippet(code, {"vdrreview:basemap": "elsewhere"})["first"] == "photo"
    main = source[source.index("async function startMain("):]
    # The map starts on the chosen layer, so "no basemap" never requests a tile, and later changes are kept.
    assert "layers: [BY_KEY[baseKey]]" in main and "rememberBasemap(e.layer === photo" in main
    html = (ROOT / "scripts/vdr_review/src/app.html").read_text(encoding="utf-8")
    loadpane = html[html.index('<section id="loadpane"'):html.index("</section>")]
    assert '<select id="basemap">' in loadpane and 'value="blank"' in loadpane


@pytest.mark.skipif(not NODE, reason="node is not installed")
@pytest.mark.parametrize("failure", ["blockedStore", "refusedKey", "indexError", "editorError"])
def test_failed_cache_removal_never_reports_success(failure):
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    snippet = source[source.index("// 只清案件暫存"):source.index("// 精簡顯示：每句一行")]
    code = """
const mode="FAILURE", renderRecent=async()=>{};
const activeEditor={stopCache:()=>mode!=="editorError"};
const VDRLocal={counts:async()=>({folders:1,indexes:1}),
  clearAll:async()=>{if(mode==="indexError") throw Error("denied")}};
if(mode==="refusedKey") localStorage.removeItem=()=>{};
if(mode==="blockedStore") localStorage.key=()=>{throw Error("denied")};
""".replace("FAILURE", failure) + snippet + """
(async()=>{await $('clearCaches').onclick(); console.log(JSON.stringify(shown));})();
"""
    assert run_app_snippet(code, {"vdrreview4:synthetic:2000-01-01": "{}"}) == "clearFailed{}"


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_clearing_case_copies_keeps_preferences_and_stops_the_open_case():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    snippet = source[source.index("// 只清案件暫存"):source.index("// 精簡顯示：每句一行")]
    initial = {"vdrreview4:" + "a" * 64 + ":2026-01-01": "{}", "vdrreview4:" + "a" * 64 + ":2026-01-01_sugg": "{}",
               "vdrreview4:" + "b" * 64 + ":2026-01-02": "{}", "vdrreview:SYNTHETIC:2026-01-01T00:00:00.000Z": "{}",
               "vdrreview:SYNTHETIC:2026-01-01T00:00:00.000Z:extra": "{}", "vdrreview:locale": "en",
               "vdrreview:compact": "1", "vdrreview:basemap": "blank", "unrelated": "x"}
    # Remembered folders and recording indexes live in IndexedDB and are cleared with the case copies.
    code = ("let stopped=0,rendered=0,local=LOCAL;let activeEditor=OPEN?{stopCache(){stopped++;}}:null;"
            "const renderRecent=()=>{rendered++;};"
            "const VDRLocal={counts:async()=>({...local}),clearAll:async()=>{const before={...local};local={folders:0,indexes:0};return before;}};"
            + snippet + """
(async()=>{await $('clearCaches').onclick();
console.log(JSON.stringify({left:[...storage.keys()].sort(),prompts,shown,stopped,local,rendered}));})();
""")
    none = json.dumps({"folders": 0, "indexes": 0})
    remembered = json.dumps({"folders": 2, "indexes": 3})
    closed = run_app_snippet(code.replace("OPEN", "false").replace("LOCAL", remembered), initial)
    assert closed["left"] == ["unrelated", "vdrreview:basemap", "vdrreview:compact", "vdrreview:locale"]
    assert closed["prompts"] == ['clearAllConfirm{"count":3,"folders":2}'] and closed["shown"] == 'clearAllDone{"count":3,"folders":2}'
    assert closed["local"] == {"folders": 0, "indexes": 0} and closed["rendered"] == 1
    opened = run_app_snippet(code.replace("OPEN", "true").replace("LOCAL", none), initial)
    assert opened["stopped"] == 1 and opened["shown"] == 'clearAllDoneOpen{"count":3,"folders":0}'
    declined = run_app_snippet(code.replace("OPEN", "false").replace("LOCAL", remembered), initial, answer=False)
    assert len(declined["left"]) == len(initial) and declined["shown"] == "" and declined["local"] == {"folders": 2, "indexes": 3}
    empty = run_app_snippet(code.replace("OPEN", "false").replace("LOCAL", none), {"vdrreview:locale": "en"})
    assert empty["prompts"] == [] and empty["shown"] == "clearAllNone{}"
    # Only an index (a folder chosen the usual way) still counts as something to clear.
    only_index = run_app_snippet(code.replace("OPEN", "false").replace("LOCAL", json.dumps({"folders": 0, "indexes": 1})), {"vdrreview:locale": "en"})
    assert only_index["prompts"] == ['clearAllConfirm{"count":0,"folders":0}'] and only_index["local"] == {"folders": 0, "indexes": 0}


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_change_source_reloads_only_after_unsaved_work_is_acknowledged():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("  $('changeSource').onclick = () => {")
    snippet = source[start:source.index("\n  };\n", start) + 5]
    code = """
const run=(dirty,caching,answer)=>{const asked=[],events=[];
 const confirm=m=>{asked.push(m);return answer;},location={reload(){events.push('reload');}};
 const editor={dirty:()=>dirty,caching:()=>caching,leave(){events.push('leave');}};
 const $=id=>(nodes[id]||(nodes[id]={}));const nodes={};const tr=k=>k;
 (function(){""" + snippet + """})();
 nodes.changeSource.onclick();return {asked,events};};
console.log(JSON.stringify({clean:run(false,true,true),kept:run(true,true,true),lost:run(true,false,false)}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    data = json.loads(proc.stdout)
    assert data["clean"] == {"asked": [], "events": ["leave", "reload"]}
    assert data["kept"] == {"asked": ["changeSourceUnsaved"], "events": ["leave", "reload"]}
    assert data["lost"] == {"asked": ["changeSourceLost"], "events": []}
    # Loading can be cancelled: nothing is set up until it finishes, so the cancel button stays enabled.
    assert "$('loadcancel').onclick = () => location.reload();" in source
    assert ".filter((n) => n.id !== 'loadcancel')" in source


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_kept_screen_entries_are_checked_before_reuse_and_own_position_is_chosen_near_the_window():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("const MAX_INDEXED_SCREENS")
    end = source.index(chr(10) + "}" + chr(10), source.index("function validScreenEntry(")) + 3
    own_start = source.index("  const nearWindow = r =>")
    own_end = source.index(chr(10), source.index("  const ownReports =", own_start)) + 1
    code = source[start:end] + """
const good={size:100,modified:1,sha256:'a'.repeat(64),frame:{recv:5,time:null,unit:'D1',source:'',location:'',charts:[],image:{offset:44,length:50}}};
const bad=[null,{...good,sha256:'x'},{...good,modified:NaN},{...good,frame:{...good.frame,image:{offset:44,length:80}}},
 {...good,frame:{...good.frame,recv:'5'}},{...good,frame:{...good.frame,charts:null}},{...good,frame:null}];
function choose(vdo,gps){const W0=3600000,W1=W0+600000,ais={ownFixes:vdo},nav={fixes:gps};
""" + source[own_start:own_end] + """
 return ownReports===nav.fixes?'gps':'ais';}
const at=(from,n,step=1000)=>Array.from({length:n},(_,i)=>({t:from+i*step}));
console.log(JSON.stringify({good:validScreenEntry(good),bad:bad.map(validScreenEntry),
 hourBefore:choose(at(0,30,10000),at(3000000,2000)),near:choose(at(3300000,30,10000),at(3000000,2000)),noGps:choose(at(0,30),[])}));
"""
    result = json.loads(subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8").stdout)
    assert result["good"] is True and result["bad"] == [False] * 7
    # VDO only an hour before the window must not replace GPS that covers it.
    assert result["hourBefore"] == "gps" and result["near"] == "ais" and result["noGps"] == "ais"
    assert "digitalRows = allRows.filter(r => r.time >= start && r.time <= end);" in source
