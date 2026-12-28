"""Printable review output is local, time-explicit and immutable across edits."""
import json
from pathlib import Path
import re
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


def case(name):
    out = subprocess.run(["node", str(Path(__file__).with_name("report_cases.cjs")), name], encoding="utf-8", capture_output=True, check=True, timeout=30)
    return json.loads(out.stdout)


def test_the_transcript_as_a_table_for_word_and_excel():
    r = case("table")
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


def test_the_sheet_begins_with_what_was_said_and_ends_with_what_it_rests_on():
    r = case("sheet")
    sheet = r["all"]["zh-TW"]
    end = sheet.index("資料與檢查")
    # The name, the period in local time, the accident, and the number of lines with their first and last second; then the lines in order of time and the notes, each date once.
    assert sheet[:end] == [
        "航行資料核聽表 · INVENTED SHIP",
        "2026-03-01 23:59:20 – 2026-03-02 00:00:20 UTC+08:00 / 事故 2026-03-02 00:00:05 · 7 句，2026-03-01 23:59:18 – 2026-03-02 00:00:17",
        ["編號", "時間", "聲道", "講者", "聽寫內容", "備註"],
        ["2026-03-01"],
        ["1", "23:59:18–23:59:21", "A", "Pilot", "before", "跨出時段"],
        ["2", "23:59:30–23:59:32", "A", "Pilot", "Port ten", ""],
        ["3", "23:59:31–23:59:32", "B", "講者未註記", "&lt;b&gt;tug&lt;/b&gt;\nfast", "聽不清楚"],
        ["4", "23:59:33–23:59:34", "A", "Helm", "Port ten", "覆誦 #2 / 疊話"],
        ["2026-03-02"],
        ["5", "00:00:10–00:00:12", "A", "Pilot", "next day", "還沒聽過 / 涉及缺段"],
        # Read back from a channel that is not on the sheet: found by its time, with the date when that is another one.
        ["6", "00:00:15–00:00:16", "B", "Pilot", "say again", "覆誦 C 2026-03-01 23:59:25"],
        ["7", "00:00:16–00:00:17", "B", "Pilot", "and again", "覆誦 C 00:00:05"],
        "事件筆記",
        ["時間", "筆記"],
        ["2026-03-01"],
        # A mark follows the recording and its correction; a line without a time goes on with the note above it.
        ["23:59:21", "mark"],
        ["23:59:40", "anchor up\nand stowed"],
        ["2026-03-02"],
        ["00:00:05", "pilot off"],
        ["", "25:61 not a time"],
    ]
    # Everything a manager does not need is still there, below: number of the recording, channels, digest, tool.
    last = sheet[end + 1:]
    assert last[:2] == ["本表列出本時段全部聲道的句子。", "錄音識別碼　" + "a" * 64]
    assert last[3:5] == [["A", "4", "1", "0", "1", "3", "0"], ["B （附 WAV）", "3", "0", "1", "—", "—", "—"]]
    assert "WAV　B　補零樣本數　12　SHA-256　" + "b" * 64 in last and "事件筆記第 5 行的日期或時間無法確認。" in last
    assert "各句到毫秒的時間：開始見核聽表 CSV，起訖見案件主檔。" in last
    assert last[-1] == "VDR　9.8.7　synthetic　·　產生時間 UTC 2026-03-02T01:00:00.000Z"
    # The same shape in the four languages, and no text without its translation.
    shape = lambda parts: [len(p) if isinstance(p, list) else "" for p in parts]
    assert all(shape(parts) == shape(sheet) and "report." not in json.dumps(parts) for parts in r["all"].values())
    assert r["all"]["en"][1].endswith("UTC+08:00 / Incident 2026-03-02 00:00:05 · Lines: 7, 2026-03-01 23:59:18 – 2026-03-02 00:00:17")
    # One day: its date stands above and not again. No notes: no heading for them.
    assert r["day"][:5] == ["航行資料核聽表 · x", "2026-03-01 12:00:01 – 12:01:01 UTC+08:00 / 1 句，12:00:02–12:00:03", ["編號", "時間", "聲道", "講者", "聽寫內容", "備註"],
                            ["1", "12:00:02–12:00:03", "A", "Pilot", "one", ""], "資料與檢查"]


def test_the_head_of_the_sheet_says_when_the_accident_was_and_which_part_was_typed():
    r, period = case("head"), "2026-03-01 12:00:01 – 12:01:01 UTC+08:00"
    # To the end of the line that ends last, which need not be the one that begins last.
    assert r["given"] == [period, "事故 12:00:10 · 2 句，12:00:06–12:00:31"]
    assert r["without"] == r["before"] == [period, "2 句，12:00:06–12:00:31"]
    assert r["none"] == [period, "事故 12:00:10 · 0 句"]
    # A date only where it is another day than the one above.
    assert r["later"] == [period, "事故 2026-03-02 00:30:00 · 2 句，12:00:06–12:00:31"]
    assert r["next"] == ["2026-03-01 23:59:21 – 2026-03-02 00:00:21 UTC+08:00", "事故 2026-03-02 00:00:00 · 1 句，2026-03-02 00:00:11 – 00:00:13"]
    assert r["corrected"] == ["2026-03-01 12:00:31 – 12:01:31 UTC+08:00", "事故 12:00:10 · 2 句，12:00:36–12:01:01"]


