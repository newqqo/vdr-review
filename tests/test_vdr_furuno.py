"""FURUNO Live Player extracts (Furuno Format), with synthetic extracts made by scripts/vdr_review/furuno_fixture.py."""
import gzip
import hashlib
import io
import json
from datetime import datetime, timezone
import shutil
import struct
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import furuno_fixture as FX  # noqa: E402

NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")

HELPERS = """
const fs=require('fs'),path=require('path'),nodeCrypto=require('node:crypto');
const V=require(SRC+'/vdr.js'),F=require(SRC+'/furuno.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
let reads=0;
function entries(dir,prefix){prefix=prefix||'Case/'+path.basename(dir)+'/';
  return fs.readdirSync(dir).sort().map(n=>{const p=path.join(dir,n),st=fs.statSync(p);
    return {path:prefix+n,size:st.size,modified:st.mtimeMs,file:{size:st.size,lastModified:st.mtimeMs,
      arrayBuffer:async()=>{reads++;const b=fs.readFileSync(p);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);}}};});}
const bytes=async e=>new Uint8Array(await e.file.arrayBuffer());
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const run=f=>f().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    return FX.make_extract(tmp_path_factory.mktemp("furuno"))


@pytest.fixture
def extract(made, tmp_path):
    """A private copy of the synthetic extract that a test may change."""
    folder = tmp_path / Path(made["folder"]).name
    shutil.copytree(made["folder"], folder)
    return folder


def index_error(folder):
    return node("run(async()=>fail(V.indexEntries(entries(DIR),null,{hash})));", DIR=str(folder))


refresh_checks, rewrite_block = FX.refresh_checks, FX.rewrite_block


def test_md5_matches_python_for_every_padding_case():
    lengths = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 70000]
    result = node("console.log(JSON.stringify(L.map(n=>F.md5(Uint8Array.from({length:n},(_, i)=>(i*31+7)&255)))));", L=lengths)
    assert result == [hashlib.md5(bytes((i * 31 + 7) & 255 for i in range(n))).hexdigest() for n in lengths]


def test_block_digest_padding_reuse_and_scalar_fallback():
    offsets = list(range(-1, 66))
    lengths = [n + offset for n in (512, 65472, 130944) for offset in offsets]
    result = node("""const a=Buffer.alloc(Math.max(...L)+9);
for(let i=0;i<a.length;i++) a[i]=(i*i+7*i+15)&255;
const check=()=>L.every(n=>{
  const b=a.subarray(9,n+9);
  return F.md5(b)===nodeCrypto.createHash('md5').update(b).digest('hex');
});
const native=check();
console.log(JSON.stringify([native,F.md5(Array.from(a))===nodeCrypto.createHash('md5').update(a).digest('hex')]));""",
                  L=lengths)
    assert result == [True, True]


def test_ogg_index_checks_all_crc_tails_and_handles_split_headers():
    pages = []
    for seq, n in enumerate([255, 11, *range(1, 26)]):
        pages.append(FX.ogg_page(1 if seq == 1 else 0, seq, 42, seq, bytes([n]), bytes([seq]) * n))
    data = b"".join(pages)
    result = node("""const b=new Uint8Array(Buffer.from(HEX,'hex')), pages=F.oggPages(b,'test');
