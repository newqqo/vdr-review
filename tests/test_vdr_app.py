"""Source identity and delivery regressions; synthetic data only."""
import json
import re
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

SRC = ROOT / "scripts/vdr_review/src"
VESSELS = (SRC / "view_vessels.js").as_posix()


def source_of(name):
    # The main screen is split into app.js and its view modules (view_*.js, export_wav.js).
    return (SRC / name).read_text(encoding="utf-8")


def test_raw_sentence_search_preserves_unicode_literals_order_context_and_latest_input():
    source = source_of("view_raw.js")
    snippet = source[source.index("  const rawAll = S.raw"):source.index("  return { tick: rawTick")]
    code = r"""
const assert=require('node:assert/strict');
const V=require('./scripts/vdr_review/src/vdr.js');
const values=['ßss','ß','ϐ','ı','i','ĳ','ſ','ß!','K','Hz','合成','\\','a*b','A{2}','x.y','+','^','[x]','(12)','?','|','\x00'];
const data=Array.from({length:201},(_,i)=>({t:Math.floor(i/4),port:1,s:(i%2?'GpRMC':'AaI')+i}));
for(let j=0;j<values.length;j++)data.push({t:j,port:j%2?null:'p3',s:values[j]});
data.push({t:10,port:3,s:'.()*\\+?^$[]{}|-'},{t:1,port:3,s:'A'.repeat(320)});
const S={raw:V.sourceIndex(data)},nodes={},$=k=>nodes[k]??={};
$('rawDetails').open=true;
const tr=(k,p)=>k+JSON.stringify(p),esc=String,infoNote=String,sourceLabel=String,
  html=(k,f)=>$(k).innerHTML=f(),VDRViewUtil={patch:(b,h)=>{b.innerHTML=h}},tNow=()=>22,queryMs=x=>x,reviewStart=()=>0,reviewEnd=()=>50,
  fmtClock=String,fmtDT=String,clearTimeout=()=>{},setTimeout=(f,d)=>{assert.equal(d,200);return f};
let clock=0,delay=false,release;
const performance={now:()=>clock+=delay?10:0};
const VDRProject={yieldTask:()=>new Promise(ok=>{release=ok})};
""" + snippet + r"""
const apply=q=>{$('rawFilter').value=q;$('rawFilter').oninput();return rawTimer()};
function check(q) {
  const reference=rawAll.map(g=>[g.port,g.s.map((v,i)=>[v,g.t[i]])
      .filter(([v])=>v.toUpperCase().includes(q.trim().toUpperCase()))]).filter(([,rows])=>rows.length);
  const actual=rawView.map(g=>[g.port,Array.from({length:rawCount(g)},(_,i)=>{
    const j=rawIndex(g,i);return [g.s[j],g.t[j]];
  })]);
  assert.deepEqual(actual,reference);
  for(const g of rawView)for(let ms=-1;ms<55;ms++) {
    const row=reference.find(([p])=>g.port===p)[1].findLastIndex(([,t])=>t<=ms);
    assert.equal(atOrBefore(g,ms),row);
  }
}
(async()=>{
  for(const q of [' ','g','gp','RMC','gr','gp','gpr','GPrMC','Ｇ','A','aa','aaI','1','12','2',' 2 ',
    ...values,'SS','I','S','k','a'.repeat(200),'','.*','{2}','[','|','\\','?','gprmc']) {
    await apply(q);check(q);
  }
  rawOpen.add(rawKey(1));
  const context=rawBody(22);
  assert.equal((context.match(/<li/g)||[]).length,16);
  assert.match(context,/<li class="cur">[^]*?GpRMC91/);
  delay=true;const first=apply('ai');
  assert.equal(typeof release,'function');
  delay=false;await apply('ss');check('ss');
  release();await first;check('ss');
  // Missing RegExp.escape must simply use full uppercase matching.
  RegExp.escape=undefined;
  await apply('[');check('[');
})().catch(e=>{console.error(e);process.exitCode=1});
"""
    subprocess.run([NODE, "-e", code], check=True, cwd=ROOT)


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_raw_sentences_of_all_sources_are_written_in_order_of_time():
    code = "const assert=require('node:assert/strict');" + source_of("view_raw.js") + r"""
const {cell}=require('./scripts/vdr_review/src/view_values.js');
const T0=Date.UTC(2030,0,1,8),group=(source,rows)=>({source,count:rows.length,at:k=>T0+rows[k][0],text:k=>rows[k][1]});
const a=group('Port 1',[[-5,'$A,early'],[0,'$A,1*00'],[1500,'$A,2'],[1500,'$A,3'],[3000,'$A,late']]);
const b=group('LAN "x" 1',[[0,'!B,1'],[1499,'=SUM(1)'],[2999,'!B,2']]),empty=group('Port 9',[]);
const how={from:T0,to:T0+3000,heads:['Time','UTC','Source','Sentence'],local:ms=>'L'+(ms-T0),cell};
(async()=>{
  const {parts,rows}=await VDRRawView.csv([a,b,empty],how);
  const bytes=new Uint8Array(await new Blob(parts).arrayBuffer());
  assert.deepEqual([...bytes.slice(0,3)],[0xef,0xbb,0xbf]);
  assert.deepEqual(new TextDecoder().decode(bytes).split('\r\n'),[
    '"Time","UTC","Source","Sentence"',
    '"L0",2030-01-01T08:00:00.000Z,"Port 1","$A,1*00"',
    '"L0",2030-01-01T08:00:00.000Z,"LAN ""x"" 1","!B,1"',
    '"L1499",2030-01-01T08:00:01.499Z,"LAN ""x"" 1","\'=SUM(1)"',
    '"L1500",2030-01-01T08:00:01.500Z,"Port 1","$A,2"',
    '"L1500",2030-01-01T08:00:01.500Z,"Port 1","$A,3"',
    '"L2999",2030-01-01T08:00:02.999Z,"LAN ""x"" 1","!B,2"','']);
  assert.equal(rows,6);
  for(const none of [[],[empty],[group('Port 1',[[-1,'$A']])]])assert.equal((await VDRRawView.csv(none,how)).rows,0);
  // A long window: every sentence once, in order, and the page gets its turns.
  let rests=0;
  const long=[0,1,2].map(i=>group('P'+i,Array.from({length:70000},(_,k)=>[k*3+i,'$'+(k*3+i)])));
  const all=await VDRRawView.csv(long,{...how,to:T0+300000,rest:async()=>{rests++}});
  const text=(await new Blob(all.parts).text()).trimEnd().split('\r\n').slice(1);
  assert.equal(all.rows,210000);assert.equal(text.length,210000);assert.ok(rests>1);
  assert.ok(text.every((line,i)=>line.endsWith('"$'+i+'"')));
})().catch(e=>{console.error(e);process.exitCode=1});
"""
    subprocess.run([NODE, "-e", code], check=True, cwd=ROOT)


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_prehashed_recording_identity_uses_original_full_path_order_for_collisions():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    snippet = source[source.index("async function recordingIdentity("):source.index("\n$('loadbtn').onclick")]
    code = "const VDR=require(" + json.dumps((ROOT / "scripts/vdr_review/src/vdr.js").as_posix()) + ");" + r"""
const sha256=async bytes=>JSON.parse(Buffer.from(bytes).toString());
const paths=['z/x/y/z','a/x/y/z','b\\x\\y\\z','q/internal_STORAGE/x/y/z',
  'z/short','a/short','short','x/y/z','f/a//b','f/a//b','/z/z','a/b/'];
const files=paths.map((path,i)=>({path,size:i,start:i,sha256:String(i).padStart(64,'0')}));
const expected=files.slice().sort((a,b)=>a.path.localeCompare(b.path)).map(f=>{
  const p=f.path.replace(/\\/g,'/').split('/'),i=p.length-3;
  return [p.slice(i>0&&p[i-1].toLowerCase()==='internal_storage'?i-1:i).join('/'),f.size,f.start,'log',f.sha256];
}).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
""" + snippet + """
const calls=[];
recordingIdentity({audio:{},logs:files},(i,n)=>calls.push([i,n])).then(data=>{
  console.log(JSON.stringify([JSON.stringify(data)===JSON.stringify({version:2,inventory:expected}),calls]));
});
"""
    run = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    assert json.loads(run.stdout) == [True, [[i, 12] for i in range(1, 13)]]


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


