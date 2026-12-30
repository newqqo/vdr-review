"""Remembered folders and kept recording indexes, with synthetic records and an in-memory store only."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")

HELPERS = """
const V=require(SRC+'/vdr.js'),nodeCrypto=require('node:crypto');
const sha=b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
const hash=async b=>sha(new Uint8Array(b));
function adts(rate){return Uint8Array.from([0xff,0xf1,(1<<6)|((rate===8000?11:8)<<2),0x40,1,0x1f,0xfc,0]);}
function aac({channel='A1',stamp='2026102309123456'}={}){
  const payload=adts(channel[0]==='A'?16000:8000),b=new Uint8Array(80+payload.length),view=new DataView(b.buffer);
  b.set(Buffer.from('VoyageDtRec '+stamp));b.set([0xff,0xff,channel[0]==='A'?1:2,0],44);
  view.setUint32(48,payload.length,false);b.set(Buffer.from(stamp),52);
  b.set(Buffer.from(channel),68);b.set(payload,72);b.set([0,0,13,10,0,0,13,10],b.length-8);return b;
}
let reads=0;
function entry(path,bytes,modified=1700000000000){return {path,size:bytes.length,modified,file:{size:bytes.length,lastModified:modified,
  arrayBuffer:async()=>{reads++;return bytes.slice().buffer;}}};}
