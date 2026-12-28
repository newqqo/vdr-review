"""Generic SRT round trips use synthetic text and source-bound receipts only."""

import hashlib
import json
import shutil

import pytest

from test_vdr_editor import HARNESS, SRC, run_node

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")

RECEIPT = {
    "kind": "vdr-transcription-export",
    "version": 1,
    "recording_id": "a" * 64,
    "channel": "A1",
    "source_start_utc": "2026-01-01T00:10:00.000Z",
    "source_end_utc": "2026-01-01T02:10:00.000Z",
    "display_tz_hours": 8,
    "corrected_start_utc": "2026-01-01T00:10:30.000Z",
    "time_correction": {"offset_s": 30, "basis": "synthetic independent clock check"},
    "audio_file": "A1_synthetic_excerpt.wav",
    "audio_sha256": "b" * 64,
}


def compact_receipt(**changes):
    # Three retained intervals 1–3, 10–13 and 70–71 seconds become a six-second WAV.
    value = {**RECEIPT, "version": 2, "source_start_utc": "2026-01-01T00:00:00.000Z",
             "source_end_utc": "2026-01-01T00:02:00.000Z", "corrected_start_utc": "2026-01-01T00:00:30.000Z",
             "time_map": {"sample_rate": 8000, "output_samples": 48000,
                          "intervals": [[8000, 24000], [80000, 104000], [560000, 568000]]}, **changes}
    timing = value["time_map"]
    fields = [value[k] for k in ("recording_id", "channel", "source_start_utc", "source_end_utc", "audio_sha256")]
    fields += [timing[k] for k in ("sample_rate", "output_samples", "intervals")]
    key = hashlib.sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()[:16]
    value["audio_file"] = f"VDR-ASR_{value['channel']}_{key}.wav"
    return value


def pure(code):
    return run_node(
        "const SRC=" + json.dumps(SRC) + ",E=require(SRC+'/srt.js');"
        "const receipt=" + json.dumps(RECEIPT) + ";\n"
        "const compact=" + json.dumps(compact_receipt()) + ";\n" + code
    )


def ui(code, before=""):
    harness = HARNESS.replace("const editor=Editor.init(ctx);", before + "\nconst editor=Editor.init(ctx);")
    helper = r"""
function field(id,node=$('imSrtBtn').adjacent){
 if(node.id===id)return node;for(const c of node.children){const f=field(id,c);if(f)return f;}
}
async function openSrt(text='1\n00:00:01,125 --> 00:00:02,250\nsynthetic words',name='synthetic.srt'){
 const bytes=new TextEncoder().encode(text);
 await $('imSrt').onchange({target:{files:[{name,size:bytes.byteLength,arrayBuffer:async()=>bytes.buffer}],value:'selected'}});
}
// An SRT and the TXT of the same transcription, as the transcriber gives them: the TXT has the speakers, and no end of a line.
const madeFile=(name,text)=>{const bytes=new TextEncoder().encode(text);return {name,size:bytes.byteLength,arrayBuffer:async()=>bytes.buffer};};
const talkSrt=madeFile('talk.srt','1\n00:00:01,000 --> 00:00:02,000\nSteady.\n\n2\n00:00:03,040 --> 00:00:04,000\nSteady, sir.\n\n3\n00:00:05,500 --> 00:00:06,000\nMidships.\n\n4\n00:00:08,000 --> 00:00:09,000\nHm.');
const talkTxt=madeFile('talk.txt','Transcript\n\n[00:00:01.000] Guest-1: Steady.\n\n[00:00:03.040] Guest-2: Steady, sir.\n\n[00:00:05.500] Guest-1: Midships.\n\n[00:00:08.000] Unknown: Hm.\n');
const openFiles=(...files)=>$('imSrt').onchange({target:{files,value:'selected'}}),addTxt=file=>field('srtSpeakersFile').onchange({target:{files:[file],value:'selected'}});
const speakersNow=()=>editor.state().A1.map(c=>[c.spk,c.srt_speaker??null,c.srt_speaker_group??null]);
const receipt=RECEIPT;
""".replace("RECEIPT", json.dumps(RECEIPT))
    return run_node("const SRC=" + json.dumps(SRC) + ";\n" + harness + helper + code)


def test_parse_srt_keeps_fractional_times_multiline_original_and_long_hours():
    result = pure(r"""
console.log(JSON.stringify(E.parseSrt('\uFEFF1\r\n02:59:59,1 --> 03:00:01,025\r\n第一行\r\n第二行\r\n\r\n\r\n2\r\n03:59:59.125 --> 04:00:00.250\r\nlast')));
""")
    assert result == [
        {"s": 10799.1, "e": 10801.025, "text": "第一行\n第二行", "no": "1"},
        {"s": 14399.125, "e": 14400.25, "text": "last", "no": "2"},
    ]


def test_srt_file_hash_identifies_original_bom_and_newline_bytes_not_normalized_text():
    result = pure(r"""
(async()=>{
 const crypto=require('node:crypto'),text='\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\n原文 / 日本語\r\n';
 const bytes=new TextEncoder().encode(text),file={size:bytes.byteLength,arrayBuffer:async()=>bytes.buffer,
  text(){throw Error('Do not hash re-encoded File.text()');}};
 const original=await E.readSrtFile(file),normalized=await E.readSrtFile(new Blob([text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n')]));
 console.log(JSON.stringify({original,normalized,expected:crypto.createHash('sha256').update(bytes).digest('hex'),
  bytes:bytes.byteLength,sameCues:JSON.stringify(original.got)===JSON.stringify(normalized.got)}));
})();
""")
    assert result["original"]["srt_sha256"] == result["expected"]
    assert result["original"]["srt_bytes"] == result["bytes"]
    assert result["original"]["srt_sha256"] != result["normalized"]["srt_sha256"]
    assert result["sameCues"]
    assert result["original"]["got"][0]["text"] == "原文 / 日本語"


def test_subtitles_in_the_encodings_of_windows_programs_keep_their_words():
    result = pure(r"""
const text='1\r\n00:00:01,000 --> 00:00:02,000\r\n右舵十五，減半速。\r\n',wide=Buffer.from('\ufeff'+text,'utf16le');
const files={utf8:Buffer.from(text),marked:Buffer.from('\ufeff'+text),
 big5:Buffer.concat([Buffer.from(text.slice(0,33)),Buffer.from('a56bb2eba451a4ada141b4eea562b374a143','hex')]),
 utf16le:wide,utf16be:Buffer.from(wide).swap16(),damaged:Buffer.from(Buffer.from(text).toString('hex').replace('e4ba94','e4ba'),'hex')};
(async()=>{
 const out={};
 for(const [name,bytes] of Object.entries(files)){const r=await E.readSrtFile(new Blob([bytes]));
  out[name]=[r.got[0].s,r.got[0].text,r.srt_bytes===bytes.length&&r.srt_sha256===require('crypto').createHash('sha256').update(bytes).digest('hex')];}
 console.log(JSON.stringify(out));
})();
""")
    # A damaged character stays visible as one, and the hash is that of the file as it is.
    words = {name: "右舵十五，減半速。" for name in ("utf8", "marked", "big5", "utf16le", "utf16be")} | {"damaged": "右舵十\ufffd，減半速。"}
    assert result == {name: [1, said, True] for name, said in words.items()}


def test_an_older_encoding_is_that_of_the_language_of_the_page_and_never_another():
    result = pure(r"""
const I=require(SRC+'/i18n.js'),lead=Buffer.from('1\r\n00:00:01,000 --> 00:00:02,000\r\n');
const hex={big5:'a56bb2eba451a4ada141b4eea562b374a143',gbk:'d3d2b6e6caaecee5a3acbcf5b0ebcbd9a1a3',sjis:'96ca91c78f5c8cdc81418cb891ac8142',western:'537465657220303930b054',
 damaged:Buffer.from('右舵十五，减半速。').toString('hex').replace('e4ba94','e4ba'),lost:Buffer.from('\ufffd\ufffd').toString('hex')};
const read=async(locale,name)=>{I.setLocale(locale);return (await E.readSrtFile(new Blob([lead,Buffer.from(hex[name],'hex')]))).got[0].text;};
(async()=>{
 const own=[await read('zh-TW','big5'),await read('zh-CN','gbk'),await read('ja','sjis')],english=[await read('en','western'),await read('en','big5')];
 const damaged=[],lost=[];for(const locale of ['zh-TW','zh-CN','ja','en']){damaged.push(await read(locale,'damaged'));lost.push(await read(locale,'lost'));}
 console.log(JSON.stringify({own,english,damaged,lost}));
})();
""")
    assert result["own"] == ["右舵十五，減半速。", "右舵十五，减半速。", "面舵十五、減速。"]
    # In English, what cannot be read is seen as such and takes no letter with it.
    assert result["english"][0] == "Steer 090\ufffdT" and set(result["english"][1]) & set("右舵十五") == set() and "\ufffd" in result["english"][1]
    # Neither one damaged character nor signs that were lost before the file was written make it a file of another encoding.
    assert result["damaged"] == ["右舵十\ufffd，减半速。"] * 4 and result["lost"] == ["\ufffd\ufffd"] * 4


