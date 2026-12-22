"""The WebAssembly kernels embedded in src/*.js are generated from scripts/vdr_review/wasm/*.kernel.js by wasm/build.js.

The embedded base64 must be exactly what the readable source builds, so the shipped binaries can be audited and
rebuilt without any outside compiler. Each module with a kernel compiles and instantiates in Node.
"""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
WASM = ROOT / "scripts" / "vdr_review" / "wasm"
SRC = ROOT / "scripts" / "vdr_review" / "src"
REFERENCE = ROOT / "tests" / "g726_ref.js"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is required")
MARKER = re.compile(r"/\* wasm:base64 \*/ '[A-Za-z0-9+/=]*'")


def test_every_embedded_kernel_is_rebuilt_byte_for_byte_from_its_source():
    out = subprocess.run([NODE, str(WASM / "build.js"), "--check"], capture_output=True, text=True, encoding="utf-8")
    assert out.returncode == 0, out.stdout + out.stderr
    kernels = sorted(p.name[: -len(".kernel.js")] for p in WASM.glob("*.kernel.js"))
    lines = out.stdout.strip().splitlines()
    assert [line.split()[0] for line in lines] == kernels
    assert all(line.endswith("bytes identical") for line in lines), out.stdout


def test_each_module_with_a_kernel_has_exactly_one_marker_and_no_other_module_has_one():
    kernels = {p.name[: -len(".kernel.js")] for p in WASM.glob("*.kernel.js")}
    marked = {p.stem for p in SRC.glob("*.js") if MARKER.search(p.read_text(encoding="utf-8"))}
    assert marked == kernels
    for name in kernels:
        assert len(MARKER.findall((SRC / f"{name}.js").read_text(encoding="utf-8"))) == 1, name


def test_all_signed_zero_predictor_weights_against_scalar_pole_table():
    # Use the same Wasm instance, with one active tap at a time, a
    # zero difference and a full-scale positive or negative history.
    script = r"""
const fs=require('node:fs'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[1],'utf8').replace('const api = { decode };',
    'const api = { wasm, state, history, weights, products, block };');
const m={exports:{}};
Function('module',src)(m);
const {wasm,state,history,weights,products,block}=m.exports;
for(let j=0;j<65536;j++){
  for(const h of [history[23142],history[65536-20000]]){
    const k=j%6;
    state.fill(0);
    state[k]=j<<16>>16;
    state[6+k]=h;
    // The zero-initialized code table decodes to a zero difference.
    wasm.decode(3,1);
    const x=products[(weights[j>>>2]+h)&65535]>>1;
    const pcm=4*Math.min(8191,Math.max(-8191,x));
    assert.equal(block[0],pcm);
    assert.equal(state[14],history[x&65535]);
  }
}
"""
    subprocess.run([NODE, "-e", script, str(SRC / "g726.js")], check=True)


def test_g726_predictor_and_repeat_boundaries_match_the_reference():
    # The bytes include a change at the very end of a block, predictor recovery and
    # a short tail. The digests add signed and wider array elements, which the
    # reference decoder does not take.
    script = r"""
const crypto = require("node:crypto"), g = require(process.argv[1]), ref = require(process.argv[2]);
let seed = 42;
function next() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed >>> 24;
}
for (let bits = 2; bits <= 5; ++bits) {
  const step = 512 * bits;
  const bytes = new Uint8Array(37 * step + 17);
  for (let j = 0; j < bytes.length; ++j) {
    const block = Math.floor(j / step);
    bytes[j] = block < 6 || block === 22 ? next() : block < 19 ? 0 : 255;
  }
  bytes[11 * step - 1] = 1;
  bytes[28 * step - 1] = 254;
  if (Buffer.compare(Buffer.from(g.decode(bytes, bits).buffer), Buffer.from(ref.decode(bytes, bits).buffer))) throw Error('bits ' + bits);
  const hash = crypto.createHash('sha256');
  for (const data of [bytes, new Int8Array(bytes.buffer), Int16Array.from(bytes, x => x * 257 - 512)]) {
    const pcm = g.decode(data, bits);
    hash.update(Buffer.from(pcm.buffer));
  }
  console.log(hash.digest('hex'));
}
"""
    out = subprocess.run([NODE, "-e", script, str(SRC / "g726.js"), str(REFERENCE)], capture_output=True, text=True, check=True)
    assert out.stdout.splitlines() == [
        "9e6e946fcf15cd7a4570818e134c7c06b24b555faa7a2db09df91f5ad89edb40",
        "91e65fc30cd087ba7223d65502e30b9ddfbeeb26cf43c3e7d2fff8723f57fcc6",
        "82b03cccaa8b1d51403b9d63a8a73d1b010f65ec78306206f45fd421d824e121",
        "6df92d804e78188afddc27b28a1eab6e5a84ea579d404ef3d676573d3963e75d",
    ]