const run=f=>f().catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code):
    out = subprocess.run([NODE, "-e", HELPERS + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_recognized_paths_are_exactly_the_files_the_indexer_reads():
    result = node("""
const paths=['Ship/Internal_Storage/audio/202610230900/A1_record.dat','Ship/Audio/202610230900/A1123456.dat',
 'Ship/Log/202610230900/L0120000.log','Ship/Internal_Storage/log/202610230900/L_120000.log',
 'Ship/Internal_Storage/visual/202610230900/radar.dat','Ship/Internal_Storage/audio/notadate/A1_record.dat',
 'Ship/Internal_Storage/audio/202610230900/readme.txt','Ship/Log/202610230900/notes.log','Ship/readme.txt','A1_record.dat'];
console.log(JSON.stringify(paths.map(V.recognizedPath)));""")
    assert result == [True, True, True, True, False, False, False, False, False, False]


def test_folder_filters_distinguish_auxiliary_paths_from_recordings():
    result = node(r"""
const records=['Visual/2000010100/20000101000000.dat','2000010100/20000101000000_2.ogg',
  '20000101/00/A1/000101,000000,A1,2.spx','20000101/00/DD/000101,000000,DD,23.dat',
  '2000-01-01-00-00/m01.txt','2000-01-01-00-00/1.itu','block.12.345.gz','audio12.33.44',
  'A.vee','audio/200001010000/A1_000000_X.dat','Log/200001010000/L_000000.log'];
const auxiliary=['visual/200001010000/A1_000000_X.dat','Visual/200001010000/R_000000.dat',
  '2000010100/digest.txt','2000010100/20000101000000_2.hlv','20000101/00/R1/000101,000000,R1,1.zip',
  '000101,000000,CF,4.xml','2000-01-01-00-00/1.wav','sys.ini','init/sysinfo.dat','event/Event001.evt',
  'test/2000010100000000/op_2000010100000000.dat'];
const ignored=['notVisual/200001010000/D1_000000_X.dat','test/2000010100000001/op_2000010100000000.dat',
  '200001010000/digest.txt','notInit/vdrinfo.dat','event//Event001.evt','._A.vee','A.vee/',
  '200001010000/20000101000000.dat','2000010100/20000101010000.dat','event/Event001.evt\n'];
const errors=[];
for(const group of [records,auxiliary,ignored])for(const path of group){
  for(const p of [path,'a/b/'+path.toUpperCase().replaceAll('/','\\'),'a\\'+path.toLowerCase()]){
    if(V.recognizedPath(p)!==(group===records)||V.listedPath(p)!==(group!==ignored))errors.push(p);
  }
}
console.log(JSON.stringify(errors));""")
    assert result == []


def test_indexing_hashes_aac_while_reading_and_reuses_known_records():
    result = node("""
run(async()=>{
  const a1=aac(),c1=aac({channel:'C1'}),p1='Ship/Internal_Storage/audio/202610230900/A1_record.dat',p2='Ship/Internal_Storage/audio/202610230900/C1_record.dat';
  const first=await V.indexEntries([entry(p1,a1),entry(p2,c1)],null,{hash});
  const firstReads=reads;reads=0;
  const r=first.audio.A1[0],known=new Map([[p1,{channel:'A1',start:r.start,rate:r.rate,duration:r.duration,frames:r.frames,recordedTimestamp:r.recordedTimestamp,sha256:r.sha256}]]);
  // A1 is reused without reading; C1 has no known record and is read.
  const second=await V.indexEntries([{path:p1,size:a1.length,file:null},entry(p2,c1)],null,{hash,known});
  const secondReads=reads;
  const missing=await V.indexEntries([{path:p1,size:a1.length,file:null}],null,{known:new Map()}).then(()=>null,e=>e.i18nKey);
  const plain=await V.indexEntries([entry(p1,a1)]);
  console.log(JSON.stringify({firstReads,firstHash:r.sha256===sha(a1),c1Hash:first.audio.C1[0].sha256===sha(c1),firstReused:first.reused,
    secondReads,secondReused:second.reused,same:JSON.stringify([second.audio.A1[0].start,second.audio.A1[0].duration,second.audio.A1[0].frames,second.audio.A1[0].sha256])===JSON.stringify([r.start,r.duration,r.frames,r.sha256]),
    missing,plainHash:'sha256' in plain.audio.A1[0]}));
});""")
    assert result["firstReads"] == 2 and result["firstHash"] and result["c1Hash"] and result["firstReused"] == 0
    assert result["secondReads"] == 1 and result["secondReused"] == 1 and result["same"]
    assert result["missing"] == "core.vdr.aacRead"
    assert result["plainHash"] is False


LOCAL = """
const L=require(SRC+'/local.js');
const stores={folders:new Map(),indexes:new Map()},keyOf={folders:'id',indexes:'key'};
globalThis.VDR_LOCAL_TEST_BACKEND={all:async s=>[...stores[s].values()],get:async(s,k)=>stores[s].get(k),
 put:async(s,v)=>{stores[s].set(v[keyOf[s]],v);},delete:async(s,k)=>{stores[s].delete(k);},clear:async s=>{stores[s].clear();}};
const handle=(name,files={},id=name)=>({kind:'directory',name,id,isSameEntry:async o=>o.id===id,
 entries:async function*(){for(const [n,v] of Object.entries(files)){
   if(v&&typeof v==='object'&&!(v instanceof Uint8Array))yield [n,handle(n,v,id+'/'+n)];
   else yield [n,{kind:'file',name:n,getFile:async()=>{opened.push(n);return {size:v.length,lastModified:1700000000000,arrayBuffer:async()=>v.slice().buffer};}}];}}});
const opened=[];
""".replace("SRC", json.dumps(SRC))


def test_folder_key_changes_with_any_recognized_file_and_ignores_the_rest():
    result = node(LOCAL + """
run(async()=>{
  const e=(path,size=10,modified=1)=>({path,size,modified});
  const base=[e('S/Internal_Storage/audio/202610230900/A1_r.dat'),e('S/Internal_Storage/log/202610230900/L_120000.log'),e('S/Internal_Storage/visual/x.png')];
  const key=a=>L.folderKey(a,'1.5.0',hash,V.recognizedPath);
  const k=await key(base);
  const keys={reordered:await key([...base].reverse()),photo:await key([...base.slice(0,2),e('S/Internal_Storage/visual/x.png',99,9)]),
   size:await key([e('S/Internal_Storage/audio/202610230900/A1_r.dat',11),...base.slice(1)]),
   time:await key([e('S/Internal_Storage/audio/202610230900/A1_r.dat',10,2),...base.slice(1)]),
   moved:await key([e('T/Internal_Storage/audio/202610230900/A1_r.dat'),...base.slice(1)]),
   version:await L.folderKey(base,'1.5.1',hash,V.recognizedPath)};
  const noTime=await key([{path:base[0].path,size:10},...base.slice(1)]);
  const nothing=await key([e('S/readme.txt')]);
  console.log(JSON.stringify({hex:/^[0-9a-f]{64}$/.test(k),reordered:keys.reordered===k,photo:keys.photo===k,
    changed:[keys.size,keys.time,keys.moved,keys.version].every(x=>x&&x!==k),noTime,nothing}));
});""")
    assert result == {"hex": True, "reordered": True, "photo": True, "changed": True, "noTime": None, "nothing": None}


def test_walking_a_remembered_folder_opens_only_recordings_and_logs():
    result = node(LOCAL + """
run(async()=>{
  const bytes=aac();
  const root=handle('Internal_Storage',{audio:{'202610230900':{'A1_r.dat':bytes,'notes.txt':new Uint8Array(3)}},
    log:{'202610230900':{'L_120000.log':new Uint8Array(5)}},visual:{'202610230900':{'frame.dat':new Uint8Array(7)}}});
  const counts=[],entries=await L.walkFolder(root,V.recognizedPath,n=>counts.push(n));
  const cls=await V.indexEntries(entries,null,{hash});
  console.log(JSON.stringify({paths:entries.map(e=>e.path).sort(),opened:opened.sort(),
    sized:entries.filter(e=>e.file).map(e=>[e.path.split('/').pop(),e.size,e.modified]),
    channels:Object.keys(cls.audio),logs:cls.logs.length,counted:counts.length>0&&counts[counts.length-1]===entries.length}));
});""")
    assert result["paths"] == ["Internal_Storage/audio/202610230900/A1_r.dat", "Internal_Storage/audio/202610230900/notes.txt",
                               "Internal_Storage/log/202610230900/L_120000.log", "Internal_Storage/visual/202610230900/frame.dat"]
    assert result["opened"] == ["A1_r.dat", "L_120000.log"]
    assert sorted(result["sized"]) == [["A1_r.dat", 88, 1700000000000], ["L_120000.log", 5, 1700000000000]]
    assert result["channels"] == ["A1"] and result["logs"] == 1 and result["counted"]


def test_folder_listing_looks_ahead_but_open_order_depth_and_errors_are_sequential():
    result = node(LOCAL + r"""
run(async()=>{
 let running=0,peak=0,stop=false,failFile=false;
 const dir=(name,children=[])=>({name,kind:'directory',async *entries(){
   peak=Math.max(peak,++running);
   await Promise.resolve();
   if(name==='d1')await new Promise(ok=>setTimeout(ok,5));
   running--;
   if(stop&&(name==='d1'||name==='d3'))throw Error(name);
   yield ['one',{kind:'file',async getFile(){opened.push(name);if(failFile&&name==='d0')throw Error('d0-file');
     return {size:2,lastModified:1};}}];
   for(const child of children)yield [child.name,child];
 }});
 let nested=dir('level13');
 for(let i=12;i>=2;i--)nested=dir('level'+i,[nested]);
 const folder=dir('root',Array.from({length:9},(_,i)=>dir('d'+i,i===0?[nested]:[])));
 const counts=[],all=await L.walkFolder(folder,()=>true,n=>counts.push(n));
 const order=opened.splice(0);
 stop=true;
 const rejected=()=>L.walkFolder(folder,()=>true).then(()=>null,e=>e.message);
 const error=await rejected(),toError=opened.splice(0);
 failFile=true;
 const fileError=await rejected();
 console.log(JSON.stringify({order,counts,peak,paths:all.map(e=>e.path.split('/').at(-2)),
   error,toError,fileError,opened}));
});""")
    order = ["root", "d0", *(f"level{i}" for i in range(2, 13)), *(f"d{i}" for i in range(1, 9))]
    assert result["order"] == result["paths"] == order
    assert result["counts"] == list(range(1, len(order) + 1))
    assert result["peak"] == 8
    assert result["error"] == "d1" and result["toError"] == order[:13]
    assert result["fileError"] == "d0-file" and result["opened"] == ["root", "d0"]


def test_remembered_folders_are_deduplicated_capped_and_forgotten_with_their_index():
    result = node(LOCAL + """
run(async()=>{
  const a=handle('Case A'),again=handle('Case A copy',{}, 'Case A');
  const first=await L.rememberFolder(a,1),second=await L.rememberFolder(again,2);
  for(let i=0;i<L.MAX_FOLDERS+2;i++)await L.rememberFolder(handle('Other '+i),10+i);
  const names=(await L.listFolders()).map(f=>f.name);
  const kept=(await L.listFolders())[0];
  await L.updateFolder(kept.id,{identity:'ID1',inputs:{tz:'8'},handle:null,id:'forged'});
  const updated=(await L.listFolders()).find(f=>f.id===kept.id);
  const files={'x/audio/202610230900/A1_r.dat':{sha256:'a'.repeat(64)}};
  await L.saveIndex('K1',{identity:'ID1',files},100);await L.saveIndex('K2',{identity:'ID2',files},101);
  await L.forgetFolder(kept.id);
  const afterForget={folders:(await L.listFolders()).map(f=>f.id).includes(kept.id),k1:!!(await L.getIndex('K1',200)),k2:!!(await L.getIndex('K2',200))};
  await L.updateFolder((await L.listFolders())[0].id,{identity:'ID2'});
  await L.forgetRecording('ID2');
  const afterRecording={k2:!!(await L.getIndex('K2',300)),folders:(await L.counts()).folders};
  const cleared=await L.clearAll();
  console.log(JSON.stringify({sameId:first.id===second.id,renamed:second.name,count:names.length,newest:names[0],
    updated:{identity:updated.identity,handleKept:updated.handle&&updated.handle.name,id:updated.id===kept.id},
    afterForget,afterRecording,cleared,after:await L.counts()}));
});""")
    assert result["sameId"] is True and result["renamed"] == "Case A copy"
    assert result["count"] == 5 and result["newest"] == "Other 6"
    assert result["updated"] == {"identity": "ID1", "handleKept": "Other 6", "id": True}
    assert result["afterForget"] == {"folders": False, "k1": False, "k2": True}
    assert result["afterRecording"] == {"k2": False, "folders": 3}
    assert result["cleared"] == {"folders": 3, "indexes": 0} and result["after"] == {"folders": 0, "indexes": 0}


def test_kept_indexes_keep_their_first_read_time_reject_bad_digests_and_are_capped():
    result = node(LOCAL + """
run(async()=>{
  const good={'x/audio/202610230900/A1_r.dat':{sha256:'b'.repeat(64)}};
  await L.saveIndex('K',{identity:'I',files:good},100);await L.saveIndex('K',{identity:'I',files:good},500);
  const kept=await L.getIndex('K',600);
  const refused=[await L.saveIndex('B',{identity:'I',files:{'p':{sha256:'nope'}}},1),await L.saveIndex('E',{identity:'I',files:{}},1),await L.saveIndex(null,{identity:'I',files:good},1),
    await L.saveIndex('V',{identity:'I',files:{'d.vee':{sha256:'nope',vee:{}}}},1),await L.saveIndex('V',{identity:'I',files:{'d.vee':{vee:null}}},1)];
  // A .vee download file keeps the hashes of its periods inside its own entry instead of one SHA-256.
  const vee=await L.saveIndex('V',{identity:'I',files:{'d.vee':{vee:{periods:[]}},...good}},1), veeKept=!!(await L.getIndex('V',2));
  stores.indexes.delete('V');
  stores.indexes.set('T',{key:'T',format:1,files:{'p':{sha256:'X'}},usedAt:1});
  stores.indexes.set('F',{key:'F',format:99,files:good,usedAt:1});
  const tampered=[await L.getIndex('T',2),await L.getIndex('F',2),await L.getIndex('missing',2)];
  stores.indexes.delete('T');stores.indexes.delete('F');
  for(let i=0;i<L.MAX_INDEXES+3;i++)await L.saveIndex('N'+i,{identity:'I'+i,files:good},1000+i);
  const left=[...stores.indexes.keys()];
  console.log(JSON.stringify({computedAt:kept.computedAt,usedAt:kept.usedAt,refused,tampered,vee,veeKept,count:left.length,oldestGone:!left.includes('K')&&!left.includes('N0')}));
});""")
    assert result["computedAt"] == 100 and result["usedAt"] == 600
    assert result["refused"] == [False] * 5
    assert result["vee"] is True and result["veeKept"] is True
    assert result["tampered"] == [None, None, None]
    assert result["count"] == 10 and result["oldestGone"] is True


def test_an_index_is_used_as_it_was_written_or_not_at_all():
    result = node(LOCAL + """
run(async()=>{
  const log='x/log/L.log',sound='x/audio/A1.dat',vee='x.vee',screen='x/visual/D1.dat',sha=c=>c.repeat(64),out={};
  const files={[log]:{sha256:sha('a')},[sound]:{sha256:sha('b'),aac:{frames:938}},[vee]:{vee:{size:90,periods:Array.from({length:1200},(_,i)=>({at:i*10,end:i*10+9}))}}};
  const screens={[screen]:{size:10,modified:1,sha256:sha('c'),frame:{recv:1}}};
  for(const [name,edit] of Object.entries({untouched(){},used(r){r.usedAt++;},identity(r){r.identity='ID2';},read(r){r.computedAt++;},number(r){r.files[sound].aac.frames++;},digest(r){r.files[log].sha256='b'+sha('a').slice(1);},
    vee(r){r.files[vee].vee.size++;},period(r){r.files[vee].vee.periods[1199].end++;},fewer(r){r.files[vee].vee.periods.pop();},lost(r){delete r.files[log];},screen(r){r.screens[screen].frame.recv++;},noScreens(r){delete r.screens;},unsealed(r){delete r.seal;}})){
    await L.saveIndex('K',{identity:'ID1',files,screens},100);
    const record=structuredClone(stores.indexes.get('K'));edit(record);stores.indexes.set('K',record);
    const kept=await L.getIndex('K',200);
    // The next one takes over the pictures and the time of the first reading, but not from one that has changed.
    await L.saveIndex('K',{identity:'ID1',files},300);const next=await L.getIndex('K',400);
    out[name]=[!!kept,!!next.screens,next.computedAt];stores.indexes.clear();
  }
  console.log(JSON.stringify(out));
});""")
    assert result.pop("untouched") == result.pop("used") == [True, True, 100]
    assert result == {name: [False, False, 300] for name in ("identity", "read", "number", "digest", "vee", "period", "fewer", "lost", "screen", "noScreens", "unsealed")}


def test_indexes_are_not_all_cloned_to_get_a_count_and_eviction_still_uses_last_access():
    result = node(LOCAL + """
run(async()=>{
  const api=globalThis.VDR_LOCAL_TEST_BACKEND, all=api.all;
  let clones=0;
  api.count=async(s,prefix='')=>[...stores[s].keys()].filter(k=>k.startsWith(prefix)).length;
  api.all=async s=>{clones++;return all(s);};
  const files={p:{sha256:'c'.repeat(64)}};
  for(let i=0;i<L.MAX_INDEXES;i++)await L.saveIndex('K'+i,{files},i+1);
  const before=await L.counts(),underLimit=clones;
  await L.getIndex('K0',100);
  await L.saveIndex('next',{files},101);
  const left=[...stores.indexes.keys()];
  const removed=await L.clearAll(),cleared=await L.counts();
  console.log(JSON.stringify({before,underLimit,clones,left,removed,cleared}));
});""")
    assert result["before"] == result["removed"] == {"folders": 0, "indexes": 10}
    assert result["underLimit"] == 0 and result["clones"] == 1
    assert "K0" in result["left"] and "K1" not in result["left"] and "next" in result["left"]
    assert result["cleared"] == {"folders": 0, "indexes": 0}


def test_local_memory_never_touches_the_network_and_is_built_before_the_app():
    source = (ROOT / "scripts/vdr_review/src/local.js").read_text(encoding="utf-8")
    for forbidden in ("fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "localStorage"):
        assert forbidden not in source, forbidden
    import sys
    sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
    import build
    assert build.MAIN_MODULES.index("vdr.js") < build.MAIN_MODULES.index("local.js") < build.MAIN_MODULES.index("app.js")


def test_furuno_checklist_content_changes_the_index_key_even_for_unchanged_metadata():
    result = node(LOCAL + """
run(async()=>{
  const make=data=>L.folderKey([entry('synthetic/block.1.3',new Uint8Array(10)),
    entry('synthetic/VdrCheckList.dat',Uint8Array.from(data))],'SYNTHETIC',hash,V.recognizedPath);
  const a=await make([1,2]), b=await make([1,3]), c=await make([1,2]);
  console.log(JSON.stringify([a!==b, a===c, reads]));
});""")
    assert result == [True, True, 3]


def test_the_last_case_file_is_kept_beside_the_index_and_forgotten_with_its_recording():
    result = node(LOCAL + """
run(async()=>{
  const files={p:{sha256:'c'.repeat(64)}},file={name:'case.json'};
  await L.rememberCase('R1',{identity:'I1',handle:file,mark:'m1'},1);await L.rememberCase('R2',{identity:'I2',handle:file,mark:'m2'},2);
  for(const bad of [{identity:'',handle:file,mark:'m'},{identity:'I',handle:null,mark:'m'},{identity:'I',handle:file,mark:''}])await L.rememberCase('R3',bad,3);
  // Indexes and case files do not push each other out.
  for(let i=0;i<L.MAX_INDEXES+2;i++)await L.saveIndex('K'+i,{identity:'X',files},100+i);
  const kept=[(await L.caseFile('R1')).mark,(await L.caseFile('R2')).handle.name,await L.caseFile('R3'),await L.caseFile('K5')];
  const indexes=[...stores.indexes.values()].filter(r=>!r.handle).length;
  await L.forgetRecording('I1');const one=[await L.caseFile('R1'),!!await L.caseFile('R2')];
  for(let i=0;i<L.MAX_INDEXES+2;i++)await L.rememberCase('C'+i,{identity:'I',handle:file,mark:'m'},200+i);
  const cases=[...stores.indexes.values()].filter(r=>r.handle).length;await L.clearAll();
  console.log(JSON.stringify({kept,indexes,one,cases,gone:await L.caseFile('C9'),max:L.MAX_INDEXES}));
});""")
    assert result["kept"] == ["m1", "case.json", None, None] and result["indexes"] == result["max"]
    assert result["one"] == [None, True] and result["cases"] == result["max"] and result["gone"] is None


def test_a_case_file_kept_reads_no_index_and_does_not_count_as_one():
    result = node(LOCAL + """
run(async()=>{
  const api=globalThis.VDR_LOCAL_TEST_BACKEND,some=(s,prefix='')=>[...stores[s].values()].filter(r=>(r.key??r.id).startsWith(prefix));let read=[];
  api.all=async(s,prefix)=>{const r=some(s,prefix);read.push(...r.map(x=>x.key));return r;};api.count=async(s,prefix)=>some(s,prefix).length;
  const files={p:{sha256:'c'.repeat(64)}},handle={name:'case.json'};
  for(let i=0;i<6;i++)await L.saveIndex('K'+i,{files},i+1);
  for(let i=0;i<L.MAX_INDEXES+2;i++)await L.rememberCase('C'+i,{identity:'I'+i,handle,mark:'m'},i+1);
  const indexes=read.filter(k=>!k.startsWith('case:')).length;read=[];
  await L.saveIndex('K6',{files},50);const saved=read.length,kept=[...stores.indexes.keys()];
  // The browser's own store is asked for the records that begin so, and for nothing else.
  delete globalThis.VDR_LOCAL_TEST_BACKEND;const asked=[],request=result=>({result}),tx={objectStore:()=>({getAll:range=>(asked.push(range??null),request([])),count:range=>(asked.push(range??null),request(0)),get:()=>request(),put:()=>request()})};
  globalThis.IDBKeyRange={bound:(from,to)=>[from,to]};
  globalThis.indexedDB={open(){const r={result:{transaction:()=>{setTimeout(()=>tx.oncomplete());return tx;}}};setTimeout(()=>r.onsuccess());return r;}};
  await L.rememberCase('C',{identity:'I',handle,mark:'m'},1);await L.saveIndex('K',{files},1);
  console.log(JSON.stringify({indexes,saved,cases:kept.filter(k=>k.startsWith('case:')).length,left:kept.filter(k=>!k.startsWith('case:')).length,newest:kept.includes('case:C11')&&!kept.includes('case:C1'),asked}));
});""")
    assert result == {"indexes": 0, "saved": 0, "cases": 10, "left": 7, "newest": True, "asked": [["case:", "case:\uffff"], None, ["case:", "case:\uffff"]]}


def test_clear_waits_for_pending_storage_writes_and_verifies_deletion():
    result = node(LOCAL + """
run(async()=>{
  const api=globalThis.VDR_LOCAL_TEST_BACKEND, put=api.put;
  api.put=async (...args)=>{await new Promise(r=>setTimeout(r,10));await put(...args);};
  const data={identity:'one',files:{a:{sha256:'f'.repeat(64)}}};
  await Promise.all([L.saveIndex('key',data,1),L.clearAll()]);
  const cleared=await L.counts();
  await L.saveIndex('key',data,1);
  await Promise.all([L.getIndex('key',2),L.forgetRecording('one')]);
  const forgotten=await L.counts();
  await L.saveIndex('key',data,1);
  api.delete=async()=>{};api.clear=async()=>{};
  const failure=task=>task.then(()=>false,()=>true);
  const denied=await failure(L.forgetRecording('one')), partial=await failure(L.clearAll());
  console.log(JSON.stringify([cleared,forgotten,denied,partial]));
});""")
    assert result == [{"folders": 0, "indexes": 0}, {"folders": 0, "indexes": 0}, True, True]


def test_screen_details_are_kept_beside_the_index_and_survive_a_save_without_them():
    result = node(LOCAL + """
run(async()=>{
  const files={'x/audio/202610230900/A1_r.dat':{sha256:'b'.repeat(64)}};
  const screens={'x/visual/202610230900/D1_000000_X.dat':{size:10,modified:1,sha256:'c'.repeat(64),frame:{recv:1}}};
  await L.saveIndex('K',{identity:'I',files,screens},100);
  // The save made right after hashing, before screens are read, must not drop what an earlier load kept.
  await L.saveIndex('K',{identity:'I',files},200);
  const kept=await L.getIndex('K',300);
  await L.saveIndex('K',{identity:'I',files,screens:{}},400);
  const replaced=await L.getIndex('K',500);
  console.log(JSON.stringify({kept:Object.keys(kept.screens||{}),files:Object.keys(kept.files).length,replaced:replaced.screens}));
});""")
    assert result["kept"] == ["x/visual/202610230900/D1_000000_X.dat"] and result["files"] == 1
    assert result["replaced"] == {}


def test_a_dropped_folder_without_file_system_handles_is_walked_like_a_picked_one():
    """Browsers without getAsFileSystemHandle give directory entries (#59): batches, nested and empty folders."""
    result = node(LOCAL + """
// A directory entry as the File and Directory Entries API gives it: readEntries returns batches of at most two,
// then an empty batch; file() calls back with the file.
const read=[];
function entry(name,files){
  if(!(files&&typeof files==='object'&&!(files instanceof Uint8Array)))
    return {isFile:true,isDirectory:false,name,file:(ok)=>{read.push(name);ok({size:files.length,lastModified:1700000000000,arrayBuffer:async()=>files.slice().buffer});}};
  return {isFile:false,isDirectory:true,name,createReader(){
    const all=Object.entries(files).map(([n,v])=>entry(n,v));let at=0;
    return {readEntries(ok){setTimeout(()=>{ok(all.slice(at,at+2));at+=2;},0);}};}};
}
run(async()=>{
  const tree={audio:{'202610230900':{'A1_r.dat':aac(),'A2_r.dat':aac({channel:'A2'}),'notes.txt':new Uint8Array(3)}},
    empty:{},log:{'202610230900':{'L_120000.log':new Uint8Array(5)}},'readme.txt':new Uint8Array(2)};
  const dropped=await L.walkFolder(L.entryHandle(entry('Internal_Storage',tree)),V.recognizedPath);
  const picked=await L.walkFolder(handle('Internal_Storage',tree),V.recognizedPath);
  const shape=list=>list.map(e=>[e.path,e.size??null,!!e.file]).sort();
  const file=L.entryHandle(entry('one.vee',new Uint8Array(4)));
  console.log(JSON.stringify({same:JSON.stringify(shape(dropped))===JSON.stringify(shape(picked)),paths:shape(dropped).map(x=>x[0]),
    read:read.sort(),file:[file.kind,file.name,(await file.getFile()).size],
    channels:Object.keys((await V.indexEntries(dropped,null,{hash})).audio)}));
});""")
    assert result["same"], "a dropped folder lists exactly what a picked one does"
    assert result["paths"] == ["Internal_Storage/audio/202610230900/A1_r.dat", "Internal_Storage/audio/202610230900/A2_r.dat",
                               "Internal_Storage/audio/202610230900/notes.txt", "Internal_Storage/log/202610230900/L_120000.log",
                               "Internal_Storage/readme.txt"]
    # Only the files the indexer reads are opened; the empty folder and other files cost nothing.
    assert result["read"] == ["A1_r.dat", "A2_r.dat", "L_120000.log", "one.vee"]
    assert result["file"] == ["file", "one.vee", 4] and result["channels"] == ["A1", "A2"]
