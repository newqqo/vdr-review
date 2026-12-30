"""Synthetic standalone-browser persistence and ZIP contracts; never reads case data."""
import base64
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import zipfile
import zlib

import pytest

ROOT = Path(__file__).resolve().parents[1]
PROJECT = (ROOT / "scripts" / "vdr_review" / "src" / "project.js").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")
PRELUDE = """
const P=require(PROJECT_PATH);
const hash='a'.repeat(64);
const fixture=()=>({version:4,recording_id:hash,t0_utc:'2026-10-22T10:43:00.000Z',tz_hours:8,
state:{A1:[{id:1,start:-1,end:2,spk:'測試講者',text:'synthetic <text>',st:0,ovl:false,orig:'synthetic',origNo:null}]},
uid:2,spks:['測試講者'],spkColor:{'測試講者':'#277a7b'},extra:{events:'',other:'',fixed:false,time_offset_s:0,time_offset_basis:'',own_dims:[null,1,2,3],other_dims:[null,null,null,null]}});
const errorOf=(f)=>{try{f();return ''}catch(e){return e.message}};
""".replace("PROJECT_PATH", json.dumps(PROJECT))


def run_js(code):
    result = subprocess.run([NODE, "-e", PRELUDE + code], check=True, capture_output=True,
                            text=True, encoding="utf-8")
    return json.loads(result.stdout)


def test_project_validation_is_source_bound_and_detached():
    result = run_js("""
const input=fixture(),before=JSON.stringify(input),out=P.validateImport(input,hash);
out.state.A1[0].text='changed';out.extra.own_dims[1]=99;
console.log(JSON.stringify({unchanged:JSON.stringify(input)===before,version:out.version,
badBinding:errorOf(()=>P.validateImport(input,'b'.repeat(64))),badCurrent:errorOf(()=>P.validateImport(input,null)),
badFuture:errorOf(()=>P.validateImport({...input,version:6},hash)),badDate:errorOf(()=>P.validateImport({...input,t0_utc:'2026-02-30T10:43:00Z'},hash)),
noZone:errorOf(()=>P.validateImport({...input,t0_utc:'2026-10-22T10:43:00'},hash))}));
""")
    assert result["unchanged"] and result["version"] == 4
    assert all(result[k] for k in ("badBinding", "badCurrent", "badFuture", "badDate", "noZone"))


def test_recovery_reuse_matches_a_fresh_serialization_and_checks_every_field():
    result = run_js(r"""
const writer=P.createRecoveryWriter(),assert=require('node:assert/strict');
const d=fixture(),base=d.state.A1[0];
const row=i=>({...base,id:i+1,start:i*4,end:i*4+3,srt_range:[i*2,i*2+1]});
const a=d.state.A1=Array.from({length:1025},(_,i)=>row(i));
const b=d.state.C1=Array.from({length:256},(_,i)=>row(i+a.length));
d.state.A2=[];d.uid=1282;
let checks=0;
function compare(){
 const before=JSON.stringify(d);
 assert.ok(writer.stateText(d.state)===JSON.stringify(d.state));
 assert.ok(writer.serialize(d)===P.serializeProject(d));
 assert.ok(JSON.stringify(d)===before);
 assert.ok(writer.stateText(d.state)===JSON.stringify(d.state));
 checks++;
}
compare();compare();
a[255].text+=' "}\n\t測試\ud800';a[256].srt_range[0]+=1/16;a[1024].origNo=125;compare();
const t=b[0].text;delete b[0].text;b[0].text=t;compare();
b[1].extra={scores:[0,null,{v:3}]};compare();
b[1].extra.scores[2].v=-1;a[513].ovl=true;a[512].repOf=a[2].id;compare();
const first={file:'one'},second={file:'two'},third={file:'three'};
for(const c of a)c.srt_source=first;
for(const c of b)c.srt_source=second;
compare();first.file='changed';a[1].srt_source=third;compare();
a[2].srt_source={...third};b[5].srt_source={...first};compare();
const ref=P.validateImport(JSON.parse(P.serializeProject(d)),hash);
assert.ok(writer.serialize(ref)===P.serializeProject(ref));
for(const bad of [()=>a[100].start=Infinity,()=>a[100].repOf=99000,
                 ()=>a[100].st=4,()=>a[100].id=a[101].id,()=>a[100].extra={n:NaN}]){
 const c=a[100];a[100]={...c};bad();
 const error=errorOf(()=>P.serializeProject(d));assert.ok(error);
 assert.equal(errorOf(()=>writer.serialize(d)),error);
 a[100]=c;
}
writer.clear();compare();a.reverse();compare();a.length=3;compare();
console.log(checks);
""")
    assert result == 12