def test_srt_file_byte_limit_is_checked_before_hashing_and_after_reading():
    result = pure(r"""
(async()=>{
 const P=require(SRC+'/project.js'),original=P.sha256;let reads=0,hashes=0,errors=[];
 P.sha256=async()=>{hashes++;return 'a'.repeat(64);};
 try{for(const file of [{size:20000001,arrayBuffer:async()=>{reads++;return new ArrayBuffer(1);}},
   {size:1,arrayBuffer:async()=>{reads++;return new ArrayBuffer(20000001);}}]){
  try{await E.readSrtFile(file);}catch(e){errors.push(e.i18nKey);}
 }}finally{P.sha256=original;}
 console.log(JSON.stringify({reads,hashes,errors}));
})();
""".replace("SRC+'/project.js'", json.dumps(SRC + "/project.js")))
    assert result == {"reads": 1, "hashes": 0, "errors": ["editor.srtInvalid"] * 2}


def test_srt_hash_failure_keeps_existing_case_and_cache_without_opening_import_preview():
    result = ui(r"""
(async()=>{
 editor.state().A1.push({...cue});editor.changed();
 const before=JSON.stringify(editor.state()),cache=storage.get(ctx.KEY),dirty=editor.dirty();
 VDRProject.sha256=async()=>{throw Error('synthetic hash failure');};
 await openSrt();
 console.log(JSON.stringify({sameState:before===JSON.stringify(editor.state()),sameCache:cache===storage.get(ctx.KEY),
  sameDirty:dirty===editor.dirty(),hidden:$('imSrtBtn').adjacent.hidden,alerts}));
})();
""")
    assert result["sameState"] and result["sameCache"] and result["sameDirty"] and result["hidden"]
    assert len(result["alerts"]) == 1 and "synthetic hash failure" in result["alerts"][0]


def test_the_preview_counts_the_whole_case_and_says_that_notes_stay_text():
    result = ui(r"""
(async()=>{
 const preview=()=>field('srtImportPreview').textContent;
 await openSrt('1\n00:00:01,000 --> 00:00:02,000\nplain [port] words');const plain=preview();
 editor.state().A1.push({...cue});editor.changed();
 await openSrt('1\n00:00:01,000 --> 00:00:02,000\nfirst\n\n2\n00:00:03,000 --> 00:00:04,000\nsecond 〔聽不清楚〕');const marked=preview();
 console.log(JSON.stringify({plain,marked}));
})();
""")
    assert "全案" not in result["plain"] and "註記" not in result["plain"]
    assert "全案 A1 已有 1 句" in result["marked"] and "〔聽不清楚〕等註記會留在文字裡" in result["marked"]


ONE, TWO = ["A1 講者 1", "Guest-1", "A1 講者 1"], ["A1 講者 2", "Guest-2", "A1 講者 2"]
NOBODY = ["", None, None]


def test_the_speakers_of_a_txt_chosen_with_its_srt_come_onto_the_lines():
    result = ui(r"""
(async()=>{
 await openFiles(talkTxt,talkSrt);const seen=[field('srtImportPreview').textContent,field('srtSpeakersText').textContent];
 field('srtImportApply').onclick();const all=editor.state().A1;
 console.log(JSON.stringify({seen,now:speakersNow(),st:all.map(c=>c.st),source:all[0].srt_source,shared:new Set(all.map(c=>c.srt_source)).size,spks:$('spkbar').innerHTML,alerts}));
})();
""")
    assert "3 句有講者編號，共 2 位" in result["seen"][0] and result["seen"][1] == "talk.txt"
    assert result["now"] == [ONE, TWO, ONE, NOBODY] and result["st"] == [0] * 4 and result["alerts"] == []
    # Where they came from is kept beside the subtitles, and a number is not added to the list of speakers.
    speakers = result["source"]["speakers"]
    assert (result["source"]["file"], speakers["file"], len(speakers["sha256"]), speakers["bytes"] > 100) == ("talk.srt", "talk.txt", 64, True)
    assert speakers["sha256"] != result["source"]["srt_sha256"] and result["shared"] == 1
    assert "船長" in result["spks"] and "A1" not in result["spks"]


def test_a_txt_alone_goes_to_the_subtitles_read_in_before_and_leaves_a_name_alone():
    result = ui(r"""
(async()=>{
 await openFiles(talkTxt);const first=alerts.splice(0);
 await openFiles(talkSrt);field('srtImportApply').onclick();const bare=speakersNow();
 editor.state().A1[2].spk='Captain';editor.changed();
 await openFiles(talkTxt);const after=speakersNow(),said=$('edsave').textContent,files=editor.state().A1.map(c=>c.srt_source.speakers?.file??null);
 await openFiles(talkTxt);const again=alerts.splice(0);
 await openFiles(madeFile('other.txt','[00:00:01.000] Guest-1: Something else.'));const other=alerts.splice(0);
 $('edundo').onclick();
 console.log(JSON.stringify({first,bare,after,said,files,again,other,back:speakersNow(),undone:$('edsave').textContent}));
})();
""")
    assert result["first"] == result["other"] == ["這個 TXT 和已匯入的字幕對不起來，請連同同一次轉錄的 SRT 一起選"]
    assert result["bare"] == [NOBODY] * 4
    assert result["after"] == [ONE, TWO, ["Captain", "Guest-1", None], NOBODY] and result["files"] == ["talk.txt"] * 3 + [None]
    assert result["said"] == "A1 有 3 句標上講者編號，點編號可以整組取名" and result["again"] == ["這份 TXT 的講者編號已經標上了"]
    assert result["back"] == [NOBODY, NOBODY, ["Captain", None, None], NOBODY] and result["undone"] == "已復原 2 句的講者"


def test_a_txt_of_something_else_is_named_and_left_out_while_its_srt_can_be_imported():
    result = ui(r"""
(async()=>{
 const seen=[],note=()=>seen.push([field('srtSpeakersText').textContent,/(\d+) 句有講者編號/.exec(field('srtImportPreview').textContent)?.[1]??null,field('srtImportApply').disabled]);
 await openFiles(talkSrt,madeFile('foreign.txt','[00:00:02.000] Guest-1: a\n[00:00:04.000] Guest-2: b\n[00:00:07.000] Guest-3: c'));note();
 await addTxt(talkTxt);note();
 await addTxt(madeFile('plain.txt','[00:00:01.000] Steady.\n[00:00:03.040] Steady, sir.'));note();
 field('srtImportApply').onclick();const now=speakersNow(),source=editor.state().A1[0].srt_source.speakers??null;
 await openFiles(talkSrt,talkSrt);const twice=alerts.splice(0),shut=$('imSrtBtn').adjacent.hidden;
 await openFiles(talkSrt);const empty=field('srtSpeakersText').textContent;
 console.log(JSON.stringify({seen,now,source,twice,shut,empty,count:editor.state().A1.length}));
})();
""")
    assert result["seen"] == [["foreign.txt：和這份 SRT 不是同一次轉錄，沒有採用", None, False], ["talk.txt", "3", False],
                              ["plain.txt：TXT 裡讀不到講者。每句要像「[00:00:03.960] Guest-1: 內容」", None, False]]
    assert result["now"] == [NOBODY] * 4 and result["source"] is None
    assert result["twice"] == ["SRT 未匯入，目前核聽內容保留不變：一次匯入一份 SRT，可以連同它的 TXT 一起選"] and result["shut"]
    assert result["empty"] == "" and result["count"] == 4


def test_the_numbers_of_a_second_transcription_on_a_channel_are_other_people():
    result = ui(r"""
(async()=>{
 await openFiles(talkSrt,talkTxt);field('srtImportApply').onclick();
 const later=[8,9].map(n=>madeFile('later.'+(n===8?'srt':'txt'),n===8?'1\n00:01:00,000 --> 00:01:02,000\nLet go aft.':'[00:01:00.000] Guest-1: Let go aft.'));
 await openFiles(...later);field('srtImportApply').onclick();
 console.log(JSON.stringify([speakersNow(),alerts]));
})();
""")
    assert result == [[ONE, TWO, ONE, NOBODY, ["A1 講者 1 (2)", "Guest-1", "A1 講者 1 (2)"]], []]


def test_a_real_name_in_the_txt_is_used_as_it_is_and_joins_the_list():
    result = ui(r"""
(async()=>{
 const names=()=>[...$('spkbar').innerHTML.matchAll(/data-spk="([^"]+)"/g)].map(m=>m[1]),before=names();
 await openFiles(talkSrt,madeFile('named.txt','[00:00:01.000] vts: Steady.\n[00:00:03.040] Bosun: Steady, sir.\n[00:00:05.500] Bosun: Midships.\n[00:00:08.000] Guest-3: Hm.'));
 field('srtImportApply').onclick();const both=speakersNow(),listed=names().slice(before.length);$('edundo').onclick();
 await openFiles(talkSrt);field('srtImportApply').onclick();await openFiles(madeFile('later.txt','[00:00:01.000] VTS: Steady.\n[00:00:03.040] Second pilot: Steady, sir.\n[00:00:05.500] Bosun: Midships.'));
 console.log(JSON.stringify({both,listed,later:speakersNow(),after:names().slice(before.length),alerts}));
})();
""")
    # Written in other letters, it is the speaker of the list all the same.
    assert result["both"] == [["VTS", "vts", "A1 vts"], ["Bosun", "Bosun", "A1 Bosun"], ["Bosun", "Bosun", "A1 Bosun"], ["A1 講者 3", "Guest-3", "A1 講者 3"]]
    assert result["listed"] == ["Bosun"] and result["after"] == ["Bosun", "Second pilot"] and result["alerts"] == []
    assert result["later"] == [["VTS", "VTS", "A1 VTS"], ["Second pilot", "Second pilot", "A1 Second pilot"], ["Bosun", "Bosun", "A1 Bosun"], NOBODY]


