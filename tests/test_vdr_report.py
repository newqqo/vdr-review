"""Printable review output is local, time-explicit and immutable across edits."""
import json
from pathlib import Path
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "scripts" / "vdr_review" / "src"


def run_js(body):
    result = subprocess.run(
        ["node", "-"], cwd=SRC,
        input="const I=require('./i18n_ui.js'),R=require('./report.js');\n" + body,
        encoding="utf-8", capture_output=True, check=True, timeout=30)
    return json.loads(result.stdout)


def test_the_transcript_as_a_table_for_word_and_excel():
    out = subprocess.run(["node", str(Path(__file__).with_name("report_cases.cjs")), "table"], encoding="utf-8", capture_output=True, check=True, timeout=30)
    r = json.loads(out.stdout)
    assert r["unchanged"] and r["none"] == 0
    rows = lambda text: [line.split("\t") for line in text.removesuffix("\r\n").split("\r\n")]
    # All channels in time order, in corrected display time cut to whole seconds; empty lines and lines after the period stay out.
    assert rows(r["one"]) == [["Time (2026-03-01 UTC+08:00)", "Recorded speech", "Remarks"], ["12:00:11", "Pilot: Port ten", ""]]
    assert rows(r["out"]["zh-TW"]["text"])[2:] == [["12:00:11", "Pilot：Port ten", "A"], ["12:00:13", "Master：Port ten", "A、覆誦、疊話"]]
    assert [v["count"] for v in r["out"].values()] == [3, 3, 3, 3]
    # Two dates: each row says its own.
    assert rows(r["midnight"])[0][0] == "Time (UTC+08:00)" and [row[0] for row in rows(r["midnight"])[1:]] == ["2026-03-01 23:59:31", "2026-03-02 00:00:11"]
    # Text stays text: no formula, no markup, and a line break or tab inside a cell does not start another cell.
    text, html = r["out"]["en"]["text"], r["out"]["en"]["html"]
    assert '12:00:04\t"\'=1+1 <b>""x""</b>\nsecond\tline"\tB, Timing pending\r\n' in text
    assert "=1+1 &lt;b&gt;&quot;x&quot;&lt;/b&gt;<br" in html and html.count("<tr>") == 4 and html.count("<td") == 9 and html.count("mso-number-format:'\\@'") == 12


@pytest.mark.parametrize("locale,word,unknown", [
    ("zh-TW", "航行資料核聽表", "講者未註記"),
    ("zh-CN", "航行数据核听表", "说话人未标注"),
    ("en", "Voyage audio review", "Speaker unassigned"),
    ("ja", "航海音声確認表", "話者未指定"),
])
def test_sheet_keeps_two_clocks_scope_review_flags_and_safe_text(locale, word, unknown):
    result = run_js("I.setLocale(" + json.dumps(locale) + ");" + r"""
const project = { t0_utc:'2026-10-23T18:14:59.750Z',tz_hours:5.75,
  extra:{time_offset_s:2.3,time_offset_basis:'<b>external clock</b>'},
  recording_id:'a'.repeat(64), saved_at:'2026-10-24T01:30:00.000Z',
  state:{
    A1:[{id:1,start:3,end:4,st:1,text:'later',spk:'A & B'},
        {id:2,start:-1,end:1,st:2,text:'<script>test</script>\nline two',ovl:true},
        {id:3,start:10,end:12,st:0,text:'excluded-end'},
        {id:4,start:-2,end:0,st:0,text:'excluded-start'}],
    C1:[{id:5,start:1,end:2,st:1,timing_review:{},text:'check-time'},
        {id:6,start:5,end:12,st:1,repetition_review:{},text:'check-source'}],
    D1:[{id:7,start:1,end:2,st:0,text:'excluded-channel'}]},
  coverage:{A1:{gaps_s:[[3.5,4]],pending_records:0,rejected_files:0},
            C1:{gaps_s:[],pending_records:3,rejected_files:1}}};
const before = JSON.stringify(project);
const s = R.summarize(project,{name:'</title><img src=x>',duration:10,channels:['A1','C1'],unresolved:[7]});
const preview = R.overview(s,['A1'],['A1','C1']);
const words = ['gap','outside','offset','repetition','timing','overlap'].map(k=>s.text(k));
I.setLocale(I.getLocale()==='en'?'zh-TW':'en');
const html=R.printable(s,[{channel:'A1',zero_filled_samples:350,output_wav_sha256:'b'.repeat(64)}]);
console.log(JSON.stringify({html,preview,words,pending:s.pending,unclear:s.unclear,timing:s.timing,total:s.rows.length,
 excluded:s.excluded,unchanged:before===JSON.stringify(project)}));
""")
    assert result["unchanged"]
    assert [result[k] for k in ("total", "pending", "unclear", "timing", "excluded")] == [4, 2, 1, 1, 3]
    html = result["html"]
    assert word in html and unknown in html
    assert all(w in html for w in result["words"])
    assert "2026-10-23 18:14:59.750" in html and "2026-10-24 00:00:02.050" in html
    assert "UTC+05:45" in html and "2.3 s" in html
    assert "default-src 'none'" in html and "@page" in html
    assert "<img" not in html and "<script" not in html
    assert "&lt;script&gt;test&lt;/script&gt;\nline two" in html and "A &amp; B" in html
    assert "b" * 64 in html and "350" in html
    assert "&lt;b&gt;external clock&lt;/b&gt;" in result["preview"]
    assert html.index("check-time") < html.index("later") < html.index("check-source")
    assert all(v not in html for v in ("excluded-start", "excluded-end", "excluded-channel", "report."))


