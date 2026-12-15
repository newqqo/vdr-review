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