def test_the_reader_is_told_what_a_channel_is():
    r = case("named")
    assert [cell for cell in r["sheet"] if "A1" in cell or "V1" in cell or "V2" in cell] == [
        "A1 Bridge", "V1 Radio", "V1 Radio", "覆誦 V2 Radio 12:00:01", "A1 Bridge", "V1 Radio （附 WAV）", "WAV　V1 Radio　補零樣本數　0　SHA-256　c"]
    assert [cell for cell in r["check"] if "A1" in cell or "V1" in cell] == ["A1 Bridge （附 WAV）", "V1 Radio （附 WAV）"]
    assert [row.split("\t")[-1] for row in r["table"].splitlines()[1:]] == ["A1 Bridge", "V1 Radio、覆誦", "V1 Radio、覆誦"]


def test_the_sheet_prints_on_a4_upright_without_colours():
    html = case("sheet")["html"]
    style = html[html.index("<style>"):html.index("</style>")]
    # The head of a table on every page, no row on two pages, a heading and a date never alone at the foot.
    for rule in ("size:A4 portrait", "thead{display:table-header-group}", "tr{break-inside:avoid}", "h2{font-size:17px;margin:24px 0 6px;break-after:avoid}", ".day{break-after:avoid}",
                 "@media screen{.cues{min-width:"):
        assert rule in style
    # The other columns leave the words more than a third of the paper: 186 mm between the margins, cells of 9.45 pt.
    narrow = [float(width) * columns.count(".cues") for columns, width in re.findall(r"((?:\.cues th:nth-child\(\d\),?)+)\{width:([\d.]+)em\}", style)]
    assert len(narrow) == 4 and sum(narrow) * 9.45 / 72 * 25.4 < 186 * 2 / 3, narrow
    # Black, grays and white only.
    colors = set(re.findall(r"#[0-9a-fA-F]{3,8}\b", style))
    assert colors and all(len(set(c[1:])) == 1 for c in colors), colors


def test_the_handover_check_first_says_whether_anything_is_open():
    r = case("check")
    # One sentence for each thing to do. A line that nobody can make out needs no words, one that is to be confirmed needs its speaker as
    # well. The number of a transcriber is no speaker yet.
    assert r["first"]["zh-TW"] == [["可以交了"], ["還有 2 句待確認。"], ["事件筆記第 2, 4 行的日期或時間無法確認。"],
                                   ["還有 1 句待確認。", "事件筆記第 3 行的日期或時間無法確認。"], ["本時段尚無逐字稿。"],
                                   ["還有 1 句待確認。", "1 句沒有內容。", "4 句未指定講者。"]]
    assert r["first"]["en"] == [["Ready to hand over"], ["Lines still to confirm: 2."], ["Event notes, line 2, 4: the date or time is not clear."],
                                ["Lines still to confirm: 1.", "Event notes, line 3: the date or time is not clear."], ["No transcript in this period yet."],
                                ["Lines still to confirm: 1.", "Lines without text: 1.", "Lines without a speaker: 4."]]
    assert all([len(x) for x in texts] == [1, 1, 1, 2, 1, 3] and len({s for x in texts for s in x}) == 8 and "report." not in json.dumps(texts) for texts in r["first"].values())
    # A line nobody can make out is answered, not open.
    assert r["unclear"] == "Ready to hand over"
    # Apart from it, under a heading of its own, what is only good to know: the period, the clock and, with sound not read yet, that the transcript does not need it.
    head = ["For reference", "Period　2026-03-01 12:00:01 – 12:01:01 UTC+08:00", "Recording time calibration　+1 s · Missing clock reference"]
    assert r["below"] == [head, head, head + ["Sound not read yet does not affect the transcript."], head]
    assert [x[2] for x in r["clock"][:2]] == ["Recording time calibration　None", "Recording time calibration　-2.5 s · port log"]
    # Material outside the check belongs at the top, never under "For reference".
    assert r["clock"][2] == head
    assert r["tags"] == [["p audit-state ready", "div audit-more"], ["ul audit-state", "div audit-more"]]