const headers=F.packetsOf(pages,4), packets=F.packetsOf(pages);
const failures=pages.map(p=>{
  const bad=b.slice(); bad[p.end-1]^=1;
  try { F.oggPages(bad,'test'); } catch(e) {return e.i18nKey==='core.furuno.ogg' && e.i18nParams.position===p.o;}
  return false;
});
console.log(JSON.stringify([headers[0].data.length,headers[0].page,packets.length,headers.length,
  JSON.stringify(headers)===JSON.stringify(packets.slice(0,4)),failures.every(Boolean)]));""", HEX=data.hex())
    assert result == [266, 1, 26, 4, True, True]


def test_recognized_paths_cover_furuno_blocks_and_metadata_only():
    paths = ["X/block.1.5000", "X/block.12.123456789.gz", "X/Track.txt", "X/TrackInfo.txt", "X/VdrCheckList.dat",
             "X/VdrCheckFile.dat", "X/viewerConfig.dat", "X/block.a.1", "X/block.1", "X/notes.txt", "X/Track.txt.bak"]
    assert node("console.log(JSON.stringify(P.map(V.recognizedPath)));", P=paths) == [True] * 7 + [False] * 4


def test_an_input_name_given_twice_does_not_stop_reading():
    # Whoever fitted the VDR can leave the name a pair of microphones came with. Names that stand once are kept, the later pair takes numbers nobody has.
    text = FX.configure(((1, "VHF1/VHF2", True, 0, 0), (2, "MIC1/MIC2", True, 0, 0), (3, "MIC1/MIC2", True, 0, 0), (4, "MIC3/MIC4", True, 0, 0))).decode()
    start = text.index('<category id="Audio">')
    r = node("console.log(JSON.stringify(F.parseConfig(S,'test').map(x=>[x.id,x.input,x.number,x.position,x.member,x.side])));",
             S=text[start:text.index("</category>", start)])
    place = "Synthetic position "
    assert r == [["M1", "MIC1", 1, place + "3", "audio1", 0], ["M2", "MIC2", 2, place + "4", "audio1", 1],
                 ["M3", "MIC3", 3, place + "7", "audio3", 0], ["M4", "MIC4", 4, place + "8", "audio3", 1],
                 ["M5", "MIC1", 1, place + "5", "audio2", 0], ["M6", "MIC2", 2, place + "6", "audio2", 1],
                 ["V1", "VHF1", 1, place + "1", "audio0", 0], ["V2", "VHF2", 2, place + "2", "audio0", 1]]


def test_index_lays_channels_end_to_end_and_checks_the_extraction_md5(made):
    r = node("""run(async()=>{
  const r=await V.indexEntries(entries(DIR),null,{hash});
  return {channels:Object.keys(r.audio).sort(),info:r.channelInfo,furuno:r.furuno,logs:r.logs.length,
    records:Object.fromEntries(Object.entries(r.audio).map(([ch,a])=>[ch,a.map(f=>({start:f.start,samples:f.samples,duration:f.duration,
      rate:f.rate,codec:f.codec,member:f.member,side:f.side,block:f.block.id,prev:f.prevBlock&&f.prevBlock.id,sha:/^[0-9a-f]{64}$/.test(f.sha256)}))]))};
});""", DIR=made["folder"])
    # Active inputs only; M3/M4 is configured but inactive.
    assert r["channels"] == ["M1", "M2", "V1", "V2"]
    assert r["info"]["M1"] == {"kind": "MIC", "number": 1, "input": "MIC1", "position": "Synthetic position 3", "member": "audio1", "side": 0}
    assert r["info"]["V2"] == {"kind": "VHF", "number": 2, "input": "VHF2", "position": "Synthetic position 2", "member": "audio0", "side": 1}
    fu = r["furuno"]
    assert fu["blocks"] == 6 and fu["missing_blocks"] == 0 and fu["tracks"] == [1]
    assert fu["check_file"] == {"track.txt": "match", "trackinfo.txt": "match", "vdrchecklist.dat": "match", "viewerconfig.dat": "match"}
    assert fu["check_list"] == {"blocks": 6, "verified_now": 6, "reused_from_index": 0}
    assert r["logs"] == 6
    for ch, member in (("M1", "audio1"), ("M2", "audio1"), ("V1", "audio0"), ("V2", "audio0")):
        recs, truth = r["records"][ch], made["chunks"][member]
        assert [x["samples"] for x in recs] == [c["samples"] for c in truth]
        assert [x["block"] for x in recs] == made["block_ids"]
        assert [x["prev"] for x in recs] == [None] + made["block_ids"][:-1]
        assert all(x["codec"] == "vorbis" and x["rate"] == FX.RATE and x["member"] == member and x["sha"] for x in recs)
        expected = FX.expected_layout([c["samples"] for c in truth], made["block_times_ms"])
        assert [x["start"] for x in recs] == pytest.approx(expected, abs=1e-6)
        # End to end, and never earlier than the truth by more than one Ogg page.
        for a, b in zip(recs, recs[1:]):
            assert b["start"] == pytest.approx(a["start"] + a["samples"] * 1000 / FX.RATE, abs=1e-6)
        assert all(0 <= x["start"] - c["true_start_ms"] <= FX.PAGE_US / 1000 + 10 for x, c in zip(recs, truth))
        (run,) = fu["alignment"][member]
        assert run["blocks"] == 6 and run["first_block"] == made["block_ids"][0] and 0 < run["cut_spread_s"] < 0.3


def test_serial_lines_keep_their_own_utc_receive_time(made):
    r = node("""run(async()=>{
  const r=await V.indexEntries(entries(DIR),null,{hash}),l=r.logs[1],recs=(await F.readBlockData(await bytes(l),l)).records;
  const nav=V.navSeries(recs).series;
  const bad=s=>{try{F.parseSerialText(s,l.start,'x');return null;}catch(e){return e.i18nKey;}};
  return {count:recs.length,first:recs[0],ports:[...new Set(recs.map(x=>x.port))],start:l.start,
    nav:nav.length,navFirst:nav[0],
    monthFirst:bad('p:<c9,100001,1>:0|09/21/2026 14:13:35.120 $GPRMC'),
    far:bad('p:<c9,100001,1>:0|21/09/2026 16:13:35.120 $GPRMC'),
    other:F.parseSerialText('not a serial line\\n',l.start,'x').skipped};
});""", DIR=made["folder"])
    t1 = made["block_times_ms"][1]
    assert r["count"] == 58 and r["start"] == t1   # 45 per-second lines, 12 conning lines, 1 ALR
    # The source is the line tag's letter and number: c = serial channel, d = LAN sensor.
    assert r["first"]["t"] == t1 + 120 and r["first"]["port"] == "c1" and r["first"]["s"].startswith("$GPRMC,")
    assert r["ports"] == ["c1", "c2", "d5", "d9", "d7"]
    assert r["nav"] >= 15 and r["navFirst"]["lat"] == pytest.approx(22.5, abs=0.001) and r["navFirst"]["sog"] == 8 and r["navFirst"]["hdg"] == 45
    # A month/day swap or a time far from the block stops reading instead of guessing.
    assert r["monthFirst"] == "core.furuno.serialTime" and r["far"] == "core.furuno.serialTime"
    assert r["other"] == 1


def test_a_kept_index_skips_reading_blocks_and_a_changed_entry_is_read_again(made):
    r = node("""run(async()=>{
  const first=await V.indexEntries(entries(DIR),null,{hash}),known=new Map();
  for(const f of Object.values(first.audio).flat().concat(first.logs))known.set(f.path,{sha256:f.sha256,furuno:f.furunoBlock});
  const kept=JSON.parse(JSON.stringify([...known]));
  reads=0;const again=await V.indexEntries(entries(DIR),null,{hash,known:new Map(kept)});const keptReads=reads;
  const same=JSON.stringify(again.furuno.alignment)===JSON.stringify(first.furuno.alignment)
    && JSON.stringify(again.audio.M1.map(f=>f.start))===JSON.stringify(first.audio.M1.map(f=>f.start));
  const firstBlock=kept.find(([p])=>p.endsWith('block.1.5000'))[1];
  const changed=kept.map(([p,v])=>[p,p.endsWith('block.1.5002')?{...v,furuno:{...v.furuno,time:v.furuno.time+1}}:v]);
  reads=0;const partly=await V.indexEntries(entries(DIR),null,{hash,known:new Map(changed)});
  return {keptReads,reused:again.reused,checkList:again.furuno.check_list,same,partlyReads:reads,partly:partly.furuno.check_list,
    firstHasConfig:typeof firstBlock.furuno.audio,laterHasConfig:typeof kept.find(([p])=>p.endsWith('block.1.5003'))[1].furuno.audio};
});""", DIR=made["folder"])
    # Only the five small metadata files are read; the configuration text is kept once, on the first block.
    assert r["keptReads"] == 5 and r["reused"] == 6 and r["same"]
    assert r["checkList"] == {"blocks": 6, "verified_now": 0, "reused_from_index": 6}
    assert r["partly"] == {"blocks": 6, "verified_now": 1, "reused_from_index": 5}
    assert r["firstHasConfig"] == "string" and r["laterHasConfig"] == "undefined"


def test_block_reads_overlap_after_configuration_and_fail_in_block_order(made):
    r = node("""run(async()=>{
  const list=entries(DIR), blocks=list.filter(e=>e.path.includes('/block.'));
  let active=0,peak=0,firstDone=false,early=false;
  const progress=[];
  for(const [i,e] of blocks.entries()){
    const read=e.file.arrayBuffer;
    e.file.arrayBuffer=async()=>{
      if(i&&!firstDone)early=true;
      peak=Math.max(peak,++active);
      try {
        if(i===1)await new Promise(resolve=>setTimeout(resolve,30));
        if(i===2)throw new Error('later read failed first');
        const b=await read();
        if(i===1)new Uint8Array(b)[10]^=1;
        return b;
      }finally{active--;}
    };
  }
  let failure;
  try{await V.indexEntries(list,(i,n)=>{progress.push([i,n]);if(i===1)firstDone=true;},{hash});}
  catch(e){failure=[e.i18nKey,e.i18nParams.path===blocks[1].path];}
  return {peak,early,failure,progress};
});""", DIR=made["folder"])
    assert 2 <= r["peak"] <= 4
    assert not r["early"]
    assert r["failure"] == ["core.furuno.checkList", True]
    assert r["progress"] == [[1, len(made["blocks"])]]


def test_changed_or_damaged_files_stop_reading(extract):
    block = extract / "block.1.5002"
    original = block.read_bytes()
    block.write_bytes(original[:100] + bytes([original[100] ^ 1]) + original[101:])
    assert index_error(extract) == "core.furuno.checkList"
    block.write_bytes(original)
    track = extract / "Track.txt"
    track.write_bytes(track.read_bytes() + b"\n")
    assert index_error(extract) == "core.furuno.checkFile"


def test_without_check_files_the_extract_is_read_and_says_it_could_not_compare(extract):
    (extract / "VdrCheckList.dat").unlink()
    (extract / "VdrCheckFile.dat").unlink()
    r = node("run(async()=>{const r=await V.indexEntries(entries(DIR),null,{hash});return [r.furuno.check_list,r.furuno.check_file,r.audio.M1.length];});", DIR=str(extract))
    assert r == [None, None, 6]


@pytest.mark.parametrize("case,error", [
    ("no_track", "core.furuno.track"),
    ("unlisted_block", "core.furuno.notInTrack"),
    ("bad_ogg_crc", "core.furuno.ogg"),
    ("foreign_member", "core.furuno.member"),
    ("config_changes", "core.furuno.configChanged"),
    ("delay_offset", "core.furuno.delay"),
    ("other_codec", "core.furuno.codec"),
    ("bad_track_line", "core.furuno.trackLine"),
])
def test_format_surprises_stop_reading(extract, case, error):
    if case == "no_track":
        (extract / "Track.txt").unlink()
    elif case == "unlisted_block":
        (extract / "block.1.5005").rename(extract / "block.1.5009")
        refresh_checks(extract)
    elif case == "bad_ogg_crc":
        def flip(m):
            data = bytearray(m["audio0.5003"])
            data[-10] ^= 0x40
            m["audio0.5003"] = bytes(data)
        rewrite_block(extract, "block.1.5003", flip)
    elif case == "foreign_member":
        rewrite_block(extract, "block.1.5001", lambda m: m.update({"serial.5000": m.pop("serial.5001")}))
    elif case == "config_changes":
        rewrite_block(extract, "block.1.5003", lambda m: m.update({"configure.5003": FX.configure(note="changed")}))
    elif case == "delay_offset":
        for i, name in enumerate(sorted(p.name for p in extract.glob("block.*"))):
            bid = 5000 + i
            rewrite_block(extract, name, lambda m, bid=bid: m.update({f"configure.{bid}": FX.configure(delay="40")}))
    elif case == "other_codec":
        rewrite_block(extract, "block.1.5000", lambda m: m.update({"configure.5000": FX.configure(codec="mp3")}))
    elif case == "bad_track_line":
        track = extract / "Track.txt"
        track.write_bytes(track.read_bytes().replace(b"5003,1,", b"5003,1,x"))
        refresh_checks(extract)
    assert index_error(extract) == error


def test_a_missing_block_splits_the_run_and_is_reported(extract):
    (extract / "block.1.5003").unlink()
    assert index_error(extract) == "core.furuno.checkMissing"
    # Only an unchecked extract can be reviewed despite missing blocks.
    (extract / "VdrCheckList.dat").unlink()
    (extract / "VdrCheckFile.dat").unlink()
    r = node("""run(async()=>{const r=await V.indexEntries(entries(DIR),null,{hash});
  return {missing:r.furuno.missing_blocks,runs:r.furuno.alignment.audio0.map(x=>[x.first_block,x.blocks]),
    prev:r.audio.V1.map(f=>f.prevBlock&&f.prevBlock.id),blocks:r.audio.V1.map(f=>f.block.id),logs:r.logs.length};});""", DIR=str(extract))
    assert r["missing"] == 1 and r["runs"] == [[5000, 3], [5004, 2]] and r["logs"] == 5
    assert r["blocks"] == [5000, 5001, 5002, 5004, 5005] and r["prev"] == [None, 5000, 5001, None, 5004]


def short_checks(folder, extra=("Track.txt", "TrackInfo.txt", "viewerConfig.dat")):
    names = sorted(p.name for p in folder.glob("block.*")) + list(extra)
    (folder / "VdrCheckList.dat").write_bytes(b"".join(
        name.encode().ljust(48, b"\0") + hashlib.md5((folder / name).read_bytes()).digest() for name in names))
    (folder / "VdrCheckFile.dat").write_bytes(b"".join(
        hashlib.md5((folder / name).read_bytes()).digest() for name in FX.CHECKED[:3]))


def test_both_check_formats_verify_every_entry_including_metadata(extract):
    code = """run(async()=>{const c=(await V.indexEntries(entries(DIR),null,{hash})).furuno;
    return [c.check_format,c.check_list_metadata,c.check_list,c.check_list_sha256]});"""
    expected = {"blocks": 6, "verified_now": 6, "reused_from_index": 0}
    assert node(code, DIR=str(extract))[:3] == ["64-byte", [], expected]
    short_checks(extract)
    assert node(code, DIR=str(extract)) == [
        "48-byte", ["track.txt", "trackinfo.txt", "viewerconfig.dat"], expected,
        hashlib.sha256((extract / "VdrCheckList.dat").read_bytes()).hexdigest()]
    (extract / "viewerConfig.dat").write_bytes(b"a different file")
    assert index_error(extract) == "core.furuno.checkList"
    short_checks(extract, extra=("Track.txt", "TrackInfo.txt"))
    assert index_error(extract) == "core.furuno.checkListFormat"
    (extract / "VdrCheckFile.dat").write_bytes(bytes(49))
    assert index_error(extract) == "core.furuno.checkFormat"


def test_missing_required_blocks_or_metadata_cannot_pass_verification(extract):
    (extract / "block.1.5002").unlink()
    refresh_checks(extract)
    assert index_error(extract) == "core.furuno.checkMissing"
    short_checks(extract)
    assert index_error(extract) == "core.furuno.checkMissing"
    (extract / "VdrCheckList.dat").unlink()
    assert index_error(extract) == "core.furuno.checkMissing"


def test_previous_index_is_bound_to_the_checklist_contents(extract):
    result = node("""run(async()=>{
      const r=await V.indexEntries(entries(DIR),null,{hash}),known=new Map();
      for(const f of r.logs) known.set(f.path,{sha256:f.sha256,furuno:f.furunoBlock});
      const old=structuredClone(known);
      for(const record of old.values()) delete record.furuno.checkListSha256;
      const rechecked=await V.indexEntries(entries(DIR),null,{hash,known:old});
      const files=entries(DIR), metadata=async n=>Buffer.from(await bytes(files.find(e=>e.path.endsWith(n))));
      const list=await metadata('VdrCheckList.dat'),cf=await metadata('VdrCheckFile.dat');
      list[48]^=1;
      nodeCrypto.createHash('md5').update(list).digest().copy(cf,32);
      for(const [name,data] of [['VdrCheckList.dat',list],['VdrCheckFile.dat',cf]])
        files.find(e=>e.path.endsWith(name)).file.arrayBuffer=async()=>Uint8Array.from(data).buffer;
      return [rechecked.reused,await fail(V.indexEntries(files,null,{hash,known}))];
    });""", DIR=str(extract))
    assert result == [0, "core.furuno.checkList"]


def test_audio_that_drifts_from_the_block_times_starts_again_at_a_block(tmp_path):
    made = FX.make_extract(tmp_path, blocks=6, audio_block_s=15.6)
    r = node("""run(async()=>{const r=await V.indexEntries(entries(DIR),null,{hash});
  return {runs:r.furuno.alignment.audio0.map(x=>[x.first_block,x.blocks]),prev:r.audio.V1.map(f=>!!f.prevBlock),
    off:r.audio.V1.map(f=>(f.start-f.furunoBlock.time)/1000)};});""", DIR=made["folder"])
    # Every block holds 0.616 s more sound than time (whole packets): the fourth would be 1.8 s off and is laid out by its own time instead.
    assert r["runs"] == [[5000, 3], [5003, 3]] and r["prev"] == [False, True, True] * 2
    assert r["off"] == pytest.approx([-1.232, -0.616, 0] * 2, abs=0.01)


def test_a_block_that_was_not_filled_only_ends_its_own_run():
    r = node("""const rate=8000,lay=(...seconds)=>F.layoutRuns(seconds.map((s,k)=>({time:k*15000,granules:{a:s*rate}})),rate,'a')
  .map(p=>[p.blocks.length,p.starts.map(t=>t/1000),p.shift_s,p.spread_s]);
