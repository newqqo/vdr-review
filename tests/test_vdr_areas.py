"""How a layout is divided into areas, and what a layout file may hold; the cases are in areas_cases.cjs."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

NODE = shutil.which("node")
CASES = Path(__file__).with_name("areas_cases.cjs")
SRC = Path(__file__).resolve().parents[1] / "scripts" / "vdr_review" / "src"
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def case(name):
    out = subprocess.run([NODE, str(CASES), name], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(out.stdout)


def filled(cover, areas=4):
    """No area outside the workbench or over another; only the 12 px gaps are left, and more areas have more of them."""
    return cover["outside"] == 0 and cover["more"] == 0 and cover["filled"] > 0.98 - 0.01 * areas


def test_built_in_layouts_have_the_transcript_and_fill_the_workbench():
    r = case("built")
    assert r["names"] == ["typing", "screens", "conning", "overview"] and r["max"] == 8 and len(set(r["panels"])) == 12
    assert r["opens"] == {"conning": "navigation"}
    for layout in r["each"]:
        assert "text" in layout["leaves"] and layout["checked"] and filled(layout["cover"], len(layout["leaves"])), layout
    # Every panel and layout has a place in the page: a name in the menus and an element.
    html, layout = ((SRC / name).read_text(encoding="utf-8") for name in ("app.html", "layout.js"))
    for name in r["names"]:
        assert f'data-layout="{name}"' in html
    for panel in r["panels"]:
        assert re.search(r"\b" + panel + r": (\$\('|dock)", layout), panel


def test_areas_share_the_room_and_a_missing_panel_leaves_none():
    r = case("place")
    assert r["simple"] == {"areas": {"map": [0, 0, 500, 612], "text": [512, 0, 500, 612]}, "still": [],
                           "bars": [{"box": [500, 0, 12, 612], "row": True, "value": 50, "limits": [8, 92], "path": [], "a": 0, "b": 1}]}
    assert list(r["all"]["areas"]) == ["map", "radar", "tools", "text"] and len(r["all"]["bars"]) == 3
    # Without radar pictures the map takes the whole row, and that divider goes with them.
    assert r["noRadar"]["areas"]["map"][2] == r["noRadar"]["areas"]["tools"][2] == 480 and len(r["noRadar"]["bars"]) == 2
    assert r["onlyText"] == {"areas": {"text": [0, 0, 1012, 612]}, "bars": [], "still": []} and r["none"]["areas"] == {}
    # Closed tabs are one row high; the areas above get the rest, and that divider goes.
    assert r["still"]["areas"]["tools"] == [0, 571, 480, 41] and r["still"]["areas"]["map"][3] == 559
    assert r["still"]["still"] == ["tools"] and len(r["still"]["bars"]) == 2
    assert all(filled(cover) for cover in r["covers"])
    assert r["beside"]["tools"] == [0, 0, 300, 612] and r["alone"] == {"tools": [0, 0, 1012, 612]}


def test_every_area_keeps_its_least_size_in_a_smaller_window():
    r = case("fit")
    width = lambda name: {k: v[2] for k, v in r[name].items()}
    # With room for all, the chosen shares are used as they are.
    assert r["roomy"] == [48, 52] and r["same"] and width("wide") == {"map": 794, "radar": 794, "text": 400}
    # 20 % of a window 1000 px wide is too little for the transcript: it gets 340 px and the others share the rest.
    assert width("narrower") == {"map": 318, "radar": 318, "text": 340}
    assert width("three") == {"map": 180, "radar": 180, "text": 640}
    # Too little room for all of them: each gets a part in proportion to its least size.
    tight = width("tight")
    assert abs(sum(tight.values()) - 476) < 0.1 and tight["map"] == tight["radar"] and tight["text"] < 340
    # A panel that is not on screen takes nothing, and a row of tabs keeps its own height.
    assert width("hidden") == {"map": 648, "text": 340}
    assert r["column"]["tools"][3] == 120 and r["column"]["text"][3] == 380
    assert r["still"]["tools"][3] == 41 and r["still"]["text"][3] == 347
    assert r["none"] == [48, 52] and r["chosen"]


def test_changes_keep_the_transcript_and_never_the_original():
    r = case("change")
    assert r["swap"] == ["radar", "map", "tools", "text"] and r["swapText"] == ["text", "radar", "tools", "map"]
    assert r["other"] == ["event", "radar", "tools", "text"] and r["textStays"]
    assert r["split"] == ["map", "wave", "radar", "tools", "text"] and r["half"] == {"dir": "col", "sizes": [50, 50], "kids": ["map", "wave"]}
    assert r["share"] == [70, 30] and r["twice"] and r["textKept"] and r["last"] == "text" and r["pair"] == "text"
    assert r["removed"]["kids"][0]["kids"][0] == {"dir": "row", "sizes": [54, 46], "kids": ["wave", "radar"]}
    assert r["alike"] == [True, False] and r["most"] == 8 and filled(r["fullCover"]) and r["kept"]


def test_a_divider_moves_only_its_two_neighbours():
    r = case("resize")
    assert r["sizes"] == [37.5, 12.5, 50] and r["portion"] == 75
    assert r["deep"] == [25, 75] and r["rest"] == [56, 44]
    assert r["bars"] == [[40, [16, 84]], [37.5, [10, 90]]]


def test_a_panel_opened_beside_the_transcript_alone_leaves_nothing_to_divide():
    r = case("alone")
    assert (r["before"], r["open"], r["bars"], r["others"]) == (0, True, 0, 1), r


def test_the_first_click_on_the_name_of_a_screen_shows_only_that_one():
    r = case("screens")
    first = ["Radar 1", "ECDIS 1"]
    # Only the one clicked, whether it was on show or not; then each click adds or removes one, and the last one stays.
    assert r["one"] == [first, ["Radar 1"], ["Radar 1", "ECDIS 2"], ["ECDIS 2"], ["ECDIS 2"]]
    assert r["hidden"] == [first, ["Radar 2"]]
    assert r["all"] == [first, ["Radar 1", "Radar 2", "ECDIS 1", "ECDIS 2"], ["ECDIS 1"]]


def test_a_panel_of_another_size_shows_the_same_screens_in_the_columns_that_make_them_largest():
    r, two = case("screens"), "Radar 1,ECDIS 1"
    # Enlarged, made low by an open tab, narrow, and as before.
    assert r["sizes"] == [[two, 2], [two, 2], [two, 1], [two, 2]]
    assert r["closed"] == [two, 2], "a panel that is closed at first decides when it is opened"
    # The choice of the user: one, two, and all four in two rows or in one.
    assert r["chosen"] == [["ECDIS 2", 1], ["Radar 1", "ECDIS 2"], ["Radar 1,ECDIS 2", 2], 4, 2, 4]


def test_the_focus_stays_in_the_area_after_a_choice_in_its_menu():
    # The menu belongs to the panel: with another panel in the area it is another menu, and with the area gone it is hidden.
    assert case("focus") == {"another": "wave", "places": "radar", "text": "wave", "removed": "the layout menu"}


def test_the_space_bar_plays_after_the_mouse_and_belongs_to_a_control_reached_with_the_keyboard():
    result = case("space")
    always, after_mouse = ["body", "range", "none"], ["body", "button", "tick", "radio", "range", "none"]
    assert result["keys"] == result["tab"] == always and result["mouse"] == result["letter"] == after_mouse
    # Each window by itself.
    assert result["other"] == always
    assert result["dialog"] == [True, False]


def test_the_tabs_few_people_need_wait_behind_a_button():
    r, usual = case("more"), ["wave", "event", "conning", "targets", "navigation"]
    rare = ["digital", "raw", "stream"]
    assert r["first"] == r["back"] == r["next"] == usual + ["layout.more"]
    assert r["all"] == r["again"] == usual + rare + ["layout.less"] and r["kept"] is True
    # One that is opened from elsewhere has its tab as long as it is open.
    assert r["opened"] == [usual + ["raw", "layout.more"], True]
    # No button where it would show nothing, and none that hides everything.
    assert r["some"] == usual + ["layout.more"] and r["none"] == usual and r["only"] == rare


def test_the_layout_can_be_put_back_once_something_was_changed():
    r = case("reset")
    # At first, a tab opened, the sizes locked, put back, another layout, back to the usual one.
    assert r["out"] == [False, False, True, False, True, False] and r["name"] == "typing"
    assert r["changed"] and not r["other"], "a change of a layout that is not on screen is no reason"


def test_the_layout_button_puts_an_enlarged_area_back_and_nothing_else():
    r = case("enlarged")
    assert r["large"] and r["once"] and r["was"] == [True, True], "the sizes stay locked and the rarely used tabs open"
    assert r["twice"] is None, "pressed again it puts back the rest"


def test_the_second_window_always_opens_with_something():
    r = case("second")
    assert r["last"] == ["event"] and r["usual"] == ["map", "conning"] and r["none"] == ["map", "radar", "conning"]


def test_a_layout_file_comes_back_and_anything_else_is_refused():
    r = case("file")
    assert r["said"] == [False, {"i18n": "layout.exported", "i18nParams": '{"file":"vdr-layout.json"}'}]
    written = json.loads(r["text"])
    assert set(written) == {"type", "version", "lock", "tree"} and written["type"] == "vdr-review-layout"
    assert r["back"] == {"tree": written["tree"], "lock": True} and r["bom"] and r["unlocked"] is False
    assert r["bad"] == [None] * 16 and r["other"] == [None] * 4
    # Only what a layout is made of is read, and no area is smaller than its least share.
    assert r["extra"] == {"dir": "row", "sizes": [7.41, 92.59], "kids": ["map", "text"]}
    # The check of the recording was a panel of its own up to 1.56: it is on top of "Data check" now.
    assert r["former"] == [{"dir": "row", "sizes": [50, 50], "kids": ["text", "stream"]}, {"dir": "row", "sizes": [57.14, 42.86], "kids": ["text", "stream"]}]
