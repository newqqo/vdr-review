"""HLD-B exports (src/hldb.js) on generated data: hour folders, Ogg Vorbis per mixer output, NMEA text, digest.txt."""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import hldb_fixture as HX  # noqa: E402

NODE, FFMPEG = shutil.which("node"), shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not NODE or not FFMPEG, reason="node and ffmpeg are required")

HELPERS = """
const fs=require('fs'),path=require('path'),nodeCrypto=require('node:crypto');
const V=require(SRC+'/vdr.js'),H=require(SRC+'/hldb.js'),HW=require(SRC+'/hlv_worker.js'),H264=require(SRC+'/h264.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
let reads=0;
function walk(dir,pre){return fs.readdirSync(dir).sort().flatMap(n=>{const p=path.join(dir,n),st=fs.statSync(p);
  return st.isDirectory()?walk(p,pre+n+'/'):[{path:pre+n,size:st.size,file:{size:st.size,
    arrayBuffer:async()=>{reads++;const b=fs.readFileSync(p);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);}}}];});}
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const run=f=>f().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


@pytest.fixture(scope="module")
def made(tmp_path_factory):
    return HX.make_export(tmp_path_factory.mktemp("hldb"))


@pytest.fixture
def export(made, tmp_path):
    """A private copy of the synthetic export that a test may change."""
    folder = tmp_path / "copy"
    shutil.copytree(made["folder"], folder)
    return folder


def index(folder, extra=""):
    return node("""run(async()=>{const r=await V.indexEntries(walk(DIR,'Case/'),null,{hash});""" + extra + """
  return {hldb:r.hldb,unread:(r.unread||[]).map(f=>[f.path.split('/').pop(),f.error.i18nKey]),skipped:r.skipped,channelInfo:r.channelInfo,screens:r.screens.map(({file,...x})=>x),
    audio:Object.fromEntries(Object.entries(r.audio).map(([k,v])=>[k,v.map(f=>({name:f.name,start:f.start,codec:f.codec,rate:f.rate,samples:f.samples,md5:f.md5,sha:!!f.sha256}))])),
    logs:r.logs.map(l=>({name:l.name,start:l.start,format:l.format})),files:r.hldbFiles.length};});""", DIR=str(folder))


def index_error(folder):
    return node("run(async()=>fail(V.indexEntries(walk(DIR,'Case/'),null,{hash})));", DIR=str(folder))


def rewrite_digest(folder: Path, change):
    for digest in folder.rglob("digest.txt"):
        rows = [r for r in digest.read_text(encoding="ascii").splitlines() if r]
        digest.write_text("".join(x + "\n" for x in change(digest.parent, rows)), encoding="ascii", newline="\n")


def test_export_is_indexed_with_md5_check_alignment_and_settings(made):
    r = index(made["folder"])
    h = r["hldb"]
    assert h["folders"] == 2 and h["files"] == {"audio": 20, "nmea": 5, "screens": 20, "settings": 5}
    d = h["digest"]
    assert d["folders_with_digest"] == 2 and d["files"] == 24 and d["verified_now"] == 24 and d["unchecked_files"] == 0
    # The damaged file is listed and left out; the empty file matches the empty-file MD5 and is listed as empty.
    assert d["mismatched"] == ["Case/VDR/2026102310/20261023100020_3.ogg"] and d["unlisted"] == [] and d["listed_absent"] == 0
    assert h["empty_audio"] == ["Case/VDR/2026102309/20261023095940_2.ogg"]
    assert r["channelInfo"] == {f"A{n}": {"kind": "Audio", "number": n} for n in range(1, 5)}
    files = made["files"]
    for ch in range(1, 5):
        got = r["audio"][f"A{ch}"]
        used = sorted((v for p, v in files.items() if v["channel"] == ch and v["samples"] and (ch, v["index"]) != HX.DAMAGED),
                      key=lambda v: v["index"])
        assert [g["name"] for g in got] == [Path(p).name for p, v in sorted(files.items(), key=lambda x: x[1]["index"]) if v in used]
        want = HX.expected_layout([v["name_ms"] for v in used], [v["samples"] for v in used])
        assert [g["start"] for g in got] == pytest.approx([w["start"] for w in want], abs=1e-6)
        assert all(g["codec"] == "ogg" and g["rate"] == HX.RATE and g["samples"] == HX.FILE_SAMPLES and g["sha"] for g in got)
        # Every file starts within half a second of the middle of its named second (after the 1-second-late name too).
        for g, v in zip(got, used):
            assert abs(g["start"] - (v["name_ms"] + 500)) <= 502, (ch, g["name"])
    # A1: four files in one run, then the clock correction starts a second run. A2: the empty file splits the first run.
    assert [x["files"] for x in h["alignment"]["A1"]] == [4, 1] and [x["files"] for x in h["alignment"]["A2"]] == [1, 2, 1]
    assert max(x["max_off_s"] for runs in h["alignment"].values() for x in runs) <= 0.51
    # Settings: only the input names of [Audio] and the serial names of [Serials]; [General] is not read.
    c = h["config"]
    assert c["files"] == 5 and c["distinct"] == 1 and c["path"].endswith("2026102309/20261023095920.ini")
    assert [x["name"] for x in c["lines"]] == list(HX.LINES)
    assert [(x["port"], x["name"], x["sentences"]) for x in c["serials"]] == [
        ("c1", "Synthetic GPS", ["RMC", "GGA"]), ("c2", "Synthetic gyro", ["HDT"]), ("c3", "Synthetic AIS", ["*"]),
        ("c4", "Synthetic TELEGRAPH", ["XDR"]), ("c5", "Synthetic watch alarm", ["*"])]
    # The sensor map: contacts and converter counts that come as $VRXDR, with the text for state 1 and 0 or the curve.
    assert [(x["number"], x["port"], x["id"], x["type"], x["unit"], x["on"], x["off"], x["curve"]) for x in c["sensors"]] == [
        (4, "c1", "0101", "DI", "", "PUSHED", "RELEASED", None), (5, "c1", "0102", "DI", "", "", "", None),
        (6, "c1", "0201", "AI", "R/MIN", "", "", [[1000, 0], [2000, 100], [3000, 180]]), (8, "c1", "0109", "DI", "", "ON", "OFF", None)]
    assert "SYNTHETIC TEST VESSEL" not in json.dumps(r) and "000000000" not in json.dumps(r)
    # The extra settings copies, digest.txt files and the macOS sidecar files are listed, not used.
    assert not any(p.endswith(".hlv") for p in r["skipped"]) and sum(p.endswith(".ini") for p in r["skipped"]) == 4
    assert sum("/._" in p for p in r["skipped"]) == 2
    assert [l["format"] for l in r["logs"]] == ["hldb"] * 5 and r["files"] == 24
    # Screens: one entry per .hlv file, by file-name time, with its screen number and the MD5 that digest.txt gives.
    # Their pictures and times are read when a review loads them.
    sc = r["screens"]
    assert len(sc) == 20 and [x["start"] for x in sc] == sorted(x["start"] for x in sc)
    assert all(x["hldb"] and x["unit"] in {"1", "2", "3", "4"} and len(x["md5"]) == 32 for x in sc)
    assert {x["path"].split("/", 2)[2] for x in sc} == set(made["screens"])


def test_nmea_lines_take_the_hour_from_the_file_name_and_roll_into_the_next_hour(made):
    folder = Path(made["vdr"]) / "2026102309"
    r = node("""const b=new Uint8Array(fs.readFileSync(F)),start=Date.UTC(2026,9,23,9,59,40);