console.log(JSON.stringify({whole:lay(15,15,15),last:lay(15,15,8),middle:lay(15,8,15,15),little:lay(15,14.5,15.25,15),more:lay(15.5,15,15)}));""")
    assert r["whole"] == r["last"] == [[3, [0, 15, 30], 0, 0]]
    assert r["middle"] == [[2, [0, 15], 0, 0], [2, [30, 45], 0, 0]]
    # Within the limit the blocks stay one run, end to end and never later than their times.
    assert r["little"] == [[4, [0, 15, 29.5, 44.75], 0, 0.5]] and r["more"] == [[3, [-0.5, 15, 30], -0.5, 0.5]]


def test_gz_named_blocks_and_mixed_sources(tmp_path):
    made = FX.make_extract(tmp_path, blocks=2, gz_suffix=True)
    r = node("""run(async()=>{const r=await V.indexEntries(entries(DIR),null,{hash});
  const jrc={path:'Ship/Internal_Storage/audio/202610230900/A1_record.dat',size:1,file:null};
  return {names:r.audio.M1.map(f=>f.name),mixed:await fail(V.indexEntries(entries(DIR).concat([jrc]),null,{hash})),
    twoFolders:await fail(V.indexEntries(entries(DIR).concat(entries(DIR,'Other/')),null,{hash}))};});""", DIR=made["folder"])
    assert r["names"] == ["block.1.5000.gz", "block.1.5001.gz"]
    assert r["mixed"] == "core.vdr.multipleRoots" and r["twoFolders"] == "core.vdr.multipleRoots"


def test_stitch_puts_the_previous_last_packet_before_this_block(made):
    r = node("""run(async()=>{
  const read=async n=>(await F.readBlock(new Uint8Array(fs.readFileSync(path.join(DIR,n))),n,+n.split('.')[2])).get('audio0');
  const prev=F.oggInfo(await read('block.1.5001'),'p'),cur=F.oggInfo(await read('block.1.5002'),'c');
  const s=F.stitch(cur,prev.packets[prev.packets.length-1].data),o=F.oggInfo(s,'s');
  return {granule:[cur.granule,o.granule],packets:[cur.packets.length,o.packets.length],complete:prev.complete,
    seq:o.pages.every((p,i)=>p.seq===i),borrowed:Buffer.from(o.packets[3].data).equals(Buffer.from(prev.packets[prev.packets.length-1].data)),
    headers:[0,1,2].every(i=>Buffer.from(o.packets[i].data).equals(Buffer.from(cur.packets[i].data)))};
});""", DIR=made["folder"])
    assert r["granule"][0] == r["granule"][1] == made["chunks"]["audio0"][2]["samples"]
    assert r["packets"][1] == r["packets"][0] + 1 and r["complete"] and r["seq"] and r["borrowed"] and r["headers"]


def test_stream_list_combines_the_configured_inputs_with_what_actually_arrived(made):
    r = node("""run(async()=>{
  const r=await V.indexEntries(entries(DIR),null,{hash}),recs=[];
  for(const l of r.logs)recs.push(...(await F.readBlockData(await bytes(l),l)).records);
  const inv=await F.readInventory(r.furuno.config_block,hash);
  return {inv,members:r.furuno.members,hidden:JSON.stringify(inv).includes(HIDDEN),
    changed:await fail(F.readInventory({...r.furuno.config_block,sha256:'0'.repeat(64)},hash)),
    summary:V.streamSummary(recs).map(o=>({port:o.port,count:o.count,types:o.types,uses:o.uses,bad:o.bad_checksum,first:o.first}))};
});""", DIR=made["folder"], HIDDEN=FX.HIDDEN)
    inv = r["inv"]
    assert inv["nmea"] == [
        {"key": "c1", "kind": "serial", "number": 1, "name": "Synthetic GPS", "equipment": "SYNTHETIC SYN-SER1", "category": "Serial"},
        {"key": "c2", "kind": "serial", "number": 2, "name": "Synthetic gyro", "equipment": "SYNTHETIC SYN-SER2", "category": "Serial"},
        {"key": "c3", "kind": "serial", "number": 3, "name": "Synthetic echo sounder", "equipment": "SYNTHETIC SYN-SER3", "category": "Serial"},
        {"key": "d5", "kind": "lan", "number": 5, "name": "Synthetic steering", "equipment": "SYNTHETIC SYN-SEN5", "category": "Sensor(LAN)"}]
    assert [d["name"] for d in inv["digital"]] == ["Synthetic fire zone 1", "Synthetic fire zone 2", "Synthetic bilge"]
    assert inv["digital"][2]["category"] == "Safety: WATER-INGRESS"
    # Active analog inputs with their equipment and data names, and the two calibration points where the calibration is on.
    assert inv["analog"] == [
        {"id": 2, "name": "SYN-ANA2 / Synthetic rudder indicator", "category": "Analog", "unit": "deg", "scale": [[0, 0], [4, 20]]},
        {"id": 3, "name": "SYN-ANA3 / Synthetic tank gauge", "category": "Analog", "unit": "", "scale": None}]
    # The recorded labels for state 1 and 0 come with each digital input.
    assert [(d["on"], d["off"]) for d in inv["digital"]] == [("Closed", "Opened"), ("Closed", "Opened"), ("Alarm", "Normal")]
    assert inv["image"] == [{"id": 1, "name": "Radar1"}, {"id": 2, "name": "Radar2"}]
    assert inv["screens"] == [{"id": n, "name": name, "equipment": f"SYNTHETIC SYN-IMA{n}"} for n, name in ((1, "R1"), (2, "E1"), (6, "E2"))]
    # Software versions from the version member of the same block; values that do not look like a version are left out.
    assert inv["versions"] == [{"name": "Synthetic program", "value": "0000000-00.01"}]
    # Vessel identity is in the configuration but never read into the list; a changed block still stops reading.
    assert r["hidden"] is False and r["changed"] == "core.stream.hashMismatch"
    assert r["members"] == {n: 6 for n in ("alarmblock", "audio0", "audio1", "configure", "radar0_0", "radar1_1", "serial", "sporadic", "vdr_version")}
    by = {o["port"]: o for o in r["summary"]}
    assert list(by) == ["c1", "c2", "d5", "d7", "d9"] and all(o["bad"] == 0 for o in by.values())
    assert by["c1"]["types"] == [["GPRMC", 90]] and by["c1"]["uses"] == ["position", "sog", "clock"]
    assert by["c2"]["types"] == [["HEHDT", 90]] and by["c2"]["uses"] == ["heading"]
    assert by["d5"]["types"] == [["AGRSA", 90], ["AGHTD", 6], ["AGROR", 6], ["RCETL", 6]] and by["d5"]["uses"] == ["steering", "telegraph"]
    assert by["d9"]["types"][:2] == [["RCETL", 12], ["RAEVE", 6]] and by["d9"]["uses"] == ["telegraph", "rot", "wind", "depth", "events", "alerts"]
    assert by["d7"]["types"] == [["VDVLW", 6]] and by["d7"]["uses"] == []
    assert by["c1"]["first"] == made["block_times_ms"][0] + 120



def test_vdr_alarm_log_takes_the_block_date_and_skips_lines_it_cannot_place():
    start = 1_793_577_590_000          # 23:59:50 UTC: the log crosses midnight within the block
    lines = ["026/10/01/23/59/55/250/1:<1f4,1000d9,67>:10:0x8000:0x0:0x0|Alert|INPUT LOST|900001,1|I:active (Indication)|Indication|",
             "026/10/01/00/00/02/000/2:<1f4,1000d9,67>:10:0x8000:0x0:0x0|Alert|INPUT LOST|900001,1|N:normal|Indication|",
             "026/10/01/12/00/00/000/3:<1f4,1000d9,67>:10:0x8000:0x0:0x0|Alert|FAR FROM THE BLOCK|900002,1|N:normal|Caution|",
             "not an alarm line", ""]
    r = node("console.log(JSON.stringify(F.parseAlarmText(TEXT,START)));", TEXT="\r\n".join(lines), START=start)
    assert r["skipped"] == 2
    assert r["alarms"] == [
        {"t": start + 5250, "category": "Alert", "text": "INPUT LOST", "id": "900001", "instance": "1", "code": "I", "state": "active (Indication)", "priority": "Indication"},
        {"t": start + 12000, "category": "Alert", "text": "INPUT LOST", "id": "900001", "instance": "1", "code": "N", "state": "normal", "priority": "Indication"}]


def test_block_data_carries_the_alarm_log_and_conning_sentences(made):
    r = node("""run(async()=>{
  const r=await V.indexEntries(entries(DIR),null,{hash}),recs=[],alarms=[];
  for(const l of r.logs){const d=await F.readBlockData(await bytes(l),l);recs.push(...d.records);alarms.push(...d.alarms.map(a=>({...a,block:l.blockId})));}
  const c=V.conningSeries(recs);
  return {alarms,values:Object.fromEntries(Object.entries(c.values).map(([k,v])=>[k,v.length])),events:c.events.map(e=>[e.kind,e.t])};
});""", DIR=made["folder"])
    t = made["block_times_ms"]
    assert [(a["t"], a["code"], a["state"], a["block"]) for a in r["alarms"]] == [
        (t[2] + 5000, "I", "active (Indication)", made["block_ids"][2]), (t[4] + 5000, "N", "normal", made["block_ids"][4])]
    assert r["values"] == {"rudder": 90, "order": 6, "steer": 6, "telegraph": 18, "thruster": 0, "rpm": 0, "prc": 0, "rot": 6, "wind": 12, "depth": 12,
                           # HTD field 17, the vessel heading the autopilot reports
                           "instrumentHeading": 6}
    # The first order and the first answers of the two telegraphs are events as well (#316).
    assert r["events"] == [["eve", t[0] + 2040], ["etl", t[0] + 14500], ["etl", t[0] + 14600], ["etl", t[0] + 14700],
                           ["alr", t[1] + 3000], ["alf", t[2] + 3100], ["etl", t[2] + 14600], ["steer", t[3] + 600],
                           ["alr", t[3] + 3000], ["alr", t[4] + 3000], ["alf", t[4] + 3100], ["etl", t[4] + 14700], ["alf", t[5] + 3200], ["alf", t[5] + 3250], ["alc", t[5] + 3300]]

def test_stream_summary_counts_checksums_unrecognized_lines_and_jrc_port_numbers():
    r = node("""console.log(JSON.stringify(V.streamSummary([
  {t:5,port:258,s:'$GPGGA,1*00'},{t:1,port:258,s:'$GPZDA,x'},{t:3,port:7,s:'not nmea'},{t:2,port:7,s:'!AIVDO,1,1,,A,x,0'},
  {t:4,port:7,s:'$PFEC,GPatt'},{t:9,port:null,s:'$HETHS,1,A'},{t:NaN,port:7,s:'$GPRMC'}])));""")
    assert [o["port"] for o in r] == [7, 258, None]
    assert r[0] == {"port": 7, "count": 3, "first": 2, "last": 4, "types": [["AIVDO", 1], ["PFEC", 1]], "bad_checksum": 0, "unrecognized": 1, "uses": ["ais"], "datum": None, "utc": []}
    assert r[1]["bad_checksum"] == 1 and r[1]["uses"] == ["position", "clock"] and r[1]["types"] == [["GPGGA", 1], ["GPZDA", 1]]
    assert r[2]["uses"] == ["heading"]



def test_stream_summary_compares_vdr_time_with_the_utc_in_gps_sentences_and_finds_jumps():
    # VDR time minus the UTC written in the sentence, per source and type. Only valid fixes with good checksums count;
    # GGA has no date, so the nearest day is taken (here across midnight). Jumps are changes that last 30 sentences.
    r = node("""