def test_cancelling_during_srt_hashing_cannot_reopen_preview_or_import_anything():
    result = ui(r"""
(async()=>{
 editor.state().A1.push({...cue});editor.changed();
 const before=JSON.stringify(editor.state()),cache=storage.get(ctx.KEY);let finish;
 VDRProject.sha256=()=>new Promise(resolve=>{finish=resolve;});
 const operation=openSrt();while(!finish)await Promise.resolve();
 field('srtImportCancel').onclick();finish('b'.repeat(64));await operation;
 console.log(JSON.stringify({sameState:before===JSON.stringify(editor.state()),sameCache:cache===storage.get(ctx.KEY),
  hidden:$('imSrtBtn').adjacent.hidden,alerts}));
})();
""")
    assert result == {"sameState": True, "sameCache": True, "hidden": True, "alerts": []}


def test_new_srt_selection_supersedes_old_hash_and_stale_read_errors():
    result = ui(r"""
(async()=>{
 const hash=VDRProject.sha256;let finish,first=true;
 VDRProject.sha256=bytes=>{if(first){first=false;return new Promise(resolve=>{finish=resolve;});}return hash(bytes);};
 const older=openSrt(undefined,'older.srt');while(!finish)await Promise.resolve();
 await openSrt(undefined,'newer.srt');const before=field('srtImportPreview').textContent;
 finish('c'.repeat(64));await older;const newerKept=before===field('srtImportPreview').textContent;
 let reject;const stale=$('imSrt').onchange({target:{files:[{name:'stale.srt',arrayBuffer:()=>new Promise((_,no)=>{reject=no;})}],value:'x'}});
 await openSrt(undefined,'latest.srt');reject(Error('stale read failure'));await stale;
 field('srtImportApply').onclick();
 console.log(JSON.stringify({newerKept,source:editor.state().A1[0].srt_source,alerts}));
})();
""")
    assert result["newerKept"] and result["alerts"] == []
    assert result["source"]["file"] == "latest.srt"
    assert result["source"]["srt_sha256"] not in ["b" * 64, "c" * 64]


def test_srt_provenance_is_retained_through_save_reopen_and_project_merge():
    result = ui(r"""
(async()=>{
 const raw='\uFEFF1\r\n00:00:01,125 --> 00:00:02,250\r\n原始字幕\r\n';
 const bytes=new TextEncoder().encode(raw),hash=await VDRProject.sha256(bytes),started=Date.now();
 await openSrt(raw,'A1_synthetic_excerpt.srt');field('srtImportApply').onclick();
 const source=JSON.parse(JSON.stringify(editor.state().A1[0].srt_source)),finished=Date.now();
 let saved;global.showSaveFilePicker=async()=>({name:'case.json',createWritable:async()=>({
  write:async b=>{saved=JSON.parse(await b.text());},close:async()=>{}})});
 await $('saveP').onclick();const savedSource=saved.state.A1[0].srt_source;
 editor.state().A1[0].text='temporary edit';editor.changed();
 // With a note of somebody else, so that it is not simply the file last saved here.
 await load({...saved,extra:{...saved.extra,events:'00:01 synthetic note'}});
 const reopened=editor.state().A1[0];
 const empty=doc();empty.state.A1=[];empty.uid=1;
 const merged=VDRProject.mergeProjects(empty,saved).project.state.A1[0];
 console.log(JSON.stringify({source,hash,bytes:bytes.byteLength,started,finished,savedSource,
  reopened,merged,unchanged:JSON.stringify(savedSource)===JSON.stringify(source)}));
})();
""", "ctx.exports=()=>[" + json.dumps(RECEIPT) + "];")
    source = result["source"]
    assert source["srt_sha256"] == result["hash"] and source["srt_bytes"] == result["bytes"]
    assert source["audio_sha256"] == "b" * 64 and source["method"] == "export_receipt"
    assert source["zero_source_utc"] == RECEIPT["source_start_utc"]
    assert source["imported_at_utc"].endswith("Z")
    from datetime import datetime

    imported = datetime.fromisoformat(source["imported_at_utc"].replace("Z", "+00:00")).timestamp() * 1000
    assert result["started"] <= imported <= result["finished"]
    assert result["unchanged"] and result["savedSource"] == source
    assert result["reopened"]["srt_source"] == source and result["merged"]["srt_source"] == source
    assert result["reopened"]["orig"] == result["merged"]["orig"] == "原始字幕"
    assert result["reopened"]["text"] == result["merged"]["text"] == "原始字幕"


def test_a_clock_corrected_while_the_panel_is_open_keeps_the_subtitles_on_their_sound():
    result = ui(r"""
(async()=>{
 await openSrt();const start=field('srtLocalStart'),origin=field('srtImportOrigin'),seen=()=>[origin.value,start.value,origin.children.find(o=>o.value==='receipt:0').textContent.includes('08:11:00')];
 const before=seen();shift=60;editor.clockMoved(60);const kept=seen();
 origin.value='manual';origin.onchange();start.value='2026-01-01T08:01:05.000';shift=30;editor.clockMoved(-30);const after=seen();
 field('srtImportApply').onclick();console.log(JSON.stringify({before,kept,after,start:editor.state().A1[0].start}));
})();
""", "let shift=0;ctx.ofs=()=>shift;ctx.exports=()=>[" + json.dumps(RECEIPT) + "];")
    assert result["before"] == ["receipt:0", "2026-01-01T08:00:00.000", False]
    assert result["kept"] == ["receipt:0", "2026-01-01T08:01:00.000", True]
    # The start typed by hand is the same moment of the recording: 5 s after its beginning.
    assert result["after"][:2] == ["manual", "2026-01-01T08:00:35.000"] and result["start"] == 6.125


def test_old_projects_without_srt_hash_remain_loadable_and_mergeable():
    result = ui(r"""
(async()=>{
 const old=doc(),origin={file:'legacy.srt',method:'manual_local_time',zero_source_utc:old.t0_utc};
 old.state.A1[0].srt_source=origin;await load(old);
 const loaded=editor.state().A1[0],base=doc();base.state.A1=[];base.uid=1;
 const merged=VDRProject.mergeProjects(base,old).project.state.A1[0];
 console.log(JSON.stringify({loaded:loaded.srt_source,merged:merged.srt_source,alerts}));
})();
""")
    assert result["loaded"] == result["merged"] == {
        "file": "legacy.srt", "method": "manual_local_time", "zero_source_utc": "2026-01-01T00:00:00.000Z"
    }
    assert result["alerts"] == []


@pytest.mark.parametrize("suffix", [
    "not an SRT block", "2\n00:00:02,000 --> invalid\nwords",
    "2\n00:60:00,000 --> 01:01:00,000\nwords",
    "2\n00:00:03,000 --> 00:00:02,000\nwords",
    "2\n00:00:02,000 --> 00:00:03,000\nwords\u0000",
])
def test_malformed_block_rejects_whole_srt_instead_of_silently_skipping(suffix):
    text = "1\n00:00:00,000 --> 00:00:01,000\nvalid\n\n" + suffix
    result = pure("let error='';try{E.parseSrt(" + json.dumps(text) + ")}catch(e){error=e.message;}console.log(JSON.stringify({error}));")
    assert result["error"]



def test_zero_length_block_is_kept_for_timing_review_not_skipped():
    # AI transcripts often give a short word the same start and end. It is neither dropped nor fatal:
    # it is kept with its text, and the import flags it for timing review.
    text = "1\n00:00:00,000 --> 00:00:01,000\nvalid\n\n2\n00:00:02,000 --> 00:00:02,000\nwords"
    result = pure("console.log(JSON.stringify(E.parseSrt(" + json.dumps(text) + ")));")
    assert result == [{"s": 0, "e": 1, "text": "valid", "no": "1"}, {"s": 2, "e": 2, "text": "words", "no": "2"}]

def test_receipt_uses_raw_source_time_even_when_current_correction_changed():
    result = pure(r"""
const got=E.parseSrt('1\n00:00:01,125 --> 00:00:02,250\nhello');
const base={recordingId:'a'.repeat(64),channels:['A1','C1'],channel:'A1',t0:1767225600,displayTzHours:8};
const first=E.srtAlignment(got,{...base,receipt,offsetSeconds:30});
const correctedAgain=E.srtAlignment(got,{...base,receipt,offsetSeconds:-12});
const manual=E.srtAlignment(got,{...base,localStart:'2026-01-01T08:10:30.000',offsetSeconds:30});
console.log(JSON.stringify({shift:first.shift,start:first.start,end:first.end,changedShift:correctedAgain.shift,
 manualShift:manual.shift,sourceZero:first.zero_utc}));
""")
    assert result == {"shift": 600, "start": 601.125, "end": 602.25,
                      "changedShift": 600, "manualShift": 600, "sourceZero": RECEIPT["source_start_utc"]}


