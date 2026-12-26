import json
import random
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import build as builder  # noqa: E402
from build import build  # noqa: E402

NODE = shutil.which("node")
FFMPEG = shutil.which("ffmpeg") or ("C:/ffmpeg/bin/ffmpeg.exe" if Path("C:/ffmpeg/bin/ffmpeg.exe").exists() else None)
needs_node = pytest.mark.skipif(not NODE, reason="node is not installed")


def run_node(code: str):
    out = subprocess.run([NODE, "-e", code], capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(out.stdout)


def test_build_inlines_every_module_once():
    html = build()
    assert "/*APP_SCRIPTS*/" not in html and "/*LEAFLET_JS*/" not in html and "/*LEAFLET_CSS*/" not in html
    assert html.count("const WORKER_SRC=") == 1
    assert "G726" in html and "Editor" in html and "AISCSV" in html
    assert "LICENSE_LGPL" not in html and "GNU LESSER GENERAL PUBLIC LICENSE" not in html
    assert "/*LICENSE_MIT*/" not in html and "Copyright (c) 2026 newqqo" in html
    assert "Vladimir Agafonkin" in html and html.count("const BUILD_INFO=") == 1
    # The whole text of each module, also of those that a worker runs too.
    page, workers = builder.main_modules(), {*builder.WORKER_MODULES, *builder.HLV_WORKER_MODULES, *builder.INTEGRITY_WORKER_MODULES}
    texts = {name: Path(SRC, name).read_text(encoding="utf-8") for name in {*page, *workers, builder.HEAD_MODULE}}
    assert {name: html.count(text) for name, text in texts.items() if html.count(text) != 1} == {}
    places = [html.index(texts[name]) for name in page]
    assert places == sorted(places)
    # A worker finds its modules by name; those that only workers run are of a type that the page does not run.
    elements = {name: kind for kind, name in re.findall(r'<script( type="text/plain")? data-module="([^"]+)">', html)}
    assert elements.keys() == workers and {name for name, kind in elements.items() if kind} == workers - set(page)
    assert all(f'data-module="{name}">{texts[name]}</script>' in html for name in workers)


@pytest.mark.parametrize("text", ["const a='</SCRIPT>';", "// <!-- <script>"])
def test_text_that_a_browser_would_not_read_as_one_script_stops_the_build(text):
    with pytest.raises(ValueError, match="embedded script"):
        builder.script_safe(text)


@needs_node
def test_review_window_clips_subtitles_without_changing_saved_progress():
    result = run_node(f"""
const R=require('{SRC}/review_state.js');
const cues=[{{start:-9,end:-1}},{{start:-1,end:2,text:'left'}},{{start:58,end:65,text:'right'}},{{start:60,end:70}},{{start:1,end:1.0001}}];
const original=JSON.stringify(cues), clipped=R.clipCues(cues,60), shifted=R.shiftState({{C1:cues}},10).C1;
console.log(JSON.stringify({{clipped,unchanged:original===JSON.stringify(cues),shifted:shifted[1]}}));""")
    assert result == {"clipped": [{"start": 0, "end": 2, "text": "left"},
                                  {"start": 58, "end": 60, "text": "right"}], "unchanged": True,
                      "shifted": {"start": 9, "end": 12, "text": "left"}}


@needs_node
def test_a_period_on_another_date_goes_on_with_the_browser_copy_of_the_recording():
    result = run_node(f"""
const R=require('{SRC}/review_state.js');
const store=entries=>{{const m=new Map(Object.entries(entries));return {{get length(){{return m.size;}},key:i=>[...m.keys()][i]??null,getItem:k=>m.get(k)??null}};}};
const at=saved_at=>JSON.stringify({{saved_at}}),id='vdrreview4:rec:',key=(entries,day='2026-03-02')=>R.copyKey(()=>store(entries),'rec',day);
console.log(JSON.stringify([key({{}}),key({{[id+'2026-03-01']:at('2026-05-01'),[id+'2026-03-02']:at('2026-04-01')}}),
 key({{[id+'2026-02-28']:at('2026-05-01'),[id+'2026-03-01']:at('2026-05-02'),[id+'2026-03-01_sugg']:at('2026-06-01'),'vdrreview4:other:2026-03-01':at('2026-07-01')}}),
 key({{[id+'2026-03-01']:'{{broken'}}),R.copyKey(()=>{{throw Error('blocked');}},'rec','2026-03-02')]));""")
    own = "vdrreview4:rec:2026-03-02"
    assert result == [own, own, "vdrreview4:rec:2026-03-01", own, own]


@needs_node
def test_a_split_recording_remembers_the_correct_layout_even_with_the_same_file_paths():
    result = run_node(f"const R=require('{SRC}/review_state.js');" + r"""
const rows=new Map(),storage=()=>({get length(){return rows.size;},key:i=>[...rows.keys()][i],getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v)});
const files='a'.repeat(64),parent='b'.repeat(64);
const keep=(id,info)=>rows.set('vdrreview4:'+id+':2030-01-01',JSON.stringify({version:4,recording_id:files,saved_at:'2030-01-01T08:01:00Z',...info}));
const find=(layout,verify=null,id=files)=>R.splitIdentity(storage,layout,id,verify);
const ids=[find('one'),find('two')];
keep(files,{});
ids.push(find('one'),find('one',()=>true),find('two',()=>false));
// A remembered folder name alone cannot prove a match. The copy written after confirmation can.
ids.push(find('one',null,parent));
keep(files,{content_id_version:2,content_id:'one'});
keep('two',{content_id_version:2,content_id:'two'});
ids.push(find('one'),find('two'),find('three'),find('one',null,parent));
keep(files,{content_id_version:2,content_id:'other'});
ids.push(find('one',null,parent));
console.log(JSON.stringify(ids.map(x=>x===files?'files':x)));
""")
    assert result == ["one", "two", "files", "files", "two", "one", "files", "two", "three", "files", "one"]


@needs_node
def test_review_dates_and_old_progress_fail_closed():
    result = run_node(f"""
const R=require('{SRC}/review_state.js');
console.log(JSON.stringify({{
bad:['2026-02-30 18:43','2026-10-22 25:99','2026-10-22 18:43:60'].map(s=>R.parseDateTime(s,28800)),
good:R.parseDateTime('2026-10-22 18:43',28800),
invalid:R.validProgress({{state:{{A1:[{{start:5,end:2}}]}}}}),valid:R.validProgress({{state:{{A1:[{{start:-1,end:2}}]}}}})
}}));""")
    assert result["bad"] == [None, None, None]
    assert result["good"] == 1792665780000
    assert result["valid"] and not result["invalid"]


@needs_node
def test_vdr_rejects_multiple_recording_roots():
    result = run_node(f"""
const V=require('{SRC}/vdr.js');let error='';
try{{V.classify([{{path:'parent/ship1/Audio/202601010800/A1195345.dat'}},{{path:'parent/ship2/Log/202601010800/L0190000.log'}}])}}catch(e){{error=e.message}}
const c=V.classify([{{path:'ship/Audio/202601010800/A1195345.dat'}},{{path:'ship/Log/202601010800/L0190000.log'}},{{path:'ship/other/202601010800/A1195345.dat'}}]);
console.log(JSON.stringify({{error,a:c.audio.A1.length,l:c.logs.length,skipped:c.skipped.length}}));""")
    assert "多份 VDR" in result["error"]
    assert (result["a"], result["l"], result["skipped"]) == (1, 1, 1)


@needs_node
@pytest.mark.skipif(not FFMPEG, reason="ffmpeg is not installed")
@pytest.mark.parametrize("code_size", [2, 3, 4, 5])
def test_g726_decoder_matches_the_recommendation(tmp_path, code_size):
    """The decoder equals a plain decoder written block by block from the Recommendation (g726_ref.js), sample for
    sample: an encoded signal, a signal loud enough to overload the 14-bit output, and random codewords. Overload is
    limited; FFmpeg, which encodes the signals here, wraps it to the opposite polarity when it decodes."""
    inputs = {"mix": ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000:duration=2", "-f", "lavfi", "-i",
                      "anoisesrc=r=8000:d=2:a=0.3", "-filter_complex", "amix=inputs=2"],
              "loud": ["-f", "lavfi", "-i", "aevalsrc=0.98*sin(2*PI*(200+900*t)*t):s=8000:d=2,volume=6"]}
    files = []
    for name, args in inputs.items():
        coded = tmp_path / f"{name}.g726"
        subprocess.run([FFMPEG, "-v", "error", "-y", *args, "-c:a", "g726", "-code_size", str(code_size), "-f", "g726",
                        str(coded)], check=True)
        files.append(coded)
    noise = tmp_path / "random.g726"
    noise.write_bytes(random.Random(code_size).randbytes(3000))
    files.append(noise)
    for coded in files:
        result = run_node(f"""
const fs=require('fs');const {{decode}}=require('{SRC}/g726.js');
const coded=new Uint8Array(fs.readFileSync('{coded.as_posix()}'));
const js=decode(coded,{code_size}),ref=require('{(ROOT / "tests" / "g726_ref.js").as_posix()}').decode(coded,{code_size});
let diff=0,low=0,high=0;for(let i=0;i<js.length;i++){{if(js[i]!==ref[i])diff++;low=Math.min(low,js[i]);high=Math.max(high,js[i])}}
console.log(JSON.stringify({{n:js.length,ref:ref.length,diff,low,high}}));""")
        assert result["n"] == result["ref"] > 0 and result["diff"] == 0, (coded.name, result)
        if coded.stem == "loud":
            assert (result["low"], result["high"]) == (-32764, 32764)