const ck=b=>{let x=0;for(const c of b)x^=c.charCodeAt(0);return x.toString(16).toUpperCase().padStart(2,'0')};
const S=b=>'$'+b+'*'+ck(b), p=n=>String(n).padStart(2,'0');
const T0=Date.UTC(2026,9,23,23,58,0), recs=[];
const hms=(ms)=>{const d=new Date(ms);return p(d.getUTCHours())+p(d.getUTCMinutes())+p(d.getUTCSeconds())+'.'+p(Math.floor(d.getUTCMilliseconds()/10))};
const dmy=(ms)=>{const d=new Date(ms);return p(d.getUTCDate())+p(d.getUTCMonth()+1)+p(d.getUTCFullYear()%100)};
for(let i=0;i<240;i++){
  const t=T0+i*1000+500, jump=i>=120?2000:0;          // VDR clock 0.9 s behind; from sentence 120 on, 2 s further behind
  const u=t+900+jump;
  recs.push({t,port:3,s:S('GPRMC,'+hms(u)+',A,2500.000,N,12130.000,E,8.0,45.0,'+dmy(u)+',,,A')});
  recs.push({t,port:3,s:S('GPGGA,'+hms(u-30000)+',2500.000,N,12130.000,E,1,08,1.0,10.0,M,,M,,')});   // GGA 30 s behind ZDA-like times
  recs.push({t,port:4,s:S('GPZDA,'+hms(t-300)+','+dmy(t-300).slice(0,2)+','+dmy(t-300).slice(2,4)+',20'+dmy(t-300).slice(4)+',,')});
}
recs.push({t:T0,port:3,s:S('GPRMC,235900.00,V,2500.000,N,12130.000,E,0,0,231026,,,N')});   // not valid
recs.push({t:T0,port:3,s:'$GPRMC,235900.00,A,2500.000,N,12130.000,E,0,0,231026,,,A*00'});   // bad checksum
recs.push({t:T0,port:3,s:S('GPGGA,235900.00,2500.000,N,12130.000,E,0,08,1.0,10.0,M,,M,,')});  // no fix
recs.push({t:T0,port:5,s:S('GPGLL,2500.000,N,12130.000,E,235800.00,A,A')});
console.log(JSON.stringify(V.streamSummary(recs).map(o=>({port:o.port,uses:o.uses,utc:o.utc}))));""")
    by = {o["port"]: o for o in r}
    rmc, gga = by[3]["utc"]
    assert rmc["type"] == "RMC" and rmc["n"] == 240 and rmc["p05_s"] == -2.9 and rmc["p95_s"] == -0.9
    t0 = int(datetime(2026, 10, 23, 23, 58, tzinfo=timezone.utc).timestamp() * 1000)
    assert rmc["median_s"] == -0.9 and rmc["steps"] == [{"t": t0 + 120_500, "delta_s": -2}]
    assert gga["type"] == "GGA" and gga["n"] == 240 and gga["steps"] == rmc["steps"]
    assert gga["median_s"] - rmc["median_s"] == pytest.approx(30, abs=0.01)
    assert by[4]["utc"] == [{"type": "ZDA", "n": 240, "median_s": 0.3, "p05_s": 0.3, "p95_s": 0.3, "steps": []}]
    assert by[5]["utc"] == [{"type": "GLL", "n": 1, "median_s": 0, "p05_s": 0, "p95_s": 0, "steps": [], "resolution_s": 1}]
    assert by[3]["uses"] == ["position", "sog", "clock"] and by[5]["uses"] == ["clock"]


def test_clock_check_reports_a_gps_week_rollover_of_the_sentence_date():
    # An older receiver whose 10-bit week counter has wrapped dates its sentences 1024 weeks early; the time of day is
    # right. The median is kept as measured; the weeks and the difference left after removing them are added.
    r = node("""