def test_compact_name_binds_the_map_and_survives_a_renamed_source_folder():
    result = pure(r"""
const same={contentId:'c'.repeat(64)},moved='d'.repeat(64);
const check=r=>E.validateTranscriptionReceipt(r,moved,['A1'],same);
const bound={...compact,content_id_version:2,content_id:same.contentId},again=check(check(bound));
const name=E.compactName({...again,time_correction:{offset_s:0,basis:''}});
const changed=E.compactName({...again,time_map:{...again.time_map,intervals:[[0,16000],[80000,104000],[560000,568000]]}});
let error;try{check({...bound,content_id:'e'.repeat(64)})}catch(e){error=e.i18nKey}
console.log(JSON.stringify({name,different:changed!==name,error}));
""")
    assert result == {"name": compact_receipt()["audio_file"], "different": True, "error": "editor.receiptForeign"}


def test_compact_receipt_rejects_invalid_maps_even_with_matching_names_and_disallows_downgrades():
    result = pure(r"""
const fails=r=>{try{E.validateTranscriptionReceipt(r,receipt.recording_id,['A1']);return false;}catch(e){return !!e.i18nKey;}};
const badMap=extra=>{
 const r={...compact,time_map:{...compact.time_map,...extra}};
 r.audio_file=E.compactName(r);return fails(r);
};
const malformed=[
 {sample_rate:0},{sample_rate:7999},{sample_rate:48001},{sample_rate:8000.5},{sample_rate:'8000'},
 {output_samples:48000.1},{output_samples:47999},{output_samples:'48000'},{output_samples:0},
 {intervals:[]},{intervals:null},{intervals:{}},{intervals:[null]},{intervals:[[0,48000,9]]},
 {intervals:[[-1,47999]]},{intervals:[[1.5,48001.5]]},{intervals:[[0,'48000']]},
 {intervals:[[0,48000],[49000,49000]]},{intervals:[[0,49000],[51000,50000]]},
 {intervals:[[0,30000],[29000,47000]]},{intervals:[[0,30000],[30000,48000]]},
 {intervals:[[90000,120000],[30000,48000]]},{intervals:[[912001,960001]]},
 {intervals:Array.from({length:120001},(_,i)=>[i*2,i*2+1]),output_samples:120001}
];
console.log(JSON.stringify({invalid:malformed.map(badMap),badReceipt:[
 {...compact,version:3},{...compact,version:'2'},{...compact,version:1},{...receipt,audio_file:compact.audio_file},
 {...receipt,time_map:compact.time_map},{...compact,time_map:null},{...compact,audio_file:receipt.audio_file},
 {...compact,audio_sha256:'c'.repeat(64)}, {...compact,source_end_utc:'2026-01-01T00:02:01.000Z'},
 {...compact,time_map:{...compact.time_map,intervals:[[0,48000]]}}
].map(fails)}));
""")
    assert all(result["invalid"]) and all(result["badReceipt"])


def test_compact_alignment_restores_unordered_cues_and_assigns_each_side_of_a_cut_once():
    result = pure(r"""
const options={recordingId:receipt.recording_id,channels:['A1'],channel:'A1',t0:1767225600-120,displayTzHours:8,receipt:compact};
const got=[{s:5,e:6},{s:2,e:5},{s:0,e:2},{s:1.5,e:5.5},{s:2,e:2},{s:6,e:6}];
const a=E.srtAlignment(got,{...options,offsetSeconds:-30});
const b=E.srtAlignment(got,{...options,offsetSeconds:60});
console.log(JSON.stringify({start:a.start,end:a.end,zero:a.zero_utc,same:JSON.stringify(a)===JSON.stringify(b),
 times:a.mapped.map(c=>[c.s+a.shift,c.e+a.shift,c.join]),original:got[3]}));
""")
    assert result == {"start": 121, "end": 191, "zero": "2026-01-01T00:00:01.000Z", "same": True,
                      "times": [[190, 191, False], [130, 133, False], [121, 123, False],
                                [122.5, 190.5, True], [130, 130, False], [191, 191, False]],
                      "original": {"s": 1.5, "e": 5.5}}


def test_joined_parts_keep_only_the_heard_intersections_after_a_move_and_change_of_period():
    result = pure(r"""
const same={contentId:'c'.repeat(64)},bound={...compact,content_id_version:2,content_id:same.contentId};
const options={recordingId:'d'.repeat(64),same,channels:['A1','C1'],channel:'A1',receipts:[receipt,bound],
 t0:1767225600-120,duration:200};
const cue={start:122.5,end:190.5,st:0,timing_review:{reason:'srt_join'},srt_range:[1.5,5.5],
 srt_source:{method:'compact_receipt',file:'renamed.srt',audio_file:compact.audio_file,audio_sha256:compact.audio_sha256}};
const before=JSON.stringify([cue,options]);
const parts=E.joinedParts(cue,options);
const later=E.joinedParts({...cue,start:0.5,end:68.5},{...options,t0:1767225602,duration:68.5});
console.log(JSON.stringify({parts,later,unchanged:before===JSON.stringify([cue,options])}));
""")
    assert result == {"parts": [[122.5, 123], [130, 133], [190, 190.5]],
                      "later": [[0.5, 1], [8, 11], [68, 68.5]], "unchanged": True}


def test_joined_parts_share_the_importers_rounded_cuts_without_an_extra_fragment():
    result = pure(r"""
compact.time_map={sample_rate:22050,output_samples:66155,intervals:[[0,22046],[44100,66159],[88200,110250]]};
compact.audio_file=E.compactName(compact);
const options={recordingId:compact.recording_id,channels:['A1'],channel:'A1',t0:1767225600,duration:60,receipts:[compact]};
const cue={timing_review:{reason:'srt_join'},srt_source:{method:'compact_receipt',
 audio_file:compact.audio_file,audio_sha256:compact.audio_sha256}};
const run=(s,e,start,end)=>E.joinedParts({...cue,start,end,srt_range:[s,e]},options);
console.log(JSON.stringify([run(0.75,2,0.75,66159/22050),run(1,3.001,2,5)]));
""")
    assert result == [[[0.75, 22046 / 22050], [2, 66159 / 22050]], [[2, 66159 / 22050], [4, 5]]]


def test_joined_parts_fall_back_to_ordinary_playback_for_unverified_or_changed_lines():
    result = pure(r"""
const base={recordingId:compact.recording_id,channels:['A1','C1'],channel:'A1',t0:1767225600,duration:90,receipts:[compact]};
const source={method:'compact_receipt',audio_file:compact.audio_file,audio_sha256:compact.audio_sha256};
const cue={timing_review:{reason:'srt_join'},start:2.5,end:70.5,srt_range:[1.5,5.5],srt_source:source};
const wrong=[{receipts:[]},{receipts:[receipt]},{receipts:[{...compact,time_map:null}]},{channel:'C1'},
 {channels:['C1']},{recordingId:'e'.repeat(64)},{duration:70.49},{t0:base.t0+1},{duration:NaN}];
const edits=[{timing_review:null},{timing_review:{reason:'srt_zero_duration'}},{start:2.499},{end:70.499},
 {start:-1},{end:NaN},{srt_source:null},{srt_range:null},{srt_range:[1.5]},{srt_range:[1.5,5.5,6]},
 {srt_range:[5.5,1.5]},{srt_range:[1.5,6.001]},{srt_range:[1.5,5.5001]},{srt_range:[1,2],start:2,end:3}];
for(const changed of [{method:'export_receipt'},{audio_file:receipt.audio_file},{audio_sha256:'f'.repeat(64)},
 {zero_source_utc:'2026-01-01T00:01:00.000Z'}])edits.push({srt_source:{...source,...changed}});
const all=[...wrong.map(change=>E.joinedParts(cue,{...base,...change})),
 ...edits.map(change=>E.joinedParts({...cue,...change},base))];
console.log(JSON.stringify(all.every(parts=>Array.isArray(parts)&&!parts.length)));
""")
    assert result


def test_compact_cuts_snap_at_srt_precision_and_keep_exact_source_samples_on_both_sides():
    result = pure(r"""
// The first cut rounds up to 1 s, the second rounds down to 2 s.
compact.time_map={sample_rate:22050,output_samples:66155,intervals:[[0,22046],[44100,66159],[88200,110250]]};
compact.audio_file=E.compactName(compact);
const got=[{s:0,e:1},{s:1,e:2},{s:2,e:2},{s:2,e:3.001},{s:0.999,e:1.001},{s:1.999,e:2.001}];
const a=E.srtAlignment(got,{recordingId:receipt.recording_id,channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,receipt:compact});
console.log(JSON.stringify({times:a.mapped.map(c=>[c.s*22050,c.e*22050]),joins:a.mapped.map(c=>c.join)}));
""")
    assert result["joins"] == [False, False, False, False, True, True]
    expected = [[0, 22046], [44100, 66159], [88200, 88200], [88200, 110250],
                [22027.95, 44126.05], [66131.95, 88217.05]]
    for got, samples in zip(result["times"], expected):
        assert got == pytest.approx(samples, abs=1e-8)


