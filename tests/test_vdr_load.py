"""From choosing a folder to the main screen, with faulty data as well; the cases are in load_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("load_cases.cjs")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name, *args):
    out = subprocess.run([NODE, str(CASES), name, *map(str, args)], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_the_main_screen_opens_when_the_browser_refuses_its_storage():
    r = case("storage")
    assert r["message"] == "完成" and r["main"] and r["play"] == "function"
    assert "100%" in r["coverage"]
