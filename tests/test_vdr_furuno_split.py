"""FURUNO per-stream exports (one file per content item and block, 16-bit PCM audio), with synthetic exports made by
scripts/vdr_review/furuno_fixture.py make_split_extract."""
import hashlib
import json
import shutil
import struct
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import furuno_fixture as FX  # noqa: E402

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is required")

HELPERS = """
const fs=require('fs'),path=require('path'),nodeCrypto=require('node:crypto');
global.DSP=require(SRC+'/dsp.js');
const V=require(SRC+'/vdr.js'),F=require(SRC+'/furuno.js'),S=require(SRC+'/stream.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
let reads=0;
function entries(dir){const prefix='Case/'+path.basename(dir)+'/';
  return fs.readdirSync(dir).sort().map(n=>{const p=path.join(dir,n),st=fs.statSync(p);
    return {path:prefix+n,size:st.size,file:{size:st.size,lastModified:st.mtimeMs,
      arrayBuffer:async()=>{reads++;const b=fs.readFileSync(p);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);}}};});}
const index=(dir,known)=>V.indexEntries(entries(dir),null,{hash,known});
// What the app keeps in its folder index for each file (see indexFiles in local.js).
function kept(r){const files={};
  for(const f of Object.values(r.audio).flat())files[f.path]={sha256:f.sha256};
  for(const l of r.logs)files[l.path]={sha256:l.sha256};
  for(const f of r.furunoFiles)files[f.path]={sha256:f.sha256,furuno:f.info};
  return new Map(Object.entries(JSON.parse(JSON.stringify(files))));}
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const run=f=>f().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    return FX.make_split_extract(tmp_path_factory.mktemp("furuno_split"))


@pytest.fixture
def export(made, tmp_path):
    """A private copy of the synthetic export that a test may change."""
    folder = tmp_path / Path(made["folder"]).name
    shutil.copytree(made["folder"], folder)
    return folder


def name(member, block_id):
    return f"{member}.{FX.TRACK}.{block_id:09d}"


def refresh_checks(folder: Path):
    """Recompute the check files for the files that are still there, as FURUNO would (text-mode MD5)."""
    raw = (folder / "VdrCheckList.dat").read_bytes()
    out = b""
    for o in range(0, len(raw), 64):
        n = raw[o:o + 48].rstrip(b"\0").decode()
        p = folder / n
        out += raw[o:o + 48] + (hashlib.md5(FX.text_mode(p.read_bytes())).digest() if p.exists() else raw[o + 48:o + 64])
    (folder / "VdrCheckList.dat").write_bytes(out)
    (folder / "VdrCheckFile.dat").write_bytes(b"".join(hashlib.md5(FX.text_mode((folder / n).read_bytes())).digest()
                                                       for n in FX.CHECKED[:3]))


def index_error(folder):
    return node("run(async()=>fail(index(DIR)));", DIR=str(folder))


def test_per_stream_names_are_recognized_and_routed_to_furuno():
    paths = ["X/audio0.1.000005000", "X/radar1.1.5", "X/configure.2.123456789", "X/alarmblock.1.7", "X/sporadic.1.7",
             "X/serial.1.7", "X/audio.1.5", "X/serial.1", "X/radar0_0.1.5", "X/audio0.1.5.bak"]
    assert node("console.log(JSON.stringify(P.map(V.recognizedPath)));", P=paths) == [True] * 6 + [False] * 4


def test_index_lays_each_pcm_file_end_to_end_and_reports_the_text_mode_check(made):
    r = node("""run(async()=>{
  const r=await index(DIR);
  return {channels:Object.keys(r.audio).sort(),info:r.channelInfo,furuno:r.furuno,logs:r.logs.map(l=>[l.start,l.blockId]),
    skipped:r.skipped.map(p=>p.split('/').pop()),blocks:r.furunoBlocks.map(b=>[b.blockId,b.members.map(m=>m.member).sort()]),
    files:r.furunoFiles.length,
    records:Object.fromEntries(Object.entries(r.audio).map(([ch,a])=>[ch,a.map(f=>({start:f.start,samples:f.samples,duration:f.duration,
      rate:f.rate,codec:f.codec,member:f.member,block:f.blockId,sha:/^[0-9a-f]{64}$/.test(f.sha256)}))]))};
});""", DIR=made["folder"])
    # Active inputs only; M3/M4 is configured but inactive. Two microphones mixed into one file take the first one's number.
    assert r["channels"] == ["M1", "V1", "V2"]
    assert r["info"]["M1"] == {"kind": "MIC", "number": 1, "inputs": [1, 2], "input": "M1/M2", "member": "audio2", "side": None,
                               "mixed": True, "position": "Synthetic position 5 / Synthetic position 6"}
    assert r["info"]["V2"] == {"kind": "VHF", "number": 2, "inputs": [2], "input": "V2", "member": "audio1", "side": None,
                               "mixed": False, "position": ""}
    ids, times = made["block_ids"], made["block_times_ms"]
    for ch, member in (("M1", "audio2"), ("V1", "audio0"), ("V2", "audio1")):
        recs = r["records"][ch]
        assert [x["samples"] for x in recs] == made["samples"]
        assert [x["block"] for x in recs] == ids
        assert all(x["codec"] == "pcm" and x["rate"] == FX.SPLIT_RATE and x["member"] == member and x["sha"] for x in recs)
        assert [x["start"] for x in recs] == pytest.approx(FX.expected_layout(made["samples"], times, FX.SPLIT_RATE), abs=1e-6)
        for a, b in zip(recs, recs[1:]):
            assert a["start"] + a["duration"] * 1000 == pytest.approx(b["start"], abs=1e-6)
    fu = r["furuno"]
    assert fu["layout"] == "split" and fu["blocks"] == 5 and fu["missing_blocks"] == 0 and fu["tracks"] == [1]
    # The block after the last Track.txt row has files and is listed, but has no time: not read, counted.
    assert fu["not_in_track"] == 1
    assert sorted(r["skipped"]) == sorted(n for n in made["files"] if n.endswith(f".{made['extra_block']:09d}"))
    assert r["logs"] == [[t, i] for i, t in zip(ids, times)]
    assert r["blocks"] == [[i, ["alarmblock", "radar0", "radar1", "serial", "sporadic"]] for i in ids]
    assert r["files"] == 9 * 5
    # Track.txt and TrackInfo.txt end in CRLF; the check list itself holds 0x1A early, so only a prefix of it is covered.
    assert fu["check_file"] == {"track.txt": "match-text-mode", "trackinfo.txt": "match-text-mode", "vdrchecklist.dat": "match-text-mode-prefix"}
    cl = fu["check_list"]
    assert (cl["files"], cl["verified_now"], cl["reused_from_index"], cl["listed_absent"]) == (45, 45, 0, 0)
    by = cl["by_member"]
    # The quiet V2 tone never makes a 0x1A byte; the louder ones do. A PNG has 0x1A in its signature (byte 14 of the file).
    assert (by["audio"]["whole_file_md5"], by["audio"]["text_mode_md5"], by["audio"]["files_covered_in_part"]) == (5, 10, 10)
    assert by["radar"] == {"files": 10, "whole_file_md5": 0, "text_mode_md5": 10, "files_covered_in_part": 10,
                           "bytes": by["radar"]["bytes"], "bytes_covered": 140}
    assert by["configure"]["text_mode_md5"] == 5 and by["configure"]["files_covered_in_part"] == 0
    assert cl["files_covered_in_part"] == 20 and cl["bytes_covered"] < cl["bytes"]
    assert fu["config_block"]["path"].endswith(name("configure", ids[0])) and fu["config_block"]["split"] is True
    assert [c["id"] for c in fu["channels"]] == ["M1", "V1", "V2"]
    assert {m: len(runs) for m, runs in fu["alignment"].items()} == {"audio0": 1, "audio1": 1, "audio2": 1}


def test_furunos_md5_covers_a_binary_file_only_up_to_its_first_0x1a(export, made):
    first = made["block_ids"][1]
    loud = export / name("audio0", first)
    data = bytearray(loud.read_bytes())
    cut = data.index(0x1A)
    # A change after the first 0x1A passes FURUNO's own check; the file is still read and reported as covered in part.
    data[cut + 2] ^= 0x40
    loud.write_bytes(bytes(data))
    r = node("run(async()=>{const r=await index(DIR);return r.furuno.check_list.by_member.audio;});", DIR=str(export))
    assert r["files_covered_in_part"] == 10
    # Before it, or anywhere in a file with no 0x1A, it does not.
    data[cut - 2] ^= 0x40
    loud.write_bytes(bytes(data))
    assert index_error(export) == "core.furuno.checkList"
    loud.write_bytes(made_bytes := (Path(made["folder"]) / loud.name).read_bytes())
    assert loud.read_bytes() == made_bytes
    quiet = export / name("audio1", first)
    data = bytearray(quiet.read_bytes())
    data[-2] ^= 0x40
    quiet.write_bytes(bytes(data))
    assert index_error(export) == "core.furuno.checkList"


def test_listed_files_missing_from_the_folder_are_counted_and_split_the_audio_run(export, made):
    ids = made["block_ids"]
    (export / name("radar1", ids[2])).unlink()
    (export / name("audio1", ids[3])).unlink()
    r = node("""run(async()=>{const r=await index(DIR);
      return {cl:r.furuno.check_list,align:r.furuno.alignment,v2:r.audio.V2.map(f=>f.blockId),v1:r.audio.V1.length,
        radar:r.furunoBlocks[2].members.map(m=>m.member)};});""", DIR=str(export))
    assert (r["cl"]["listed_absent"], r["cl"]["listed_absent_by_member"]) == (2, {"audio1": 1, "radar1": 1})
    assert r["v2"] == [ids[0], ids[1], ids[2], ids[4]] and r["v1"] == 5
    assert [(x["first_block"], x["blocks"]) for x in r["align"]["audio1"]] == [(ids[0], 3), (ids[4], 1)]
    assert "radar1" not in r["radar"]


def test_a_file_the_list_does_not_name_stops_reading(export, made):
    shutil.copy(export / name("serial", made["block_ids"][0]), export / name("serial", 99999))
    assert index_error(export) == "core.furuno.checkListMissing"


def rewrite_configs(folder: Path, config: bytes):
    for p in folder.glob("configure.*"):
        p.write_bytes(config)
    refresh_checks(folder)


@pytest.mark.parametrize("change,error", [
    (lambda f, ids: rewrite_configs(f, FX.split_configure(codec="2")), "core.furuno.pcmCodec"),
    (lambda f, ids: rewrite_configs(f, FX.split_configure(bits="8bit")), "core.furuno.pcmCodec"),
    (lambda f, ids: rewrite_configs(f, FX.split_configure(((1, "X1", True, 0, 0),))), "core.furuno.channelName"),
    (lambda f, ids: rewrite_configs(f, FX.split_configure(((1, "M1/M3", True, 0, 0),))), "core.furuno.channelName"),
    (lambda f, ids: rewrite_configs(f, FX.split_configure(((1, "V1", False, 0, 0),))), "core.furuno.noAudio"),
    (lambda f, ids: ((f / name("audio0", ids[1])).write_bytes((f / name("audio0", ids[1])).read_bytes() + b"\0"), refresh_checks(f)),
     "core.furuno.pcmSize"),
    (lambda f, ids: ((f / name("configure", ids[2])).write_bytes(FX.split_configure(rate=16000)), refresh_checks(f)),
     "core.furuno.configChanged"),
    (lambda f, ids: (f / "block.1.5000").write_bytes(b"x"), "core.furuno.mixedLayout"),
    (lambda f, ids: (f / "Track.txt").unlink(), "core.furuno.track"),
    (lambda f, ids: (f / "VdrCheckFile.dat").write_bytes(b"\0" * 48), "core.furuno.checkFile"),
])
def test_format_surprises_stop_reading(export, made, change, error):
    change(export, made["block_ids"])
    assert index_error(export) == error


def test_an_input_name_given_twice_does_not_stop_reading(export):
    # Whoever fitted the VDR can leave the name an input came with. The later one takes the next number, not one inside a pair of microphones.
    rewrite_configs(export, FX.split_configure(((1, "M1/M2", True, 0, 0), (2, "V1", True, 0, 0), (3, "M1/M2", True, 0, 0))))
    r = node("run(async()=>{const r=await index(DIR);return {info:r.channelInfo,files:Object.fromEntries(Object.entries(r.audio).map(([k,a])=>[k,a.length]))};});",
             DIR=str(export))
    assert {k: (v["member"], v["input"], v["inputs"], v["position"]) for k, v in r["info"].items()} == {
        "M1": ("audio0", "M1/M2", [1, 2], "Synthetic position 1 / Synthetic position 2"), "V1": ("audio1", "V1", [1], ""),
        "M3": ("audio2", "M1/M2", [1, 2], "Synthetic position 5 / Synthetic position 6")}
    assert r["files"] == {"M1": 5, "V1": 5, "M3": 5}


def test_a_kept_index_skips_reading_and_a_changed_file_is_read_again(export):
    r = node("""run(async()=>{
      const a=await index(DIR),k=kept(a);reads=0;
      const b=await index(DIR,k),readsAgain=reads;
      // The configure text is kept once, with the first block; the others keep only its MD5.
      const texts=[...k.values()].filter(v=>v.furuno&&typeof v.furuno.audio==='string').length;
      const first=[...k.keys()].find(p=>p.includes('/audio0.'));k.set(first,{...k.get(first),furuno:{...k.get(first).furuno,size:1}});
      reads=0;const c=await index(DIR,k),readsChanged=reads;
      // Without the kept configure text the first configure is read again.
      const cfg=[...k.keys()].find(p=>p.includes('/configure.'));const k2=new Map(k);const e=k2.get(cfg);k2.set(cfg,{...e,furuno:{...e.furuno,audio:undefined}});
      reads=0;const d=await index(DIR,k2);
      return {reused:b.furuno.check_list.reused_from_index,now:b.furuno.check_list.verified_now,reads:readsAgain,texts,
        sameStarts:JSON.stringify(a.audio)===JSON.stringify(b.audio),changed:[c.furuno.check_list.verified_now,readsChanged],
        refetched:[d.furuno.channels.length,reads]};
    });""", DIR=str(export))
    assert (r["reused"], r["now"]) == (45, 0)
    # Only the four metadata files are read again.
    assert r["reads"] == 4 and r["texts"] == 1 and r["sameStarts"]
    assert r["changed"] == [1, 5]
    # The changed audio file again, plus the first configure for its text.
    assert r["refetched"] == [3, 6]


def test_block_contents_are_checked_against_their_hash_and_parsed(export, made):
    r = node("""run(async()=>{
      const r=await index(DIR),b=r.furunoBlocks[2],x=await F.readSplitBlock(b,hash),y=await F.readSplitBlock(r.furunoBlocks[3],hash);
      const radar=x.radar.map(f=>({member:f.member,width:f.width,height:f.height,mime:f.mime,delay:f.recv-b.start,noTime:f.noTime,start:f.start}));
      const blob=await F.radarImage({...x.radar[0],blockStart:b.start},hash);
      const png=Buffer.from(await blob.arrayBuffer()).toString('hex');
      const inv=await F.readInventory(r.furuno.config_block,hash);
      const tampered=b.members.find(m=>m.member==='sporadic');const orig=tampered.file.arrayBuffer;
      tampered.file.arrayBuffer=async()=>{const u=new Uint8Array(await orig());u[3]^=1;return u.buffer;};
      const err=await fail(F.readSplitBlock(b,hash));
      return {records:x.records.length,serialSkipped:x.serialSkipped,radar,png,blobType:blob.type,digital:x.digital.length,errors:x.errors.length,
        sources:x.sources.map(s=>s.member).sort(),alarms:x.alarms.concat(y.alarms).map(a=>[a.id,a.instance,a.text,a.state,a.t-b.start]),
        inv:{digital:inv.digital.length,nmea:inv.nmea.length,versions:inv.versions},err};
    });""", DIR=str(export))
    assert r["records"] > 0 and r["serialSkipped"] == 0 and r["errors"] == 0 and r["digital"] > 0
    assert r["radar"] == [{"member": "radar0", "width": 48, "height": 32, "mime": "image/png", "delay": 12000, "noTime": True, "start": 8},
                          {"member": "radar1", "width": 40, "height": 30, "mime": "image/png", "delay": 9000, "noTime": True, "start": 8}]
    assert r["png"] == made["images"]["radar0"].hex() and r["blobType"] == "image/png"
    assert r["sources"] == ["alarmblock", "radar0", "radar1", "serial", "sporadic"]
    # category | item | value | result; the next block's lines are 15 s later.
    assert r["alarms"] == [["Alarm", "Serial 03CH No Connection", "Serial 03CH No Connection — 303", "Occurrence", 5000],
                           ["Alarm ACK", "Alarm Ack", "Alarm Ack — 303", "RAP", 20000],
                           ["Alarm", "Serial 03CH No Connection", "Serial 03CH No Connection — 303", "Occurrence (ACK done)", 20100]]
    assert r["inv"] == {"digital": 3, "nmea": 4, "versions": []}   # serial 1-3 and LAN sensor 5
    assert r["err"] == "core.stream.hashMismatch"


def test_a_later_track_with_earlier_blocks_has_the_contacts_of_its_own_time(tmp_path, monkeypatch):
    folder = Path(FX.make_split_extract(tmp_path / "late", blocks=2, extra_block=False)["folder"])
    late = FX.T0 * 1000
    for key, value in {"T0": FX.T0 - 3600, "TRACK": 2, "FIRST_ID": 4000}.items():
        monkeypatch.setattr(FX, key, value)
    early = FX.make_split_extract(tmp_path / "early", blocks=2, extra_block=False,
                                  config=FX.split_configure().replace(b"Synthetic bilge", b"Earlier name"))
    for n in early["files"]:
        if f".{FX.TRACK}." in n:
            shutil.copy(Path(early["folder"]) / n, folder / n)
    with (folder / "Track.txt").open("ab") as f:
        f.write((Path(early["folder"]) / "Track.txt").read_bytes())
    for n in ("TrackInfo.txt", "VdrCheckList.dat", "VdrCheckFile.dat"):   # they name the files of one track
        (folder / n).unlink()
    r = node("""run(async()=>{const r=await index(DIR);return {tracks:r.furuno.tracks,starts:r.furuno.digital_configs.map(c=>c.start),
      names:r.furunoBlocks.map(b=>[b.start,F.digitalConfigAt(r.furuno,b.start+5000).find(d=>d.id===3).name]).sort((a,b)=>a[0]-b[0])};});""",
             DIR=str(folder))
    assert r["tracks"] == [1, 2] and r["starts"] == [FX.T0 * 1000, late]
    assert r["names"] == [[FX.T0 * 1000, "Earlier name"], [FX.T0 * 1000 + 15000, "Earlier name"],
                          [late, "Synthetic bilge"], [late + 15000, "Synthetic bilge"]]


def test_radar_needs_a_complete_png_near_its_block_time():
    png = FX.png(8, 4, (1, 2, 3))
    t0 = FX.T0 * 1000
    r = node("""const cases=C.map(([hex,start])=>{try{const x=F.parseSplitRadar(Uint8Array.from(Buffer.from(hex,'hex')),'r',start);
      return [x.width,x.height,x.length];}catch(e){return e.i18nKey;}});console.log(JSON.stringify(cases));""",
             C=[[FX.split_radar(t0 + 12_000, png).hex(), t0], [FX.split_radar(t0 + 12_000, png[:-4]).hex(), t0],
                [FX.split_radar(t0 + 12_000, b"\0" + png[1:]).hex(), t0], [FX.split_radar(t0 + 200_000, png).hex(), t0],
                [b"\0\0\0".hex(), t0]])
    assert r == [[8, 4, len(png)], "core.furuno.radar", "core.furuno.radar", "core.furuno.radarTime", "core.furuno.radar"]


def test_pcm_plays_exactly_the_stored_samples_and_a_changed_file_is_refused(export, made):
    first = made["block_ids"][0]
    raw = (export / name("audio2", first)).read_bytes()
    want = list(struct.unpack_from(f"<{100}h", raw, 2 * 800))
    r = node("""run(async()=>{
      const r=await index(DIR),f=r.audio.M1[0],st=S.createStore({audio:r.audio,W0:f.start,W1:f.start+2000});
      const x=await st.readRange('M1',0.1,0.2);
      const pcm=Array.from(x.pcm.subarray(0,100));
      const src=st.channels.M1.sources[0];
      const changed=r.audio.V1[0],orig=changed.file.arrayBuffer;
      changed.file.arrayBuffer=async()=>{const u=new Uint8Array(await orig());u[0]^=0x40;return u.buffer;};
      const st2=S.createStore({audio:r.audio,W0:f.start,W1:f.start+2000});
      const err=await fail(st2.readRange('V1',0,0.5));
      return {pcm,src:{codec:src.codec,verified:src.verified,decoded:src.decoded,furuno:src.furuno},
        receipt:x.decoder[0],offset:Math.round((f.start-r.audio.M1[0].start)),err};
    });""", DIR=str(export))
    assert r["pcm"] == want
    assert r["src"] == {"codec": "pcm", "verified": True, "decoded": True, "furuno": {"block_id": first, "member": "audio2"}}
    assert r["receipt"]["member"] == "audio2" and r["receipt"]["samples"] == made["samples"][0]
    assert r["err"] == "core.stream.hashMismatch"


def test_serial_tags_of_per_stream_exports_are_converted_to_settings_channels():
    # Tag 0x41-0x48 is main-board channel 1-8 and tag 0x01-0x08 interface-board channel 9-16; other tags and LAN sensors
    # are kept. The packed VR-7000 extract uses the settings numbers directly.
    line = lambda tag, port: f"001/10/01/00/00/00/000/000001:<{tag}9,{0x100000 + port:x},1>:10:0:0:0|01/10/2026 00:00:00.000 $GPZDA,000000.00,01,10,2026,,"
    text = "\n".join(line(t, p) for t, p in (("c", 0x41), ("c", 0x48), ("c", 0x03), ("c", 0x08), ("c", 0x09), ("c", 0x49), ("d", 0x41))) + "\n"
    r = node(f"""const t0=Date.UTC(2026,9,1);
console.log(JSON.stringify([true,false].map(s=>F.parseSerialText({json.dumps(text)},t0,'p',s).records.map(x=>x.port))));""")
    assert r == [["c1", "c8", "c11", "c16", "c9", "c73", "d65"], ["c65", "c72", "c3", "c8", "c9", "c73", "d65"]]