@needs_node
def test_jcy_audio_record_log_and_ais_parsing():
    result = run_node(f"""
const V=require('{SRC}/vdr.js');
const payload=new Uint8Array(315000).fill(0x55);
const rec=new Uint8Array(32+payload.length+2);rec.set(Buffer.from('VoyageDtRec ~'));
const n=payload.length+2;rec[26]=n>>>24;rec[27]=(n>>16)&255;rec[28]=(n>>8)&255;rec[29]=n&255;rec[30]=13;rec[31]=10;
rec.set(payload,32);rec[rec.length-2]=13;rec[rec.length-1]=10;
const a=V.parseAudioRecord(rec);
let bad='';try{{const b=rec.slice();b[29]^=1;V.parseAudioRecord(b)}}catch(e){{bad=e.message}}
const cls=V.classify([{{path:'X/Audio/202601010800/A1195345.dat'}},{{path:'X/Log/202601010800/L0190000.log'}},{{path:'X/readme.txt'}}]);
const s='$VRHDT,84.2,T*'+(()=>{{let x=0;for(const c of 'VRHDT,84.2,T')x^=c.charCodeAt(0);return x.toString(16).toUpperCase().padStart(2,'0')}})();
const ais='!AIVDM,1,1,,A,1>pf7h@00o8VMOP<ovH2nRB00000,0*62';
const mk=(sec,fraction,str)=>[0xff,0xff,sec,fraction,0,1,...Buffer.from(str),13,10];
const log=new Uint8Array([...mk(1,0,s),...mk(2,199,ais)]);
const recs=V.parseLog(log,Date.UTC(2026,0,1,8,19,0));
const nav=V.navSeries(recs);const dec=V.decodeAis(recs);
console.log(JSON.stringify({{payload:a.payload.length,bad,
 audio:cls.audio.A1[0].start,log:cls.logs[0].start,skipped:cls.skipped.length,recs:recs.length,hdg:nav.series[0].hdg,
 times:recs.map(r=>r.t-Date.UTC(2026,0,1,8,19,0)),navUtc:nav.series[0].utc,ais:Object.keys(dec.positions)}}));""")
    assert result["payload"] == 315000
    assert "長度欄" in result["bad"]
    assert result["audio"] == 1767255593450 and result["log"] == 1767255540000 and result["skipped"] == 1
    assert result["recs"] == 2 and result["hdg"] == 84.2 and result["navUtc"] == 1767255541
    assert result["times"] == [1000, 2995]  # a whole second and a count of 5 ms steps, 199 at most
    assert result["ais"] == ["999000001"]