const x=V.parseLog(b,start,{format:'hldb',path:'p'});
console.log(JSON.stringify({n:x.length,skipped:x.skipped,first:x[0],last:x[x.length-1],ports:[...new Set(x.map(y=>y.port))]}));""",
             F=str(folder / "20261023095940.dat"))
    assert r["n"] == 20 * 6 + 1 + 1 and r["skipped"] == 1 and r["ports"] == ["c1", "c2", "c4", "c5", "c3"]
    assert r["first"]["t"] == 1792749580250 and r["first"]["s"].startswith("$GPRMC,095940.00")
    assert r["last"]["t"] == 1792749600750 and r["last"]["s"].startswith("$HEHDT")


def test_a_line_from_just_before_the_hour_or_after_the_clock_was_set_back_keeps_its_own_hour():
    r = node("""const read=(minute,...lines)=>{const start=Date.UTC(2030,0,1,10,minute);
  return V.parseLog(new Uint8Array(Buffer.from(lines.map(l=>l+';S1;$SYNTH').join('\\r\\n'))),start,{format:'hldb',path:'p'}).map(x=>(x.t-start)/1000);};
console.log(JSON.stringify([read(0,'59:59.90','00:00.90'),read(0,'00:01.50','59:58.50','00:00.50'),read(55,'55:00.00','59:59.50','00:00.50')]));""")
    assert r == [[-0.1, 0.9], [1.5, -1.5, 0.5], [0, 299.5, 300.5]]


def test_hldb_paths_are_recognised_only_inside_an_hour_folder_with_a_matching_name():
    r = node("""console.log(JSON.stringify(['VDR/2026102309/20261023095920_1.ogg','VDR/2026102309/20261023095920.dat',
'VDR/2026102309/20261023095920_1.hlv','VDR/2026102309/20261023095920.ini','VDR/2026102309/digest.txt',
'VDR/2026102310/20261023095920_1.ogg','VDR/2026102309/._20261023095920_1.ogg','VDR/2026102309/20261023095920_5.ogg',
'VDR/x/20261023095920_1.ogg','VDR/2026102309/20261023096020_1.ogg','20261023095920_1.ogg']
  .map(p=>[H.isRecordPath(p),H.isHldbPath(p),V.recognizedPath(p),V.listedPath(p)])));""")
    assert r[:5] == [[True, True, True, True], [True, True, True, True], [False, True, False, True],
                     [False, True, False, True], [False, True, False, True]]
    assert all(x == [False, False, False, False] for x in r[5:]), r


def test_ogg_files_must_be_one_whole_mono_vorbis_stream(made, tmp_path):
    one = Path(made["vdr"]) / "2026102309" / "20261023095920_1.ogg"
    stereo = tmp_path / "stereo.ogg"
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=11025:duration=1",
                    "-ac", "2", "-c:a", "libvorbis", str(stereo)], check=True)
    r = node("""const b=new Uint8Array(fs.readFileSync(ONE)),s=new Uint8Array(fs.readFileSync(ST));
