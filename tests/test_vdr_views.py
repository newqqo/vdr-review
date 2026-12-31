"""Main-screen view modules: shared helpers and how they are registered in the build; synthetic data only."""
import json
import re
import shutil
import subprocess
import sys
from fnmatch import fnmatch
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "scripts" / "vdr_review" / "src"
NODE = shutil.which("node")
sys.path.insert(0, str(ROOT / "scripts" / "vdr_review"))
import build  # noqa: E402

VIEWS = sorted(p.name for p in SRC.glob("view_*.js")) + ["export_wav.js"]


def run_node(code):
    result = subprocess.run([NODE, "-e", code], capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(result.stdout)


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_time_lookup_finds_the_last_item_at_or_before_a_time():
    result = run_node("const U=require(" + json.dumps((SRC / "view_util.js").as_posix()) + r""");
const list=[{time:10,t:1},{time:20,t:2},{time:20,t:2},{time:30,t:3}];
const at=ms=>U.lastAtOrBefore(list,ms), byT=ms=>U.lastT(list,ms);
console.log(JSON.stringify({time:[5,10,15,20,29,30,99].map(at),recv:U.lastAtOrBefore([{recv:5},{recv:7}],6,'recv'),
 t:[0,1,2,2.5,3,4].map(byT),empty:[U.lastAtOrBefore([],1),U.lastT([],1)]}));
""")
    # Equal times resolve to the last of them; nothing before the first item is -1.
    assert result == {"time": [-1, 0, 0, 2, 2, 3, 3], "recv": 0, "t": [-1, 0, 2, 2, 3, 3], "empty": [-1, -1]}


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_a_value_stands_until_its_instrument_ends_it_or_it_is_older_than_the_limit():
    result = run_node("const U=require(" + json.dumps((SRC / "view_util.js").as_posix()) + r""");
const list=[{t:1000,port:'c10',talker:'AG'},{t:30000,port:'c2',talker:'AG',lost:34000},{t:50000,port:'c2',talker:'ER'},{t:60000,port:'c10',talker:'AG'}];
const at=(ms,limit)=>U.standing(list,ms,limit)?.t??null;
console.log(JSON.stringify({ever:[999,1000,29999,33999,34000].map(ms=>at(ms)),fresh:[11000,11001].map(ms=>at(ms,U.FRESH)),none:[U.standing([],1),U.standing(undefined,1)],
 instruments:[...U.grouped(list)].map(([k,own])=>[k,own.length]),inputs:['c10','c2','c1'].sort(U.byInput)}));
""")
    assert result == {"ever": [None, 1000, 1000, 30000, None], "fresh": [1000, None], "none": [None, None],
                      "instruments": [["c10|AG", 2], ["c2|AG", 1], ["c2|ER", 1]], "inputs": ["c1", "c2", "c10"]}


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_a_clock_without_fractions_names_the_second_a_moment_lies_in():
    seconds = run_node("const U=require(" + json.dumps((SRC / "view_util.js").as_posix()) + ");"
                       "console.log(JSON.stringify([59.97,1893456059.97,1893456060,59.999999999,0.1+0.7,-0.5].map(U.wholeSecond)));")
    # A sum that misses a full second by rounding alone is that second.
    assert seconds == [59, 1893456059, 1893456060, 60, 0, -1]
    # fmtClock rounds to a tenth: its text is only cut to the second where it was given one.
    for path in SRC.glob("*.js"):
        for call in re.findall(r"fmtClock\((.*?)\)\.slice\(0, 8\)", path.read_text(encoding="utf-8")):
            assert re.match(r"(VDRViewUtil\.)?wholeSecond\(|Math\.floor\(", call), f"{path.name}: {call}"


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_long_tables_page_by_500_rows_with_translated_step_buttons():
    result = run_node("const U=require(" + json.dumps((SRC / "view_util.js").as_posix()) + r""");
const tr=(k,p)=>p?k+':'+p.first+'-'+p.last+'/'+p.count:k, esc=v=>String(v).replace(/</g,'&lt;');
console.log(JSON.stringify({rows:U.PAGE_ROWS,small:U.pageControls(0,500,tr,esc),first:U.pageControls(0,1201,tr,esc),
 last:U.pageControls(1000,1201,tr,esc),starts:[[0,1201],[499,1201],[500,1201],[5000,1201],[-3,1201],[7,0]].map(([i,n])=>U.pageStart(i,n))}));
""")
    assert result["rows"] == 500 and result["small"] == ""
    assert 'data-step="-1" disabled>page.prev' in result["first"] and "page.range:1-500/1201" in result["first"]
    assert 'data-step="1">page.next' in result["first"]
    assert "page.range:1001-1201/1201" in result["last"] and 'data-step="1" disabled>page.next' in result["last"]
    assert result["starts"] == [0, 0, 500, 1000, 0, 0]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_sizes_are_shown_in_b_kb_or_mb():
    result = run_node("const U=require(" + json.dumps((SRC / "view_util.js").as_posix()) + ");"
                      "console.log(JSON.stringify([0,1023,1024,2254,10239,10240,1048575,1048576,10485759,10485760,182946816].map(U.sizeText)));")
    assert result == ["0 B", "1023 B", "1.0 KB", "2.2 KB", "10.0 KB", "10 KB", "1024 KB", "1.0 MB", "10.0 MB", "10 MB", "174 MB"]


@pytest.mark.skipif(not NODE, reason="node is not installed")
def test_helpers_and_vessel_rules_are_page_globals_in_the_browser():
    # Without module.exports (the built page) the same files define globals for the views and app.js.
    code = "const vm=require('node:vm'),fs=require('node:fs'),box={DSP:{}};vm.createContext(box);\n"
    for name in ("view_util.js", "view_vessels.js"):
        code += "vm.runInContext(fs.readFileSync(" + json.dumps((SRC / name).as_posix()) + ",'utf8'),box);\n"
    code += "console.log(JSON.stringify([Object.keys(box.VDRViewUtil).sort(),Object.keys(box.VDRVesselsView).sort()]));"
    util, vessels = run_node(code)
    assert util == ["FRESH", "HOLD", "ONE_REPORT", "PAGE_ROWS", "UNDER_WAY", "ago", "apart", "bearing", "byInput", "byKey", "chartText", "clockTime", "dateTime", "difference", "download", "duration", "esc", "grouped", "helm", "instrument", "keepFocus", "lastAtOrBefore", "lastT", "lasting", "pad", "pageControls", "pageStart", "paired", "patch", "prcKey", "queryMs", "rpmKey", "saveTable", "signed", "sizeText", "sourceNames", "spacePlays", "standing", "steadyGap", "steadyHeight", "telegraphKey", "toClipboard", "toSide", "twoRudders", "upTo", "watchSpace", "wholeSecond", "written"]
    assert vessels == ["AIS_MODES", "MILE", "STATION_FADE_MS", "STATION_HIDE_MS", "TARGET_FADE_MS", "TARGET_HIDE_MS", "aisTrack", "along", "between", "byCog", "closest",
                       "create", "heardIn", "hullSize", "hullsAt", "middleHeading", "nearestPass", "onWays", "ownTrack", "placeAt", "plausible", "pointing", "pointingAt", "reachable", "sides", "targetAt", "ways", "whereAt", "windowTrack"]


def test_every_view_module_is_built_before_app_and_checked_for_types():
    modules = build.MAIN_MODULES
    assert len(VIEWS) >= 12 and "view_util.js" in VIEWS
    for name in VIEWS:
        assert modules.index("layout.js") < modules.index(name) < modules.index("app.js"), name
        source = (SRC / name).read_text(encoding="utf-8")
        assert source.startswith("// @ts-check\n"), name
        assert "function create(" in source or name in ("view_util.js", "view_trend.js"), name
    # The clock correction and time zone change while reviewing; views read them through ofs(), ofsBasis() and tz().
    for name in VIEWS:
        assert not re.search(r"\b(?:OFS|OFS_BASIS|TZ)\b", (SRC / name).read_text(encoding="utf-8")), name
    app = (SRC / "app.js").read_text(encoding="utf-8")
    assert app.index("const view = {") < app.index("VDRVesselsView.create(") < app.index("VDRMapView.create(")


def test_every_module_has_a_row_in_both_module_tables_of_the_architecture():
    # Whoever takes over the tool finds its parts there; five modules had been left out before this was checked.
    text = (SRC.parent / "ARCHITECTURE.md").read_text(encoding="utf-8")
    modules = sorted(path.name for path in SRC.glob("*.js"))
    parts = text.split("\n# Architecture (English)\n")
    assert len(parts) == 2
    for part in parts:
        cells = [row.split("|")[2] for row in part.splitlines() if row.startswith("| ") and row.count("|") >= 4]
        named = [name for cell in cells for name in re.findall(r"`([\w*]+\.js)`", cell)]
        assert [m for m in modules if not any(fnmatch(m, name) for name in named)] == []
        assert [name for name in named if not any(fnmatch(m, name) for m in modules)] == []


def test_no_mark_on_the_map_is_a_stop_for_tab():
    # A busy port has hundreds of ships between the map and the transcript, and the own ship does nothing when pressed: the table of the AIS targets has the buttons.
    source = (SRC / "view_map.js").read_text(encoding="utf-8")
    marks = re.findall(r"L\.marker\(\[0, 0\], \{([^\n]*)", source)
    assert len(marks) == 4 and all("keyboard: false" in options for options in marks), marks
    assert "keyboard: true" not in source and source.count("L.marker(") == 4 + source.count("{ ...mark,") and "const mark = { pane: 'graticule', interactive: false, keyboard: false }" in source