def test_no_cell_of_a_csv_file_starts_a_formula_and_a_number_stays_one():
    result = run_js(r"""
console.log(JSON.stringify(['=1+1','  +SUM(1)','-5','@x','5 - 3','a "b"\nc','',null,undefined,-5,0,1.5].map(v=>R.csvCell(v))));
""")
    assert result == ['"\'=1+1"', '"\'  +SUM(1)"', '"\'-5"', '"\'@x"', '"5 - 3"', '"a ""b""\nc"', '""', '""', '""', '"-5"', '"0"', '"1.5"']


def test_lines_imported_without_a_number_are_counted_as_not_confirmed():
    out = subprocess.run(["node", str(Path(__file__).with_name("report_cases.cjs")), "imported"], encoding="utf-8", capture_output=True, check=True, timeout=30)
    # Imported by its first number (also 0), without one, and in a case file of an older version; a typed line and a confirmed one are not counted.
    assert json.loads(out.stdout) == [1, 1, 1, 0, 0]


def test_slivers_at_the_ends_of_the_recording_are_not_counted_as_gaps():
    result = run_js(r"""
const count=gaps=>R.summarize({t0_utc:new Date(0).toISOString(),state:{A1:[]},coverage:{A1:gaps===null?{}:{gaps_s:gaps}}},{duration:100,channels:['A1']}).counts[0].gaps;
console.log(JSON.stringify([count([[0,0.04],[99.95,100]]),count([[0,0.04],[50,50.05],[99,100]]),count([]),count(null)??null]));
""")
    # A short hole in the middle counts, as does a second at the end; without the check there is no number.
    assert result == [0, 2, 0, None]


def test_a_sliver_at_the_end_of_the_recording_marks_no_line():
    result = run_js(r"""
const line=(id,start,end)=>({id,start,end,text:'MADE UP '+id,spk:'',st:1});
const s=R.summarize({t0_utc:new Date(0).toISOString(),state:{A1:[line(1,0,3),line(2,10,12),line(3,98,100)]},coverage:{A1:{gaps_s:[[0,0.05],[11,11.05],[99.95,100]]}}},{duration:100,channels:['A1'],unresolved:[]});
console.log(JSON.stringify([R.table(s).text.split('\r\n').slice(1,4).map(row=>row.split('\t')[2]),R.printable(s).split('MADE UP ').slice(1).map(x=>/缺段|gap/i.test(x.split('</tr>')[0]))]));
""")
    # The same rule as the number of gaps: a hole within the recording counts however short, one of 0.05 s at its ends does not.
    assert [bool(x) for x in result[0]] == result[1] == [False, True, False]


def test_times_and_gaps_follow_the_same_rounding_everywhere():
    result = run_js(r"""
const at=ms=>R.stamps([ms],0).at[0];
console.log(JSON.stringify({times:[at(11999.9999998),at(12000),at(12999.4)],gaps:R.realGaps([[0,.05],[3,3.02],[59.95,60]],60)}));
""")
    # A start that is 0.0000002 ms short of the second is that second; everything else is cut to it.
    assert result == {"times": ["00:00:12", "00:00:12", "00:00:12"], "gaps": [[3, 3.02]]}


def test_gap_lookup_matches_scan_including_touches_and_unordered_project_gaps():
    result = run_js(r"""
const assert=require('node:assert/strict');
const sorted=Array.from({length:1000},(_,i)=>[i*2,i*2+.5]);
const lists=[[],[[1,2]],sorted,sorted.slice().reverse(),[[0,100],...sorted]];
for(const gaps of lists){
  const intersects=R.gapTest(gaps);
  for(let i=0;i<2010;i+=.5){
    const c={start:i,end:i+.5};
    assert.equal(intersects(c),gaps.some(([a,b])=>c.end>a&&c.start<b));
  }
}
const d={state:{A1:[{id:1,start:0,end:1,text:'&"<>\\\'&amp;',spk:'A & B',st:0}]},
  t0_utc:new Date(0).toISOString(),coverage:{A1:{gaps_s:sorted}}};
const sheet=R.summarize(d,{channels:['A1'],duration:10,name:'TEST'});
const html=R.printable(sheet);
console.log(JSON.stringify([html.includes('&amp;&quot;&lt;&gt;\\&#39;&amp;amp;'),html.includes(sheet.text('gap'))]));
""")
    assert result == [True, True]