const ck=b=>{let x=0;for(const c of b)x^=c.charCodeAt(0);return x.toString(16).toUpperCase().padStart(2,'0')};
const S=b=>'$'+b+'*'+ck(b), p=n=>String(n).padStart(2,'0'), W=1024*7*86400000;
const T0=Date.UTC(2026,9,23,12,0,0), recs=[];
for(let i=0;i<60;i++){
  const t=T0+i*1000, u=t+800, d=new Date(u-W), e=new Date(u-W-3*86400000);
  const hms=p(d.getUTCHours())+p(d.getUTCMinutes())+p(d.getUTCSeconds())+'.'+p(Math.floor(d.getUTCMilliseconds()/10));
  recs.push({t,port:69,s:S('GPZDA,'+hms+','+p(d.getUTCDate())+','+p(d.getUTCMonth()+1)+','+d.getUTCFullYear()+',00,00')});
  recs.push({t,port:70,s:S('GPZDA,'+hms+','+p(e.getUTCDate())+','+p(e.getUTCMonth()+1)+','+e.getUTCFullYear()+',00,00')});   // 1024 weeks and 3 days: not a rollover
}
console.log(JSON.stringify(V.streamSummary(recs).map(o=>({port:o.port,utc:o.utc}))));""")
    by = {o["port"]: o["utc"][0] for o in r}
    weeks = 1024 * 7 * 86400
    assert by[69] == {"type": "ZDA", "n": 60, "median_s": pytest.approx(weeks - 0.8), "p05_s": pytest.approx(weeks - 0.8),
                      "p95_s": pytest.approx(weeks - 0.8), "steps": [], "resolution_s": 1, "rollover_weeks": 1024, "rest_s": -0.8}
    assert "rollover_weeks" not in by[70] and by[70]["median_s"] == pytest.approx(weeks + 3 * 86400 - 0.8)


def test_clock_check_with_whole_second_times_ignores_flips_within_one_second():
    # VDR time in whole seconds: a clock drifting across the half second flips between two offsets 1 s apart (here the
    # sentence times carry .06 s, as one real GLL source does); that is not a step. A 3 s change is.
    r = node("""