@needs_node
def test_gatehouse_csv_dedupes_converts_time_and_keeps_every_position():
    result = run_node(f"""
const G=require('{SRC}/gatehouse.js'),V=require('{SRC}/view_vessels.js');
const head='Base station time stamp,MMSI,Ship name,Latitude,Longitude,Course over ground,Speed over ground,AIS message ID,IMO,Callsign,Heading,Position accuracy';
const rows=[head,
 '01 Jan 2026 16:07:02 CST,999000001,,23.53625,120.25008,73.0,5.5,1,,,70,0',
 '01 Jan 2026 16:07:02 CST,999000001,,23.53625,120.25008,73.0,5.5,1,,,70,0',
 '01 Jan 2026 16:07:12 CST,999000001,,23.53640,120.25040,73.0,5.5,1,,,511,0',
 '01 Jan 2026 16:07:22 CST,999000001,,23.93640,120.25040,73.0,5.5,1,,,70,0',
 '01 Jan 2026 16:07:32 CST,999000001,,23.53660,120.25080,73.0,5.5,1,,,70,0',
 'bad,999000001,,,,,,,,,,'].join('\\r\\n');
const r=G.merge([G.parseCsvText(rows)]);const t=r.tracks['999000001'];
console.log(JSON.stringify({{n:t.length,first:t[0][0],hdg:t[1][5],skipped:r.skipped,kept:V.plausible(t).length,span:[r.first,r.last-r.first],
 iso:G.parseTime('2026-01-01T16:07:02+08:00',8)}}));""")
    # What cannot be one ship's way is judged where the track is used.
    assert result == {"n": 4, "first": 1767254822000, "hdg": None, "skipped": 1, "kept": 3, "span": [1767254822000, 30000], "iso": 1767254822000}