def test_compact_cut_rounding_breaks_half_millisecond_ties_up_and_handles_coincident_cuts():
    result = pure(r"""
function run(intervals,got){
 compact.time_map={sample_rate:8000,output_samples:intervals.reduce((n,[a,b])=>n+b-a,0),intervals};
 compact.audio_file=E.compactName(compact);
 const a=E.srtAlignment(got,{recordingId:receipt.recording_id,channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,receipt:compact});
 return a.mapped.map(c=>[c.s,c.e,c.join]);
}
console.log(JSON.stringify({
 half:run([[0,8004],[16000,24000]],[{s:1,e:1.001},{s:1.001,e:1.002}]),
 same:run([[0,7999],[16000,16002],[24000,32000]],[{s:0,e:1},{s:1,e:1},{s:1,e:1.001},{s:0.999,e:1.001}])
}));
""")
    assert result["half"] == [[1, 1.0005, False], [2, 2.0015, False]]
    assert result["same"] == [[0, 0.999875, False], [3, 3, False], [3, 3.000875, False], [0.999, 3.000875, True]]


def test_compact_audio_clamps_final_millisecond_rounding_but_rejects_longer_subtitles():
    result = pure(r"""
const options={recordingId:receipt.recording_id,channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,receipt:compact};
const run=e=>{try{return E.srtAlignment([{s:0,e}],options).end;}catch(e){return e.i18nKey;}};
const exact=[run(6),run(6.001)];
compact.time_map={sample_rate:22050,output_samples:22047,intervals:[[22050,44097]]};
compact.audio_file=E.compactName(compact);
console.log(JSON.stringify({exact,rounded:run(1),tooLong:run(1.001)}));
""")
    assert result["exact"] == [71, "editor.srtExceedsAudio"]
    assert result["rounded"] == pytest.approx(44097 / 22050)
    assert result["tooLong"] == "editor.srtExceedsAudio"


def test_many_compact_intervals_do_not_require_scanning_every_interval_for_every_cue():
    result = pure(r"""
const count=120000,intervals=Array.from({length:count},(_,i)=>[i*16,i*16+8]);
const got=Array.from({length:count},(_,i)=>({s:(count-i-1)/1000,e:(count-i)/1000}));
compact.time_map={sample_rate:8000,output_samples:8*count,intervals};
compact.source_end_utc='2026-01-01T00:04:00Z';compact.audio_file=E.compactName(compact);
const a=E.srtAlignment(got,{recordingId:receipt.recording_id,channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,receipt:compact});
console.log(JSON.stringify([a.start,a.end,a.mapped.every((c,i)=>!c.join&&c.s===(count-i-1)*2/1000)]));
""")
    assert result == [0, 239.999, True]


@pytest.mark.parametrize("change", [
    "receipt.version=2", "receipt.kind='anything'", "receipt.recording_id='c'.repeat(64)",
    "receipt.channel='C1'", "receipt.source_start_utc='2026-02-30T00:00:00Z'",
    "receipt.source_end_utc=receipt.source_start_utc", "receipt.source_start_utc='00:10:00'",
    "receipt.corrected_start_utc='2026-01-01T00:10:31Z'", "receipt.audio_sha256='bad'",
    "receipt.time_correction.offset_s=NaN", "receipt.time_correction.basis=''",
    "receipt.display_tz_hours=15",
])
def test_receipts_reject_foreign_source_wrong_channel_version_and_invalid_times(change):
    result = pure(change + r""";
let error='';try{E.validateTranscriptionReceipt(receipt,'a'.repeat(64),['A1']);}catch(e){error=e.message;}
console.log(JSON.stringify({error}));
""")
    assert result["error"]


def test_a_receipt_for_another_channel_mapping_does_not_fit_even_with_the_same_file_paths():
    result = pure(r"""
const same={contentId:'d'.repeat(64)},current={...receipt,content_id_version:2,content_id:same.contentId};
const fits=r=>{try{E.validateTranscriptionReceipt(r,'a'.repeat(64),['A1'],same);return true;}catch(_){return false;}};
console.log(JSON.stringify([fits(receipt),fits(current),fits({...current,content_id:'e'.repeat(64)}),
 fits({...current,recording_id:'c'.repeat(64)})]));
""")
    assert result == [True, True, False, True]


def test_a_receipt_of_the_same_files_under_another_folder_name_is_accepted():
    result = pure(r"""
const foreign={...receipt,recording_id:'c'.repeat(64)},same={contentId:'d'.repeat(64),keptAs:'e'.repeat(64)};
const ok=(r,known)=>{try{return E.validateTranscriptionReceipt(r,'a'.repeat(64),['A1'],known).recording_id==='a'.repeat(64);}catch(_){return false;}};
console.log(JSON.stringify([ok({...foreign,content_id:same.contentId,content_id_version:2},same),ok({...receipt,recording_id:same.keptAs},same),
 ok(foreign,same),ok({...foreign,content_id:same.contentId,content_id_version:2}),ok({...foreign,content_id:same.contentId},same)]));
""")
    assert result == [True, True, False, False, False]


def test_receipt_channel_mismatch_and_srt_longer_than_export_are_rejected():
    result = pure(r"""
const got=E.parseSrt('1\n00:00:01,000 --> 00:00:02,000\nhello');
const base={recordingId:'a'.repeat(64),channels:['A1','C1'],channel:'A1',t0:1767225600,displayTzHours:8,offsetSeconds:0,receipt};
let channel='',duration='';try{E.srtAlignment(got,{...base,channel:'C1'});}catch(e){channel=e.message;}
try{E.srtAlignment([{s:7199,e:7201}],base);}catch(e){duration=e.message;}
console.log(JSON.stringify({channel,duration}));
""")
    assert result["channel"] and result["duration"]


def test_the_last_line_may_end_a_moment_after_the_sound():
    # The sound is two hours long. Whole seconds round up by half a second at most.
    result = pure(r"""
const base={recordingId:'a'.repeat(64),channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,offsetSeconds:0,receipt};
console.log(JSON.stringify([7200,7200.3,7200.5,7200.6,7201].map(e=>{try{return E.srtAlignment([{s:7199,e}],base).end-7199;}catch(x){return x.i18nKey;}}).map(x=>typeof x==='number'?'taken':x)));
""")
    assert result == ["taken"] * 3 + ["editor.srtExceedsAudio"] * 2


def test_manual_alignment_requires_complete_valid_date_and_handles_midnight_and_milliseconds():
    result = pure(r"""
const got=[{s:3599.875,e:3601.125}],base={channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,offsetSeconds:0};
const a=E.srtAlignment(got,{...base,localStart:'2026-01-01T23:30:00.125'});
let errors=0;for(const localStart of ['23:30:00','2026-02-30T23:30:00','2026-01-01T24:00:00','2026-01-01T23:61:00']){
 try{E.srtAlignment(got,{...base,localStart});}catch(e){errors++;}}
console.log(JSON.stringify({zero:a.zero_utc,shift:a.shift,start:a.start,end:a.end,errors}));
""")
    assert result == {"zero": "2026-01-01T15:30:00.125Z", "shift": 55800.125,
                      "start": 59400, "end": 59401.25, "errors": 4}


def test_manual_alignment_accepts_datetime_local_native_normalized_minute_value():
    result = pure(r"""
const base={channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,offsetSeconds:30};
const cues=[{s:1.125,e:2.250}],values=['2026-01-01T08:10','2026-01-01T08:10:00','2026-01-01T08:10:00.000'];
console.log(JSON.stringify(values.map(localStart=>{
 const a=E.srtAlignment(cues,{...base,localStart});return {zero:a.zero_utc,shift:a.shift,start:a.start,end:a.end};
})));
""")
    expected = {"zero": "2026-01-01T00:09:30.000Z", "shift": 570, "start": 571.125, "end": 572.25}
    assert result == [expected, expected, expected]


def test_inline_manual_import_enables_apply_for_native_minute_value_but_never_time_only():
    result = ui(r"""
(async()=>{
 await openSrt();const date=field('srtLocalStart'),apply=field('srtImportApply');
 date.value='08:10';date.oninput();const timeOnlyRejected=apply.disabled;
 date.value='2026-01-01T08:10';date.oninput();const minuteAccepted=!apply.disabled;
 apply.onclick();const c=editor.state().A1[0];
 console.log(JSON.stringify({timeOnlyRejected,minuteAccepted,start:c.start,end:c.end,hidden:$('imSrtBtn').adjacent.hidden}));
})();
""")
    assert result == {"timeOnlyRejected": True, "minuteAccepted": True, "start": 601.125,
                      "end": 602.25, "hidden": True}