const ck=b=>{let x=0;for(const c of b)x^=c.charCodeAt(0);return x.toString(16).toUpperCase().padStart(2,'0')};
const S=b=>'$'+b+'*'+ck(b), p=n=>String(n).padStart(2,'0');
const T0=Date.UTC(2026,9,23,12,0,0), recs=[];
const rmc=(u)=>{const d=new Date(u);return S('GPRMC,'+p(d.getUTCHours())+p(d.getUTCMinutes())+p(d.getUTCSeconds())+'.06,A,2500.000,N,12130.000,E,8.0,45.0,'+p(d.getUTCDate())+p(d.getUTCMonth()+1)+'26,,,A')};
for(let i=0;i<400;i++){ const t=T0+i*1000, off=i<150?8000:i<250?(i%3?9000:8000):9000; recs.push({t,port:1,s:rmc(t-off)}); }
for(let i=0;i<200;i++){ const t=T0+i*1000, off=i<100?8000:11000; recs.push({t,port:2,s:rmc(t-off)}); }
console.log(JSON.stringify(V.streamSummary(recs).map(o=>({port:o.port,utc:o.utc[0]}))));""")
    by = {o["port"]: o["utc"] for o in r}
    assert by[1]["resolution_s"] == 1 and by[1]["steps"] == [] and by[1]["p05_s"] == 7.94 and by[1]["p95_s"] == 8.94
    assert by[2]["resolution_s"] == 1 and [x["delta_s"] for x in by[2]["steps"]] == [3]


def test_stream_summary_checks_each_sources_geodetic_datum_against_wgs84():
    # The map is drawn in WGS84; a GPS set to another datum, or reporting an offset, must not pass silently.
    r = node("""console.log(JSON.stringify(V.streamSummary([
  {t:1,port:3,s:'$GPDTM,W84,,0.0,N,0.0,E,+0.0,W84*6F'},{t:2,port:3,s:'$GPDTM,W84,,0.0,N,0.0,E,0.0,W84'},
  {t:1,port:4,s:'$GPDTM,999,,0.0832,S,0.1200,E,0.0,W84'},
  {t:1,port:5,s:'$GPDTM,W84,,0.0,N,0.0,E,0.0,'},{t:1,port:6,s:'$GPGGA,1'},
  {t:1,port:7,s:'$GPDTM,W84,,0.0,N,0.0,E,0.0,W84'},{t:2,port:7,s:'$GPDTM,W8\u00c6,,0.0,N,0.0,E,0.0,W84'},{t:3,port:7,s:'$GPDTM,999,,0.0,N,0.0,E,0.0,W84*00'}])));""")
    by = {o["port"]: o for o in r}
    # Line noise: a DTM with a wrong checksum or a datum field that is not a code does not count.
    assert by[7]["datum"] == {"local": ["W84"], "reference": ["W84"], "offset": False, "wgs84": True} and by[7]["bad_checksum"] == 1
    assert by[3]["uses"] == ["datum"] and by[3]["datum"] == {"local": ["W84"], "reference": ["W84"], "offset": False, "wgs84": True}
    assert by[4]["datum"] == {"local": ["999"], "reference": ["W84"], "offset": True, "wgs84": False}
    assert by[5]["datum"]["wgs84"] is True and by[6]["datum"] is None

def test_source_index_keeps_every_line_as_received_grouped_by_source_in_time_order():
    r = node("""console.log(JSON.stringify(V.sourceIndex([
  {t:5,port:258,s:'$GPGGA,1*00'},{t:1,port:258,s:'$GPZDA,x'},{t:3,port:7,s:'not nmea'},{t:3,port:7,s:'second at 3'},
  {t:2,port:'7',s:'$GPRMC'},{t:9,port:null,s:'$HETHS,1,A'},{t:NaN,port:7,s:'no time'},{t:4,port:'d9',s:'$RCETL'},{t:4,port:'c10',s:'a'},{t:4,port:'c2',s:'b'}])));""")
    # Number 7 and text "7" are different sources; a line without a usable time is left out; equal times keep their order.
    # Same order as the stream list: by prefix, then number (so text "7" sits beside number 7), untagged last.
    assert [g["port"] for g in r] == [7, "7", 258, "c2", "c10", "d9", None], r
    by = {json.dumps(g["port"]): g for g in r}
    assert by["7"] == {"port": 7, "t": [3, 3], "s": ["not nmea", "second at 3"]}
    assert by["258"] == {"port": 258, "t": [1, 5], "s": ["$GPZDA,x", "$GPGGA,1*00"]} and by['"7"']["s"] == ["$GPRMC"]
    assert by["null"]["s"] == ["$HETHS,1,A"]


READ_ALL = """
const r=await V.indexEntries(entries(DIR),null,{hash}),out=[];
for(const b of r.furunoBlocks){b.block.sha256=await hash(await b.block.file.arrayBuffer());out.push({b,...await F.readBlockData(await bytes({file:b.block.file}),b)});}
"""


def test_packed_times_decode_to_utc_seconds():
    times = [0, 631_152_000_000, 1_790_000_123_000, 2_524_607_999_000]   # 1970 is before the 1990 base, so skip it
    r = node("console.log(JSON.stringify(P.map(v=>F.packedTime(v))));", P=[FX.packed(t) for t in times[1:]])
    assert r == times[1:]
    assert node("console.log(JSON.stringify([F.packedTime(0x0fffffff),F.packedTime(31<<17)]));") == [None, None]


def test_radar_frames_and_digital_states_are_read_from_every_block(made):
    r = node("""run(async()=>{""" + READ_ALL + """
  return {blocks:r.furunoBlocks.map(b=>[b.blockId,b.start,b.serial]),
    frames:out.map(o=>o.radar.map(f=>({member:f.member,at:f.time-o.b.start,recv:f.recv-o.b.start,placeholder:f.placeholder,active:f.active,
      size:[f.width,f.height],source:f.source,location:f.location,length:f.length}))),
    errors:out.flatMap(o=>o.errors),records:out.map(o=>o.records.length),
    timeline:[...F.digitalTimeline(out.flatMap(o=>o.digital))].map(([id,s])=>[id,s.map(x=>[x.time,x.state])])};
});""", DIR=made["folder"])
    t = made["block_times_ms"]
    assert r["blocks"] == [[b, s, True] for b, s in zip(made["block_ids"], t)]
    assert r["errors"] == [] and r["records"] == [57, 58, 58, 58, 59, 61]   # alerts in blocks 2-6 (see furuno_fixture.serial)
    first, third = r["frames"][0], r["frames"][2]
    assert first[0] == {"member": "radar0_0", "at": 4250, "recv": 5000, "placeholder": False, "active": "yes", "size": [96, 60],
                        "source": "SYN-RADAR.1", "location": "SYNTHETIC X-BAND", "length": len(made["images"]["radar0_0"])}
    # "No Input": no Time line, so the frame takes the receive time; still a JPEG, flagged as a placeholder.
    assert first[1]["member"] == "radar1_1" and first[1]["placeholder"] and first[1]["at"] == 15000 and first[1]["size"] == [80, 60]
    assert third[0]["active"] == "standby" and third[1] == {**third[1], "at": 7000, "placeholder": False}
    # Each block repeats the state carried in with its last-change time; changes inside a block are chained.
    # Inputs 4 (inactive) and 5 (not configured) are not valid records and are left out.
    assert r["timeline"] == [[cid, [list(x) for x in hist]] for cid, hist in sorted(FX.DIGITAL_HISTORY.items())]


def test_same_second_changes_follow_chain_then_ignore_carried_snapshots(extract):
    t = FX.MS0
    history = {**FX.DIGITAL_HISTORY, 1: [(t - 10000, 0), (t + 19000, 1), (t + 19000, 0)]}
    for i in range(6):
        def update(m, i=i):
            m[f"sporadic.{5000+i}"] = FX.sporadic(t + i * 15000, history)
            if i >= 2:
                m[f"configure.{5000+i}"] = FX.configure().replace(b"Closed", b"New position")
            if not i:
                m["serial.5000"] += b"<d9,100005,1>|bad\nunknown\n"
        rewrite_block(extract, f"block.1.{5000+i}", update)
    result = node("""run(async()=>{""" + READ_ALL + """
      const t=r.furunoBlocks[0].start;
      const known=new Map(r.logs.map(f=>[f.path,{sha256:f.sha256,furuno:f.furunoBlock}]));
      const cached=await V.indexEntries(entries(DIR),null,{hash,known});
      return {history:F.digitalTimeline(out.flatMap(o=>o.digital)).get(1),
        ambiguous:F.digitalTimeline([{id:1,state:1,time:1},{id:1,state:0,time:1}]).get(1).every(x=>x.uncertain),
        labels:[r,cached].map(cls=>[29999,30000].map(dt=>F.digitalConfigAt(cls.furuno,t+dt)[0].on)),
        skipped:out[0].serialSkipped,ports:out[0].serialSkippedBySource};
    });""", DIR=str(extract))
    assert result["history"] == [{"time": ms, "state": value} for ms, value in history[1]]
    assert result["ambiguous"] is True
    assert result["labels"] == [["Closed", "New position"]] * 2
    assert result["skipped"] == 2 and result["ports"] == {"d5": 1, "unknown": 1}


def test_fresh_store_verifies_both_blocks_even_when_pcm_is_cached(made):
    result = node("""run(async()=>{
      global.DSP=require(SOURCE+'/dsp.js');
      const S=require(SOURCE+'/stream.js'), r=await V.indexEntries(entries(DIR),null,{hash});
      const f=r.audio.M1[2];
      let decodes=0;
      global.OfflineAudioContext=class{async decodeAudioData(){decodes++;
        return {numberOfChannels:2,sampleRate:f.rate,length:f.samples,getChannelData:()=>new Float32Array(f.samples)};}};
      const open=()=>S.createStore({audio:r.audio,W0:f.start+200,W1:f.start+1200});
      const first=open();await first.readRange('M1',0,1);
      const again=open();await again.readRange('M1',0,1);
      const changed=async (block,missing)=>{
        const original=block.file.arrayBuffer;
        block.file.arrayBuffer=async()=>{
          if(missing)throw Error('synthetic missing');
          const raw=new Uint8Array(await original());raw[10]^=1;return raw.buffer;
        };
        const store=open();
        try{return [await fail(store.readRange('M1',0,1)),store.channels.M1.sources[0].verified,
          store.exportCoverage('M1').covered_samples];}
        finally{block.file.arrayBuffer=original;}
      };
      const failures=[];
      for(const block of [f.block,f.prevBlock]){
        failures.push(await changed(block,false),await changed(block,true));
      }
      return [decodes,again.exportCoverage('M1').verified_blocks.map(b=>b.block_id).sort(),failures];
    });""", SOURCE=SRC, DIR=made["folder"])
    assert result == [1, [5001, 5002], [["core.stream.hashMismatch", False, 0], ["core.furuno.read", False, 0]] * 2]


def test_an_attempt_to_decode_that_fails_spoils_only_the_input_it_was_made_for(made):
    # The two inputs of a pair are in one file, which is decoded once for both. The decoder of the browser can fail once and work the next time.
    result = node("""run(async()=>{
      global.DSP=require(SOURCE+'/dsp.js');
      const r=await V.indexEntries(entries(DIR),null,{hash}), [a,b]=[r.audio.M1[0],r.audio.M2[0]];
      const data=(await F.readMembers(a.block,hash)).members.get(a.member);
      let decodes=0, bad=n=>n===1;
      global.OfflineAudioContext=class{async decodeAudioData(){if(bad(++decodes))throw Error('synthetic');
        return {numberOfChannels:2,sampleRate:a.rate,length:a.samples,getChannelData:()=>new Float32Array(a.samples)};}};
      const both=async()=>[...(await Promise.allSettled([F.decodeRecord(a,data),F.decodeRecord(b,data)])).map(x=>x.reason?.i18nKey||x.status),decodes];
      const once=await both(); decodes=0; bad=()=>false; const again=await both(); decodes=0;
      const other=[r.audio.M1[1],r.audio.M2[1]].map(f=>({...f,prevBlock:null})), next=(await F.readMembers(other[0].block,hash)).members.get(other[0].member); bad=()=>true;
      return {pair:[a.member===b.member,a.side,b.side],once,again,damaged:[...(await Promise.allSettled(other.map(f=>F.decodeRecord(f,next)))).map(x=>x.reason?.i18nKey),decodes]};
    });""", SOURCE=SRC, DIR=made["folder"])
    assert result["pair"] == [True, 0, 1]
    assert result["once"] == ["core.furuno.decode", "fulfilled", 2] and result["again"] == ["fulfilled", "fulfilled", 0]
    assert result["damaged"] == ["core.furuno.decode"] * 2 + [2]                       # what no attempt can decode is told for both


def test_charts_in_use_go_with_the_screen_of_the_same_input(made, extract):
    first = [("SY200001", "8/20250101", "4/20250301")]
    second = [("SY200002", "3/20240801", "2/20250101"), ("SY200003", "7/20250301", "")]
    for i, (name, bid, t) in enumerate(zip(made["blocks"], made["block_ids"], made["block_times_ms"])):
        def change(m, i=i, bid=bid, t=t):
            m[f"attachedinfo0.{bid}"] = FX.attached(t, None)                       # a radar input: NoInput
            m[f"attachedinfo1.{bid}"] = (FX.attached(t - 400_000, None, text="identification: synthetic\r\n") if i == 4
                                         else FX.attached(t - 400_000, first if i < 3 else second))
            m[f"attachedinfo5.{bid}"] = FX.attached(t + 3000, first)               # an input without a screen
        rewrite_block(extract, name, change)
    r = node("""run(async()=>{""" + READ_ALL + """
  return {frames:out.map(o=>o.radar.map(f=>[f.member,f.charts.map(c=>c.id)])),errors:out.flatMap(o=>o.errors),
    inputs:out.map(o=>o.charts.map(c=>[c.input,c.time,c.charts.map(x=>x.id)])),
    one:out[5].radar.find(f=>f.member==='radar1_1').charts};
});""", DIR=str(extract))
    ids = lambda charts: [c[0] for c in charts]
    # Each block keeps the charts current then; they go with the screen whose member ends in the same input number.
    # NoInput and text that is not a chart list add nothing to a screen, and none of it is an error.
    assert r["errors"] == []
    assert r["frames"] == [[["radar0_0", []], ["radar1_1", ids(first) if i < 3 else [] if i == 4 else ids(second)]] for i in range(6)]
    assert r["one"] == [{"id": c, "edition": e, "update": u} for c, e, u in second]
    # Every input by itself with the time of receipt, also the one without a screen; what is not a chart list is not there.
    assert r["inputs"] == [[[0, t, []], *([] if i == 4 else [[1, t - 400_000, ids(first if i < 3 else second)]]), [5, t + 3000, ids(first)]]
                           for i, t in enumerate(made["block_times_ms"])]


def test_a_radar_image_is_read_again_only_from_the_same_unchanged_block(made):
    r = node("""run(async()=>{""" + READ_ALL + """
  const o=out[1],f={...o.radar[0],path:o.b.path,block:o.b.block,blockStart:o.b.start};
  const blob=await F.radarImage(f,hash),buf=Buffer.from(await blob.arrayBuffer());
  return {type:blob.type,hex:buf.toString('hex'),
    changed:await fail(F.radarImage({...f,block:{...f.block,sha256:'0'.repeat(64)}},hash)),
    other:await fail(F.radarImage({...f,time:f.time+1000},hash))};
});""", DIR=made["folder"])
    assert r["type"] == "image/jpeg" and bytes.fromhex(r["hex"]) == made["images"]["radar0_0"]
    assert r["changed"] == "core.stream.hashMismatch" and r["other"] == "core.stream.indexMismatch"


def _radar_variants(members):
    good = members["radar0_0.5001"]
    members["radar0_0.5001"] = good[:-2]                                       # cut short: no JPEG end marker
    far = bytearray(good)
    at = far.index(b"Time: ") + 6
    far[at:at + 3] = b"Thu"                                                   # weekday is not checked …
    year = far.index(b" 20", at) + 1
    far[year:year + 4] = b"2031"                                              # … and a year off is no time of the picture
    members["radar1_1.5001"] = bytes(far)
    sp = bytearray(members["sporadic.5001"])
    struct.pack_into("<H", sp, 64 + 2, struct.unpack_from("<H", sp, 64 + 2)[0] + 1)   # counts no longer add up to N
    members["sporadic.5001"] = bytes(sp)


def test_damaged_radar_or_input_records_are_reported_and_the_rest_still_reads(extract):
    rewrite_block(extract, "block.1.5001", _radar_variants)
    def chain_backwards(members):
        sp = bytearray(members["sporadic.5003"])
        n = struct.unpack_from("<I", sp, 4)[0]
        first = struct.unpack_from("<I", sp, 96 + 8 * n + 4 * 1)[0]          # input 1's record
        struct.pack_into("<I", sp, first, 0x40000000 | 96)                     # link points back into the header
        members["sporadic.5003"] = bytes(sp)
    rewrite_block(extract, "block.1.5003", chain_backwards)
    r = node("""run(async()=>{""" + READ_ALL + """
  return out.map(o=>({id:o.b.blockId,records:o.records.length,radar:o.radar.map(f=>f.member),clock:o.radar.map(f=>f.noTime?[f.time-f.recv,f.ownTime-f.recv>300*86400000]:null),digital:o.digital&&o.digital.length,
    errors:o.errors.map(e=>[e.kind,e.error.i18nKey])}));
});""", DIR=str(extract))
    by = {o["id"]: o for o in r}
    assert by[5001]["records"] == 58 and by[5001]["radar"] == ["radar1_1"] and by[5001]["digital"] is None
    assert by[5001]["clock"] == [[0, True]]                                    # shown at the time of receipt, with its own beside it
    assert sorted(by[5001]["errors"]) == [["radar", "core.furuno.radar"], ["sporadic", "core.furuno.sporadic"]]
    assert by[5003]["errors"] == [["sporadic", "core.furuno.sporadic"]] and by[5003]["radar"] == ["radar0_0", "radar1_1"]
    assert all(by[b]["errors"] == [] for b in (5000, 5002, 5004, 5005))