const t=f=>{try{return f();}catch(e){return e.i18nKey;}};
const cut=b.slice(0,b.length-200),flip=b.slice();flip[flip.length-10]^=255;
console.log(JSON.stringify([t(()=>H.oggStream(b,'a')),t(()=>H.oggStream(s,'s')),t(()=>H.oggStream(cut,'c')),
  t(()=>H.oggStream(flip,'f')),t(()=>H.oggStream(new Uint8Array(40),'z'))]));""", ONE=str(one), ST=str(stereo))
    assert r[0] == {"rate": HX.RATE, "samples": HX.FILE_SAMPLES}
    assert r[1] == "core.hldb.oggFormat" and r[2:] == ["core.hldb.ogg"] * 3


def test_damaged_and_unreadable_files_are_left_out_and_named(export):
    vdr = export / "VDR"
    bad = vdr / "2026102310" / "20261023100045_4.ogg"
    bad.write_bytes(bad.read_bytes()[:-300])
    # Changed after the digest was written: listed as not matching, left out, the rest is used.
    r = index(export)
    assert r["hldb"]["digest"]["mismatched"] == ["Case/VDR/2026102310/20261023100020_3.ogg", "Case/VDR/2026102310/20261023100045_4.ogg"]
    assert [g["name"] for g in r["audio"]["A4"]][-1] == "20261023100020_4.ogg"
    # The same unreadable file listed with its own MD5 (or in a folder without digest.txt) is named as unreadable.
    rewrite_digest(export, lambda folder, rows: [
        (f"{hashlib.md5(bad.read_bytes()).hexdigest()}  {bad.name}" if r.endswith(bad.name) else r) for r in rows])
    r = index(export)
    assert r["unread"] == [[bad.name, "core.hldb.ogg"]] and r["hldb"]["digest"]["mismatched"] == ["Case/VDR/2026102310/20261023100020_3.ogg"]
    assert [g["name"] for g in r["audio"]["A4"]][-1] == "20261023100020_4.ogg"
    (vdr / "2026102310" / "digest.txt").unlink()
    assert index(export)["unread"] == [[bad.name, "core.hldb.ogg"]]
    # Nothing but unreadable files is refused.
    for path in vdr.rglob("*.ogg"):
        path.write_bytes(path.read_bytes()[:-300] or b"x")
    for path in vdr.rglob("digest.txt"):
        path.unlink()
    assert index_error(export) == "core.hldb.ogg"


def test_unlisted_files_folders_without_digest_and_bad_digest_lines(export):
    vdr = export / "VDR"
    # A recording not named in digest.txt is left out; a file named there but absent is counted.
    rewrite_digest(export, lambda folder, rows: [r for r in rows if not r.endswith("20261023095920_4.ogg")] + [
        f"{'0' * 32}  20261023095920_9.hlv"] if folder.name == "2026102309" else rows)
    rewrite_digest(export, lambda folder, rows: [r for r in rows if not r.endswith("20261023100020_2.hlv")])
    r = index(export)
    d = r["hldb"]["digest"]
    assert d["unlisted"] == ["Case/VDR/2026102309/20261023095920_4.ogg", "Case/VDR/2026102310/20261023100020_2.hlv"] and d["listed_absent"] == 1
    assert len(r["screens"]) == 19 and not any(x["path"].endswith("20261023100020_2.hlv") for x in r["screens"])
    assert [g["name"] for g in r["audio"]["A4"]][0] == "20261023095940_4.ogg"
    # A folder without digest.txt: its files are used and counted as not checked.
    (vdr / "2026102309" / "digest.txt").unlink()
    r = index(export)
    d = r["hldb"]["digest"]
    assert d["folders_with_digest"] == 1 and d["unchecked_files"] == 10 and d["files"] == 14
    # Screens of that folder have no MD5 to check.
    assert sum(x["md5"] is None for x in r["screens"]) == 8
    # A line that is not "<md5>  <name>", or nothing at all, as in a copy cut short: the folder counts as one without a list.
    (vdr / "2026102310" / "digest.txt").write_text("d41d8cd98f00b204e9800998ecf8427e  a.ogg\nnot a digest line\n", encoding="ascii")
    for content in (None, b""):
        if content is not None:
            (vdr / "2026102310" / "digest.txt").write_bytes(content)
        r = index(export)
        d = r["hldb"]["digest"]
        assert d["folders_with_digest"] == d["files"] == 0 and d["unchecked_files"] == 25 and not d["mismatched"] and not d["unlisted"]
        assert "Case/VDR/2026102310/digest.txt" in r["skipped"]


def test_a_list_cut_short_checks_what_it_names_and_leaves_nothing_out(export):
    folder = export / "VDR" / "2026102310"
    # As the recorder writes it: in the order of time.
    rows = sorted((r for r in (folder / "digest.txt").read_text(encoding="ascii").splitlines() if r), key=lambda r: r[34:48])
    named = sum(r.endswith((".ogg", ".dat")) for r in rows)
    for text, whole in (("\n".join(rows[:-2]) + "\n", rows[:-2]), ("\n".join(rows[:7]), rows[:7]), ("\n".join(rows[:8])[:-5], rows[:7]), ("\n".join(rows[:8])[:-40], rows[:7]), (rows[0][:20], [])):
        (folder / "digest.txt").write_text(text, encoding="ascii", newline="\n")
        r = index(export)
        d = r["hldb"]["digest"]
        checked = sum(x.endswith((".ogg", ".dat")) for x in whole)
        assert not d["unlisted"] and d["listed_absent"] == 0 and d["unchecked_files"] == named - checked and len(r["screens"]) == 20, text[-60:]
        assert d["files"] == 10 + checked - sum(x.endswith("20261023100020_3.ogg") for x in whole)      # the damaged one is found while it is named


def test_mixed_rates_two_exports_and_mixed_makers_are_refused(export):
    vdr = export / "VDR"
    one = vdr / "2026102310" / "20261023100045_1.ogg"
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000:duration=2",
                    "-ac", "1", "-c:a", "libvorbis", str(one)], check=True)
    rewrite_digest(export, lambda folder, rows: [
        (f"{hashlib.md5(one.read_bytes()).hexdigest()}  {one.name}" if r.endswith(one.name) else r) for r in rows])
    assert index_error(export) == "core.hldb.mixedRate"
    shutil.copytree(vdr / "2026102309", export / "Other" / "2026102309")
    assert index_error(export) == "core.vdr.multipleRoots"
    shutil.rmtree(export / "Other")
    jrc = export / "Log" / "202610230959"
    jrc.mkdir(parents=True)
    (jrc / "L1095920.log").write_bytes(b"")
    r = node("""run(async()=>{const e=walk(DIR,'Case/');return {jrc:e.filter(x=>V.recognizedPath(x.path)&&!H.isRecordPath(x.path)).length,
  err:await fail(V.indexEntries(e,null,{hash}))};});""", DIR=str(export))
    assert r == {"jrc": 1, "err": "core.vdr.multipleRoots"}, r
    # With a FURUNO export beside it, whichever maker is found first refuses the mix.
    shutil.rmtree(export / "Log")
    (export / "fur").mkdir()
    (export / "fur" / "audio0.1.5000").write_bytes(b"")
    (export / "fur" / "Track.txt").write_bytes(b"")
    r = node("""run(async()=>{const e=walk(DIR,'Case/');return {furuno:e.filter(x=>V.recognizedPath(x.path)&&!H.isRecordPath(x.path)).length,
  err:await fail(V.indexEntries(e,null,{hash}))};});""", DIR=str(export))
    assert r["furuno"] >= 1 and r["err"] == "core.vdr.multipleRoots", r


def test_kept_index_is_reused_without_reading_file_content(made):
    r = node("""run(async()=>{const e=walk(DIR,'Case/');const a=await V.indexEntries(e,null,{hash});
  const known=new Map(a.hldbFiles.map(f=>[f.path,{sha256:f.sha256,hldb:f.info}]));reads=0;
  const b=await V.indexEntries(walk(DIR,'Case/'),null,{hash,known});
  return {reused:b.reused,reads,digest:b.hldb.digest,same:JSON.stringify(a.hldb.alignment)===JSON.stringify(b.hldb.alignment),
    kinds:[...new Set(a.hldbFiles.map(f=>f.info.kind))].sort()};});""", DIR=made["folder"])
    # The 24 usable recordings and logs reuse the kept MD5; digest.txt, the settings files (each once) and the damaged
    # file (never kept) are read again, and the damaged file is still left out.
    assert r["reused"] == 24 and r["digest"]["reused_from_index"] == 24 and r["digest"]["verified_now"] == 0 and r["same"]
    assert r["reads"] == 2 + 5 + 1 and r["digest"]["mismatched"] == ["Case/VDR/2026102310/20261023100020_3.ogg"]
    assert r["kinds"] == ["dat", "ogg"]


def hlv_files(made):
    return sorted(Path(made["vdr"]) / p for p in made["screens"])


def digest_md5(path: Path) -> str:
    rows = dict(r.split("  ", 1)[::-1] for r in (path.parent / "digest.txt").read_text(encoding="ascii").splitlines() if r)
    return rows[path.name]


def test_screen_files_give_each_picture_its_time_and_check_digest_md5(made):
    """Each .hlv picture gets the time stored with it: the header for the first picture, then the 16 characters after
    the previous picture. A file whose MD5 differs from digest.txt is refused."""
    files = hlv_files(made)
    r = node("""run(async()=>F.map(([p,md5])=>{const b=new Uint8Array(fs.readFileSync(p));
  try{return H.parseScreen(b,p,md5).map(x=>[x.picture,x.pictures,x.time,x.recv]);}catch(e){return e.i18nKey;}}));""",
             F=[[str(p), digest_md5(p)] for p in files])
    for path, got in zip(files, r):
        truth = made["screens"][f"{path.parent.name}/{path.name}"]
        if truth["damaged"]:
            assert got == "core.hldb.hlvMd5"
            continue
        assert got == [[k, 10, t, t] for k, t in enumerate(truth["times"])], path.name
    assert sum(isinstance(g, str) for g in r) == 1


def test_screen_file_layout_must_match_the_observed_one(made, tmp_path):
    """Any difference from the observed layout refuses the whole file and names the offset."""
    good = hlv_files(made)[0].read_bytes()
    import struct
    pos, recs = 32, []
    while pos < len(good):
        size = struct.unpack("<I", good[pos:pos + 4])[0]
        recs.append(pos)
        pos += 8 + size + (20 if good[pos + 20] & 31 in (1, 5) and pos + 8 + size < len(good) else 0)
    sps, pps, idr, p1 = recs[:4]
    def patch(at, value):
        b = bytearray(good)
        b[at:at + len(value)] = value
        return bytes(b)
    cases = {
        "magic": (patch(0, b"HLDX"), 0),
        "version": (patch(4, b"\x02"), 0),
        "first time": (patch(12, b"2026-10-23 09:59"), 12),
        "marker": (patch(idr + 16, b"\x78\x56\x34\x13"), idr),
        "length past the end": (patch(p1, struct.pack("<I", len(good))), p1),
        # An IDR where the SPS was: it is taken as the first picture, and the next record lacks the time that follows a picture.
        "picture before the parameter sets": (patch(sps + 20, b"\x65"), pps),
        "first picture not IDR": (patch(idr + 20, b"\x41"), idr),
        "second slice of a picture": (patch(p1 + 21, bytes([good[p1 + 21] & 0x7f])), p1),
        "SEI between pictures": (patch(p1 + 20, b"\x06"), p1),
        "time of the next picture": (patch(idr + 8 + struct.unpack("<I", good[idr:idr + 4])[0], b"x"), idr + 8 + struct.unpack("<I", good[idr:idr + 4])[0]),
        "cut inside a record": (good[:-5], recs[-1]),
        "time but no picture after it": (good[:recs[-1]], recs[-1] - 20),
    }
    (tmp_path / "cases.json").write_text(json.dumps({k: v.hex() for k, (v, at) in cases.items()}), encoding="utf-8")
    r = node("""run(async()=>Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(C,'utf8'))).map(([k,hex])=>{
  try{H.parseHlv(Uint8Array.from(Buffer.from(hex,'hex')),'x.hlv');return [k,null];}catch(e){return [k,[e.i18nKey,e.i18nParams.position]];}})));""",
             C=str(tmp_path / "cases.json"))
    assert r == {k: ["core.hldb.hlv", at] for k, (v, at) in cases.items()}


def test_screen_pictures_decode_in_order_and_again_from_the_start_after_a_jump_back(made):
    """screenImage checks the file's SHA-256 and asks the decoder for one picture. The worker keeps the decoder between
    pictures of a file, starts again from the IDR for an earlier picture, and returns a top-down 24-bit BMP."""
    ref = json.loads((ROOT / "tests" / "fixtures" / "h264_jm92_md5.json").read_text(encoding="utf-8"))["streams"]["h264_basic.h264"]
    path = next(p for p in hlv_files(made) if not made["screens"][f"{p.parent.name}/{p.name}"]["damaged"])
    r = node("""run(async()=>{const b=fs.readFileSync(P),sha=await hash(b),ab=b.buffer.slice(b.byteOffset,b.byteOffset+b.length);
  const frames=H.parseScreen(new Uint8Array(ab),P,null),file={arrayBuffer:async()=>ab.slice(0)},jobs=[],planes=[];
  const md5=a=>nodeCrypto.createHash('md5').update(a).digest('hex');
  const decode=async job=>{const p=HW.decodePicture(job,H264);jobs.push([job.picture,HW.sessions.get(job.key).out]);
    planes.push([md5(p.y),md5(p.cb),md5(p.cr)]);return HW.yuvToBmp(p).buffer;};
  const out=[];
  for(const k of [0,1,2,7,3,9]){const blob=await H.screenImage({...frames[k],path:P,file,sha256:sha},hash,decode);
    const v=new DataView(await blob.arrayBuffer());out.push([blob.type,blob.size,v.getInt32(18,true),v.getInt32(22,true),v.getUint16(28,true)]);}
  const wrong=await fail(H.screenImage({...frames[0],path:P,file,sha256:'0'.repeat(64)},hash,decode));
  return {out,jobs,planes,wrong};});""", P=str(path))
    assert r["planes"] == [ref["pictures"][k] for k in (0, 1, 2, 7, 3, 9)]
    # Pictures 1, 2 and 7 continue from where the decoder stopped; picture 3 starts again (4 pictures decoded).
    assert [o for _, o in r["jobs"]] == [1, 2, 3, 8, 4, 10]
    assert r["out"] == [["image/bmp", 54 + 128 * 3 * 96, 128, -96, 24]] * 6
    assert r["wrong"] == "core.stream.hashMismatch"


def test_bmp_colours_use_full_range_bt601():
    r = node("""run(async()=>{const px=[[0,128,128],[255,128,128],[128,128,128],[150,44,21],[76,85,255],[29,255,107]];
  const b=HW.yuvToBmp({width:px.length,height:1,y:px.map(p=>p[0]),cb:px.map(p=>p[1]),cr:px.map(p=>p[2])});
  return px.map((_,i)=>Array.from(b.subarray(54+3*i,57+3*i)).reverse());});""")
    # Black, white and grey exactly; the nearest BT.601 full-range codes of green, red and blue within one step.
    assert r[:3] == [[0, 0, 0], [255, 255, 255], [128, 128, 128]]
    for got, want in zip(r[3:], ([0, 255, 0], [255, 0, 0], [0, 0, 255])):
        assert all(abs(a - b) <= 1 for a, b in zip(got, want)), (got, want)