def test_import_resolves_only_direct_references_after_validation_in_order():
    result = run_js(r"""
const d=fixture(),c=d.state.A1[0],source={title:'subtitles',data:[1,{srt_source_ref:2}]};
d.version=5;d.srt_sources=[source];d.state.A1=[
 {srt_source_ref:0,...c,nested:{srt_source_ref:9}},
 {first:2,srt_source_ref:0,tail:1,...c,id:2},
 {...c,id:3,srt_source_ref:0}
];
const expected=d.state.A1.map(row=>{
 const copy={...row};delete copy.srt_source_ref;copy.srt_source=source;return copy;
});
const out=P.validateImport(d,hash).state.A1;
function failure(mutator){
 const data=structuredClone(d);
 mutator(data,data.state.A1[0]);
  try{P.validateImport(data,hash)}catch(e){return e.i18nKey || e.name}
  return 'accepted';
}
let read=false;
console.log(JSON.stringify([JSON.stringify(out)===JSON.stringify(expected),
 out.every(r=>r.srt_source===out[0].srt_source),out[0].srt_source!==source,
 failure((_,a)=>a.srt_source={}),failure((_,a)=>a.srt_source_ref=1),
 failure((_,a)=>a.srt_source_ref=Infinity),
 failure((d,a)=>{a.srt_source_ref=1;d.state.A1[2].id=1}),
 failure(d=>delete d.state.A1[0]),
 failure((d,a)=>{a.srt_source_ref=1;delete d.state.A1[2]}),
 failure((_,a)=>Object.defineProperty(a,'srt_source_ref',{get(){read=true;return 0}})),read]));
""")
    assert result == [True, True, True, "core.validation.format", "core.validation.format",
                      "core.validation.number", "core.project.duplicateId", "TypeError", "core.validation.format",
                      "core.project.dynamicField", False]


def test_invalid_import_never_normalizes_malformed_cues_or_unsafe_settings():
    result = run_js("""
const changes=[c=>c.id=0,c=>c.id=1.5,c=>c.start=NaN,c=>c.end=c.start,c=>c.end=Infinity,
c=>c.st='1',c=>c.st=4,c=>c.text={},c=>c.spk=[],c=>c.ovl='yes',c=>c.repOf=-1];
const errors=changes.map(fn=>{const d=fixture();fn(d.state.A1[0]);return errorOf(()=>P.validateImport(d,hash))});
const duplicate=fixture();duplicate.state.C1=[{...duplicate.state.A1[0]}];
const unsafe=JSON.parse(JSON.stringify(fixture()));unsafe.state=JSON.parse('{"__proto__":[]}');
const badColors=fixture();badColors.spkColor={'a':'red;background:url(test)'};
const badExtra=fixture();badExtra.extra.fixed='false';
console.log(JSON.stringify({errors,duplicate:errorOf(()=>P.validateImport(duplicate,hash)),
unsafe:errorOf(()=>P.validateImport(unsafe,hash)),badColors:errorOf(()=>P.validateImport(badColors,hash)),
badExtra:errorOf(()=>P.validateImport(badExtra,hash))}));
""")
    assert all(result["errors"])
    assert all(result[k] for k in ("duplicate", "unsafe", "badColors", "badExtra"))


def test_copying_cue_extensions_keeps_depth_type_and_descriptor_validation():
    result = run_js(r"""
let read=false;
function attempt(value,accessor=false){
 const f=fixture(), c=f.state.A1[0];
 if(accessor)Object.defineProperty(c,'more',{enumerable:true,get(){read=true;return 1}});
 else c.more=value;
 try{P.serializeProject(f);return null}catch(e){return e.i18nKey}
}
const deep=Array.from({length:20}).reduce(x=>({v:x}),1);
console.log(JSON.stringify([attempt(0),attempt(false),attempt(''),attempt(undefined),
 attempt('a\u0000b'),attempt(Infinity),attempt(deep),attempt(null,true),read]));
""")
    assert result == [None, None, None, None, "core.validation.text", "core.validation.number",
                      "core.project.tooDeep", "core.project.dynamicField", False]