@pytest.mark.parametrize("locale,lines,notes", [
    ("zh-TW", "另含 3 句", "時段外的 2 筆"),
    ("en", "3 in total", "2 outside this period"),
    ("ja", "さらに 3 件", "区間外の 2 件"),
    ("zh-CN", "另含 3 句", "时段外的 2 条"),
])
def test_handover_names_extra_lines_and_notes_before_the_reference_table(locale, lines, notes):
    result = run_js("I.setLocale(" + json.dumps(locale) + ");" + r"""
const cue=(id,start,end)=>({id,start,end,text:'synthetic '+id,spk:'A',st:1});
const project={t0_utc:'2030-01-01T00:00:00Z',tz_hours:8,state:{A1:[cue(1,-1,1),cue(2,59,61)]},
 extra:{time_offset_s:5,events:'@2030-01-01T00:00:00Z start\n2030-01-01 08:01:05 end'}};
const inspect=(unresolved=[])=>{
 const s=R.summarize(project,{channels:['A1'],duration:60,unresolved});
 const html=R.check(s,['A1']), top=html.split('<div class="audit-more">')[0];
 return {ready:top.includes(s.text('ready')),top,excluded:s.excluded,rows:s.rows.length};
};
// Lines crossing a boundary are on the sheet. Notes at either endpoint, after correction, are on it too.
const full=inspect();
project.extra.events+='\n2030-01-01 08:00:04 before\n@2030-01-01T00:01:01Z after\ncontinuation';
const notes=inspect();
project.state.A1.push(cue(3,-1,0),{...cue(4,60,61),st:0,origNo:4});
project.state.C1=[cue(5,1,2)];
const both=inspect();
project.extra.events='25:61 invalid';const unknown=inspect([1]);
const s=R.summarize(project,{channels:['A1'],duration:60,unresolved:[1]});
console.log(JSON.stringify({full,notes,both,unknown,all:s.text('zipAllNotes'),printable:R.printable(s).includes(s.text('excluded',{n:3}))}));
""")
    assert result["full"]["ready"] and result["full"]["rows"] == 2
    assert not result["notes"]["ready"] and notes in result["notes"]["top"]
    both = result["both"]
    assert not both["ready"] and (both["excluded"], both["rows"]) == (3, 2)
    assert all(label in both["top"] for label in ("ZIP", "WAV", "SRT", "CSV", lines, notes))
    assert "report." not in both["top"] and "synthetic" not in both["top"]
    assert result["all"] in result["unknown"]["top"] and notes not in result["unknown"]["top"]
    assert result["printable"]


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
const preview = R.check(s,['A1']);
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
    # The number of the recording and the times in UTC come after the lines.
    assert html.index("check-time") < html.index("later") < html.index("check-source") < html.index("a" * 64) < html.index("2026-10-23 18:14:59.750")
    assert all(v not in html for v in ("excluded-start", "excluded-end", "excluded-channel", "report."))


def test_no_cell_of_a_csv_file_starts_a_formula_and_a_number_stays_one():
    result = run_js(r"""
console.log(JSON.stringify(['=1+1','  +SUM(1)','-5','@x','5 - 3','a "b"\nc','',null,undefined,-5,0,1.5].map(v=>R.csvCell(v))));
""")
    assert result == ['"\'=1+1"', '"\'  +SUM(1)"', '"\'-5"', '"\'@x"', '"5 - 3"', '"a ""b""\nc"', '""', '""', '""', '"-5"', '"0"', '"1.5"']


def test_lines_imported_without_a_number_are_counted_as_not_confirmed():
    # Imported by its first number (also 0), without one, and in a case file of an older version; a typed line and a confirmed one are not counted.
    assert case("imported") == [1, 1, 1, 0, 0]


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
console.log(JSON.stringify([R.check(s,['M1']),R.printable(s)]));
""")
    assert "<td>—</td>" in result[0] and "No transcript in this period yet." in result[0] and "Ready to hand over" not in result[0]
    # Printed by itself no sound goes with it.
    assert "(with WAV)" in result[0] and "WAV" not in result[1]
    assert "No transcript in this period yet." in result[1] and "UTC−03:30" in result[1]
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
  await confirmScopedBundle();VDRI18n.setLocale('en');await confirmScopedBundle();$('exSrt').onclick();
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


def test_the_sheet_numbers_its_lines_and_names_a_line_read_back_by_that_number():
    result = run_js(r"""
const cue=(id,start,text,more)=>({id,start,end:start+1,st:0,text,...more});
const project={t0_utc:'2026-03-01T00:00:00.000Z',recording_id:'a'.repeat(64),saved_at:'2026-03-01T01:00:00.000Z',
 state:{A1:[cue(1,1,'one'),cue(4,3,'two'),cue(9,5,'three',{repOf:4})],C1:[cue(3,2,'tug'),cue(7,6,'tug again',{repOf:9})],D1:[]}};
const html=R.printable(R.summarize(project,{name:'x',duration:4.5+3,channels:['A1','C1'],unresolved:[]}));
const only=R.printable(R.summarize({...project,state:{...project.state}},{name:'x',duration:60,channels:['C1'],unresolved:[]}));
const rows=h=>[...h.matchAll(/<tr><td>(\d+)<\/td><td>[^<]*<\/td><td>(\w+)<\/td><td>[^<]*<\/td><td class="speech">(.*?)<\/td><td[^>]*>(.*?)<\/td>/g)].map(m=>[m[1]+' '+m[2],m[3],m[4]]);
console.log(JSON.stringify([rows(html),rows(only)]));
""")
    assert result[0] == [["1 A1", "one", ""], ["2 C1", "tug", ""], ["3 A1", "two", ""], ["4 A1", "three", "覆誦 #3"], ["5 C1", "tug again", "覆誦 #4"]]
    # The line read back is named although its channel is not on the sheet.
    assert result[1] == [["1 C1", "tug", ""], ["2 C1", "tug again", "覆誦 A1 00:00:05"]]