def test_empty_review_is_not_reported_as_completed_and_missing_counters_stay_unknown():
    result = run_js(r"""
I.setLocale('en');
const s=R.summarize({state:{},extra:{},tz_hours:-3.5,t0_utc:'2026-01-01T00:00:00Z'},
                    {duration:1,channels:['M1'],name:'EMPTY'});
console.log(JSON.stringify([R.overview(s,['M1'],[]),R.printable(s)]));
""")
    assert "<td>—</td>" in result[0] and "In the package: WAV M1; subtitles —." in result[0]
    # Printed by itself no sound goes with it.
    assert "(with WAV)" in result[0] and "WAV" not in result[1]
    assert "No cues in this window." in result[1] and "UTC−03:30" in result[1]
    assert "No correction applied" in result[1] and 'class="cues"' not in result[1]


def test_bundle_snapshots_report_time_language_and_events_before_audio_decoding():
    from test_vdr_editor import in_editor
    result = in_editor(r"""
(async()=>{
  editor.state().A1.push({...cue,text:'before-packing'});editor.changed();
  let resume,entries;
  ctx.investigationEventsCsv=()=>editor.state().A1[0].text;
  ctx.bundleEntries=async([channel],deliver)=>{
   await new Promise(r=>resume=r);
   await deliver([{name:'audio.wav',data:new Uint8Array([7,8])}],()=>{},
      [{channel,zero_filled_samples:1,output_wav_sha256:'c'.repeat(64)}],[]);
  };
  VDRProject.zipEntries=async e=>{entries=e;return new Blob(['done'])};
  const result=$('exBundle').onclick();
  editor.state().A1[0].text='after-packing';
  extra.time_offset_s=30;VDRI18n.setLocale('en');resume();await result;
  console.log(JSON.stringify({sheet:entries[4],events:entries[5],names:entries.map(x=>x.name)}));
})();
""")
    assert result["sheet"]["name"] == "核聽表.html"
    assert result["events"]["name"] == "完整事件序列.csv"
    assert result["events"]["data"] == "\ufeffbefore-packing"
    html = result["sheet"]["data"]
    assert "before-packing" in html and "after-packing" not in html and "未套用校時" in html
    assert "航行資料核聽表" in html and "c" * 64 in html
    assert result["names"][-1] == "SHA256SUMS.txt"



def test_what_is_open_about_a_line_is_in_every_file_and_the_notes_name_both_clocks():
    from test_vdr_editor import in_editor
    result = in_editor(r"""
(async()=>{
  editor.state().A1.push({...cue,id:1,text:'port easy',spk:'Pilot'},{...cue,id:2,start:2.0004,end:3,text:'port easy',spk:'Helm',repOf:1},
    {...cue,id:3,start:4,end:5,text:'draft',spk:'',st:0,orig:'draft',origNo:4},{...cue,id:4,start:6,end:7,text:'noise',spk:'',st:2},
    {...cue,id:5,start:70,end:72,text:'after the window'});
  extra={...extra,time_offset_s:37.25,time_offset_basis:'port log'};ctx.ofs=()=>extra.time_offset_s;
  const zip=VDRProject.zipEntries,said=[];
  VDRProject.zipEntries=async list=>{const of=end=>list.find(e=>e.name.endsWith(end));
    said.push({name:of('.srt').name,srt:of('.srt').data,notes:of('.txt').data,csv:list[1].data.split('\r\n').map(row=>row.slice(1,-1).split('","'))});return zip(list);};
  await $('exBundle').onclick();VDRI18n.setLocale('en');await $('exBundle').onclick();$('exSrt').onclick();
  console.log(JSON.stringify({said,single:downloads[downloads.length-1]}));
})();
""")
    chinese, english = result["said"]
    assert [r["name"] for r in result["said"]] + [result["single"]] == ["SYNTHETIC_A1_20260101080037250-20260101080137250.srt"] * 3
    words = [[block.split("\n", 2)[2].strip() for block in r["srt"].split("\n\n")] for r in result["said"]]
    assert words[0] == ["Pilot：port easy", "Helm：port easy", "draft〔還沒聽過〕", "noise〔聽不清楚〕"]
    assert words[1] == ["Pilot: port easy", "Helm: port easy", "draft [Not listened yet]", "noise [Unclear]"]
    # The CSV has the line after the window too, and says which line is read back.
    assert [row[8] for row in chinese["csv"][1:]] == ["", "覆誦 #1", "還沒聽過", "聽不清楚", ""]
    assert [row[8] for row in english["csv"][1:]] == ["", "Readback of #1", "Not listened yet", "Unclear", ""]
    assert chinese["csv"][0][5] == "校正後日期時間（+37.25秒）" and chinese["csv"][1][4:6] == ["2026-01-01 08:00:00.000 UTC+8", "2026-01-01 08:00:37.250 UTC+8"]
    assert chinese["notes"].startswith("\ufeff海事核聽交接成果\r\n\r\n錄音識別碼：" + "a" * 64 + "\r\n")
    for line in ("錄音時間 UTC：2026-01-01 00:00:00.000 – 2026-01-01 00:01:00.000", "顯示時間：2026-01-01 08:00:37.250 – 2026-01-01 08:01:37.250 UTC+08:00",
                 "校正量：+37.25 s", "校時依據：port log", "WAV：聲道 A1。WAV 與字幕的 0 秒＝顯示時間 2026-01-01 08:00:37.250 UTC+08:00"):
        assert "\r\n" + line + "\r\n" in chinese["notes"], line
    assert "\r\nWAV: channel A1. WAV and subtitles: 0 s = display time 2026-01-01 08:00:37.250 UTC+08:00\r\n" in english["notes"]