def test_serialization_of_shared_receipts_retains_exact_property_order_and_detaches():
    result = run_js("""
const d=fixture(),a=d.state.A1[0],receipt={title:'音訊',fields:[1,true,null]};
a.srt_source=receipt;a.tail=11;
const b={...a,id:2,start:3,end:4,repOf:1};d.state.A1.push(b);
const expected=P.createProject(d);
expected.version=5;expected.srt_sources=[receipt];
for(const c of expected.state.A1){delete c.srt_source;c.srt_source_ref=0}
const bytes=P.serializeProject(d);
console.log(JSON.stringify([bytes===JSON.stringify(expected),a.srt_source===receipt,b.srt_source===receipt,
 !Object.hasOwn(a,'srt_source_ref'),P.serializeProject(P.validateImport(JSON.parse(bytes),hash))===bytes]));
""")
    assert result == [True] * 5


def test_legacy_progress_requires_explicit_confirmation_and_remains_unchanged():
    result = run_js("""
const d=fixture();d.version=3;delete d.recording_id;const before=JSON.stringify(d);
const denied=errorOf(()=>P.validateImport(d,hash)),out=P.validateImport(d,hash,{allowLegacy:true});
console.log(JSON.stringify({denied,unchanged:before===JSON.stringify(d),out,
v2:errorOf(()=>P.validateImport({...d,version:2},hash,{allowLegacy:true}))}));
""")
    assert result["denied"] and result["v2"] and result["unchanged"]
    assert result["out"]["version"] == 4 and result["out"]["recording_id"] == "a" * 64
    assert result["out"]["migration"]["source_binding"] == "explicit_user_confirmation"


