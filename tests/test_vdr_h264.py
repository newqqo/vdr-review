"""H.264 decoder for HLD-B screens (src/h264.js) on synthetic streams.

tests/fixtures/h264_*.h264.b64 (base64 text, so the repository holds only text) were encoded by the JM 9.2 reference encoder (profile_idc 144, 4:4:4, CABAC) from a
program-generated pattern; h264_jm92_md5.json holds the per-picture MD5 of the JM 9.2 decoder's output. The decoder was
also compared with JM 9.2 on real HLD-B screens locally; those are not in this repository.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "scripts" / "vdr_review" / "src").as_posix()
FIX = ROOT / "tests" / "fixtures"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is required")

HELPERS = """
const fs=require('fs'),crypto=require('node:crypto'),H=require(SRC+'/h264.js');
const md5=a=>crypto.createHash('md5').update(a).digest('hex');
const nalsOf=name=>H.splitAnnexB(new Uint8Array(Buffer.from(fs.readFileSync(FIX+'/'+name+'.b64','utf8'),'base64')));
const decodeAll=list=>{const d=H.createDecoder(),out=[];for(const n of list)out.push(...d.decodeNal(n));out.push(...d.flush());return out;};
const outcome=list=>{try{return 'ok '+decodeAll(list).length;}catch(e){return String(e.message);}};
""".replace("SRC", json.dumps(SRC)).replace("FIX", json.dumps(FIX.as_posix()))


def node(code: str, **values):
    prelude = "".join(f"const {k}={json.dumps(v)};\n" for k, v in values.items())
    out = subprocess.run([NODE, "-e", HELPERS + prelude + code], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


REF = json.loads((FIX / "h264_jm92_md5.json").read_text(encoding="utf-8"))["streams"]


@pytest.mark.parametrize("name", sorted(REF))
def test_synthetic_streams_match_the_jm92_reference_decoder(name):
    r = node("""const out=decodeAll(nalsOf(N));
console.log(JSON.stringify(out.map(p=>({w:p.width,h:p.height,idr:p.idr,type:p.sliceType,md5:[md5(p.y),md5(p.cb),md5(p.cr)]}))));""", N=name)
    want = REF[name]
    assert [p["md5"] for p in r] == want["pictures"]
    assert all(p["w"] == want["width"] and p["h"] == want["height"] for p in r)
    # One IDR; the basic stream has a second (non-IDR) I picture after every 5 pictures.
    assert [p["idr"] for p in r] == [True] + [False] * (len(r) - 1)
    assert [p["type"] for p in r] == (["I", "P", "P", "P", "P"] * 2 if name == "h264_basic.h264" else ["I"] + ["P"] * 9)


def test_returned_pictures_are_independent_copies():
    """Changing a returned picture must not change later pictures, which are predicted from the decoder's own copy."""
    r = node("""const d=H.createDecoder(),out=[];
for(const n of nalsOf('h264_tools.h264'))for(const p of d.decodeNal(n)){out.push([md5(p.y),md5(p.cb),md5(p.cr)]);p.y.fill(0);p.cb.fill(255);p.cr.fill(7);}
out.push(...d.flush().map(p=>[md5(p.y),md5(p.cb),md5(p.cr)]));
console.log(JSON.stringify(out));""")
    assert r == REF["h264_tools.h264"]["pictures"]


def test_unsupported_and_damaged_streams_are_refused_with_their_kind():
    r = node("""const nals=nalsOf('h264_basic.h264'),mod=(i,f)=>nals.map((x,k)=>k===i?f(Uint8Array.from(x)):x);
console.log(JSON.stringify({
  types:nals.map(x=>x[0]&31),
  baseline:outcome(mod(0,x=>{x[1]=66;return x;})),
  cavlc:outcome(mod(1,x=>{x[1]&=~0x20;return x;})),
  cut:outcome(mod(5,x=>x.subarray(0,x.length>>1))),
  noIdr:outcome(nals.filter((x,k)=>k!==2)),
  sei:outcome([nals[0],nals[1],Uint8Array.of(6,5,1,0,0x80),...nals.slice(2)]),
}));""")
    assert r["types"] == [7, 8, 5] + [1] * 9
    assert r["baseline"].startswith("h264.unsupported:") and r["cavlc"].startswith("h264.unsupported:")
    assert r["cut"].startswith("h264.corrupt:") and r["noIdr"].startswith("h264.corrupt:")
    # SEI carries no picture data and is skipped.
    assert r["sei"] == "ok 10"


def test_bit_errors_end_in_a_decoder_error_or_pictures_never_another_exception():
    r = node("""const nals=nalsOf('h264_tools.h264');let seed=11;const rnd=()=>(seed=(seed*1103515245+12345)>>>0)/2**32;
const kinds={};
for(let t=0;t<200;t++){
  const i=2+Math.floor(rnd()*(nals.length-2)),x=Uint8Array.from(nals[i]);
  for(let k=0;k<1+Math.floor(rnd()*4);k++)x[1+Math.floor(rnd()*(x.length-1))]^=1<<Math.floor(rnd()*8);
  const list=nals.map((y,k)=>k===i?x:y);
  if(rnd()<0.3)list.length=i+1+Math.floor(rnd()*(nals.length-i-1));
  const o=outcome(list),key=o.startsWith('ok ')?'pictures':/^h264\\.(corrupt|unsupported):/.test(o)?o.split(':')[0]:'other: '+o;
  kinds[key]=(kinds[key]||0)+1;
}
console.log(JSON.stringify(kinds));""")
    assert not [k for k in r if k.startswith("other")], r
    assert sum(r.values()) == 200 and r.get("h264.corrupt", 0) > 100