@needs_node
def test_the_main_way_goes_on_after_a_bad_first_fix_or_a_bad_pair():
    result = run_node(f"""
const V=require('{SRC}/view_vessels.js');
const t0=Date.UTC(2026,0,1,8,0,0),good=i=>[t0+i*10000,22.5+i*0.0001,120.25,5,0,null];
const track=bad=>{{const a=Array.from({{length:12}},(_,i)=>good(i));for(const i of bad)a[i]=[a[i][0],22.68,120.25,5,0,null];return a;}};
const run=bad=>{{const kept=V.plausible(track(bad)).map(p=>Math.round((p[0]-t0)/10000));return {{kept,outliers:12-kept.length}};}};
console.log(JSON.stringify({{first:run([0]),pair:run([5,6]),spike:run([7]),last:run([11])}}));""")
    # A fix about 20 km off passes the 50 km median test; it must not take the real track with it.
    assert result["first"] == {"kept": list(range(1, 12)), "outliers": 1}
    assert result["pair"] == {"kept": [i for i in range(12) if i not in (5, 6)], "outliers": 2}
    assert result["spike"] == {"kept": [i for i in range(12) if i != 7], "outliers": 1}
    assert result["last"] == {"kept": list(range(11)), "outliers": 1}


@needs_node
def test_the_main_way_keeps_long_voyages_and_checks_speed_across_long_gaps():
    result = run_node(f"""
const G=require('{SRC}/gatehouse.js'),V=require('{SRC}/view_vessels.js');
const t0=Date.UTC(2026,0,1),run=pts=>{{const r=G.merge([{{tracks:{{'999000001':pts}},names:{{}},rows:pts.length,skipped:0}}]);
 const kept=V.plausible(r.tracks['999000001']);return {{kept:kept.length,outliers:pts.length-kept.length,first:kept[0][0]-t0,last:kept.at(-1)[0]-t0}};}};
// Four hours at about 17 kn: 124 km end to end, so both ends lie far from the middle of the track.
const voyage=Array.from({{length:121}},(_,i)=>[t0+i*120000,22,120+1.2*i/120,17,90,null]);
// A track that crosses the 180 degree meridian.
const dateline=Array.from({{length:61}},(_,i)=>[t0+i*60000,10,((179.9+0.005*i+180)%360)-180,16,90,null]);
// One fix 45 km away, 11 minutes after the last real one; the track then resumes where it was.
const gap=[...Array.from({{length:20}},(_,i)=>[t0+i*10000,22.5,120.25+i*0.0001,5,90,null]),[t0+850000,22.905,120.25,5,90,null],
 ...Array.from({{length:20}},(_,i)=>[t0+1510000+i*10000,22.5,120.252+i*0.0001,5,90,null])];
// More fixes than one call can take as spread arguments.
const big=Array.from({{length:150000}},(_,i)=>[t0+i*1000,22,120,0,0,null]);
console.log(JSON.stringify({{voyage:run(voyage),dateline:run(dateline),gap:run(gap),big:run(big).kept}}));""")
    assert result["voyage"] == {"kept": 121, "outliers": 0, "first": 0, "last": 240 * 60000}
    assert result["dateline"]["kept"] == 61 and result["dateline"]["outliers"] == 0
    assert result["gap"]["kept"] == 40 and result["gap"]["outliers"] == 1
    assert result["big"] == 150000