def test_inline_import_prefers_matching_audio_receipt_preserves_existing_and_stores_provenance():
    result = ui(r"""
(async()=>{
 editor.state().A1.push({...cue,id:100});editor.changed();
 await openSrt(undefined,'A1_synthetic_excerpt.srt');
 const origin=field('srtImportOrigin').value,sound=field('srtImportOrigin').children.find(o=>o.value===origin).textContent,preview=field('srtImportPreview').textContent;
 let asked=0;global.confirm=()=>{asked++;return true;};
 field('srtImportApply').onclick();const imported=editor.state().A1[1];
 console.log(JSON.stringify({origin,sound,preview,asked,existing:editor.state().A1[0].text,start:imported.start,end:imported.end,
  st:imported.st,provenance:imported.srt_source,dirty:editor.dirty(),hidden:$('imSrtBtn').adjacent.hidden}));
})();
""", "ctx.ofs=()=>30;ctx.exports=()=>[" + json.dumps(RECEIPT) + "];")
    assert result["origin"] == "receipt:0" and "A1_synthetic_excerpt.wav" in result["sound"]
    # The lines of the channel are named and stay; nothing overlaps them, so nothing is asked.
    assert "全案 A1 已有 1 句" in result["preview"] and "重疊" not in result["preview"] and result["asked"] == 0
    assert result["existing"] == "existing" and result["st"] == 0
    assert result["start"] == 601.125 and result["end"] == 602.25
    assert result["provenance"]["zero_source_utc"] == RECEIPT["source_start_utc"]
    assert result["provenance"]["audio_sha256"] == "b" * 64
    assert result["dirty"] and result["hidden"]


def test_an_export_too_short_for_the_subtitles_is_not_offered_first():
    line = {**RECEIPT, "source_start_utc": "2026-01-01T00:20:00.000Z", "source_end_utc": "2026-01-01T00:20:01.500Z",
            "corrected_start_utc": "2026-01-01T00:20:30.000Z", "audio_file": "A1_one_line.wav", "audio_sha256": "c" * 64}
    result = ui(r"""
(async()=>{
 const chosen=async(...file)=>{await openSrt(...file);const origin=field('srtImportOrigin');return [origin.value,origin.children.find(o=>o.value===origin.value).textContent.includes('A1_synthetic_excerpt.wav'),field('srtImportApply').disabled];};
 const ends=t=>'1\n00:00:00,100 --> 00:00:0'+t+'\nHard to port';
 // The latest export is one line of 1.5 s.
 console.log(JSON.stringify({long:await chosen(ends('2,250'),'returned.srt'),short:await chosen(ends('1,250'),'returned.srt'),
  over:await chosen(ends('1,800'),'returned.srt'),named:await chosen(ends('1,250'),'A1_synthetic_excerpt.srt')}));
})();
""", "ctx.ofs=()=>30;ctx.exports=()=>" + json.dumps([RECEIPT, line]) + ";")
    assert result["long"] == ["receipt:1", True, False]
    assert result["short"] == ["receipt:0", False, False] and result["named"] == ["receipt:1", True, False]
    # Ending 0.3 s after the short sound, they are still its own.
    assert result["over"] == ["receipt:0", False, False]


def test_compact_import_uses_mapped_preview_and_overlap_and_preserves_one_whole_line_across_a_cut():
    first = compact_receipt()
    same_wav = compact_receipt(time_map={"sample_rate": 8000, "output_samples": 48000, "intervals": [[0, 48000]]})
    result = ui(r"""
(async()=>{
 editor.state().A1.push({...cue,id:100,start:7,end:8});editor.changed();
 const text=['1\n00:00:01,000 --> 00:00:02,000\nbefore','2\n00:00:02,000 --> 00:00:02,250\nafter',
   '3\n00:00:01,500 --> 00:00:02,250\none whole line','4\n00:00:02,000 --> 00:00:02,000\npoint',
   '5\n00:00:05,000 --> 00:00:06,000\noutside'].join('\n\n');
 await openSrt(text,'transcript_'+made[0].audio_file.toLowerCase()+'.en.srt');
 const preview=field('srtImportPreview').textContent,apply=field('srtImportApply');
 let question;global.confirm=q=>{question=q;return false;};apply.onclick();
 const declined=editor.state().A1.length;
 global.confirm=()=>true;apply.onclick();
 let saved;global.showSaveFilePicker=async()=>({name:'case.json',createWritable:async()=>({
  write:async b=>{saved=JSON.parse(await b.text());},close:async()=>{}})});
 await $('saveP').onclick();await load({...saved,extra:{...saved.extra,events:'synthetic'}});
 const imported=editor.state().A1.filter(c=>c.srt_source).sort((a,b)=>Number(a.origNo)-Number(b.origNo));
 console.log(JSON.stringify({preview,question,declined,alerts,error:field('srtImportError').textContent,
  ranges:imported.map(c=>[c.start,c.end,c.timing_review?.reason]),line:imported[2],
  parts:require(SRC+'/srt.js').joinedParts(imported[2],{receipts:made,recordingId:ctx.recordingId,
    channels:ctx.channels,channel:'A1',t0:ctx.T0,duration:ctx.dur})}));
})();
""", "const made=" + json.dumps([first, same_wav, RECEIPT]) + ";ctx.exports=()=>made;")
    assert result["alerts"] == [] and not result["error"]
    preview = result["preview"]
    assert "08:00:02" in preview and "08:01:11" in preview and "1 句在這次核聽的時段之外" in preview
    assert "1 句跨過剪接點" in preview and "1 句的開始等於結束" in preview
    assert "1 句和原有的句子時間重疊" in preview and "1 句新字幕和 A1" in result["question"]
    assert result["declined"] == 1
    assert result["parts"] == [[2.5, 3], [10, 10.25]]
    assert result["ranges"] == [[2, 3, None], [10, 10.25, None], [2.5, 10.25, "srt_join"],
                                [10, 10.1, "srt_zero_duration"], [70, 71, None]]
    line = result["line"]
    assert line["st"] == 0 and line["text"] == line["orig"] == "one whole line"
    assert line["timing_review"] == {"reason": "srt_join", "original_start": 2.5,
                                     "original_end": 10.25, "origin_t0_utc": "2026-01-01T00:00:00.000Z"}
    assert line["srt_range"] == [1.5, 2.25]
    source = line["srt_source"]
    assert source["audio_file"] == first["audio_file"] and source["audio_sha256"] == first["audio_sha256"]
    assert source["method"] == "compact_receipt" and source["zero_source_utc"] == "2026-01-01T00:00:01.000Z"


def test_compact_name_requires_matching_json_without_a_manual_or_unrelated_audio_fallback():
    wanted = compact_receipt(channel="C1")
    wrong = compact_receipt(channel="C1", audio_sha256="d" * 64)
    result = ui(r"""
(async()=>{
 const apply=field('srtImportApply'),origin=field('srtImportOrigin'),channel=field('srtImportChannel');
 const upload=async data=>field('srtReceiptFile').onchange({target:{files:[{text:async()=>JSON.stringify(data)}]}});
 const status=()=>[channel.value,origin.value,apply.disabled,field('srtManualRow').hidden,field('srtReceiptRow').hidden];
 await openSrt(undefined,wanted.audio_file.replace('.wav',' (1).srt'));
 const missing=status(),message=field('srtImportError').textContent;
 channel.value='A1';channel.onchange();field('srtLocalStart').oninput();apply.onclick();
 const switched=status();
 await upload(made[0]);const other=status();
 await upload(made[1]);const plain=status();
 await upload({...wanted,version:1});const invalid=status();
 await upload(wanted);const matching=status();
 origin.value='manual';origin.onchange();const manual=status();
 console.log(JSON.stringify({missing,message,switched,other,plain,invalid,matching,manual,lines:editor.state()}));
})();
""", "ctx.channels.push('C1');const wanted=" + json.dumps(wanted)
                 + ",made=" + json.dumps([wrong, RECEIPT]) + ";ctx.exports=()=>made;")
    assert result["missing"] == ["C1", "manual", True, True, False] and "JSON" in result["message"]
    assert result["switched"] == result["other"] == result["plain"] == result["invalid"] == ["A1", "manual", True, True, False]
    assert result["matching"] == ["C1", "receipt:0", False, True, True]
    assert result["manual"] == result["missing"] and result["lines"] == {"A1": [], "C1": []}