def test_save_reuses_file_handle_and_only_reports_saved_after_close():
    result = run_js("""
(async()=>{let picks=0,opens=0,closes=0,writes=[];
const handle={createWritable:async()=>{opens++;return {write:async b=>writes.push(await b.text()),close:async()=>{closes++}}}};
global.showSaveFilePicker=async options=>{picks++;return handle};
const first=await P.saveProject({name:'synthetic.vdr.json',data:fixture()});
const second=await P.saveProject({name:'synthetic.vdr.json',data:fixture(),handle:first.handle});
console.log(JSON.stringify({picks,opens,closes,writes:writes.map(JSON.parse),same:first.handle===second.handle,saved:second.saved,mode:second.mode}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert result["picks"] == 1 and result["opens"] == result["closes"] == 2
    assert result["same"] and result["saved"] and result["mode"] == "file"
    assert all(d["version"] == 4 for d in result["writes"])


def test_cancel_and_write_failure_never_claim_saved():
    result = run_js("""
(async()=>{let aborts=0,closed=0;
global.showSaveFilePicker=async()=>{throw Object.assign(new Error('cancel'),{name:'AbortError'})};
const cancel=await P.saveProject({data:fixture()});let writeError='',closeError='';
try{await P.saveProject({data:fixture(),handle:{createWritable:async()=>({write:async()=>{throw Error('disk full')},close:async()=>{closed++},abort:async()=>{aborts++}})}})}catch(e){writeError=e.message}
try{await P.saveProject({data:fixture(),handle:{createWritable:async()=>({write:async()=>{},close:async()=>{throw Error('close failed')},abort:async()=>{aborts++}})}})}catch(e){closeError=e.message}
console.log(JSON.stringify({cancel,aborts,closed,writeError,closeError}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert result["cancel"] == {"saved": False, "cancelled": True}
    assert result["writeError"] == "disk full" and result["closeError"] == "close failed"
    assert result["aborts"] == 2 and result["closed"] == 0


def test_a_case_replaced_just_before_the_file_is_closed_is_not_written():
    result = run_js("""
(async()=>{const done=[];let current=true;const digest=crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest=async(...a)=>{const r=await digest(...a);current=false;return r;};
const handle={createWritable:async()=>({write:async()=>done.push('write'),close:async()=>done.push('close'),abort:async()=>done.push('abort')})};
const {saved,superseded}=await P.saveProject({data:fixture(),handle,isCurrent:()=>current,writing:()=>done.push('mark')});
console.log(JSON.stringify({done,saved,superseded}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert result == {"done": ["write", "abort"], "saved": False, "superseded": True}


def test_download_fallback_is_explicitly_not_same_file_save():
    result = run_js("""
(async()=>{let clicked=0;delete global.showSaveFilePicker;
global.document={createElement:()=>({click:()=>clicked++})};
global.URL={createObjectURL:()=> 'blob:test',revokeObjectURL:()=>{}};global.setTimeout=()=>{};
const saved=await P.saveProject({name:'test.json',data:fixture()});
console.log(JSON.stringify({clicked,saved}));})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert result["clicked"] == 1
    assert result["saved"]["saved"] is False and result["saved"]["downloaded"] is True
    assert result["saved"]["mode"] == "download" and result["saved"]["name"] == "test.json"


def test_zip_unicode_crc_determinism_and_binary_readback():
    result = run_js("""
(async()=>{const entries=[{name:'核聽/說明.txt',data:'synthetic 測試'},{name:'audio/A1.wav',data:new Uint8Array([0,1,127,128,255])},{name:'empty.txt',data:new Blob([])}];
const a=Buffer.from(await (await P.zipEntries(entries)).arrayBuffer()),b=Buffer.from(await (await P.zipEntries(entries)).arrayBuffer());
console.log(JSON.stringify({zip:a.toString('base64'),same:a.equals(b),crc:P.crc32(new TextEncoder().encode('123456789'))}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert result["same"] and result["crc"] == 0xCBF43926
    with zipfile.ZipFile(io.BytesIO(base64.b64decode(result["zip"]))) as archive:
        assert archive.testzip() is None
        assert archive.read("核聽/說明.txt").decode() == "synthetic 測試"
        assert archive.read("audio/A1.wav") == bytes([0, 1, 127, 128, 255])
        assert archive.read("empty.txt") == b""
        assert all(i.flag_bits & 0x800 for i in archive.infolist())
        assert all(i.compress_type == zipfile.ZIP_STORED for i in archive.infolist())
        assert all(i.date_time == (1980, 1, 1, 0, 0, 0) for i in archive.infolist())


def test_zip_rejects_unsafe_and_colliding_portable_paths():
    result = run_js("""
(async()=>{const names=['../escape.txt','/absolute.txt','C:/drive.txt','a\\\\b.txt','a//b.txt','a/./b.txt','NUL.txt','a/CON','a/trailing.','a/b?.txt'];
const errors=[];for(const name of names){try{await P.zipEntries([{name,data:''}]);errors.push('')}catch(e){errors.push(e.message)}}
let duplicate='';try{await P.zipEntries([{name:'A.txt',data:''},{name:'a.txt',data:''}])}catch(e){duplicate=e.message}
console.log(JSON.stringify({errors,duplicate}));})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert all(result["errors"]) and result["duplicate"]


def test_handoff_checksums_match_every_archived_byte_without_rereading_wav():
    result = run_js(r"""
(async()=>{
 const builder=P.createWavBuilder();
 builder.append(new Uint8Array([1,2,3,4]));
 const {blob}=builder.finish();
 blob.stream=blob.arrayBuffer=()=>{throw Error('re-reading a prepared WAV')};
 const raw=new Uint8Array([3,4,5,6]), bytes=new Uint8Array([7,8,9]);
 const source=Object.freeze([
   Object.freeze({name:'工作 資料/檔案.json',data:'\ufeff{"title":"測試"}\r\n'}),
   {name:'audio/A1.wav',data:blob,sha256:'b'.repeat(64)},
   {name:'subset.bin',data:raw.subarray(1,3)},
   {name:'buffer.bin',data:bytes.buffer},
   {name:'empty.txt',data:new Blob([])},
   {name:'other.wav',data:new Blob(['other']),hash:'a'.repeat(64),crc32:13}
 ]);
 const pending=P.withChecksums(source);
 raw.fill(0);bytes.fill(0);source[4].name='later.txt';
 const entries=await pending,zip=await P.zipEntries(entries);
 console.log(JSON.stringify({sourceLength:source.length,sourceText:entries[0].data===source[0].data,
   manifest:entries.at(-1).data,zip:Buffer.from(await zip.arrayBuffer()).toString('base64')}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert result["sourceLength"] == 6 and result["sourceText"]
    with zipfile.ZipFile(io.BytesIO(base64.b64decode(result["zip"]))) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        assert names == ["工作 資料/檔案.json", "audio/A1.wav", "subset.bin", "buffer.bin",
                         "empty.txt", "other.wav", "SHA256SUMS.txt"]
        assert archive.read(names[0]) == '\ufeff{"title":"測試"}\r\n'.encode()
        assert archive.read("subset.bin") == bytes([4, 5])
        assert archive.read("buffer.bin") == bytes([7, 8, 9])
        expected = "".join(f"{hashlib.sha256(archive.read(n)).hexdigest()}  {n}\n" for n in names[:-1])
        assert archive.read(names[-1]) == expected.encode("utf-8") == result["manifest"].encode("utf-8")


def test_handoff_checksums_preflight_paths_and_abort_on_errors():
    result = run_js(r"""
(async()=>{
 const bad=[null,new Array(65535),[{}],[{name:'missing'}],...[['../test'],['x\nx'],['/a'],['a','A'],
   ['e\u0301','É'],['a','A/data'],['A/data','a'],['sha256sums.TXT'],['SHA256SUMS.txt/item'],
   ['bad\ud800']].map(names=>names.map(name=>({name,data:'x'})))];
 const errors=[];
 for(const list of bad)try{await P.withChecksums(list);errors.push('')}catch(e){errors.push(e.i18nKey)}
 const input=new Blob(['x']);
 input.arrayBuffer=async()=>{throw Error('synthetic read failure')};
 const reasons=[];
 for(const action of [()=>P.withChecksums([{name:'one',data:input}]),
   ()=>P.withChecksums([{name:'one',data:''}],async()=>{throw Error('cancelled')})]){
   try{await action();reasons.push('')}catch(e){reasons.push(e.message)}
 }
 console.log(JSON.stringify({errors,reasons}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert all(result["errors"])
    assert result["reasons"] == ["synthetic read failure", "cancelled"]


def test_large_handoff_text_uses_one_utf8_snapshot_and_exact_hash():
    result = run_js(r"""
(async()=>{
 const text='\ufeff'+'測試\n'.repeat(2500000);
 const entries=await P.withChecksums([{name:'bulk.csv',data:text}]);
 const zip=await P.zipEntries(entries);
 const header=new DataView(await zip.slice(0,30).arrayBuffer());
 console.log(JSON.stringify({hash:entries.at(-1).data,crc:header.getUint32(14,true),size:header.getUint32(18,true)}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    expected = b"\xef\xbb\xbf" + "測試\n".encode() * 2500000
    assert result["hash"] == hashlib.sha256(expected).hexdigest() + "  bulk.csv\n"
    assert result["crc"] == zlib.crc32(expected) and result["size"] == len(expected)


def test_large_handoff_blob_read_once_and_truncated_reads_fail_closed():
    result = run_js(r"""
(async()=>{
 const large=new Blob([new Uint8Array(16*1024*1024+1)]), read=large.stream.bind(large);
 let calls=0;
 large.stream=()=>{calls++;return read()};
 large.arrayBuffer=()=>{throw Error('whole allocation')};
 const entries=await P.withChecksums([{name:'large.bin',data:large,sha256:'c'.repeat(64)}]);
 const zip=await P.zipEntries(entries);
 const header=new DataView(await zip.slice(0,30).arrayBuffer());
 const small=new Blob(['a']);
 small.arrayBuffer=async()=>new ArrayBuffer(0);
 const errors=[];
 large.stream=()=>new Blob(['short']).stream();
 for(const data of [small, large]) {
   try{await P.withChecksums([{name:'bad.bin',data}]);errors.push('')}catch(e){errors.push(e.i18nKey)}
 }
 console.log(JSON.stringify({errors,calls,hash:entries.at(-1).data,crc:header.getUint32(14,true)}));
})().catch(e=>{console.error(e);process.exit(1)});
""")
    expected = bytes(16 * 1024 * 1024 + 1)
    assert result["calls"] == 1 and result["errors"] == ["core.project.fileData"] * 2
    assert result["hash"] == hashlib.sha256(expected).hexdigest() + "  large.bin\n"
    assert result["crc"] == zlib.crc32(expected)


def test_large_index_sort_is_stable_across_nested_paths_unicode_and_equal_names():
    result = run_js(r"""
(async()=>{
 const compare=(a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:a[2].localeCompare(b[2]);
 let pauses=0,now=0,checks=0;
 globalThis.performance={now:()=>now+=9};
 globalThis.scheduler={yield:async()=>{pauses++}};
 const cases=[
   i=>'audio\\'+String(i%281).padStart(5,'0')+'\\'+['a', 'a/z', 'a.','a\x00Z','a0','b'][i%6],
   i=>['a','aa','a/','a\x00Z','a/Z','a/z','a/音','A/路徑','É','E\u0301','🎧','🎤','\ud800','\udfff',''][i%15]+(i%71),
   i=>'audio/'+i,
   i=>'flat-'+i,
   i=>'T/'+(i%2)
 ];
 for(const name of cases){
   const a=Array.from({length:41013},(_,i)=>[name(i),i,['a','e\u0301','É','a','é'][i%5]]);
   let seed=811;
   for(let k=a.length-1;k>0;k--){
     seed=(Math.imul(seed,1664525)+1013904223)>>>0;
     const j=seed%(k+1);[a[k],a[j]]=[a[j],a[k]];
   }
   a[0][0]='audio/00001/x';
   for(const rows of [a,a.slice(0,11),a.slice().sort(compare)]){
     const expected=rows.slice().sort(compare);
     await P.sortIndexRows(rows,compare);
     if(!rows.every((row,i)=>row===expected[i]))throw Error('order');
     checks++;
   }
 }
 console.log(JSON.stringify({checks,pauses}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result["checks"] == 15 and result["pauses"] > 0


def test_chunked_index_encoding_is_exact_for_empty_partial_and_unicode_rows():
    result = run_js(r"""
(async()=>{
  const values=['\ud800','\udfff','\n','\\','"','é','中文','📻',''];
  const head={format:1,version:'test\\🌐\ud800'};
  const rows=Array.from({length:8203},(_,i)=>[values[i%values.length],i,i/3,null,-0,undefined,1e-20]);
  const sizes=[0,1,2047,2048,2049,4096,8203];
  const matches=[];
  for(const n of sizes){
    const data=rows.slice(0,n);
    const actual=await P.encodeIndex(head,'rows',data);
    matches.push(Buffer.from(actual).equals(Buffer.from(JSON.stringify({...head,rows:data}))));
  }
  console.log(JSON.stringify(matches));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result == [True] * 7


def test_cached_readers_share_one_task_boundary_until_the_next_paint():
    result = run_js("""
(async()=>{
  let now=0, finish, starts=0;
  globalThis.performance={now:()=>now};
  globalThis.scheduler={yield:()=>new Promise(r=>{starts++;finish=r})};
  const pause=P.createYieldPoint();
  now=12;
  for(let i=1;i<512;i++)if(pause())throw Error('too early');
  const wait=pause(),shared=wait===pause();
  finish();await wait;
  let skips=0;
  for(let i=0;i<1024;i++)if(pause())skips++;
  console.log(JSON.stringify({starts,shared,skips}));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result == {"starts": 1, "shared": True, "skips": 0}


def test_sha256_requires_real_binary_input_and_digest():
    result = run_js("""
(async()=>{const hash=await P.sha256('abc');let invalid='';try{await P.sha256(null)}catch(e){invalid=e.message}
console.log(JSON.stringify({hash,invalid}));})().catch(e=>{console.error(e);process.exit(1)});
""")
    assert result["hash"] == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    assert result["invalid"]


@pytest.mark.parametrize("wasm", [True, False])
def test_checksums_of_unaligned_chunks_and_interleaved_hashes(wasm):
    # Cross the SHA padding, bulk compression, linear memory and CRC slice boundaries.
    sizes = [0, 1, 7, 8, 55, 56, 63, 64, 65, 119, 120, 128, 4095, 4096, 4097,
             65215, 65216, 65217, 130432, 1680000]
    rows = run_js("const sizes = " + json.dumps(sizes) + ";const wasm = " + json.dumps(wasm) + ";" + """
let calls=0;
const original=global.WebAssembly;
if(wasm){
  global.WebAssembly = {Module:original.Module,Instance:class extends original.Instance {
    constructor(...args){super(...args);calls++}
  }};
}else global.WebAssembly=undefined;
const input=Uint8Array.from({length:Math.max(...sizes)+9},(_,i)=>(i*37)^(i>>>7));
const result=sizes.map(size=>{
  const a=P.createChecksums(), b=P.createChecksums();
  const part=input.subarray(3,size+3);
  a.update(part);
  b.update(input.subarray(1,45));
  b.update(part);
  a.update(input.subarray(7,12001));
  b.update(input.subarray(5,12));
  return [a.finish(),b.finish(),P.crc32(part)];
});
console.log(JSON.stringify({calls,result}));
""")
    data = bytes(((i * 37) ^ (i >> 7)) & 255 for i in range(max(sizes) + 9))

    def expected(block):
        return {"hash": hashlib.sha256(block).hexdigest(), "crc": zlib.crc32(block), "size": len(block)}

    assert rows["calls"] == int(wasm)
    for size, row in zip(sizes, rows["result"], strict=True):
        part = data[3:size + 3]
        assert row == [expected(part + data[7:12001]), expected(data[1:45] + part + data[5:12]), zlib.crc32(part)]


def test_small_case_autosave_skips_blob_and_rechecks_descriptors_and_references():
    result = run_js("""
const input=fixture(),c=input.state.A1[0],original=global.Blob;
let blobs=0,reads=0;
global.Blob=class extends original {constructor(...a){super(...a);blobs++}};
c.text='合成語句 😀\\n'.repeat(100);
c.detail={nothing:null,empty:undefined,flag:false,values:[0,-1,'合成']};
const same=JSON.stringify(P.createProject(input))===P.serializeProject(input);
const key=()=>{try{P.serializeProject(input);return 'accepted'}catch(e){return e.i18nKey}};
c.repOf=2;
const missing=key();
c.repOf=1;
const cycle=key();
delete c.repOf;
Object.defineProperty(c.detail,'getter',{enumerable:true,get(){reads++;return 1}});
const dynamic=key();
c.detail=JSON.parse('{"constructor":123}');
const unsafe=key();
c.detail={n:Infinity};
const number=key();
console.log(JSON.stringify({same,blobs,reads,missing,cycle,dynamic,unsafe,number}));
""")
    assert result == {"same": True, "blobs": 0, "reads": 0,
                      "missing": "core.project.missingRepetition", "cycle": "core.project.repetitionCycle",
                      "dynamic": "core.project.dynamicField", "unsafe": "core.validation.unsafe",
                      "number": "core.validation.number"}


def test_checking_merging_and_packing_are_files_of_their_own_behind_one_name():
    result = run_js(r"""
const path=require('node:path'),dir=path.dirname(Object.keys(require.cache).find(f=>path.basename(f)==='project.js'));
const files=()=>Object.keys(require.cache).filter(f=>path.dirname(f)===dir),names=['case_file.js','merge.js','package.js'];
const parts=names.map(n=>require(path.join(dir,n))),of={},alone={};
for(const name of Object.keys(P))of[name]=names.filter((n,i)=>parts[i][name]===P[name]).join()||'project.js';
for(const n of names){
 for(const f of files())delete require.cache[f];
 require(path.join(dir,n));alone[n]=files().map(f=>path.basename(f)).filter(f=>!f.startsWith('i18n')).sort();
}
console.log(JSON.stringify({of,alone}));
""")
    where = {}
    for name, file in result["of"].items():
        where.setdefault(file, set()).add(name)
    assert where == {
        "case_file.js": {"contentBinding", "validateImport", "createProject", "migrateLegacyV2", "checkRepetitions", "serializeProject", "createRecoveryWriter", "MAX_PROJECT_BYTES"},
        "merge.js": {"mergeProjects", "contents", "replacedSince", "goesOnFrom"},
        "package.js": {"sha256", "withChecksums", "zipEntries", "crc32", "extendCrc32", "Sha256", "createChecksums", "createWavBuilder",
                       "yieldTask", "createYieldPoint", "sortIndexRows", "encodeIndex"},
        "project.js": {"saveProject", "fileMark"}}
    # Each loads only what it stands on: the worker that hashes gets neither the merge nor saving. Of two speakers of a line, the merge asks which says more.
    assert result["alone"] == {"case_file.js": ["case_file.js"], "merge.js": ["case_file.js", "merge.js", "speakers.js"], "package.js": ["case_file.js", "package.js"]}