def test_deferred_event_table_uses_the_handoff_cancel_check_and_allows_retry():
    from test_vdr_editor import in_editor
    result = in_editor(r"""
(async()=>{
  editor.state().A1.push({...cue,text:'first'});editor.changed();
  let cancel=true,packed=0,events='',captured=0,checks=0;
  const check=async()=>{
    if(cancel)throw Object.assign(new Error('test cancellation'),{uiKey:'exportCancelled'});
  };
  ctx.investigationEventsCsv=later=>{
    if(!later)throw Error('expected the deferred path');
    const saved=editor.state().A1[0].text;
    captured++;
    return async test=>{
      if(test!==check)throw Error('different cancel check');
      checks++;await test();return saved;
    };
  };
  ctx.bundleEntries=async ([channel],deliver)=>{
    await Promise.resolve();
    await deliver([{name:'audio.wav',data:new Uint8Array([1,2])}],check,[{channel}],[]);
  };
  VDRProject.zipEntries=async entries=>{packed++;events=entries[5].data;return new Blob(['ok'])};
  const button=$('exBundle');
  await button.onclick();
  const stopped=[button.disabled,downloads.length,packed,checks];
  cancel=false;
  editor.state().A1[0].text='retry';
  const job=button.onclick();
  editor.state().A1[0].text='later';
  await job;
  console.log(JSON.stringify({stopped,events,packed,captured,checks,ready:!button.disabled,files:downloads.length}));
})();
""")
    assert result == {"stopped": [False, 0, 0, 1], "events": "\ufeffretry", "packed": 1,
                      "captured": 2, "checks": 2, "ready": True, "files": 1}


def test_the_sheet_numbers_lines_within_their_channel_as_the_screen_does():
    result = run_js(r"""
const cue=(id,start,text,more)=>({id,start,end:start+1,st:0,text,...more});
const project={t0_utc:'2026-03-01T00:00:00.000Z',recording_id:'a'.repeat(64),saved_at:'2026-03-01T01:00:00.000Z',
 state:{A1:[cue(1,1,'one'),cue(4,3,'two'),cue(9,5,'three',{repOf:4})],C1:[cue(3,2,'tug'),cue(7,6,'tug again',{repOf:9})],D1:[]}};
const html=R.printable(R.summarize(project,{name:'x',duration:4.5+3,channels:['A1','C1'],unresolved:[]}));
const only=R.printable(R.summarize({...project,state:{...project.state}},{name:'x',duration:60,channels:['C1'],unresolved:[]}));
const rows=h=>[...h.matchAll(/<b>(\w+)<\/b> · (#\d+)<br>.*?class="speech">(.*?)<\/td><td[^>]*>(.*?)<\/td>/g)].map(m=>[m[1]+' '+m[2],m[3],m[4].split('<br>').filter(x=>x.includes('#')).join()]);
console.log(JSON.stringify([rows(html),rows(only)]));
""")
    assert result[0] == [["A1 #1", "one", ""], ["C1 #1", "tug", ""], ["A1 #2", "two", ""], ["A1 #3", "three", "覆誦 #2"], ["C1 #2", "tug again", "覆誦 A1 #3"]]
    # The line read back is named although its channel is not on the sheet.
    assert result[1] == [["C1 #1", "tug", ""], ["C1 #2", "tug again", "覆誦 A1 #3"]]
