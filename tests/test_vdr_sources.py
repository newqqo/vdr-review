"""Several recordings in one chosen folder (#57), and why a folder gave none (#58): findSources, sourceEntries
and explainNoAudio in src/vdr.js.

Paths are synthetic. The indexing check copies the generated per-minute export (itu_fixture.py) twice."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import itu_fixture as IX  # noqa: E402

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is required")

HELPERS = """
const fs=require('fs'),path=require('path'),nodeCrypto=require('node:crypto');
global.DSP=require(SRC+'/dsp.js');
const V=require(SRC+'/vdr.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
function walk(dir,pre){return fs.readdirSync(dir).sort().flatMap(n=>{const p=path.join(dir,n),st=fs.statSync(p);
  return st.isDirectory()?walk(p,pre+n+'/'):[{path:pre+n,size:st.size,file:{size:st.size,
    arrayBuffer:async()=>{const b=fs.readFileSync(p);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);}}}];});}
const listed=(dir,pre)=>walk(dir,pre).filter(e=>V.listedPath(e.path));
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const entries=paths=>paths.map(path=>({path}));
const run=f=>f().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
""".replace("SRC", json.dumps(SRC))


def node(code, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


# One case folder holding every kind of export the tool reads, plus a log-only folder and a stray note.
CASE = [
    "Case/ShipA/Audio/202601010800/A1000000.dat", "Case/ShipA/Audio/202601020900/A1000000.dat",
    "Case/ShipA/Log/202601010800/L0000000.log", "Case/ShipA/Init/SysInfo.dat",
    "Case/ShipB/Internal_Storage/audio/202602031200/A1_record.dat", "Case/ShipB/Internal_Storage/init/vdrinfo.dat",
    "Case/Fur/block.1.100", "Case/Fur/Track.txt",
    "Case/HL/VDR/2026102310/20261023100020_3.ogg", "Case/HL/VDR/2026102310/digest.txt",
    "Case/DM/VDR/20261023/09/A1/261023,095920,A1,1.spx", "Case/DM/VDR/Sys/Cfg/CF/261022,095920,CF,2.xml",
    "Case/Minutes/2026-10-23-10-00/1.itu", "Case/Minutes/sys.ini",
    "Case/D/a.vee", "Case/D/b.vee",
    "Case/ShipC/Log/202601010800/L0000000.log", "Case/notes.txt",
]


def utc(text: str) -> int:
    from datetime import datetime, timezone
    return int(datetime.fromisoformat(text).replace(tzinfo=timezone.utc).timestamp() * 1000)


def test_every_recording_is_found_by_its_format_and_own_folder():
    r = node("run(async()=>(await V.findSources(entries(CASE))).map(s=>[s.format,s.file||s.root,s.audio,s.records,s.first,s.last]));", CASE=CASE)
    assert r == [
        ["vee", "Case/D/a.vee", 1, 1, None, None],
        ["vee", "Case/D/b.vee", 1, 1, None, None],
        ["dm100", "Case/DM/VDR", 1, 1, utc("2026-10-23T09:59:20"), utc("2026-10-23T09:59:20")],
        ["furuno", "Case/Fur", 1, 1, None, None],
        ["hldb", "Case/HL/VDR", 1, 1, utc("2026-10-23T10:00:20"), utc("2026-10-23T10:00:20")],
        ["itu", "Case/Minutes", 1, 1, utc("2026-10-23T10:00"), utc("2026-10-23T10:00")],
        # Minute folder times; the log counts as a record but not as audio.
        ["jrc", "Case/ShipA", 2, 3, utc("2026-01-01T08:00"), utc("2026-01-02T09:00")],
        ["jrc", "Case/ShipB", 1, 1, utc("2026-02-03T12:00"), utc("2026-02-03T12:00")],
        # A folder with navigation logs only is found, with no audio; the start screen leaves it out.
        ["jrc", "Case/ShipC", 0, 1, utc("2026-01-01T08:00"), utc("2026-01-01T08:00")],
    ]


def test_one_recording_keeps_its_own_files_with_paths_from_its_own_folder():
    r = node("""run(async()=>{const all=entries(CASE),found=await V.findSources(all);
      const pick=k=>V.sourceEntries(all,found,found.find(s=>(s.file||s.root)===k)).map(e=>e.path);
      return Object.fromEntries(['Case/ShipA','Case/ShipB','Case/D/b.vee','Case/Fur','Case/DM/VDR','Case/Minutes'].map(k=>[k,pick(k)]));});""", CASE=CASE)
    # The same paths as if that folder had been chosen directly; settings stay with their recording.
    assert r == {
        "Case/ShipA": ["ShipA/Audio/202601010800/A1000000.dat", "ShipA/Audio/202601020900/A1000000.dat",
                       "ShipA/Log/202601010800/L0000000.log", "ShipA/Init/SysInfo.dat"],
        "Case/ShipB": ["ShipB/Internal_Storage/audio/202602031200/A1_record.dat", "ShipB/Internal_Storage/init/vdrinfo.dat"],
        "Case/D/b.vee": ["D/b.vee"],
        "Case/Fur": ["Fur/block.1.100", "Fur/Track.txt"],
        "Case/DM/VDR": ["VDR/20261023/09/A1/261023,095920,A1,1.spx", "VDR/Sys/Cfg/CF/261022,095920,CF,2.xml"],
        "Case/Minutes": ["Minutes/2026-10-23-10-00/1.itu", "Minutes/sys.ini"],
    }


def test_a_nested_copy_and_a_second_recorder_in_one_folder_stay_apart():
    paths = ["Ship/Audio/202601010800/A1000000.dat", "Ship/Init/SysInfo.dat",
             "Ship/old/Audio/202512010800/A1000000.dat", "Ship/old/Init/SysInfo.dat",
             "Ship/block.1.1", "Ship/Track.txt"]
    r = node("""run(async()=>{const all=entries(PATHS),found=await V.findSources(all);
      return {found:found.map(s=>s.format+' '+s.root),
        picked:found.map(s=>V.sourceEntries(all,found,s).map(e=>e.path))};});""", PATHS=paths)
    assert r["found"] == ["furuno Ship", "jrc Ship", "jrc Ship/old"]
    # Each recording keeps only its own records. A file in a shared folder goes to both recordings of that folder.
    assert r["picked"] == [
        ["Ship/Init/SysInfo.dat", "Ship/block.1.1", "Ship/Track.txt"],
        ["Ship/Audio/202601010800/A1000000.dat", "Ship/Init/SysInfo.dat", "Ship/Track.txt"],
        ["old/Audio/202512010800/A1000000.dat", "old/Init/SysInfo.dat"],
    ]


def test_choosing_one_of_two_exports_reads_it_exactly_as_its_own_folder(tmp_path):
    made = IX.make_export(tmp_path / "made")
    case = tmp_path / "Case"
    for name in ("ShipA", "ShipB"):
        shutil.copytree(made["folder"], case / name)
    r = node("""run(async()=>{const all=listed(DIR,'Case/'),found=await V.findSources(all);
      const both=await fail(V.indexEntries(all,null,{hash}));
      const mine=V.sourceEntries(all,found,found.find(s=>s.root==='Case/ShipB'));
      const direct=listed(path.join(DIR,'ShipB'),'ShipB/');
      const r=await V.indexEntries(mine,null,{hash});
      return {found:found.map(s=>[s.format,s.root,s.audio]),both,
        same:JSON.stringify(mine.map(e=>e.path))===JSON.stringify(direct.map(e=>e.path)),
        channels:Object.keys(r.audio).sort(),minutes:r.itu.minutes,
        tops:[...new Set(Object.values(r.audio).flat().map(f=>f.path.split('/')[0]))]};});""", DIR=str(case))
    audio = len(made["files"])
    assert r["both"] == "core.vdr.multipleRoots", "reading both at once is still refused"
    assert r["found"] == [["itu", "Case/ShipA", audio], ["itu", "Case/ShipB", audio]]
    assert r["same"] and r["tops"] == ["ShipB"] and r["channels"] and r["minutes"] == IX.MINUTES


WHY = "run(async()=>Object.fromEntries(await Promise.all(Object.entries(CASES).map(async([k,v])=>[k,await V.explainNoAudio(entries(v))]))));"


def test_why_no_recording_names_what_the_folder_holds():
    cases = {
        "archive": ["Case/export.zip", "Case/part2.7z", "Case/readme.txt"],
        "partial": ["Ship/Log/202601010800/L0000000.log", "Ship/Init/SysInfo.dat",
                    "Ship/visual/202601010800/R1_202601010800.png" , "Ship/notes.txt"],
        "audio": ["Bridge/mic1.wav", "Bridge/mic2.WAV", "Bridge/vhf.mp3", "Bridge/list.csv"],
        "unknown": ["Docs/a.pdf", "Docs/b.pdf", "Docs/c.docx", "Docs/Makefile", "Docs/.hidden"],
        "mixed": ["Case/x.rar", "Case/a.wav", "Case/Log/202601010800/L0000000.log"],
        # A folder inside a per-file export was chosen: the recorder's own files, without the date and hour above them.
        "inside": ["A1/300101,080000,A1,00000001.spx", "A1/300101,080500,A1,00000002.spx", "A1/300101,080000,DD,00000001.dat", "A1/list,1.ogg"],
    }
    r = node(WHY, CASES=cases)
    assert r["archive"]["reasons"] == [{"key": "archive", "count": 2}]
    assert r["partial"]["reasons"][0]["key"] == "partial" and r["partial"]["reasons"][0]["count"] >= 2
    assert r["audio"]["reasons"] == [{"key": "audioFiles", "count": 3}]
    assert r["unknown"]["reasons"] == [{"key": "unknown", "count": 0}]
    assert r["inside"]["reasons"] == [{"key": "inside", "count": 2}, {"key": "audioFiles", "count": 1}]
    # Every kind found is named, archives first.
    assert [x["key"] for x in r["mixed"]["reasons"]] == ["archive", "partial", "audioFiles"]
    # File count and the most common extensions; a name alone or a dot file has none.
    assert r["audio"]["files"] == 4 and r["audio"]["types"] == [[".wav", 2], [".csv", 1], [".mp3", 1]]
    assert r["unknown"]["types"] == [["", 2], [".pdf", 2], [".docx", 1]]


def test_why_no_recording_shows_extensions_only_and_at_most_five():
    paths = [f"Case/Private name {i}/{n}.{ext}" for i, ext in enumerate(["a1", "b2", "c3", "d4", "e5", "f6", "toolongextension"]) for n in range(7 - i)]
    r = node(WHY, CASES={"many": paths})["many"]
    assert r["files"] == len(paths)
    assert r["types"] == [[".a1", 7], [".b2", 6], [".c3", 5], [".d4", 4], [".e5", 3]]
    assert "Private" not in json.dumps(r)