def test_the_same_files_in_a_renamed_folder_are_the_same_recording():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    part = source[source.index("async function recordingContents("):source.index("\n$('loadbtn').onclick")]
    code = r"""
const crypto=require('node:crypto'),sha256=async data=>crypto.createHash('sha256').update(Buffer.from(data)).digest('hex');
const stored=new Map(),localStorage={get length(){return stored.size;},key:i=>[...stored.keys()][i]??null,getItem:k=>stored.get(k)??null,setItem:(k,v)=>{stored.set(k,v);}};
const file=(folder,name,text,start)=>({path:folder+'/2030010100/'+name,start,sha256:crypto.createHash('sha256').update(text).digest('hex')});
const recording=(folder,start=1000,text='one')=>({audio:{M1:[file(folder,'M1.ogg',text,start),file(folder,'M1b.ogg','two',61000)]},logs:[file(folder,'log.dat','log',0)]});
""" + part + r"""
(async()=>{
 const base=await recordingContents(recording('VDR')),same=[];
 for(const r of [recording('VDR copy'),recording('out/VDR')])same.push(await recordingContents(r)===base);
 for(const r of [recording('VDR',2000),recording('VDR',1000,'ONE')])same.push(await recordingContents(r)===base);
 const [a,b]=['a','b'].map(c=>c.repeat(64)),ids=[earlierIdentity(base,a),earlierIdentity(base,b)];   // nothing kept under the first name
 stored.set('vdrreview4:'+b+':2030-01-01','work');ids.push(earlierIdentity(base,a),earlierIdentity('0'.repeat(64),a));
 // Work under both names: each folder shows its own. Where the other name only knows a position, it holds nothing to show.
 const other='1'.repeat(64),both=[];
 stored.set('vdrreview4:'+a+':2030-01-01','own work');both.push(earlierIdentity(base,a),earlierIdentity(base,b));
 stored.set('vdrreview4:'+other+'_same',a);stored.delete('vdrreview4:'+a+':2030-01-01');stored.set('vdrreview4:'+a+':2030-01-01_at','8');both.push(earlierIdentity(other,b));
 console.log(JSON.stringify({same,ids:ids.map(id=>id[0]),both:both.map(id=>id[0])}));
})();
"""
    data = json.loads(subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8").stdout)
    assert data["same"] == [True, True, False, False]
    assert data["ids"] == ["a", "b", "b", "a"]
    assert data["both"] == ["a", "b", "b"]


def test_large_local_index_build_can_yield_without_reordering_or_losing_metadata():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    js = source[source.index("async function indexFiles("):source.index("const MAX_INDEXED_SCREENS")]
    result = subprocess.run([NODE, "-"], input=js + """
const assert=require('node:assert/strict');
let count=0;
const VDRProject={createYieldPoint:()=>()=>Promise.resolve().then(()=>count++)};
const a={path:'x',codec:'aac',sha256:'a',rate:8000,start:0,duration:2,frames:16,recordedTimestamp:'stamp'};
const b={path:'y',sha256:'b',furunoBlock:{id:4}};
const original={audio:{A1:[a,b]},logs:[b,{path:'l',sha256:'c'}]};
for(const k of ['furuno','hldb','dm100','vee','itu'])
 original[k+'Files']=[{path:k,sha256:k==='vee'?null:'d',info:{field:k}}];
original.ituFiles.push({path:'skip'});
(async()=>{
 const result=await indexFiles(original);
 assert.deepEqual(Object.keys(result),['x','y','l','furuno','hldb','dm100','vee','itu']);
 assert.equal(JSON.stringify(result.x),JSON.stringify({sha256:'a',aac:{channel:'A1',start:0,rate:8000,duration:2,frames:16,recordedTimestamp:'stamp'}}));
 assert.deepEqual(result.y,{sha256:'b',furuno:{id:4}});
 assert.deepEqual(result.l,{sha256:'c'});
 for(const k of ['furuno','hldb','dm100','itu'])assert.deepEqual(result[k],{sha256:'d',[k]:{field:k}});
 assert.deepEqual(result.vee,{vee:{field:'vee'}});
 console.log(count);
})().catch(e=>{console.error(e);process.exitCode=1});
""", text=True, encoding="utf-8", capture_output=True, check=True)
    assert int(result.stdout) == 10


def test_folder_change_during_yield_cannot_publish_the_old_index_key_or_error():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    js = source[source.index("async function selectEntries("):source.index("// Read the same files again")]
    code = js + """
const assert=require('node:assert/strict');
const S={selection:0},box={setAttribute(){},removeAttribute(){},style:{}},$=()=>box,typedEarly=new Set(),reading=()=>false;
const text=()=>{},html=()=>{},BUILD_INFO={version:'test'},sha256=()=>{},warmAudio=()=>{},blockJobs=()=>({close(){}});
const waiting=Promise.withResolvers(),read=Promise.withResolvers(),begun=Promise.withResolvers();
const seen=[],VDRLocal={folderKey:async files=>files[0]==='slow'?waiting.promise:files[0],
  available:()=>true,getIndex:async key=>{seen.push(key);return null}};
// No folder here holds several recordings (#57), so the list of recordings is empty;
// a folder without audio says why (#58), which is checked elsewhere.
const showNoAudio=async()=>{};
const VDR={findSources:async()=>[],indexEntries:async files=>files[0]==='read'
  ? {audio:{A1:[{start:1,duration:1,file:{arrayBuffer(){begun.resolve();return read.promise}}}]}}
  : {audio:{}}};
(async()=>{
  const first=selectEntries(['slow']);
  await selectEntries(['second']);
  waiting.resolve('slow');await first;
  assert.deepEqual(seen,['second']);
  assert.equal(S.indexKey,'second');
  const third=selectEntries(['read']);
  await begun.promise;
  await selectEntries(['last']);
  read.reject(new Error('superseded'));await third;
  assert.equal(S.indexKey,'last');
  assert.equal(S.cover,null);
  assert.deepEqual(S.entries,['last']);
  console.log('ok');
})().catch(e=>{console.error(e);process.exitCode=1});
"""
    result = subprocess.run([NODE, "-"], input=code, text=True, encoding="utf-8", capture_output=True, check=True)
    assert result.stdout.strip() == "ok"


def test_audio_worker_handles_overlapping_jobs_and_retires_failed_instances():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    js = source[source.index("const WORKER_URL ="):source.index("async function sha256(")]
    setup = """
const WORKER_SRC='', VDRWorkers=require('./scripts/vdr_review/src/workers.js');
Object.defineProperty(navigator,'hardwareConcurrency',{value:3});
let pagehide;
const window={addEventListener:(type,fn)=>pagehide=fn};
const uiError=key=>Error(key);
"""
    run = subprocess.run([NODE, "-"], cwd=ROOT, input=setup + js + """
async function exercise(){
 const job={parts:[{payload:new ArrayBuffer(4)}]},progress=[];
 const decode=ch=>decodeChannel(ch,job,n=>progress.push(n));
 const audio={A1:[{codec:'g726'}]};
 warmAudio(audio);warmAudio(audio);
 if(workers.length!==1||workers[0].job)throw Error('preparation opened a record');
 const a=decode('A1'),b=decode('C1');
 const answer=(i,ch)=>workers[i].onmessage({data:{type:'done',ch,id:workers[i].job.id}});
 const first=workers[0].job.id,second=workers[1].job.id;
 if(first===second||!Number.isSafeInteger(first))throw Error('missing IDs');
 workers[0].onmessage({data:{type:'prog',id:first,done:1,n:4}});
 answer(1,'C1');answer(0,'A1');
 const c=decode('A2');
 const failed=decode('A3');
 workers[0].onmessage({data:{type:'prog',id:first,done:2,n:4}});
 workers[0].onmessage({data:{type:'done',id:first,ch:'A1'}});
 workers[1].onmessage({data:{id:second,error:{message:'late failure'}}});
 workers[0].onerror({message:'failed'});
 workers[1].onmessageerror({});
 if(await failed.catch(e=>e.message)!=='decodeFailed')throw Error('lost clone failure');
 const failure=await c.catch(e=>e.message),d=decode('C2');
 answer(2,'C2');
 console.log(JSON.stringify({failure,progress,count:workers.length,closed:workers.map(w=>!!w.closed),
  replies:[(await a).ch,(await b).ch,(await d).ch]}));
 pagehide({persisted:true});if(workers[2].closed)throw Error('premature close');
 pagehide({persisted:false});if(!workers[2].closed)throw Error('leaked worker');
}
const workers=[],VDRI18n={getLocale:()=>'en'};
global.Worker=class Worker{
 constructor(){workers.push(this)}
 postMessage(data){this.job=data}
 terminate(){this.closed=true}
}
exercise().catch(e=>{console.error(e);process.exit(1)});
""", text=True, encoding="utf-8", capture_output=True, check=True)
    assert json.loads(run.stdout) == {"failure": "failed", "progress": [0.25], "count": 3,
                                      "closed": [True, True, False], "replies": ["A1", "C1", "C2"]}


def test_audio_preparation_includes_playback_slot_without_exceeding_channel_or_cpu_limits():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    body = source[source.index("const WORKER_URL ="):source.index("async function sha256(")]
    setup = """
const assert=require('node:assert/strict');
const Pool=require('./scripts/vdr_review/src/workers.js');
const create=Function('window','WORKER_SRC','VDRWorkers','VDRI18n','uiError',BODY);
async function exercise(cores,limit){
  Object.defineProperty(navigator,'hardwareConcurrency',{value:cores,configurable:true});
  const workers=[];
  global.Worker=class {
    constructor(){workers.push(this)}
    postMessage(job){this.job=job}
    terminate(){this.closed=true}
  };
  let close;
  const app=create({addEventListener:(name,fn)=>{if(name==='pagehide')close=fn}},
    '',Pool,{getLocale:()=>'en'},key=>Error(key));
  const files=codec=>[{codec,get file(){throw Error('source read during preparation')}}];
  const audio={A:files('aac'),B:files('vorbis'),C:files('pcm')};
  app.warmAudio(audio);
  assert.equal(workers.length,0);
  for(const [i,codec] of ['g726','speex','mp3','mp2','g7221','ogg'].entries()){
    audio['X'+i]=files(codec);
    app.warmAudio(audio);
    app.warmAudio(audio);
    assert.equal(workers.length,Math.min(i+1,limit));
    assert(workers.every(w=>!w.job));
  }
  const channels=Array.from({length:limit},(_,i)=>'X'+i);
  const requests=channels.map(ch=>app.decodeChannel(ch,{parts:[]}));
  assert.equal(workers.length,limit);
  for(const w of workers.slice().reverse()){
    const {id,ch}=w.job;
    w.onmessage({data:{id,ch,type:'done'}});
  }
  assert.deepEqual((await Promise.all(requests)).map(r=>r.ch),channels);
  close({persisted:false});
  assert(workers.every(w=>w.closed));
  URL.revokeObjectURL(app.url);
}
(async()=>{
  for(const [n,limit] of [[1,1],[2,1],[3,2],[4,3],[5,4],[12,4]])await exercise(n,limit);
  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
"""
    code = setup.replace("BODY", json.dumps(body + "return {warmAudio,decodeChannel,url:WORKER_URL}"))
    result = subprocess.run([NODE, "-"], cwd=ROOT, input=code, text=True, encoding="utf-8", capture_output=True)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "ok"


def test_colleague_package_only_contains_local_html_and_instructions(tmp_path):
    html = tmp_path / "tool.html"
    package = tmp_path / "colleague.zip"
    assert main(["--out", str(html), "--package", str(package)]) == 0
    with zipfile.ZipFile(package) as zf:
        assert zf.testzip() is None
        assert set(zf.namelist()) == {"vdr-review.html", "README.txt"}
        assert zf.read("vdr-review.html") == html.read_bytes()
        guide = zf.read("README.txt").decode("utf-8-sig")
        assert "不需 Python" in guide and "「手冊」" in guide
        # Updating means saving over this same file; a copy under another name stays the old version.
        assert "取代「vdr-review.html」" in guide and guide.count("save the new version over this HTML file") == 1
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
@pytest.mark.parametrize("partial", [False, True])
def test_activity_candidates_include_mic_channels_and_only_refresh_changed_channel(partial):
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("  function refreshActivity(ch, changed) {")
    end = source.index("  refreshActivity();", start)
    code = """
const CHS={},VHF={},calls=[];
for(const name of ['A1','A2','A3','C1'])
 CHS[name]={env:{name},envKnown:{name,known:true}};
const DSP={segments:(env,threshold,gap,minDur,known,previous,changed)=>{
 calls.push({name:env.name,threshold,gap,minDur,known:known===CHS[env.name].envKnown,previous,changed});
 return [[calls.length,calls.length+1]];
}};
""" + source[start:end] + """
refreshActivity();
const initial=Object.keys(VHF),before=Object.fromEntries(Object.entries(VHF));
refreshActivity('A2'""" + (",[80,150]" if partial else "") + """);refreshActivity('missing');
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
    assert result["calls"][-1]["previous"] == [[2, 3]]
    assert result["calls"][-1].get("changed") == ([80, 150] if partial else None)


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
const parseDT=()=>null,fmtDT=String,setWindowFromEvent=()=>{},redrawTexts=()=>{};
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


def test_csv_track_daily_overlays_keep_original_day_keys_order_and_all_positions():
    app, view = source_of("app.js"), source_of("view_map.js")
    group = view[view.index("    const byDay = {}"):view.index("    const winDay = fmtDT(")]
    sort = view[view.index("Object.entries(byDay)"):].split(") {", 1)[0]
    code = "const pad=n=>String(n).padStart(2,'0');let TZ;const tz=()=>TZ;\n" + app[app.index("function fmtDT(ms)"):app.index("function parseDT(")]
    code += """
const assert=require('node:assert/strict'),ownM='track';
const dates=[Date.UTC(100,0,1),Date.UTC(999,11,31),0,Date.UTC(2000,1,29),Date.UTC(9999,11,31)];
for(TZ of [-43200,-12600,0,19800,50400]){
 const track=[];
 for(const date of dates)for(const offset of [0,86400000,1,86399999,-1,3600000,7200000,1])
   track.push([date-TZ*1000+offset,track.length]);
 const expected={},S={csv:{tracks:{track}}};
 for(const r of track)(expected[fmtDT(r[0]).slice(0,10)]??=[]).push(r);
 """ + group + """
 assert.deepEqual(""" + sort + """,Object.entries(expected).sort());
}
console.log('ok');
"""
    result = subprocess.run([NODE, "-"], input=code, capture_output=True, check=True, encoding="utf-8")
    assert result.stdout.strip() == "ok"


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_ais_source_choice_keeps_vdr_and_gatehouse_tracks_apart():
    code = "const {aisTrack}=require(" + json.dumps(VESSELS) + ");" + """
const v=[[0,1,1]],g=[[5,2,2]],sources={vdr:{'1':v,'2':v},gatehouse:{'1':g,'3':g}};
const pick=(m,mode)=>{const t=aisTrack(sources,m,mode);return t===v?'vdr':t===g?'gatehouse':t;};
console.log(JSON.stringify(Object.fromEntries(['1','2','3','4'].map(m=>[m,['vdr-first','vdr','gatehouse'].map(mode=>pick(m,mode))]))));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    # VDR shares the recording's clock, so it wins by default; the two are never merged.
    assert json.loads(proc.stdout) == {
        "1": ["vdr", "vdr", "gatehouse"], "2": ["vdr", "vdr", None],
        "3": ["gatehouse", None, "gatehouse"], "4": [None, None, None]}
    vessels, app = source_of("view_vessels.js"), source_of("app.js")
    assert ".concat(inWin)" not in vessels and "aisTrack(aisSources" in vessels
    assert "ais_source: $('aisSource').value" in app[app.index("async function startMain("):]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_other_vessel_track_keeps_the_report_on_each_side_of_the_window_for_interpolation():
    # Clipping to the window left the first and last seconds without a hull distance, and a ship at anchor away for minutes.
    source = source_of("app.js")
    code = "const {placeAt,windowTrack}=require(" + json.dumps(VESSELS) + ");\n" + """
const W0=100000,W1=W0+600000,track=[];for(let t=W0-65000;t<=W1+65000;t+=10000)track.push([t,22+t/1e9,120,0,0,0]);
const kept=windowTrack(track,W0,W1),edge=t=>!!placeAt(kept,t);
const sparse=[[W0-120000,22,120],[W0+5000,22,120],[W1+200000,22,120]];
// Every three minutes from 100 s before the window: at anchor, swinging there (44 m), and one that moved 100 m each time.
const slow=step=>windowTrack([0,1,2,3,4,5].map(i=>[W0-100000+i*180000,22+i*step,120]),W0,W1),known=t=>[W0,W0+79999,W1].map(ms=>!!placeAt(t,ms));
console.log(JSON.stringify({first:kept[0][0]-W0,last:kept.at(-1)[0]-W1,start:edge(W0),end:edge(W1),
 sparse:windowTrack(sparse,W0,W1).map(r=>r[0]-W0),anchored:known(slow(0)),swinging:known(slow(.0004)),drifting:known(slow(.0009)),old:windowTrack([[W0-601000,22,120],[W0+5000,22,120]],W0,W1).length,before:windowTrack([[W0-1000,0,0]],W0,W1),
 apart:windowTrack([[W0-30000,0,0],[W1+30000,0,0]],W0,W1),
 short:windowTrack([[W0-10000,0,0],[W0+30000,0,0]],W0,W0+20000)?.length}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    result = json.loads(proc.stdout)
    assert result["first"] == -5000 and result["last"] == 5000   # one report on each side, no more
    assert result["start"] and result["end"]
    # The last report before the window is kept as long as the map shows it, ten minutes; one long after tells nothing more.
    assert result["sparse"] == [-120000, 5000] and result["old"] == 1
    assert result["anchored"] == result["swinging"] == [True] * 3 and result["drifting"] == [False] * 3
    # A lone report outside the window is not data for that source; a close pair around a short window is.
    assert result["before"] is None and result["apart"] is None and result["short"] == 2
    assert "VDR.navNearestAt(nav, 'hdg'" in source and "navSampleAt(nav, 'hdg', sec * 1000, 2000)" not in source


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_map_targets_use_the_last_report_received_and_fade_then_disappear_with_age():
    # #73: the map shows each AIS target where it last reported by the playhead, never a position between reports.
    code = "const {targetAt,TARGET_FADE_MS,TARGET_HIDE_MS}=require(" + json.dumps(VESSELS) + ");\n" + """
const track=[[1000,22,120,10,90,null],[7000,22.001,120.001,10,90,95]];
const at=ms=>{const a=targetAt(track,ms);return a&&[a.row[0],a.age,a.faded];};
console.log(JSON.stringify({fade:TARGET_FADE_MS,hide:TARGET_HIDE_MS,before:at(999),first:at(1000),mid:at(6999),second:at(7000),
 fading:at(7000+TARGET_FADE_MS),faded:at(7001+TARGET_FADE_MS),last:at(7000+TARGET_HIDE_MS),gone:at(7001+TARGET_HIDE_MS),empty:targetAt([],5)}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    r = json.loads(proc.stdout)
    assert (r["fade"], r["hide"]) == (180000, 600000)
    assert r["before"] is None and r["empty"] is None
    assert r["first"] == [1000, 0, False] and r["mid"] == [1000, 5999, False] and r["second"] == [7000, 0, False]
    assert r["fading"] == [7000, 180000, False] and r["faded"] == [7000, 180001, True]
    assert r["last"] == [7000, 600000, True] and r["gone"] is None
    vessels, view_map, app = source_of("view_vessels.js"), source_of("view_map.js"), source_of("app.js")
    # A vessel chosen on the map stays in the list even when it never came within 3 km, and says so.
    assert "d === null ? 'candidateUnknown' : d < LISTED ? 'candidate' : 'candidateFar'" in vessels and "if (chosen) add(selected, chosen, null);" in vessels and "const LISTED = 3000;" in vessels
    assert "marker.on('click', () => chooseOther(m));" in view_map and "vessels.choose(m)" in app


def test_screen_summaries_use_input_order_even_if_image_times_cross():
    events, streams = source_of("view_events.js"), source_of("view_streams.js")
    prepare = events[events.index("const screenFrameInfo ="):events.index("const jrcSubject =")]
    sort = streams[streams.index("const screenUnits = sc"):streams.index("const usedMember =")]
    code = """
function summary(sc){
 const S={screens:sc};
""" + prepare + sort + """
 return [screenFrame('unknown'),screenUnits.map(([k,v])=>[k,v.count,screenFrame(k).time,v.first.source])];
}
const frames=Array.from({length:24000},(_,i)=>({time:24000-i,member:i%2?'A':'B',source:'input'+i}));
console.log(JSON.stringify([summary(null),summary({frames})]));
"""
    proc = subprocess.run(["node", "-e", code], capture_output=True, check=True, encoding="utf-8")
    assert json.loads(proc.stdout) == [[None, []], [None, [["A", 12000, 23999, "input1"], ["B", 12000, 24000, "input0"]]]]


def test_screen_captions_follow_the_source_a_screen_names_itself():
    app = source_of("app.js")
    label = app[app.index("const SOURCE_ECDIS ="):app.index("// 先取到 0.1 秒再拆時分秒")]
    code = "const tr=(k,p)=>p?k+' '+JSON.stringify(p):k;\n" + label + """
console.log(JSON.stringify([
 {vendor:'furuno',member:'radar2_4',source:'ECDIS.1'}, {vendor:'furuno',member:'radar0_0',source:'.1'},
 {vendor:'vee',member:'S3',source:'ECDIS.1'}, {vendor:'vee',member:'S4',source:'Xband.2'}, {vendor:'vee',member:'S5',source:'Sband.1'},
 {vendor:'vee',member:'S1',source:''}, {vendor:'vee',member:'S6',source:'ECDIS'}, {vendor:'dm100',member:'R1'},
 {vendor:'jrc',member:'E1',band:'E',source:'ECDIS.2'}, {vendor:'jrc',member:'R1',band:'X',source:'Sband.1'}, {vendor:'jrc',member:'R1',legacy:true},
].map(screenLabel)));
"""
    proc = subprocess.run(["node", "-e", code], capture_output=True, check=True, encoding="utf-8")
    assert json.loads(proc.stdout) == [
        'screen.ecdis {"number":1}', 'radar.unit {"number":1}',
        'screen.ecdis {"number":1}', 'screen.radar {"number":2,"band":"X"}', 'screen.radar {"number":1,"band":"S"}',
        'screen.dm100Unit {"unit":"S1"}', 'screen.dm100Unit {"unit":"S6"}', 'screen.dm100Unit {"unit":"R1"}',
        # JRC keeps naming by the band letter of the file, as before.
        'screen.ecdis {"number":"2"}', 'screen.radar {"number":"1","band":"X"}', 'screen.radarLegacy']


def test_ais_groups_preserve_open_time_bounds_and_exact_distances_across_the_dateline():
    dsp = (ROOT / "scripts/vdr_review/src/dsp.js").as_posix()
    code = "const DSP=require(" + json.dumps(dsp) + "),{closest,placeAt}=require(" + json.dumps(VESSELS) + ");\n" + """
const assert=require('node:assert/strict'),any=()=>null,miles=(own,track,from,to)=>closest(own,any,from,to)(track)?.range;
// The bounds belong to the window; a millisecond outside does not. One report counts at its own time.
const still=[[0,0,0],[30000,0,0],[60000,0,0]];
for(const time of [-1,0,30000,60000,60001])
 assert.equal(miles(still,[[time,0,0]],0,60000),time<0||time>60000?undefined:0);
// Against both ships placed every 50 ms: never farther than the nearest of those moments, and not nearer than the time between them allows.
for(const latitude of [0,60])for(const origin of [0,-179.99,179.99,90]){
 const own=Array.from({length:301},(_,k)=>[k*1001,latitude+Math.sin(k/19)*.01,DSP.wrapLon(origin+k*.0001-.015)]);
 const flat=(p,q)=>Math.hypot((p[1]-q[1])*60,DSP.wrapLon(p[2]-q[2])*60*Math.cos((p[1]+q[1])/2*Math.PI/180));
 for(let j=0;j<8;j++){
   const track=Array.from({length:31},(_,i)=>[i*10000,latitude+.002*Math.cos(i/3),DSP.wrapLon(origin+j*.004-.015)]);
   let nearest=Infinity;
   for(let ms=0;ms<=300000;ms+=50){const p=placeAt(track,ms),q=placeAt(own,ms);nearest=Math.min(nearest,flat([0,...p],[0,...q]));}
   const got=miles(own,track,0,300000);
   assert.ok(got<=nearest+1e-9&&got>nearest-.002,[latitude,origin,j,got,nearest].join());
 }
}
"""
    subprocess.run(["node", "-e", code], check=True, text=True, encoding="utf-8")


def test_target_changes_reuse_own_positions_with_gaps_only_in_the_same_time_window():
    source = source_of("view_vessels.js")
    dsp = (ROOT / "scripts/vdr_review/src/dsp.js").as_posix()
    part = source[source.index("  let H = [],"):source.index("  function renderSetSummary(")]
    code = "const DSP=require(" + json.dumps(dsp) + "),{hullSize,pointing,placeAt,plausible,nearestPass,middleHeading}=require(" + json.dumps((SRC / "view_vessels.js").as_posix()) + ");\n" + """
const assert=require('node:assert/strict'),T0=0,DUR=82,MLAT=111132;
const corner=s=>Math.hypot(Math.max(s.A,s.B),Math.max(s.C,s.D));
let OFS=0,calls=0;const ofs=()=>OFS;
// Unknown for more than a minute, in which the ship moved.
const own=[[0,1,179.999],[2000,1,179.999],[80000,1.001,179.999],[83000,1.001,179.999]];
function ownHdgAt(t){calls++;return t===2?null:90}
const fixed={checked:false},$=k=>k==='fixed'?fixed:{value:4};
function afterModel(){}function renderSetSummary(){}
""" + part + """
recalc();assert.equal(closestModel,null);assert.equal(calls,6);
// Every second has its row, and what is not known in it is null.
assert.deepEqual(H.map(row=>row[0]),Array.from({length:83},(_,s)=>s));
assert.deepEqual(H.filter(row=>row[1]!=null).map(row=>row[0]),[0,1,2,80,81,82]);assert.equal(H[2][3],null);
// She goes away at 2 m/s.
otherWay=[0,42000,84000].map(t=>[t,1,-179.999+t*2e-8,3,90,90]);
recalc();assert.equal(calls,6);assert.equal(closestModel.t,0);assert.equal(H[0][4],closestModel.metres);assert.equal(H[2][4],null);
assert.ok(closestModel.metres>200 && closestModel.metres<230);
otherFixed={lat:1,lon:179.999,hdg:90};fixed.checked=true;OFS=0.9;
// The second before a period that starts at 0.9 s is drawn, and is not the closest moment.
recalc();assert.equal(calls,6);assert.equal(H[0][4],0);assert.deepEqual(closestModel,{t:1,metres:0,hulls:true});
OFS=1;recalc();assert.equal(calls,12);assert.deepEqual([H[0][0],H.at(-1)[0]],[1,83]);
// A degree of longitude is half as long at 60 degrees north.
for(const p of own)p[1]=60;OFS=0;fixed.checked=false;otherWay=[0,42000,84000].map(t=>[t,60,-179.999+t*4e-8,3,90,90]);
recalc();assert.ok(closestModel.metres>100 && closestModel.metres<115);
otherWay=null;recalc();assert.equal(closestModel,null);
"""
    subprocess.run(["node", "-e", code], check=True, text=True, encoding="utf-8")


def test_polygon_distance_keeps_contacts_crossings_degenerate_and_reversed_edges():
    dsp = (ROOT / "scripts/vdr_review/src/dsp.js").as_posix()
    code = "const DSP=require(" + json.dumps(dsp) + ");\n" + """
const assert=require('node:assert/strict'),d=DSP.polyDist;
const box=[[-3,-1],[3,-1],[3,1],[-3,1]];
for(const [other,expected] of [
 [[[0,-4],[1,-4],[1,4],[0,4]],0], [[[0,0],[.5,0],[.5,.5]],0],
 [[[3,0],[4,2],[4,-2]],0], [[[6,5],[6,6],[7,5]],5], [[[0,3],[0,3],[1,3]],2],
 [[[10,0]],7], [[],Infinity]]){
 assert.equal(d(box,other),expected);
 assert.equal(d(other.slice().reverse(),box.slice().reverse()),expected);
}
const s={A:10,B:2,C:3,D:3};
assert.equal(d(DSP.hullXY(0,0,0,s),DSP.hullXY(0,16,0,s)),4);
for(const unit of [1e-200,1e-64,0.003,924.3,1e120,1e154]){
 const source=[[0,0]], point=[[unit,unit*1.1]];
 assert.equal(d(source,point),Math.hypot(unit,unit*1.1));
}
"""
    subprocess.run(["node", "-e", code], check=True, text=True, encoding="utf-8")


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
console.log(JSON.stringify({whole:run(''),custom:run('',fmtDT(t0+45*60000)),short:run('',fmtDT(t0+150000)),shorter:run('',fmtDT(t0+45000)),event:run('16:30')}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    data = json.loads(proc.stdout)
    # Without an incident time the whole recording loads, the summary says so, and the span is off.
    assert data["whole"] == {"shown": "loadWindowWhole(2026-01-01 16:00:00,2026-01-01 17:30:00,+8,hoursMinutes(1,30))", "spanDisabled": True}
    assert data["custom"] == {"shown": "loadWindowCustom(2026-01-01 16:00:00,2026-01-01 16:45:00,+8,minutesOnly(45))", "spanDisabled": True}
    # A few minutes are written to the second.
    assert data["short"]["shown"].endswith(",+8,duration(2,30))") and data["shorter"]["shown"].endswith(",+8,seconds(45))")
    assert data["event"]["shown"].startswith("loadWindowMinutes(") and data["event"]["spanDisabled"] is False


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_timeline_ticks_follow_the_local_clock_and_stay_readable():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("const SEEK_INSET")
    end = source.index(chr(10) + "}" + chr(10), start) + 3
    code = source[start:end] + """
const six=seekTicks(21600,1300,8*3600+7*60),short=seekTicks(5400,1300,0),narrow=seekTicks(5400,500,0);
// Longer than a day, from 21:00 local on 30 December: labels every 70 px at least, and the date at midnight.
const since=Date.UTC(2029,11,30,21)/1000,long=[48,168,720,8760].map(h=>{const x=seekTicks(h*3600,1200,since);return [x.step/3600,Math.floor((x.times[1]-x.times[0])/(h*3600)*1184),x.times.slice(0,4).map(x.label)];});
console.log(JSON.stringify({six:{step:six.step,first:six.times[0],count:six.times.length,label:six.label(six.times[0])},short:{step:short.step,first:short.times[0],label:short.label(0)},narrow:narrow.step,long}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    data = json.loads(proc.stdout)
    # A 6-hour recording starting 08:07 local gets half-hour ticks on the clock: 08:30, 09:00, ...
    assert data["six"] == {"step": 1800, "first": 23 * 60, "count": 12, "label": "08:30"}
    assert data["short"] == {"step": 300, "first": 0, "label": "00:00"} and data["narrow"] == 900
    assert data["long"] == [[3, 74, ["21:00", "00:00", "03:00", "06:00"]], [12, 84, ["12-31", "12:00", "01-01", "12:00"]],
                            [48, 78, ["12-31", "01-02", "01-04", "01-06"]], [528, 71, ["01-20", "02-11", "03-05", "03-27"]]]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_the_end_stops_the_playing_only_where_the_seek_bar_is_let_go():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("  let playedBefore = null;")
    part = source[start:source.index("\n", source.index("$('seek').onchange", start))]
    code = """
const heard={},bar={addEventListener:(type,f)=>{heard[type]=f}},$=()=>bar,DUR=600,playerControls=()=>{};
const au={paused:true,at:0,get currentTime(){return this.at},set currentTime(t){this.at=t;if(t>=DUR)this.paused=true}},play=()=>{au.paused=false};
""" + part + """
const drag=(playing,...places)=>{au.at=5;au.paused=!playing;heard.pointerdown();for(const value of places)bar.oninput({target:{value:String(value)}});bar.onchange?.();return [au.at,!au.paused]};
const out={back:drag(true,500,600,300),end:drag(true,500,600),inside:drag(true,500,300),paused:drag(false,500,600,300)};
// Let go where it was, so that the browser reports no change; then stopped, and moved with a key.
au.paused=false;heard.pointerdown();bar.oninput({target:{value:'600'}});bar.oninput({target:{value:'5'}});au.paused=true;heard.pointerdown();bar.oninput({target:{value:'50'}});bar.onchange();out.later=[au.at,!au.paused];
console.log(JSON.stringify(out));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    assert json.loads(proc.stdout) == {"back": [300, True], "end": [600, False], "inside": [300, True], "paused": [300, False], "later": [50, False]}


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_seekmap_repaints_for_all_geometry_changes_but_not_plain_typing_or_audio_bins():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    ticks = source[source.index("const SEEK_INSET"):source.index("// ---------- 2.")]
    draw = source[source.index("const seekAt ="):source.index("$('seekmap').onclick")]
    script = ticks + """
const assert=require('node:assert/strict'), window={devicePixelRatio:1}, events={}, sel={value:'A1'};
let TZ=0,OFS=0,paints=0,frame=[];
const g={clearRect(){paints++;frame=[]},setTransform(...args){},fillText(...a){frame.push(a)},
  beginPath(){},moveTo(){},lineTo(){},stroke(){},measureText(){return{width:30}},
  fillRect(...a){frame.push([this.fillStyle,...a])},strokeRect(...a){frame.push(['stroke',this.strokeStyle,...a])},
  save(){},restore(){},rect(){},clip(){},closePath(){},fill(){frame.push(['fill',this.fillStyle])}};
const node={clientWidth:830,clientHeight:24,addEventListener(k,f){events[k]=f},getContext(){return g}};
const $=()=>node,T0=0,DUR=4000,fmtClock=t=>String(t+TZ),S={digitalMarks:[1010],eventMarks:[2020]};
const VDRHeard=require(HEARD);
const CHS={A1:{qa:{gaps:[[4,8]]}}}, data=[{start:0,end:3,st:0},{start:2,end:4,st:2}];
const editor={listed:()=>data};
""" + draw + """
drawSeekmap();
data[0].text='text';
CHS.A1.qa.pending_records=100;
drawSeekmap();
assert.equal(paints,1);
for(const change of [
  ()=>data[0].start++,()=>data[0].end++,()=>data[0].st=3,()=>data.reverse(),
  ()=>data.pop(),()=>CHS.A1.qa.gaps[0][1]++,()=>S.digitalMarks[0]++,()=>S.eventMarks[0]++,
  ()=>TZ+=60,()=>OFS+=1,()=>node.clientWidth++,()=>node.clientHeight++,()=>window.devicePixelRatio=2,
  ()=>node.width=0,()=>events.contextlost()
]){
  const before=paints;
  change();drawSeekmap();drawSeekmap();
  assert.equal(paints,before+1);
  const visible=frame;
  events.contextlost();drawSeekmap();
  assert.deepEqual(visible,frame);
}
"""
    script = script.replace("HEARD", json.dumps((ROOT / "scripts/vdr_review/src/heard.js").as_posix()))
    subprocess.run([NODE, "-e", script], check=True, text=True, encoding="utf-8")


def test_transcript_panel_fits_the_window_and_has_a_compact_view():
    html = (ROOT / "scripts/vdr_review/src/app.html").read_text(encoding="utf-8")
    # The typing box must stay on screen on a 768-pixel-high laptop: the list shrinks, not the page.
    assert ".reviewing main{height:100dvh}" in html and "#edpanel>#edlist{flex:1 0 140px" in html
    assert ".workbench{position:relative;flex:1 1 0" in html
    assert "queuePanelFit" not in (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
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
const nodes={},$=id=>nodes[id]||(nodes[id]={value:'blank'});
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
    assert run_app_snippet(code, {"vdrreview:basemap": "photo"}) == {"first": "photo", "stored": "emap"}
    assert run_app_snippet(code, {"vdrreview:basemap": "elsewhere"})["first"] == "blank"
    view = source_of("view_map.js")
    # The map starts on the chosen layer, so "no basemap" never requests a tile, and later changes are kept.
    assert "layers: [BY_KEY[baseKey]]" in view and "rememberBasemap(e.layer === photo" in view
    html = (ROOT / "scripts/vdr_review/src/app.html").read_text(encoding="utf-8")
    loadpane = html[html.index('<section id="loadpane"'):html.index("</section>")]
    assert '<select id="basemap">' in loadpane and 'value="blank"' in loadpane
    # No basemap unless chosen: the NLSC layers cover Taiwan only and their requests reveal the case area.
    options = re.findall(r'<option value="(\w+)"( selected)?', loadpane[loadpane.index('<select id="basemap">'):])[:3]
    assert options == [("blank", " selected"), ("photo", ""), ("emap", "")], options
    assert ": 'blank', BY_KEY" in view


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_a_track_over_180_degrees_is_one_line_on_the_map():
    view = source_of("view_map.js")
    places = view[view.index("  const near = (lat, lon)"):view.index("  const map = L.map(")]
    line = view[view.index("  function refreshOwnLine() {"):view.index("  refreshOwnLine();")]
    code = f"const DSP=require({json.dumps((SRC / 'dsp.js').as_posix())});" + """
const run=(own,ownMid)=>{let drawn;const reviewStart=()=>0,reviewEnd=()=>9,ownLine={setLatLngs(x){drawn=x}};PLACES LINE refreshOwnLine();return drawn;};
console.log(JSON.stringify([run([[0,20,179.75],[1,20,179.875],[2,20,-179.875],[3,20,-179.75]],[0,20,179.75]),
  run([[0,20,-179.75],[1,20,179.75]],[0,20,-179.75]),run([[0,24,120.5],[1,24.5,121,9.9]],[0,24,120.5]),run([],[0,24,120.5])]));
""".replace("PLACES", places).replace("LINE", line)
    result = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    east, west, plain, none = json.loads(result.stdout)
    assert east == [[[20, 179.75], [20, 179.875], [20, 180.125], [20, 180.25]]], east
    assert west == [[[20, -179.75], [20, -180.25]]] and plain == [[[24, 120.5], [24.5, 121]]] and none == [], (west, plain, none)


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
def test_a_ship_size_that_cannot_be_one_is_left_out_of_the_case():
    source = source_of("app.js")
    part = source[source.index("  const sizes = who"):source.index("  const extra = {")]
    code = "const page={oA:'100',oB:'-1',oC:'0',oD:'',tA:'10000.5',tB:'1e9',tC:'x',tD:'12.5'},$=id=>({value:page[id]});" + part
    proc = subprocess.run([NODE, "-e", code + "console.log(JSON.stringify([sizes('o'),sizes('t')]))"], check=True, capture_output=True, text=True)
    assert json.loads(proc.stdout) == [[100, None, None, None], [None, None, None, 12.5]]
    inputs = re.findall(r'<input type="number"([^>]*) id="[ot][ABCD]"', source_of("app.html"))
    assert len(inputs) == 8 and all('min="0"' in i and 'max="10000"' in i for i in inputs)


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
    own_start = source.index("  const covered = (fixes, from, to) =>")
    own_end = source.index(chr(10), source.index("  const byAis =", own_start)) + 1
    code = source[start:end] + """
const good={size:100,modified:1,sha256:'a'.repeat(64),frame:{recv:5,time:null,unit:'D1',source:'',location:'',charts:[],image:{offset:44,length:50}}};
const bad=[null,{...good,sha256:'x'},{...good,modified:NaN},{...good,frame:{...good.frame,image:{offset:44,length:80}}},
 {...good,frame:{...good.frame,recv:'5'}},{...good,frame:{...good.frame,charts:null}},{...good,frame:null}];
function choose(vdo,gps,limits){const W0=3600000,W1=W0+600000,ais={ownFixes:vdo},nav={fixes:gps};
""" + source[own_start:own_end] + """
 return limits?[ownGap,ownAge]:ownReports===nav.fixes?'gps':'ais';}
const at=(from,n,step=1000)=>Array.from({length:n},(_,i)=>({t:from+i*step})),gps=at(3000000,2000);
console.log(JSON.stringify({good:validScreenEntry(good),bad:bad.map(validScreenEntry),
 hourBefore:choose(at(0,30,10000),gps),near:choose(at(3300000,30,10000),gps),noGps:choose(at(0,30),[]),
 all:choose(at(3000000,181,10000),gps),most:choose(at(3600000,57,10000),gps),less:choose(at(3600000,50,10000),gps),
 holes:choose(at(3000000,600,2000).filter(r=>r.t%300000>=30000),gps),off:choose(at(3000000,600,2000).filter(r=>r.t<3700000||r.t>3800000),gps),
 alone:choose(at(3600000,4,180000),at(4300000,300)),outside:choose(at(3300000,4,60000),at(4300000,300)),
 limits:[choose(at(3000000,181,10000),gps,true),choose([],gps,true)],
 anchored:choose(at(3000000,11,180000),gps),anchoredNoGps:choose(at(3000000,11,180000),[]),
 lateGps:choose(at(3000000,181,10000),at(4000000,300)),slowGps:choose(at(3000000,11,180000),at(3000000,60,30000)),onlyGps:choose(at(0,30),at(3000000,60,30000))}));
"""
    result = json.loads(subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8").stdout)
    assert result["good"] is True and result["bad"] == [False] * 7
    # VDO only an hour before the window, or for five minutes of it, must not replace GPS that covers it.
    assert result["hourBefore"] == "gps" and result["near"] == "gps" and result["noGps"] == "ais"
    # The positions of the own AIS stay in use while they cover nearly as much of the window as GPS; at anchor they come every three minutes.
    assert [result[k] for k in ("all", "most", "less", "lateGps")] == ["ais", "ais", "gps", "ais"]
    assert [result[k] for k in ("anchored", "anchoredNoGps", "slowGps", "onlyGps")] == ["gps", "ais", "gps", "gps"]
    # Half a minute without a report is no gap; without any for part of the window GPS is better, however well AIS covers the time around it.
    assert (result["holes"], result["off"]) == ("ais", "gps")
    # Own AIS is up to 12 s apart: the map places the ship between two reports of it, and the last one holds a little longer than one of GPS.
    assert result["limits"] == [[60000, 12500], [10000, 10000]]
    # What lies around the window counts only where neither has a position in it.
    assert (result["alone"], result["outside"]) == ("ais", "gps")
    assert "windowRows = allRows.filter(r => r.time >= start && r.time <= end);" in source_of("view_digital.js")


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_batched_waveform_redraw_keeps_coverage_immediate_and_flushes_on_completion():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    start = source.index("  let waveformRequest = null;")
    end = source.index("  function setCh()", start)
    notify = source.index("  S.refresh = (ch, changed)")
    ready = source.index("  editor.goBack();", notify)
    code = """
const sel={value:'A1'},CHS={A1:{qa:{gaps:[]}},A2:{qa:{gaps:[]}}},DUR=120,S={},updates=[],paints=[];
const coverageInfo={A1:{gaps_s:CHS.A1.qa.gaps},A2:{gaps_s:CHS.A2.qa.gaps}},coverage={render:()=>paints.push('coverage')};
const window={addEventListener(){}},store={ensureEnvelopes:()=>Promise.resolve()};
const updateCoverage=ch=>updates.push(ch),refreshActivity=(ch,r)=>updates.push([ch,r]);
let pending=null;
const requestAnimationFrame=f=>{if(pending)throw Error('duplicate');pending=f;return 1};
const cancelAnimationFrame=()=>{pending=null};
const renderDataStatus=()=>paints.push('status'),editor={refreshMedia:()=>paints.push('media')};
const drawSeekmap=()=>paints.push('map');
""" + source[start:end] + source[notify:ready] + """
(async()=>{
 S.refresh('A1',[5,10]);S.refresh('A2');S.refresh('A1',[10,20]);
 const first=[updates.slice(),paints.slice()];
 await requestWaveforms(['A1'],0,60);
 const second=[!!pending,paints.slice()];
 S.refresh('A2',[0,12]);pending();flushMedia();
 CHS.A1.qa.gaps=[[35,41]];
 S.refresh('A1');pending();
 CHS.A2.qa.gaps=[[1,2]];
 S.refresh('A2');pending();
 console.log(JSON.stringify({first,second,paints}));
})();
"""
    result = json.loads(subprocess.check_output([NODE, "-e", code], encoding="utf-8"))
    assert result["first"] == [["A1", ["A1", [5, 10]], "A2", "A1", ["A1", [10, 20]]], []]
    assert result["second"] == [False, ["status", "media"]]
    assert result["paints"] == ["status", "media", "media", "status", "media", "map", "coverage", "media", "coverage"]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_file_input_metadata_yields_in_order_and_an_obsolete_pick_stops():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    change = source[source.index("$('fdir').onchange"):source.index("// Inputs of step 2")]
    select = source[source.index("async function selectEntries(files,"):source.index("  // Reused only when every recording")]
    code = """
const VDRProject=require('./scripts/vdr_review/src/project.js');
const S={selection:0},input={},box={setAttribute(){},removeAttribute(){}},typedEarly=new Set(),reading=()=>false;
const $=id=>id==='fdir'?input:box,text=()=>{};
let clock=0,yields=0;
const performance={now:()=>clock};
const pick=files=>input.onchange({target:{files}});
global.scheduler={yield:async()=>{yields++}};
const VDR={findSources:async()=>[]};
""" + change + select + """
 return files;
}
(async()=>{
 const files=Array.from({length:25},(_,i)=>({name:String(i),webkitRelativePath:i?'path/'+i:'',
  get size(){clock+=2;return 1000+i},lastModified:20-i}));
 const entries=await pick(files),result=entries.map((x,i)=>[x.file===files[i],x.path,x.size,x.modified]);
 const initial=yields;
 let later=0;
 global.scheduler.yield=async()=>{await pick([files[0]])};
 const obsolete=await pick([...files,{get size(){later++;return 1}}]);
 console.log(JSON.stringify({initial,result,stale:obsolete===undefined,later,final:S.entries.map(e=>e.path)}));
})();
"""
    r = json.loads(subprocess.check_output([NODE, "-e", code], cwd=ROOT, encoding="utf-8"))
    assert 1 <= r["initial"] < 25
    assert r["result"] == [[True, f"path/{i}" if i else "0", 1000+i, 20-i] for i in range(25)]
    assert r["stale"] and r["later"] == 0 and r["final"] == ["0"]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_navigation_prefetch_orders_failures_and_screen_grouping_retains_order():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    groups = source[source.index("function framesByMember("):source.index("\n}", source.index("function framesByMember(")) + 2]
    reads = source[source.index("    const readLog = async l"):source.index("      if (!result) { extras.unverified++")]
    code = groups + """
const VDR={...require('./scripts/vdr_review/src/vdr.js'),parseLog:()=>[]};
async function* navigationFiles(sources) {
 const extras=null;
""" + reads + """
   yield result?.source;
 }
}
let active=0,peak=0,oversized=false;
const sha256=async x=>x,uiError=(key,{path})=>Error(key+' '+path);
const item=(path,size=100)=>({path,sha256:path,size,file:{size,async arrayBuffer(){
 const large=this.size>16*1024*1024;
 if(oversized||(large&&active))throw Error('oversized read overlapped');
 oversized=large;
 active++;peak=Math.max(peak,active);
 await new Promise(r=>setTimeout(r,path===1?15:2));active--;if(large)oversized=false;
 if(path===7)throw Error('late error');
 return path;
}}});
async function test(){
 const got=[];
 const files=[1,2,3,4,5].map(i=>item(i));files[1].file.size=files[1].size=99999999;
 for await(const entry of navigationFiles([...files,{split:true,members:[{file:{size:0}}]},{path:10},item(9)]))
   got.push(entry?.sha256??null);
 const mixedPeak=peak;peak=0;
 for await(const entry of navigationFiles(Array.from({length:10},(_,i)=>item(i+20))))
   if(!entry.sha256)throw Error("missing");
 let message;
 const first=item(1);first.sha256=999;
 try{for await(const entry of navigationFiles([first,item(7)]))throw Error('unexpected')}
 catch(e){message=e.message}
 const frames=[3,1,1,3,2,1].map((id,i)=>({member:String(id),time:10-i,i}));
 const groups=[...framesByMember(frames)].map(([id,list])=>[id,list.map(x=>x.i)]);
 console.log(JSON.stringify({peak,mixedPeak,got,message,groups}));
}
test();
"""
    r = json.loads(subprocess.check_output([NODE, "-e", code], cwd=ROOT, encoding="utf-8"))
    assert 1 < r["mixedPeak"] <= 4
    assert r["peak"] == 4
    assert r["got"] == [1, 2, 3, 4, 5, None, None, 9]
    assert r["message"] == "sourceChanged 1"
    assert r["groups"] == [["3", [0, 3]], ["1", [1, 2, 5]], ["2", [4]]]


def test_folder_permission_storage_and_listing_completions_cannot_overwrite_newer_picks():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    picker = source[source.index("function folderRequest()"):source.index("// 海圖圖層")]
    code = r"""
const assert=require('node:assert/strict');
const S={selection:0},seen=[],errors=[],progress=[],listeners={},typedEarly=new Set(),reading=()=>false;
const box={setAttribute(){},removeAttribute(){},addEventListener:(ev,fn)=>listeners[ev]=fn};
const $=()=>box,VDR={listedPath:()=>true};
const text=(id,key,data)=>progress.push([key,data.count]),html=id=>{if(id==='dirsum')errors.push(id)};
const selectEntries=(entries,{selection})=>seen.push([selection,entries]);
const window={showDirectoryPicker:()=>Promise.resolve({name:'slow'})};
const document={addEventListener(){}}; // drops are checked in the browser (smoke_browser.py)
const store=Promise.withResolvers(),started=Promise.withResolvers();
const listed=Promise.withResolvers(),late=Promise.withResolvers();
let oldProgress;
const VDRLocal={
 canRemember:()=>false,
 updateFolder:async()=>{},
 rememberFolder:()=>{started.resolve();return store.promise},
 walkFolder:async(handle,filter,progress)=>{
   if(handle.name==='old'){oldProgress=progress;listed.resolve();return late.promise}
   progress(2);return [handle.name];
 }
};
""" + picker + r"""
(async()=>{
 const slow=pickFolder();
 await started.promise;
 await openHandle({name:'new'},{});
 store.resolve({id:1});await slow;
 assert.deepEqual(seen,[[1,['new']]]);
 const older=openHandle({name:'old'},{});
 await listed.promise;
 const permission=Promise.withResolvers();
 S.recent=[{id:10,handle:{queryPermission:()=>permission.promise,
  requestPermission(){throw Error('must not be called')}}}];
 const click=listeners.click({target:{closest:q=>q==='[data-recent]'?{dataset:{recent:0}}:null}});
 await openHandle({name:'last'},{});
 oldProgress(500);late.reject(new Error('old listing'));
 permission.resolve('denied');
 await Promise.all([older,click]);
 assert.deepEqual(seen,[[1,['new']],[3,['last']]]);
 assert.deepEqual(progress.at(-1),['listingFolder',2]);
 assert.deepEqual(errors,[]);
 const answers=[Promise.withResolvers(),Promise.withResolvers()];
 let i=0;VDRLocal.canRemember=()=>true;VDRLocal.listFolders=()=>answers[i++].promise;
 const earlier=renderRecent(),later=renderRecent();
 answers[1].resolve([{id:7}]);await later;
 answers[0].resolve([{id:3}]);await earlier;
 assert.deepEqual(S.recent,[{id:7}]);
 console.log('ok');
})().catch(e=>{console.error(e);process.exitCode=1});
"""
    result = subprocess.run([NODE, "-"], input=code, text=True, encoding="utf-8", capture_output=True, check=True)
    assert result.stdout.strip() == "ok"


def test_screen_seek_never_waits_on_or_reuses_an_obsolete_read_or_image_callback():
    source = source_of("view_radar.js")
    part = source[source.index("// Cache blobs rather than display URLs."):source.index("  function setRadarClock(")]
    code = r"""
const assert=require('node:assert/strict');
const reads=[],revoked=[],errors=[],au={paused:false},radarBlobs=new Map(),radarOpen=null,radarClock={value:'time'};
const frames=[0,1,2,3].map(i=>({vendor:'hldb',path:'only',member:'D',picture:i,time:i*1000}));
let now=0,pagehide;
const image={parentElement:{hidden:false},removeAttribute(){this.src=''},decode:async()=>{}};
const unit={frames,img:image,token:0,key:'',member:'D'};
const radarUnits=[unit],tNow=()=>now,html=()=>{},htmlBindings=new Map(),$=()=>({open:true});
const lastAtOrBefore=(fs,ms,field)=>fs.findLastIndex(f=>f[field]<=ms);
const hlvLane=()=>({pool:{warm(){}}}),hlvDecode=()=>{},sha256=()=>{};
const window={addEventListener:(key,fn)=>pagehide=fn};
const URL={createObjectURL:b=>'pic'+b,revokeObjectURL:x=>revoked.push(x)};
const VDRHldb={screenImage:async(f,digest,decode,signal)=>{
 assert(!signal.aborted);
 const task={...Promise.withResolvers(),i:f.picture,signal};reads.push(task);
 return task.promise; // Neither cancellation nor time settles a pending disk read.
}};
""" + part + r"""
const step=()=>new Promise(setImmediate);
function seek(t){now=t;radarTick(t)}
(async()=>{
 seek(0);au.paused=true;seek(1);
 assert(reads[0].signal.aborted);
 assert.deepEqual(reads.map(r=>r.i),[0,1]);
 reads[1].resolve(1);await step();
 assert.equal(image.src,'pic1');assert(!image.hidden);
 const oldError=image.onerror;
 reads[0].reject(Error('late file error'));await step();
 assert.equal(image.src,'pic1');assert.equal(unit.error,null);
 seek(0);seek(2);seek(0);oldError();
 assert.deepEqual(reads.slice(2).map(r=>[r.i,r.signal.aborted]),[[0,true],[2,true],[0,false]]);
 reads[2].resolve(99);reads[3].reject(Error('stale'));await step();
 assert(!image.src);assert.equal(unit.error,null);
 const drawing=Promise.withResolvers();
 image.decode=()=>drawing.promise;reads[4].resolve(0);await step();
 assert(image.hidden);assert.equal(image.src,'pic0');
 image.decode=async()=>{};seek(1);await step();
 assert.equal(image.src,'pic1');assert(!image.hidden);
 drawing.reject(Error('late image error'));await step();
 assert.equal(unit.error,null);assert.equal(image.src,'pic1');
 // Playback reaches the next picture: the one on show stays with its own frame until the new one is ready.
 au.paused=false;seek(2);
 assert(!image.hidden);assert.equal(image.src,'pic1');assert.equal(unit.shown,frames[1]);
 // It takes longer than playback needs to the one after it: it is still read to its end, and nothing is blank meanwhile.
 const reading=reads.length;seek(3);
 assert(!image.hidden);assert.equal(image.src,'pic1');assert.equal(unit.coming,frames[2]);assert.equal(reads.length,reading);
 seek(2);
 reads.at(-1).resolve(2);await step();
 assert.equal(image.src,'pic2');assert.equal(unit.shown,frames[2]);assert.equal(unit.coming,null);
 const prefetched=reads.at(-1);
 assert.equal(prefetched.i,3);seek(3);assert.equal(reads.at(-1),prefetched);
 assert(!prefetched.signal.aborted);
 image.parentElement.hidden=true;seek(3);assert(prefetched.signal.aborted);
 image.parentElement.hidden=false;seek(3);
 assert.notEqual(prefetched,reads.at(-1));prefetched.resolve(100);
 reads.at(-1).resolve(3);await step();
 assert.equal(image.src,'pic3');assert(!image.hidden);assert.equal(unit.error,null);
 assert.equal(hlvPending.size,0);
 pagehide({persisted:true});assert.equal(image.src,'pic3');
 pagehide({persisted:false});assert(!image.src);
 assert.deepEqual(revoked,['pic1','pic0','pic1','pic2','pic3']);
 assert.equal(radarBlobs.size,0);
 console.log('ok');
})().catch(e=>{console.error(e);process.exitCode=1});
"""
    result = subprocess.run([NODE, "-"], input=code, text=True, encoding="utf-8", capture_output=True, check=True)
    assert result.stdout.strip() == "ok"


def test_screen_verification_bounds_the_whole_batch_and_disposes_the_pool_on_errors():
    source = (ROOT / "scripts/vdr_review/src/app.js").read_text(encoding="utf-8")
    inventory = source[source.index("    S.screens = null;"):source.index("    S.extras = extras;")]
    read = source[source.index("async function readScreenFile("):source.index("async function recordingIdentity(")]
    code = r"""
const assert=require("node:assert/strict"), VDR=require("./scripts/vdr_review/src/vdr.js");
const VDRI18n={getLocale:()=>"en"}, workerLimit=3, INTEGRITY_WORKER_SRC='test';
const VDRHldb={HLV_SPAN_MS:300000,parseScreen(bytes,path,md5){
 assert.equal(bytes[0],md5);
 return [{time:md5,picture:0}];
}};
const sha256=async b=>"verified-"+new Uint8Array(b)[0];
let opened=0,closed=0,revoked=0,posted=0,failed=false;
const URL={createObjectURL(){return 'test'},revokeObjectURL(u){assert.equal(u,'test');revoked++}};
const VDRWorkers={createPool(url,limit){
 assert.equal(limit,3);assert.equal(url,'test');opened++;
 return {async run({buffer,md5,path}){
   posted++;
   if(failed)throw Error("worker unavailable");
   const bytes=new Uint8Array(buffer);
   return {hash:await sha256(buffer),r:VDRHldb.parseScreen(bytes,path,md5)};
 },close(){closed++}};
}};
async function load(sizes, fatal=false) {
 const guard=0,W0=1000,W1=2000,bar={style:{}},text=()=>{},validScreenEntry=()=>false;
 const S={cls:{screens:sizes.map((size,i)=>({size,md5:i,hldb:true,path:String(i),start:W0,
   file:{async arrayBuffer(){
     if(fatal)throw Object.assign(Error("changed"),{i18nKey:"core.stream.hashMismatch"});
     await new Promise(resolve=>setTimeout(resolve,5-i));
     return Uint8Array.of(i).buffer;
   }}
 }))}};
 """ + inventory + """
 return S.screens.frames.map(f=>[f.time,f.path,f.sha256]);
}
""" + read + """
(async()=>{
 const scale=1024*1024;
 const a=await load([5*scale,5*scale,10*scale]);
 assert.deepEqual(a,[[0,"0","verified-0"],[1,"1","verified-1"],[2,"2","verified-2"]]);
 assert.deepEqual([opened,closed,revoked,posted],[0,0,0,0]);
 assert.deepEqual(await load([5*scale,5*scale,10*scale+1]),a);
 assert.deepEqual([opened,closed,revoked,posted],[1,1,1,3]);
 assert.deepEqual(await load([null,1,1]),a);
 assert.deepEqual([opened,closed,revoked,posted],[2,2,2,6]);
 failed=true;
 // A transport error retries locally, with identical verification.
 assert.deepEqual(await load([1,20*scale,1]),a);
 assert.deepEqual([opened,closed,revoked,posted],[3,3,3,9]);
 await assert.rejects(load([21*scale],true),/changed/);
 assert.deepEqual([opened,closed,revoked,posted],[4,4,4,9]);
})().catch(e=>{console.error(e);process.exitCode=1;});
"""
    subprocess.run([NODE, "-e", code], check=True, cwd=ROOT)


def test_overview_event_marks_are_named_split_by_kind_and_one_click_away():
    # #74, #166: alarms and conning changes look different, the tooltip names the event, a click on a mark goes to it.
    app, events, html = source_of("app.js"), source_of("view_events.js"), source_of("app.html")
    assert "S.eventMarkGroups = eventRows.map(e => seqGroup(e) === 'conn' ? 'conn' : 'alert')" in events
    assert "S.eventMarkText = (i) => markText(eventRows[i])" in events
    assert "groups[k] === 'conn'" in app and "'#7048e8'" in app and "'#c92a2a'" in app
    assert "data-i18n=\"ui.legendEvent\"" in html and "data-i18n=\"ui.legendConning\"" in html
    part = app[app.index("  const SEEK_HIT_PX = 5"):app.index("  $('seek').addEventListener('mousemove'")]
    code = """const S={eventMarks:[1000034700,1000045050,1000010000,1000200000,1000035000]},T0=1000000,OFS=0,DUR=120,SEEK_INSET=0,au={},playerControls=()=>{};
const bar={getBoundingClientRect:()=>({left:100,width:1200})},$=()=>bar,seekAt=e=>(e.clientX-100)/10,seekReport=ms=>{au.currentTime=ms/1000-T0-OFS;};
""" + part + """
const click=x=>{bar.onclick({clientX:100+x});return Math.round(au.currentTime*1000)/1000;};
console.log(JSON.stringify({clicks:[347,349,352,451,446,100,440,200,1200].map(click),names:marksAt(348,1200).map(m=>S.eventMarks.indexOf(m.ms))}));"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    result = json.loads(proc.stdout)
    # On or beside a mark: the event nearest to the pointer. Elsewhere, and past the end of the recording: that time.
    assert result["clicks"] == [34.7, 35, 35, 45.05, 45.05, 10, 44, 20, 120]
    assert result["names"] == [0, 4]


def test_screens_and_map_say_when_the_first_image_or_position_arrives():
    # #75: before the first screen or position, say when it comes and offer to go there, within the review window.
    view_map, radar = source_of("view_map.js"), source_of("view_radar.js")
    part = view_map[view_map.index("  function nextFixAt(ms)"):view_map.index("  function drawMap(t)")]
    code = """const own=[[1000,22,120],[5000,22,120],[9000,22,120]],esc=String,tr=(k,p)=>k+(p?JSON.stringify(p):''),
fmtDT=ms=>'T'+ms;let end=8000;const reviewEnd=()=>end;
""" + part + """
const before=nextFixAt(0),gap=nextFixAt(1000),late=nextFixAt(5000);end=1e9;const wide=nextFixAt(5000);
console.log(JSON.stringify({before,gap,late,wide,html:statusHTML(1000),missing:statusHTML(null)}));"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    r = json.loads(proc.stdout)
    assert (r["before"], r["gap"], r["late"], r["wide"]) == (1000, 5000, None, 9000)
    assert 'map.nextFix{"time":"T1000"}' in r["html"] and 'data-jump="1000"' in r["html"] and r["missing"] == "map.missingNow"
    # The screens: the first screen's time, its distance in seconds and the same jump; past the window, the time only.
    assert "emptyStateHTML(u, ms)" in radar and "tr('radar.firstAt'" in radar and "tr('radar.noneInWindow'" in radar
    assert "seekReport(+b.dataset.jump)" in radar and "seekReport(+b.dataset.jump)" in view_map


def test_plot_gives_hull_distance_its_own_scale_in_metres_or_kilometres():
    # #77: the hull distance used to be drawn on the speed axis (0-500 m as 0-10 kn), so anything farther lay flat.
    plot = (SRC / "view_plot.js").as_posix()
    code = "const P=new Function(require('fs').readFileSync(" + json.dumps(plot) + ",'utf8')+';return VDRPlotView;')();\n" + """
const rows=ds=>ds.map((d,i)=>[i,22,120,0,d,null]);
const s=ds=>P.distanceScale(rows(ds));
console.log(JSON.stringify({none:s([null,null]),empty:s([]),touch:s([0]),near:s([40,180]),mid:s([450,1234]),far:s([2700,9000]),
 labels:[0,200,1000,1500,20000].map(P.distLabel)}));
"""
    proc = subprocess.run([NODE, "-e", code], check=True, capture_output=True, text=True, encoding="utf-8")
    r = json.loads(proc.stdout)
    assert r["none"] is None and r["empty"] is None
    assert r["touch"] == {"step": 10, "max": 10}
    assert r["near"] == {"step": 50, "max": 200} and r["mid"] == {"step": 500, "max": 1500}
    assert r["far"] == {"step": 2000, "max": 10000}
    assert r["labels"] == ["0m", "200m", "1km", "1.5km", "20km"]
    source = source_of("view_plot.js")
    assert "Math.min(d, 500)" not in source and "Rp = w - (dist ? 84 : 40) * px" in source
    # The hover readout uses the ship state's own lookups, so both show the same values at a second.
    assert "navNear(t, k)" in source and "hAt(t)" in source and "navNear: (t, k) => near(t, k), hAt" in source_of("app.js")


def test_laptop_layout_shortens_before_it_wraps():
    # #78: what gives way on a laptop screen, in order, and what stays reachable as a tooltip.
    radar, layout, app, editor = (source_of(n) for n in ("view_radar.js", "layout.js", "app.js", "editor.js"))
    html = source_of("app.html")
    # As many screens as have room at 300 px each, a radar and an ECDIS before a second of either, until the user picks.
    assert "if (chosen || !width) return;" in radar and "Math.floor((width + 8) / 308)" in radar and "order.slice(0, columns * rows)" in radar
    assert "'<span class=\"rs-full\">' + esc(full) + '</span><span class=\"rs-short\" title=\"' + esc(full)" in radar
    assert "@container (width < 560px)" in html and "container-type:inline-size" in html
    # Tool tabs: icons go first, then the short names, then names are cut off (the open tool never), and only then do they wrap.
    fit = layout[layout.index("function fitTabs()"):layout.index("// In a narrow or short window the playback bar scrolls")]
    assert fit.index("'compact-tabs'") < fit.index("'tight-tabs'") and "open(t) || w <= keep ? '0'" in fit
    assert fit.index("add('compact-tabs')") < fit.index("tabName(id, true)") < fit.index("add('tight-tabs')") and "tabButtons[id].title = name.full" in fit
    # Shortened tabs are a single flex line, which align-content does not move: enlarged, they stay at the top (#98).
    assert "#toolDock{display:flex;align-items:flex-start;align-content:flex-start;flex-wrap:wrap" in html
    # The map title: full, then the view switch's word, then the icon alone, the full title as tooltip.
    assert 'data-i18n-title="layout.map"' in html and 'class="title-short" data-i18n="layout.chart"' in html
    assert "mapTitle.classList.add('short')" in layout and "mapTitle.classList.add('tiny')" in layout
    # Waveform names: the code and inputs on one line, the full name with positions in the tooltip.
    assert "channelShort: ch => chLabel(ch, 0, false, true)" in app and "const place = bare ? '' : infoPlace(info)" in app
    assert "label.title=full+" in editor and ".wave-name{display:block;white-space:nowrap" in html


def _contrast(a, b):
    def lum(h):
        c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def test_status_text_speaker_numbers_and_own_ship_meet_contrast():
    # #79: WCAG 2.1 asks 4.5:1 for text and 3:1 for graphics.
    html = source_of("app.html")
    oks = re.findall(r"\.ok\{color:(#[0-9a-f]{6})\}", html)
    assert oks and all(_contrast(c, "#ffffff") >= 4.5 for c in oks), oks
    # The marks on a line: the text against its own background.
    ink, ground = re.search(r"\.est\.unclear\{color:(#[0-9a-f]{6});background:(#[0-9a-f]{6})", html).groups()
    grey = re.search(r"\.est\.new\{color:(#[0-9a-f]{6});background:none", html).group(1)
    overlap = re.search(r"button\.eflag\{background:none;[^}]*color:(#[0-9a-f]{6})", html).group(1)
    assert _contrast(ink, ground) >= 4.5 and _contrast(grey, "#ffffff") >= 4.5 and _contrast(overlap, "#ffffff") >= 4.5
    # Speaker numbers: a dark digit on a light tint of the speaker colour, not the colour itself as text.
    assert ".chip b{" in html and "color:#1d2b2f" in html.split(".chip b{", 1)[1].split("}", 1)[0]
    own = re.search(r"\.own-dot\{[^}]*font-size:24px;color:(#[0-9a-f]{6})", html).group(1)
    map_bg = re.search(r"#map\{[^}]*background:(#[0-9a-f]{6})", html).group(1)
    assert _contrast(own, map_bg) >= 3, (own, map_bg)
