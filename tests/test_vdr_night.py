"""Night colours: the page's own style sheet with its colours changed; the cases are in night_cases.cjs."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("night_cases.cjs")
SRC = Path(__file__).resolve().parents[1] / "scripts" / "vdr_review" / "src"
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def test_only_colours_change_and_a_name_has_one_for_text_areas_and_lines():
    root, link, bold, rule, _ = [*case("sheet").splitlines(), ""]
    assert root == ":root{--fg:#cbe3f7;--fg-surface:#172f41;--fg-line:#cbe3f7;--gap:12px}"
    # An id that looks like a colour, a reference and white-space stay as they are.
    assert link.startswith("a:hover #add{color:var(--fg);background:var(--fg-surface,var(--fg)) url(#fade);border:1px solid #")
    assert link.endswith(";white-space:nowrap}")
    # White is an area behind text but stays white as text on a filled button; a dark shadow stays dark.
    assert "color:#ffffff" in bold and "background:#ffffff" not in bold and "#0008" in bold and "/* #fff: no; */" in bold
    # A colour a script sets on the element has no night version of its own.
    assert "var(--c-line,var(--c))" in rule and "(width<9px)" in rule and rule.endswith("80}}")


def test_hues_stay_and_colours_already_fit_for_the_dark_are_kept():
    r = case("tones")
    assert r["white"] == ["ink"] and r["header"] == ["surface"]
    assert all(min(abs(a - b), 360 - abs(a - b)) < 12 for a, b in (r["red"], r["green"])), r
    assert r["alpha"] == "80" and r["off"] == "#fff" and r["bad"] == ["#12345", "red"]


def test_the_ring_of_the_keyboard_stands_out_at_night():
    # An outline is no thin line of the page: darkened like one it could not be told from the header.
    assert case("ring") == [["#ffbc67", True], ["#c87011", True]]


def test_the_page_keeps_every_rule_and_its_text_stays_readable():
    r = case("page")
    assert r["same"] and r["braces"][0] == r["braces"][1] and not r["odd"] and r["colours"]
    assert r["lowest"] >= 4.5 and r["order"]
    # Rules that set a text colour and an area together, such as the status badges: none reads worse than by day or 4.5.
    rules = case("rules")
    assert rules["pairs"] > 40 and rules["lost"] == rules["worse"] == [], rules


def test_it_runs_before_the_first_paint_and_leaves_pictures_and_exports_alone():
    html, night = ((SRC / name).read_text(encoding="utf-8") for name in ("app.html", "night.js"))
    assert html.index("/*NIGHT_JS*/") < html.index("</head>")
    # Only what scripts draw as curves, waveforms, marks and map lines gets a filter; radar and ECDIS are <img>.
    filtered = [line for line in night.splitlines() if "{filter:" in line]
    assert len(filtered) == 2 and not any("img" in line or "radar" in line for line in filtered)
    for name in ("report.js", "view_radar.js", "view_plot.js", "view_values.js", "export_wav.js", "case_file.js", "merge.js", "package.js", "project.js"):
        assert "VDRNight" not in (SRC / name).read_text(encoding="utf-8")