def test_partial_compact_import_needs_explicit_consent_and_keeps_original_line_numbers():
    result = ui(r"""
(async()=>{
 const name=made.audio_file.replace('.wav','.srt'),apply=field('srtImportApply'),within=field('srtWithin');
 const text=['1\n00:00:00,000 --> 00:00:00,500\na',
  '2\n00:00:05,800 --> 00:00:06,500\ncrosses the end',
  '3\n00:00:07,000 --> 00:00:08,000\nbeyond',
  '4\n00:00:05,000 --> 00:00:06,000\nlast'].join('\n\n');
 await openSrt(text,name);
 const blocked=apply.disabled&&!within.checked&&!field('srtWithinRow').hidden,notice=field('srtWithinText').textContent;
 apply.onclick();const initial=editor.state().A1.length;
 within.checked=true;within.onchange();const ready=!apply.disabled;
 await openSrt(text,name);const reset=!within.checked&&apply.disabled;
 within.checked=true;within.onchange();apply.onclick();
 const imported=editor.state().A1.map(c=>[c.origNo,c.start,c.end,c.srt_range,c.srt_source.omitted_past_end]);
 await openSrt('1\n00:00:08,000 --> 00:00:09,000\nall outside',name);
 const none=apply.disabled&&field('srtWithinRow').hidden;
 await openSrt(undefined,name);
 console.log(JSON.stringify({blocked,notice,initial,ready,reset,imported,none,normal:!apply.disabled&&field('srtWithinRow').hidden}));
})();
""", "const made=" + json.dumps(compact_receipt()) + ";ctx.exports=()=>[made];")
    assert result["blocked"] and result["initial"] == 0 and result["ready"] and result["reset"]
    assert "2 句" in result["notice"] and result["none"] and result["normal"]
    assert result["imported"] == [["1", 1, 1.5, [0, 0.5], 2], ["4", 70, 71, [5, 6], 2]]


def test_a_renamed_srt_with_compact_history_requires_an_explicit_audio_choice_or_json():
    result = ui(r"""
(async()=>{
 const origin=field('srtImportOrigin'),apply=field('srtImportApply'),date=field('srtLocalStart');
 const status=()=>[origin.value,apply.disabled,date.value,field('srtManualRow').hidden,field('srtReceiptRow').hidden];
 await openSrt(undefined,'renamed.srt');const initial=status(),message=field('srtImportError').textContent;
 apply.onclick();const unchanged=editor.state().A1.length;
 made.unshift(receipt);await openSrt(undefined,'renamed.srt');const mixed=status();
 origin.value='manual';origin.onchange();const manual=status();
 date.value='2026-01-01T08:00';date.oninput();const explicitDate=!apply.disabled;
 origin.value='receipt:1';origin.onchange();const explicitPlain=!apply.disabled;
 await openSrt(undefined,'A1_synthetic_excerpt.srt');const named=origin.value;
 await openSrt(undefined,'renamed.srt');
 origin.value='receipt:0';origin.onchange();
 // A new export and a clock correction must not silently change this explicit choice.
 made.push({...receipt,audio_file:'another.wav',audio_sha256:'d'.repeat(64)});shift=30;editor.clockMoved(30);
 const label=origin.children.find(o=>o.value===origin.value).textContent;
 field('srtImportApply').onclick();
 const c=editor.state().A1[0];
 console.log(JSON.stringify({initial,message,unchanged,mixed,manual,explicitDate,explicitPlain,named,label,range:[c.start,c.end],method:c.srt_source.method}));
})();
""", "const made=[" + json.dumps(compact_receipt()) + "];ctx.exports=()=>made;let shift=0;ctx.ofs=()=>shift;")
    assert result["initial"] == result["mixed"] == ["choose", True, "", True, False]
    assert result["unchanged"] == 0 and "JSON" in result["message"]
    assert result["manual"] == ["manual", True, "", False, False] and result["explicitDate"]
    assert result["explicitPlain"] and result["named"] == "receipt:1"
    assert "08:00:31" in result["label"]
    assert result["range"] == [2.125, 10.25] and result["method"] == "compact_receipt"


def test_a_compact_json_is_remembered_only_after_successful_import_of_its_lines():
    wanted = compact_receipt(content_id_version=2, content_id="d" * 64)
    result = ui(r"""
(async()=>{
 const apply=field('srtImportApply'),name=wanted.audio_file+'.srt';
 editor.state().A1.push({...cue,id:100,start:7,end:8});editor.changed();
 await openSrt(undefined,name);
 const upload=async data=>field('srtReceiptFile').onchange({target:{files:[{text:async()=>JSON.stringify(data)}]}});
 await upload({...wanted,unrelated:'ignore'});const preview=saved.length;
 global.confirm=()=>false;apply.onclick();const declined=saved.length;
 global.confirm=()=>true;apply.onclick();const failed=saved.length;
 blocked=false;apply.onclick();const imported=saved.length;
 await openSrt(undefined,name);const automatic=field('srtImportOrigin').value;apply.onclick();
 await openSrt(undefined,'renamed.srt');await upload(receipt);apply.onclick();
 console.log(JSON.stringify({preview,declined,failed,imported,automatic,saved}));
})();
""", "const wanted=" + json.dumps(wanted) + r""";
const saved=[],srt=require(SRC+'/srt.js'),create=srt.create;
let blocked=true;ctx.contentId=wanted.content_id;ctx.exports=()=>saved.map(s=>s.receipt);
srt.create=deps=>{
 const add=deps.lines.add;
 deps.lines.add=(ch,lines)=>{if(blocked)throw Error('synthetic import failure');add(ch,lines);};
 deps.rec.remember=receipt=>{saved.push({receipt,count:deps.lines.of(receipt.channel).length});};
 return create(deps);
};""")
    assert result == {"preview": 0, "declined": 0, "failed": 0, "imported": 1, "automatic": "receipt:0",
                      "saved": [{"receipt": wanted, "count": 2}]}


def test_compact_receipt_size_limit_allows_large_maps_and_rejects_oversized_files_before_read():
    result = ui(r"""
(async()=>{
 await openSrt();let reads=0;
 const upload=async(data,size)=>{
   const text=JSON.stringify(data).padEnd(1000001);
   await field('srtReceiptFile').onchange({target:{files:[{size,text:async()=>{reads++;return text;}}]}});
   return [field('srtImportApply').disabled,field('srtImportError').textContent];
 };
 const huge=await upload(compact,8000001),plain=await upload(receipt,1000001),ok=await upload(compact,1000001);
 console.log(JSON.stringify({reads,huge,plain,ok}));
})();
""", "const compact=" + json.dumps(compact_receipt()) + ";")
    assert result["reads"] == 2
    assert result["huge"][0] and "8 MB" in result["huge"][1]
    assert result["plain"][0] and "1 MB" in result["plain"][1]
    assert result["ok"] == [False, ""]


def test_inline_cancel_and_malformed_srt_never_mutate_existing_cues():
    result = ui(r"""
(async()=>{
 editor.state().A1.push({...cue,id:100});editor.changed();const before=JSON.stringify(editor.state());
 await openSrt();field('srtImportCancel').onclick();const cancelled=before===JSON.stringify(editor.state());
 await openSrt('1\n00:00:00,000 --> 00:00:01,000\nvalid\n\nnot srt');
 const bad=before===JSON.stringify(editor.state());
 // Over a line that is there, the question comes first.
 editor.state().A1[0].start=1;editor.state().A1[0].end=2;const now=JSON.stringify(editor.state());let asked='';
 await openSrt();const preview=field('srtImportPreview').textContent;global.confirm=words=>{asked=words;return false;};field('srtImportApply').onclick();
 console.log(JSON.stringify({cancelled,bad,declined:now===JSON.stringify(editor.state()),alerts:alerts.length,
  stillOpen:!$('imSrtBtn').adjacent.hidden,asked,preview}));
})();
""")
    asked, preview = result.pop("asked"), result.pop("preview")
    assert "1 句新字幕和 A1 原有的句子時間重疊" in asked and "1 句和原有的句子時間重疊" in preview
    assert result == {"cancelled": True, "bad": True, "declined": True, "alerts": 1, "stillOpen": True}


def test_uploaded_receipt_rejects_foreign_then_allows_valid_segment_and_save_reopen():
    result = ui(r"""
(async()=>{
 editor.state().A1.push({...cue,id:100});editor.changed();const before=JSON.stringify(editor.state());await openSrt();
 async function loadReceipt(value){await field('srtReceiptFile').onchange({target:{files:[{name:'對照.json',text:async()=>typeof value==='string'?value:JSON.stringify(value)}],value:'x'}});}
 const said=()=>[field('srtImportApply').disabled,field('srtImportError').textContent];
 await loadReceipt({...receipt,recording_id:'c'.repeat(64)});
 const foreignRejected=field('srtImportApply').disabled&&before===JSON.stringify(editor.state());
 await loadReceipt('no JSON at all');const broken=said();
 // Nothing is read in with the start that was there before: it is entered, or another file is chosen.
 field('srtLocalStart').oninput();const typed=said();
 await loadReceipt(receipt);field('srtImportApply').onclick();
 let saved;global.showSaveFilePicker=async()=>({name:'case.json',createWritable:async()=>({
  write:async b=>{saved=JSON.parse(await b.text());},close:async()=>{}})});
 await $('saveP').onclick();const savedImport=saved.state.A1[1];
 editor.state().A1[1].text='unsaved change';editor.changed();
 await load({...saved,extra:{...saved.extra,events:'00:01 synthetic note'}});
 console.log(JSON.stringify({foreignRejected,broken,typed,start:savedImport.start,provenance:savedImport.srt_source,
  reopened:editor.state().A1[1].text,dirty:editor.dirty()}));
})();
""")
    assert result["foreignRejected"] and result["start"] == 601.125
    assert result["broken"] == [True, "時間對照未採用：不是支援的 VDR 音檔時間對照（版本 1 或 2）。請選另一個檔案，或填音檔起點"] and result["typed"] == [False, ""]
    assert result["provenance"]["method"] == "export_receipt"
    assert result["reopened"] == "synthetic words" and not result["dirty"]


def test_overlap_count_handles_unordered_overlapping_old_cues_without_counting_touching_edges():
    result = pure(r"""
const old=[{start:10,end:20},{start:0,end:2},{start:15,end:30},{start:2,end:4}];
console.log(JSON.stringify(E.countSrtOverlaps([{s:4,e:10},{s:3,e:10},{s:20,e:21},{s:30,e:31},{s:-1,e:0}],old,0)));
""")
    assert result == 2


def test_alignment_handles_large_subtitle_array_without_spreading_arguments_to_math():
    result = pure(r"""
const cues=Array.from({length:150000},(_,i)=>({s:i/100,e:i/100+0.005}));
const a=E.srtAlignment(cues,{channels:['A1'],channel:'A1',t0:1767225600,displayTzHours:8,
 offsetSeconds:0,localStart:'2026-01-01T08:00:00.000'});
console.log(JSON.stringify({start:a.start,end:a.end}));
""")
    assert result["start"] == 0
    assert result["end"] == pytest.approx(1499.995, abs=1e-10)


def test_pending_media_does_not_claim_silence_or_full_audio_verification_in_csv():
    result = ui(r"""
(async()=>{
 editor.state().A1.push({...cue});editor.changed();editor.refreshMedia();
 let entries;const zip=VDRProject.zipEntries;VDRProject.zipEntries=async e=>{entries=e;return zip(e);};
 await $('exBundle').onclick();
 console.log(JSON.stringify({vhf:$('vhfseg').innerHTML,csv:entries[1].data}));
})();
""", "ctx.pending=()=>9;ctx.envKnown=()=>new Uint8Array(240);ctx.VHF.A1=[];")
    assert "其餘錄音按需建立波形" in result["vhf"]
    assert "本時段未偵測到發話" not in result["vhf"]
    assert "依索引未見缺漏；尚有錄音未解碼檢查" in result["csv"]


def test_a_line_restored_to_the_very_beginning_or_end_of_the_recording_does_not_leave_it():
    # The WAV and its record count samples and milliseconds, the recording begins and ends between two of them: the first line comes 0.4 ms early, the last ends 0.2 ms late.
    made = compact_receipt(source_end_utc="2026-01-01T00:01:00.000Z", time_map={"sample_rate": 8000, "output_samples": 24000, "intervals": [[0, 8000], [240000, 248000], [472000, 480000]]})
    result = ui(r"""
(async()=>{
 await openSrt('1\n00:00:00,000 --> 00:00:01,500\nfirst\n\n2\n00:00:01,500 --> 00:00:03,000\nlast',made.audio_file.replace('.wav','.srt'));
 const preview=field('srtImportPreview').textContent;field('srtImportApply').onclick();
 const lines=[...editor.state().A1],parts=lines.map(c=>require(SRC+'/srt.js').joinedParts(c,{receipts:[made],recordingId:ctx.recordingId,
  channels:ctx.channels,channel:'A1',t0:ctx.T0,duration:ctx.dur}).length);
 editor.state().A1.push({...cue,id:100,start:59,end:61,text:'beyond'});editor.changed();
 let entries;const zip=VDRProject.zipEntries;VDRProject.zipEntries=async e=>{entries=e;return zip(e);};
 await $('exBundle').onclick();
 const text=kind=>entries.find(e=>e.name.endsWith(kind)&&/beyond/.test(e.data)).data;
 console.log(JSON.stringify({preview,parts,out:lines.map(c=>[c.start<0,c.end>ctx.dur]),
  table:text('.csv').split('\r\n').filter(row=>/部分未載入/.test(row)),sheet:text('.html').split('<tr>').filter(row=>/跨出時段/.test(row))}));
})();
""", "const made=" + json.dumps(made) + ";ctx.exports=()=>[made];ctx.T0+=0.0004;ctx.dur=59.9994;")
    assert result["out"] == [[True, False], [False, True]] and result["parts"] == [2, 2]
    assert "2 句跨過剪接點" in result["preview"] and "時段之外" not in result["preview"]
    # A line that does leave it is still marked, in the table and on the sheet.
    assert [len(result[k]) for k in ("table", "sheet")] == [1, 1] and all("beyond" in result[k][0] for k in ("table", "sheet"))


def test_an_uploaded_receipt_puts_the_subtitles_on_the_channel_of_its_sound():
    result = ui(r"""
(async()=>{
 await openSrt();field('srtImportChannel').value='C1';field('srtImportChannel').onchange();
 const seen=()=>({disabled:field('srtImportApply').disabled,error:field('srtImportError').textContent,button:field('srtImportApply').textContent,
  channel:field('srtImportChannel').value,origin:field('srtImportOrigin').value,lines:[editor.state().A1.length,editor.state().C1.length]});
 await field('srtReceiptFile').onchange({target:{files:[{name:'receipt.json',text:async()=>JSON.stringify(receipt)}],value:'x'}});
 const shown=seen();
 // The other channel has no such sound: the start is asked for again, and the record is offered no more.
 field('srtImportChannel').value='C1';field('srtImportChannel').onchange();const other=seen();
 field('srtImportChannel').value='A1';field('srtImportChannel').onchange();field('srtImportApply').onclick();
 console.log(JSON.stringify({shown,other,after:seen().lines,start:editor.state().A1[0].start}));
})();
""", "ctx.channels.push('C1');")
    assert result["shown"] == {"disabled": False, "error": "", "button": "匯入到 A1", "channel": "A1", "origin": "receipt:0", "lines": [0, 0]}
    assert (result["other"]["channel"], result["other"]["origin"], result["other"]["button"]) == ("C1", "manual", "匯入到 C1")
    assert result["after"] == [1, 0] and result["start"] == 601.125


def test_the_name_of_a_file_tells_channel_and_start():
    result = pure(r"""
const span='20260101081000-20260101081100';
console.log(JSON.stringify([
 'SYNTHETIC_A1_'+span+'.srt','SYNTHETIC_M12_'+span+'_enhanced.wav.srt','S_C1_20260101081000250-20260101081100500 (1).srt',
 // A recording that was named after an exported sound itself: the last one counts.
 'S_A1_20250101000000-20250101000100_V1_'+span+'.srt',
 // A ZIP of several channels, a start without an end, a longer number, an unknown channel, no such name.
 'S_A1-C1_'+span+'.srt','S_A1_20260101081000.srt','S_A1_'+span+'5.srt','S_B1_'+span+'.srt','returned.srt',''
].map(E.namedSound)));
""")
    at = "2026-01-01T08:10:00."
    assert result == [{"channel": "A1", "start": at + "000"}, {"channel": "M12", "start": at + "000"}, {"channel": "C1", "start": at + "250"},
                      {"channel": "V1", "start": at + "000"}, None, None, None, None, None, None]


def test_the_name_of_the_file_chooses_channel_sound_and_start():
    result = ui(r"""
(async()=>{
 const other={...receipt,channel:'C1',audio_file:'C1_synthetic_excerpt.wav',audio_sha256:'c'.repeat(64)};
 made=[receipt,other,{...other,source_start_utc:'2026-01-01T00:20:00.000Z',corrected_start_utc:'2026-01-01T00:20:30.000Z',audio_file:'C1_synthetic_excerpt_2.wav',audio_sha256:'d'.repeat(64)}];
 const seen=async name=>{await openSrt(undefined,name);const origin=field('srtImportOrigin');
  return [field('srtImportChannel').value,origin.value==='manual'?field('srtLocalStart').value:/[AC]1_synthetic_excerpt(_2)?\.wav/.exec(origin.children.find(o=>o.value===origin.value).textContent)[0]];};
 const span='20260101081000-20260101081100',names=['returned.srt','C1_synthetic_excerpt.srt','c1_synthetic_excerpt_2.wav.SRT','transcript_C1_synthetic_excerpt (1).srt','SYNTHETIC_C1_'+span+'.srt','SYNTHETIC_M9_'+span+'.srt'];
 const plain=[];for(const name of names)plain.push(await seen(name));
 shift=30;console.log(JSON.stringify({plain,corrected:await seen(names[4])}));
})();
""", "ctx.channels.push('C1');let shift=0,made=[];ctx.ofs=()=>shift;ctx.exports=()=>made;")
    assert result["plain"] == [
        ["A1", "A1_synthetic_excerpt.wav"],                       # nothing in the name: the channel being typed and its latest sound
        ["C1", "C1_synthetic_excerpt.wav"], ["C1", "C1_synthetic_excerpt_2.wav"], ["C1", "C1_synthetic_excerpt.wav"],
        ["C1", "2026-01-01T08:10:00.000"],                        # a name of this tool's own form, without a record here: what it tells
        ["A1", "A1_synthetic_excerpt.wav"]]                       # a channel that this recording does not have
    # With a correction the time in the name may be from before it: the start is left to the reader.
    assert result["corrected"] == ["C1", "2026-01-01T08:00:30.000"]
