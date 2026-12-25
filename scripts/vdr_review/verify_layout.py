"""Exercise the resizable file:// workspace in an offline, disposable browser profile."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import tempfile

import sample_export as SAMPLE
from smoke_browser import load_folder, png
from verify_furuno import finish_load
from verify_longform import (BROWSERS, ROOT, START, TAIPEI, enable_virtual_project_file,
                             press_tab, reveal_control, seek)
from verify_workbench import (create_layout_fixture, current_project, layout_project, open_project,
                              transcript_space, validate_transcript_space)


def add_screen(folder: Path) -> None:
    """One synthetic legacy radar still, placed at the beginning of the GPS track."""
    visual = folder / "Visual" / START.strftime("%Y%m%d%H%M")
    visual.mkdir(parents=True)
    image = png(96, 64, (23, 73, 87))
    head = bytearray(32)
    head[:12] = b"VoyageDtRec "
    head[12:18] = bytes([START.year - 1900, START.month, START.day, START.hour, 0, 0])
    head[26:30] = (len(image) + 2).to_bytes(4, "big")
    head[30:] = b"\r\n"
    (visual / "R_000000.dat").write_bytes(head + image + b"\r\n")


def rects(page, *ids):
    return page.evaluate("""ids=>Object.fromEntries(ids.map(id=>{
      const r=document.getElementById(id).getBoundingClientRect();
      return [id,[r.left,r.top,r.width,r.height]];
    }))""", ids)


def divider(page, first: str, second: str):
    """The divider between two panels on screen, found by where it is: right of the first and left of the second, or between them down the page."""
    at = page.evaluate("""([a,b])=>{const box=e=>e.getBoundingClientRect(),p=box(document.getElementById(a)),q=box(document.getElementById(b));
      return [...document.querySelectorAll('#areaTools .splitter')].findIndex(s=>{if(s.hidden)return false;const r=box(s);
        return s.getAttribute('aria-orientation')==='vertical'?Math.abs(r.left-p.right)<2&&r.right<=q.left+2:Math.abs(r.top-p.bottom)<2&&r.bottom<=q.top+2})}""", [first, second])
    assert at >= 0, (first, second)
    return page.locator("#areaTools .splitter").nth(at)


def open_menu(page, name: str) -> None:
    """The menu of an area is filled once it is open: wait for its entries before reading them."""
    page.locator(f".area-menu[data-area={name}] > summary").click()
    page.locator(".area-menu[open] button").first.wait_for()


def area(page, name: str, *steps: str) -> None:
    """Choose in the menu of an area: a panel to show, or a split and then the panel for the new half."""
    page.locator(f".area-menu[data-area={name}] > summary").click()
    for step in steps:
        page.locator(f".area-menu[open] [data-i18n='{step}']").click()
    assert page.locator(".area-menu[open]").count() == 0


def drag(page, bar, dx, dy):
    box = bar.bounding_box()
    assert box and box["width"] and box["height"], bar
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=5)
    page.mouse.up()
    assert not bar.evaluate("e=>e.classList.contains('dragging')")


LIST_GEOMETRY = "(()=>{const r=document.getElementById('edlist').getBoundingClientRect();return [r.top,r.height]})()"

# A panel tells the page a moment later that it was opened.
SETTLED = "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,60))))"


def map_space(page, width: int) -> dict:
    """An open tool leaves the map room, every wave track fits, and map messages float over the map (#9)."""
    page.locator("#toolDock [data-tab=wave]").click()
    page.locator("#waveDetails .tool-window").wait_for()
    page.wait_for_function("document.querySelector('#edwaves').style.getPropertyValue('--wave-h')")
    page.wait_for_timeout(200)
    geometry = page.evaluate("""() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const scroll = box('#waveDetails .tool-scroll'), tabs = [...document.querySelectorAll('#toolDock > button:not([hidden])')];
      return {map: Math.round(box('#map').height), tool: Math.round(scroll.height),
        tabRows: new Set(tabs.map(e => Math.round(e.getBoundingClientRect().top))).size,
        tracksFit: [...document.querySelectorAll('.wave-canvas')].every(c => c.getBoundingClientRect().bottom <= scroll.bottom + 1),
        track: document.querySelector('#edwaves').style.getPropertyValue('--wave-h'),
        scale: [...document.querySelectorAll('#map .map-scale .leaflet-control-scale-line')].map(e => e.textContent),
        gridLabels: document.querySelectorAll('#map .grat-label').length}; }""")
    assert geometry["tabRows"] == 1 and geometry["tracksFit"], geometry
    assert geometry["map"] >= (260 if width < 1600 else 380), geometry
    assert len(geometry["scale"]) == 2 and geometry["scale"][0].endswith(" NM"), geometry
    assert geometry["gridLabels"] > 0, "Without a basemap the map draws labelled grid lines"
    # A map message appears over the map without changing its size.
    page.evaluate("document.querySelector('#mapstatus').textContent='SYNTHETIC map message'")
    page.wait_for_timeout(100)
    assert round(page.locator("#map").bounding_box()["height"]) == geometry["map"]
    page.evaluate("document.querySelector('#mapstatus').textContent=''")
    # A panel can have an area of its own and another be open as a tab; one step back undoes it.
    opened = lambda: page.locator("#workbench > .tool[open]").evaluate_all("ds=>ds.map(d=>d.id).sort()")
    area(page, "radar", "layout.wave")
    press_tab(page, "stream")
    assert opened() == ["streamDetails", "waveDetails"] and page.locator("#toolDock [data-tab=wave]").is_hidden()
    page.locator("#layoutUndo").click()
    assert opened() == ["radarDetails", "waveDetails"] and page.locator("#layoutUndo").is_hidden()
    page.locator("#toolDock [data-tab=stream]").click()
    assert opened() == ["radarDetails", "streamDetails"], "one tab is open at a time"
    # The open tab closes it again, and only the row of tabs is left.
    page.locator("#toolDock [data-tab=stream]").click()
    assert opened() == ["radarDetails"] and page.locator("#toolDock").bounding_box()["height"] < 60
    return geometry


def panel_states(page) -> dict:
    """Selecting a line or opening an option must not move or shrink the transcript list (#8)."""
    page.evaluate("document.activeElement?.blur?.()")
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    states = {"default": page.evaluate(LIST_GEOMETRY)}
    rows = page.locator("#edlist .tx")
    # Focus selects a line the way the keyboard does, without starting playback.
    rows.nth(1).evaluate("e=>e.focus()")
    page.wait_for_function("document.querySelector('#edlist .er.act > #edtool:not(.off)')")
    states["selected"] = page.evaluate(LIST_GEOMETRY)
    for name in ("viewOptions", "speakerOptions"):
        page.locator(f"#{name} > summary").click()
        assert page.locator("details.popover[open]").evaluate_all("ds=>ds.map(d=>d.id)") == [name]
        page.evaluate(SETTLED)
        states[name] = page.evaluate(LIST_GEOMETRY)
    # A search moves the list below its open panel, so that the first line found can be read; without it all is as before.
    word = rows.nth(1).input_value()
    page.locator("#viewOptions > summary").click()
    page.locator("#edq").fill(word)
    page.evaluate(SETTLED)
    panel, first = page.locator("#viewOptions .options-body").bounding_box(), page.locator("#edlist .er").first.bounding_box()
    assert first["y"] >= panel["y"] + panel["height"], (panel, first)
    page.locator("#edq").fill("")
    page.evaluate(SETTLED)
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    states["searched"] = page.evaluate(LIST_GEOMETRY)
    page.locator("#editmode").check()  # in the panel that is still open
    page.locator("#viewOptions > summary").click()
    assert page.locator("details.popover[open]").count() == 0
    assert page.locator("#edstrip").is_visible()
    states["advanced"] = page.evaluate(LIST_GEOMETRY)
    reveal_control(page, "#editmode")
    page.locator("#editmode").uncheck()
    page.mouse.click(5, 5)  # a click elsewhere closes the open option
    assert page.locator("details.popover[open]").count() == 0
    top, height = states["default"]
    assert all(abs(v[0] - top) < .5 for v in states.values()), states
    assert all(abs(v[1] - height) < .5 for k, v in states.items() if k != "advanced"), states
    # The strip moves to the typing area; the list gives up height at the bottom only.
    assert height - 70 < states["advanced"][1] < height, states
    # When the toolbar leaves a line above, the newly selected line stays where it was.
    page.evaluate("""()=>{const l=document.getElementById('edlist'),r=l.querySelectorAll('.er')[3];
      l.scrollTop+=r.getBoundingClientRect().top-l.getBoundingClientRect().top-4}""")
    rows.nth(3).evaluate("e=>e.focus()")
    page.wait_for_function("document.querySelector('#edlist .er.act')?.dataset.id===document.querySelectorAll('#edlist .er')[3].dataset.id")
    target = page.locator("#edlist .er").nth(5)
    before = target.bounding_box()["y"]
    rows.nth(5).evaluate("e=>e.focus()")
    page.wait_for_function("document.querySelectorAll('#edlist .er')[5].querySelector('#edtool')")
    states["selected_line_moved"] = target.bounding_box()["y"] - before
    assert abs(states["selected_line_moved"]) < 1, states
    assert page.locator("#edlist .er .etime").first.bounding_box()["height"] >= 24
    page.evaluate("document.activeElement?.blur?.()")
    return states


def radar_zoom(page) -> dict:
    """#13: zoom, move and play without leaving the enlarged screen."""
    stage = page.locator("#radarStage")
    assert page.evaluate("document.activeElement.id") == "radarStage"
    assert page.locator("#radarSwitch").is_hidden(), "one screen leaves nothing to choose"
    assert page.locator("#radarPrev").is_disabled() and page.locator("#radarNext").is_disabled(), "there is one picture"
    zoom = lambda: page.evaluate("""() => [document.getElementById('radarZoomFit').textContent,
      document.getElementById('radarBig').style.transform]""")
    box = lambda: page.evaluate("""() => { const r = document.getElementById('radarBig').getBoundingClientRect();
      return [r.left, r.top, r.width, r.height]; }""")
    plain = box()
    # #25: a small screen (96 x 64 here) is shown at a usable size, not its own pixels.
    least = page.evaluate("Math.min(innerHeight*0.6, innerHeight*0.96-96)")
    assert plain[3] >= least - 1, (plain, least)
    page.locator("#radarZoomIn").click()
    assert zoom()[0] == "150%", zoom()
    s = stage.bounding_box()
    x, y = s["x"] + s["width"] / 2, s["y"] + s["height"] / 2
    page.mouse.move(x, y)
    page.mouse.wheel(0, -100)
    page.wait_for_function("document.getElementById('radarZoomFit').textContent === '188%'")
    zoomed = box()
    assert abs(zoomed[2] - plain[2] * 1.875) < 1, (plain, zoomed)
    page.mouse.down()
    page.mouse.move(x - 20, y - 10, steps=4)
    page.mouse.up()
    dragged = box()
    assert abs(dragged[0] - zoomed[0] + 20) < 1.5 and abs(dragged[1] - zoomed[1] + 10) < 1.5, (zoomed, dragged)
    # The zoomed image never leaves a gap inside its own frame.
    # Release well outside the image: the view stays open.
    page.mouse.move(x, y)
    # Far enough to reach the edges of the enlarged image, released outside the dialog.
    page.mouse.down(); page.mouse.move(x + 600, y + 300, steps=4); page.mouse.up()
    assert page.locator("#radarDialog").is_visible(), "a drag released outside closed the view"
    edge = box()
    assert abs(edge[0] - plain[0]) < 1.5 and abs(edge[1] - plain[1]) < 1.5, (plain, edge)
    stage.focus()
    page.keyboard.press("0")
    assert zoom() == ["100%", ""], zoom()
    page.keyboard.press("=")
    assert zoom()[0] == "150%"
    before = box()
    page.keyboard.press("ArrowLeft")
    assert box()[0] > before[0] + 1, "ArrowLeft looks further left"
    stage.dblclick()
    assert zoom() == ["100%", ""], "double-click resets the zoom"
    stage.dblclick()
    assert zoom()[0] == "200%", "double-click zooms in from the fitted size"
    page.keyboard.press("-")
    page.keyboard.press("-")
    assert zoom() == ["100%", ""], zoom()
    # Playing and stepping from the dialog are checked in verify_furuno.py; here they would change the project bytes compared below.
    clock = page.locator("#radarBigClock").inner_text()
    assert clock and clock == page.locator("#clock").inner_text(), (clock, page.locator("#clock").inner_text())
    return {"zoomed": [round(v) for v in zoomed], "dragged": [round(v) for v in dragged], "clock": clock}


def enlarge(page) -> dict:
    """#13, #160: any area can take the room of the others; the transcript stays beside it."""
    row = rects(page, "toolDock", "radarDetails", "edpanel")
    count = page.locator("#radarCount")
    assert count.inner_text() == "1" and count.get_attribute("title") == page.evaluate("VDRI18n.t('appui.radar.sourceCount',{count:1})")
    button = page.locator(".area-full[data-area=radar]")
    label = button.get_attribute("aria-label")
    button.click()
    large = rects(page, "radarDetails", "edpanel")
    assert page.locator("#map").is_hidden() and button.get_attribute("aria-pressed") == "true"
    assert button.get_attribute("aria-label") == page.evaluate("VDRI18n.t('layout.shrink')") != label
    assert large["radarDetails"][2] > row["radarDetails"][2] + 100 and large["radarDetails"][2] >= row["toolDock"][2] - 2, (row, large)
    assert large["radarDetails"][3] > row["radarDetails"][3] and large["edpanel"] == row["edpanel"], (row, large)
    button.click()
    assert page.locator("#map").is_visible() and button.get_attribute("aria-pressed") == "false"
    page.wait_for_function("document.getElementById('map').clientWidth > 100")
    # A double-click on the title does the same; the transcript enlarged is alone.
    page.locator("#radarDetails > summary").dblclick()
    assert page.locator("#map").is_hidden()
    page.locator("#radarDetails > summary").dblclick()
    page.locator(".area-full[data-area=text]").click()
    assert page.locator("#map").is_hidden() and page.locator("#radarDetails").is_hidden() and page.locator("#edcompose").is_visible()
    page.locator(".area-full[data-area=text]").click()
    back = rects(page, "toolDock", "radarDetails", "edpanel")
    assert back == row, (row, back)
    return {"radar_width": [round(row["radarDetails"][2]), round(large["radarDetails"][2])]}


def layouts(page, out: Path) -> dict:
    """#160: another layout, an own one, the lock, a layout file, and one step back."""
    prefs = lambda: page.evaluate("JSON.parse(localStorage.getItem('vdrreview:layout'))")
    panels = lambda: page.evaluate("""()=>{const w=document.getElementById('workbench').getBoundingClientRect();
      return Object.fromEntries([...document.querySelectorAll('#workbench > :is(section,aside,details,div):not(#areaTools,.tabbed)')].filter(e=>e.checkVisibility())
        .map(e=>{const r=e.getBoundingClientRect();return [e.id,[r.left-w.left,r.top-w.top,r.width,r.height].map(Math.round)]}))}""")
    menu = lambda selector: (page.locator("#layoutMenu > summary").click(), page.locator(selector).click())
    typing = panels()
    assert set(typing) == {"mapPanel", "radarDetails", "toolDock", "edpanel"}, typing
    assert page.locator("#layoutNames [data-layout=mine]").is_disabled(), "nothing is saved yet"
    # From the keyboard: the menu, then a layout.
    page.locator("#layoutMenu > summary").press("Enter")
    page.locator("#layoutNames [data-layout=screens]").press("Enter")
    screens = panels()
    assert page.locator("#layoutMenu").evaluate("d=>!d.open") and prefs()["name"] == "screens"
    assert screens["radarDetails"][2] > 1.5 * typing["radarDetails"][2] and screens["mapPanel"][1] > screens["radarDetails"][1], (typing, screens)
    # Choosing a panel that is on screen swaps the two; the transcript can move but has no way off the screen.
    area(page, "text", "ui.radarTitle")
    swapped = panels()
    assert swapped["edpanel"] == screens["radarDetails"] and swapped["radarDetails"] == screens["edpanel"], (screens, swapped)
    open_menu(page, "text")
    offered = page.locator(".area-menu[open] button").evaluate_all("bs=>bs.map(b=>b.dataset.i18n)")
    assert "layout.removeArea" not in offered and "layout.event" not in offered and "layout.splitRow" in offered, offered
    page.keyboard.press("Escape")
    assert page.locator(".area-menu[open]").count() == 0 and page.evaluate("__vdrReview.player.paused")
    page.locator("#layoutUndo").click()
    assert panels() == screens
    # An area too low for two cannot be split that way.
    open_menu(page, "map")
    assert page.locator(".area-menu[open] [data-i18n='layout.splitCol']").is_disabled(), screens
    page.keyboard.press("Escape")
    # Up to eight areas, none over another, each of a usable size, then no more splits.
    for of, side, panel in (("text", "Col", "wave"), ("radar", "Row", "event"), ("event", "Col", "navigation"), ("radar", "Col", "stream")):
        area(page, of, "layout.split" + side, "layout." + panel)
    eight = panels()
    assert eight["edpanel"][3] >= 329 and all(h >= 119 for _, _, _, h in eight.values()), eight
    boxes = list(eight.values())
    assert len(boxes) == 8, eight
    for i, (x, y, w, h) in enumerate(boxes):
        assert x >= 0 and y >= 0 and w > 0 and h > 0, eight
        for X, Y, W, H in boxes[i + 1:]:
            assert x + w <= X + 1 or X + W <= x + 1 or y + h <= Y + 1 or Y + H <= y + 1, eight
    open_menu(page, "map")
    assert page.locator(".area-menu[open] [data-i18n='layout.splitRow']").count() == 0
    page.keyboard.press("Escape")
    for panel in ("stream", "navigation", "event"):
        area(page, panel, "layout.removeArea")
    mine = panels()
    assert len(mine) == 5
    menu("#layoutSave")
    menu("#layoutLock")
    assert prefs()["name"] == "mine" and prefs()["lock"] is True and panels() == mine
    bar = page.locator("#areaTools .splitter:not([hidden])").first
    assert bar.get_attribute("aria-disabled") == "true" and bar.get_attribute("tabindex") == "-1"
    open_menu(page, "map")
    assert page.locator(".area-menu[open] [data-i18n='layout.removeArea']").count() == 0
    page.keyboard.press("Escape")
    page.locator("#layoutMenu > summary").click()
    with page.expect_download() as download:
        page.locator("#layoutExport").click()
    kept = out / "vdr-layout.json"
    download.value.save_as(kept)
    assert page.locator("#layoutNotice").text_content() == "已下載 " + download.value.suggested_filename, page.locator("#layoutNotice").text_content()
    written = json.loads(kept.read_text(encoding="utf-8"))
    assert set(written) == {"type", "version", "lock", "tree"} and written["lock"] is True and written["tree"] == prefs()["mine"], written
    # The built-in layout is as it was; reset puts back the one on screen and leaves the others.
    menu("#layoutLock")
    menu("#layoutNames [data-layout=screens]")
    page.locator("#resetLayout").click()
    notice = page.locator("#layoutNotice")
    assert panels() == screens and prefs()["mine"] == written["tree"] and notice.text_content() == "已還原版面", notice.text_content()
    # A file that is no layout changes nothing; a layout file becomes "my layout".
    bad = out / "not-a-layout.json"
    bad.write_text('{"type":"vdr-review-layout","version":1,"tree":"map"}', encoding="utf-8")
    page.locator("#layoutFile").set_input_files(str(bad))
    page.wait_for_function("document.getElementById('layoutNotice').textContent===VDRI18n.t('layout.badFile')")
    assert panels() == screens
    page.locator("#layoutFile").set_input_files(str(kept))
    page.wait_for_function("document.getElementById('layoutNotice').textContent===VDRI18n.t('layout.imported')")
    assert panels() == mine and prefs()["name"] == "mine" and prefs()["lock"] is True
    page.locator("#resetLayout").click()
    assert panels() == mine and "我的版面" in notice.text_content(), notice.text_content()
    # Pressed again with nothing left to put back, it goes to the layout the tool starts with.
    page.locator("#resetLayout").click()
    assert panels() == typing and prefs()["name"] == "typing" and "「聽打」" in notice.text_content(), (panels(), notice.text_content())
    assert page.locator("#resetLayout").is_hidden(), "nothing is changed any more: there is nothing to reset"
    menu("#layoutNames [data-layout=mine]")
    assert panels() == mine
    page.screenshot(path=str(out / "own-layout.png"))
    page.evaluate("localStorage.removeItem('vdrreview:layout')")
    return {"typing": typing, "screens": screens, "mine": mine}


def title_rows(page) -> dict:
    """The transcript title, progress and save buttons stay on one line in every language."""
    rows = {}
    for locale in ("en", "ja", "zh-CN", "zh-TW"):
        page.locator("#uiLanguage").select_option(locale)
        rows[locale] = page.evaluate("""()=>{const mid=e=>{const r=e.getBoundingClientRect();return r.top+r.height/2};
          const h=document.querySelector('.edtitle h2'),save=document.getElementById('saveP'),load=document.getElementById('loadP');
          // Loose text beside the title (such as a stray "<") would show on screen.
          const loose=[...document.querySelector('.edtitle').childNodes].filter(n=>n.nodeType===3&&n.textContent.trim()).map(n=>n.textContent);
          return {offset:Math.max(Math.abs(mid(h)-mid(save)),Math.abs(mid(h)-mid(load))),title:h.textContent===VDRI18n.t('review.title'),loose}}""")
    assert all(v["offset"] < 8 and v["title"] and not v["loose"] for v in rows.values()), rows
    return {locale: v["offset"] for locale, v in rows.items()}


def small_fixes(page, browser, html: Path, folder: Path) -> dict:
    """#25: filter line, table time buttons, seek-bar keys, chart labels, empty-list hint and incident-time formats."""
    out = {}
    t = lambda key, params=None: page.evaluate("([k,p])=>VDRI18n.t(k,p||undefined)", [key, params])
    rows = lambda: page.locator("#edlist .er").count()
    total, note, query = rows(), page.locator("#edFilterNote"), page.locator("#edq")
    assert note.is_hidden()
    reveal_control(page, "#edq")
    query.fill("05")
    note.wait_for()
    shown = rows()
    assert 0 < shown < total and page.locator("#edFilterShown").inner_text() == t("ui.filterShown", {"shown": shown, "total": total})
    page.keyboard.press("Escape")
    assert page.locator("#viewOptions").evaluate("d=>!d.open") and note.is_visible(), "The line stays after the menu closes"
    reveal_control(page, "#edq")
    query.fill("SYNTHETIC-NO-MATCH")
    page.locator("#edlist .empty").wait_for()
    assert page.locator("#edFilterShown").inner_text() == t("ui.filterShown", {"shown": 0, "total": total})
    page.keyboard.press("Escape")  # the open menu covers the top of the list, as designed
    page.locator("#edClearFilter").click()
    assert note.is_hidden() and query.input_value() == "" and rows() == total
    assert page.evaluate("document.activeElement===document.querySelector('#viewOptions > summary')")
    page.evaluate("document.getElementById('viewOptions').open=false")
    out["filter"] = {"shown": shown, "total": total}
    # Time buttons in the event table are at least 24 px tall.
    page.locator("#toolDock [data-tab=event]").click()
    page.locator("#eventList .etime").first.wait_for()
    # Found and measured in one step: a moment after a line is typed the list is drawn anew.
    heights = page.evaluate("[...document.querySelectorAll('#eventList .etime')].slice(0,8).map(b=>b.getBoundingClientRect().height)")
    assert heights and min(heights) >= 24, heights
    # The chart is drawn at its displayed size, so its 12 px labels are not squeezed.
    page.locator("#toolDock [data-tab=navigation]").click()
    page.wait_for_function("""()=>{const c=document.getElementById('cv'),r=c.getBoundingClientRect();
      return r.width>0&&Math.abs(c.width-Math.round(r.width*devicePixelRatio))<=1&&Math.abs(c.height-Math.round(r.height*devicePixelRatio))<=1}""")
    out["chart"] = page.evaluate("(()=>{const c=document.getElementById('cv');return [c.width,c.height,devicePixelRatio]})()")
    page.locator("#toolDock [data-tab=navigation]").click()
    # Seek-bar keys: arrows 1 s, Page Up / Page Down 1 min, Home / End.
    seek(page, 30)
    now = lambda: round(page.evaluate("__vdrReview.player.currentTime"), 1)
    duration = page.evaluate("+document.getElementById('seek').max")
    page.locator("#seek").focus()
    steps = []
    for key in ("ArrowRight", "ArrowLeft", "PageUp", "PageDown", "Home", "End"):
        page.keyboard.press(key)
        steps.append(now())
    assert steps[:5] == [31.0, 30.0, min(90.0, round(duration, 1)), 30.0, 0.0] and abs(steps[5] - duration) < 0.2, (steps, duration)
    out["seek_keys"] = steps
    seek(page, 30)
    # A fresh browser profile: the incident-time hint, then the empty transcript's starting hint.
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", offline=True, viewport={"width": 1366, "height": 768})
    try:
        fresh = context.new_page()
        fresh.goto(html.resolve().as_uri())
        fresh.locator("#basemap").select_option("blank")
        fresh.locator("#fdir").set_input_files(str(folder))
        fresh.wait_for_function("!document.getElementById('loadbtn').disabled")
        fresh.locator("#evt").fill("2301")
        message = fresh.evaluate("VDRI18n.t('core.media.clock')")
        fresh.wait_for_function("m=>document.getElementById('winsum').textContent.includes(m)", arg=message)
        assert "18:43" in message
        fresh.locator("#evt").fill("")
        fresh.locator("#loadbtn").click()
        fresh.locator("#mainpane").wait_for(state="visible", timeout=60000)
        hint = fresh.locator("#edlist .empty").inner_text()
        assert hint == fresh.evaluate("VDRI18n.t('editor.noRecords')") and "Alt+←" in hint, hint
        out["empty_hint"] = hint
    finally:
        context.close()
    return out


def period_end(page) -> float:
    """The end of the period itself can be gone to."""
    go, seconds = page.locator("#go"), page.evaluate("(__vdrReview.W1 - __vdrReview.W0) / 1000")
    go.fill(f"+{seconds:.0f}")
    page.locator("#gobtn").click()
    assert not go.evaluate("e=>e.validity.customError") and abs(page.evaluate("__vdrReview.player.currentTime") - seconds) < 1
    go.fill("")
    return seconds


def wording(page) -> dict:
    """Jump help and messages, About parts, timeline legend and name, target and text sizes."""
    go, status = page.locator("#go"), page.locator("#playstatus")
    assert go.get_attribute("placeholder") == "hh:mm:ss" and "2026-01-01 00:10:00" in go.get_attribute("title")
    go.fill("tomorrow")
    page.locator("#gobtn").click()
    unreadable = go.evaluate("e=>[e.validity.customError,e.validationMessage]")
    assert unreadable[0] and unreadable[1].startswith("看不懂這個時間") and status.inner_text() == unreadable[1], unreadable
    go.fill("2000-01-01 00:00:00")
    assert not go.evaluate("e=>e.validity.customError"), "typing clears the message"
    page.locator("#gobtn").click()
    outside = go.evaluate("e=>e.validationMessage")
    assert outside.startswith("這個時間不在本次載入範圍內（") and "～" in outside and status.inner_text() == outside, outside
    go.fill("")
    assert not go.evaluate("e=>e.validity.customError")

    page.locator("#about > summary").click()
    about = page.evaluate("""()=>{const a=document.querySelector('#about'),lic=a.querySelector('details.licences');
      return {heads:[...a.querySelectorAll('h3')].map(h=>h.textContent),open:lic.open,shown:lic.querySelector('pre').checkVisibility(),
        links:[...a.querySelectorAll('a[href]')].map(x=>[x.getAttribute('href'),x.target,x.rel])}}""")
    assert about["heads"] == ["使用須知", "授權與第三方元件"] and not about["open"] and not about["shown"], about
    assert not about["links"], about  # the manual has its own button (verify_sample.py opens it)
    page.locator("#about > summary").click()

    legend, seek = page.locator("#seekLegend"), page.locator("#seekmap")
    assert legend.is_visible() and seek.get_attribute("role") == "img" and seek.get_attribute("aria-label") == "時間軸概覽"
    legend.locator("summary").click()
    items = legend.locator("li").all_inner_texts()
    assert items == ["逐字稿", "還沒聽過", "聽不清楚", "缺段", "數位輸入", "警報等事件", "俥鐘・操舵"], items
    x, y, w, h = legend.locator("ul").evaluate("e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}")
    viewport = page.viewport_size
    assert x >= 0 and y >= 0 and x + w <= viewport["width"] and y + h <= viewport["height"], (x, y, w, h)
    page.locator("#clock").click()
    assert not legend.evaluate("e=>e.open"), "a click elsewhere closes the legend"

    sizes = page.evaluate("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect();
      const small=[...document.querySelectorAll('body *')].filter(e=>e.checkVisibility()&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())
        &&parseFloat(getComputedStyle(e).fontSize)<12).map(e=>(e.id||e.className||e.parentElement.className)+' '+getComputedStyle(e).fontSize);
      return {badge:r('#tcbtn').height,seek:r('#seek').height,
        boxes:[...document.querySelectorAll('input[type=checkbox]')].filter(e=>e.checkVisibility()).map(e=>Math.min(e.getBoundingClientRect().width,e.getBoundingClientRect().height)),
        small:[...new Set(small)]}}""")
    assert sizes["badge"] >= 24 and sizes["seek"] >= 24 and sizes["boxes"] and min(sizes["boxes"]) >= 16, sizes
    assert all("grat-label" in s for s in sizes["small"]), sizes  # only the map's grid labels are smaller than 12 px
    return sizes


LINE_IN_VIEW = """n=>{const l=document.getElementById('edlist'),key='合成字幕 '+String(n).padStart(2,'0');
  const r=[...l.querySelectorAll('.er')].find(r=>r.querySelector('.tx')?.value.startsWith(key));if(!r)return false;
  const b=l.getBoundingClientRect(),i=r.getBoundingClientRect();return i.top>=b.top-2&&i.top<=b.bottom-24}"""


def map_follow(page) -> dict:
    """#24: moving the map by hand stops following; the interpolation note is a small badge."""
    center = "(()=>{const c=__vdrReview.map.getCenter();return [c.lat,c.lng]})()"
    ship = "(()=>{const d=document.querySelector('#map').dataset;return [Number(d.shipLat),Number(d.shipLon)]})()"
    # Leaflet pans in whole pixels, so "centred" means the ship is within 2 px of the map's middle.
    centred = f"""(()=>{{const m=__vdrReview.map,p=m.latLngToContainerPoint({ship});
      return p.distanceTo(m.getSize().divideBy(2))<2}})()"""
    follow, back = page.locator("#follow"), page.locator("#backToShip")
    if not follow.is_checked():
        follow.check()
    assert back.is_hidden()
    box = page.locator("#map").bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 140, y + 60, steps=8)
    page.mouse.up()
    assert not follow.is_checked() and back.is_visible()
    moved = page.evaluate(center)
    seek(page, 41)
    after = page.evaluate(center)
    assert abs(after[0] - moved[0]) < 1e-9 and abs(after[1] - moved[1]) < 1e-9, "Playback must not pull the map back"
    back.click()
    assert follow.is_checked() and back.is_hidden()
    page.wait_for_function(centred)
    page.locator("#map").focus()
    page.keyboard.press("ArrowLeft")
    assert not follow.is_checked() and back.is_visible()
    follow.check()
    assert back.is_hidden()
    page.wait_for_function(centred)
    # Between two fixes the position is interpolated: a badge, not an announced message.
    seek(page, 41.5)
    page.wait_for_function("document.querySelector('#map').dataset.interpolated==='true'")
    badge = page.locator("#mapInterp")
    assert badge.is_visible() and page.locator("#mapstatus").is_hidden()
    labels = badge.evaluate("e=>({name:e.getAttribute('aria-label'),title:e.title,text:e.textContent,want:VDRI18n.t('map.interpolatedHint'),short:VDRI18n.t('map.interpolated')})")
    assert labels["name"] == labels["title"] == labels["want"] and labels["text"] == labels["short"], labels
    overlap = page.evaluate("""()=>{const b=document.querySelector('#mapInterp').getBoundingClientRect();
      return [...document.querySelectorAll('#map .leaflet-control-scale')].some(s=>{const r=s.getBoundingClientRect();
        return b.left<r.right&&r.left<b.right&&b.top<r.bottom&&r.top<b.bottom})}""")
    assert not overlap, "The interpolation badge stays clear of the scale"
    return {"badge": badge.bounding_box(), "labels": labels}


def list_follow(page) -> dict:
    """The list follows seeks and playback, also while typing, and offers a way back (#21)."""
    player = "__vdrReview.player"
    page.evaluate(player + ".pause()")
    page.evaluate("document.activeElement?.blur?.()")
    scroll_top = lambda: page.locator("#edlist").evaluate("e=>e.scrollTop")
    back = page.locator("#edBackToPlay")
    # Line n starts at 3 + 5 (n - 1) seconds; a seek while paused brings it into view.
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    seek(page, 79)
    page.wait_for_function(LINE_IN_VIEW, arg=16)
    assert back.is_hidden()
    # Playback follows while the typing box has focus.
    seek(page, 57.4)
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    page.locator("#edcompose").focus()
    page.evaluate(player + ".play()")
    page.wait_for_function(player + ".currentTime>=58.4", timeout=30000)
    page.wait_for_function(LINE_IN_VIEW, arg=12)
    page.evaluate(player + ".pause()")
    assert page.locator("#edcompose").input_value() == ""
    # A line being edited is never scrolled away; the way back appears instead.
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    page.locator("#edlist .tx").first.evaluate("e=>e.focus()")
    page.wait_for_timeout(100)
    top = scroll_top()
    seek(page, 79)
    page.wait_for_timeout(300)
    assert scroll_top() == top, "The list moved under a line being edited"
    assert back.is_visible() and back.get_attribute("data-dir") == "down"
    # Scrolling by hand pauses following until the button is pressed.
    page.evaluate("document.activeElement?.blur?.()")
    page.locator("#edlist").dispatch_event("wheel")
    page.locator("#edlist").evaluate("e=>e.scrollTop=0")
    page.evaluate(player + ".play()")
    page.wait_for_function(player + ".currentTime>=83.4", timeout=30000)
    page.evaluate(player + ".pause()")
    page.wait_for_timeout(300)
    assert scroll_top() == 0, "Following resumed after a manual scroll"
    assert back.is_visible()
    box = back.bounding_box()
    assert box["height"] >= 24, box
    back.click()
    page.wait_for_function(LINE_IN_VIEW, arg=17)
    page.wait_for_function("document.getElementById('edBackToPlay').hidden")
    return {"seek_paused": 16, "typing_box_playback": 12, "editing_kept": True, "manual_scroll_back": 17}


def laptop_height(page):
    """#23: on laptop screens the compact list, a shorter header, one play-bar row and an enlarged tool."""
    out = {}
    page.set_viewport_size({"width": 1366, "height": 900})
    page.wait_for_function("!document.getElementById('edcompact').checked && !document.getElementById('edlist').classList.contains('compact')")
    page.set_viewport_size({"width": 1366, "height": 768})
    page.wait_for_function("document.getElementById('edcompact').checked && document.getElementById('edlist').classList.contains('compact')")
    for w, h in ((1366, 768), (1280, 720)):
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_function("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect();
          return r('.app-header').height<=42 && Math.abs(r('#gobtn').top-r('#playbtn').top)<8}""")
        out[f"{w}x{h}"] = page.evaluate("""()=>({header:Math.round(document.querySelector('.app-header').getBoundingClientRect().height),
          channelTitle:document.getElementById('ch').title})""")
        assert out[f"{w}x{h}"]["channelTitle"], "The narrower channel picker keeps the full name in its tooltip"
    page.set_viewport_size({"width": 1366, "height": 768})
    tool = page.locator("#eventDetails .tool-window")
    page.locator("#toolDock [data-tab=event]").click()
    tool.wait_for()
    before = tool.bounding_box()["height"]
    expand = page.locator(".area-full[data-area=tools]")
    assert expand.get_attribute("aria-pressed") == "false" and expand.get_attribute("aria-label")
    expand.press("Enter")
    assert expand.get_attribute("aria-pressed") == "true" and expand.evaluate("e=>document.activeElement===e"), "The button just pressed keeps the focus"
    assert not page.locator("#map").is_visible() and page.locator("#edcompose").is_visible()
    page.wait_for_function("""h=>{const t=document.querySelector('#eventDetails .tool-window').getBoundingClientRect(),
      n=document.getElementById('workbench').getBoundingClientRect();
      return t.height>h+150 && t.bottom<=n.bottom+1 && document.documentElement.scrollHeight<=innerHeight+1}""", arg=before)
    out["tool"] = [round(before), round(tool.bounding_box()["height"])]
    expand.click()
    page.locator("#map").wait_for()
    assert expand.get_attribute("aria-pressed") == "false" and abs(tool.bounding_box()["height"] - before) < 2
    # Closing the enlarged tab brings the other areas back; the closed row of tabs has nothing to enlarge.
    expand.click()
    page.locator("#toolDock [data-tab=event]").click()
    page.locator("#map").wait_for()
    assert expand.is_hidden() and expand.get_attribute("aria-pressed") == "false"
    # The first curve is seen whole with its time scale, also in the low panel; there is more room in the enlarged one.
    plot = """()=>{const cv=document.getElementById('cv'),c=cv.getBoundingClientRect(),first=c.height-(parseFloat(getComputedStyle(cv).getPropertyValue('--trend'))||0);
      return {first:Math.round(first),under:Math.round(cv.closest('.tool-scroll').getBoundingClientRect().bottom-c.top-first)}}"""
    page.locator("#toolDock [data-tab=navigation]").click()
    page.locator("#cv").wait_for()
    low = page.evaluate(plot)
    expand.click()
    page.wait_for_function("document.getElementById('map').getBoundingClientRect().height===0")
    out["curves"] = {"low": low, "enlarged": page.evaluate(plot)}
    assert 115 <= low["first"] < 200 and low["under"] >= -1 and out["curves"]["enlarged"]["first"] == 200, out["curves"]
    expand.click()
    page.locator("#toolDock [data-tab=navigation]").click()
    page.locator("#map").wait_for()
    return out


LAPTOP_JS = """() => {
  const r = e => e.getBoundingClientRect(), dock = document.querySelector('#toolDock');
  const tabs = [...dock.querySelectorAll(':scope > button:not([hidden])')];
  const title = document.querySelector('#mapTitle'), waves = [...document.querySelectorAll('#edwaves .wave-canvas')];
  const short = [...document.querySelectorAll('#radarGrid .radar-state > span:first-child')].filter(s => s.checkVisibility());
  const cut = e => e.scrollWidth > e.clientWidth + 1, clock = document.querySelector('#tcbtn'), go = document.querySelector('#go');
  return {tabRows: new Set(tabs.map(e => Math.round(r(e).top))).size,
    tabs: tabs.filter(e => e.dataset.tab).map(e => { const name = e.querySelector('[data-i18n]'); return [name.textContent, VDRI18n.t(name.dataset.i18n), e.title, cut(name)]; }),
    clock: [clock.textContent, cut(clock)], go: [go.placeholder, Math.round(r(go).width)],
    jumpRow: Math.abs(r(document.querySelector('#go')).top - r(document.querySelector('#playbtn')).top) < 20,
    titleCut: title.scrollWidth > title.clientWidth + 1, titleTip: title.title, titleMode: title.className,
    wavesBottom: Math.max(...waves.map(c => r(c).bottom)), waves: waves.length, height: innerHeight,
    labels: [...document.querySelectorAll('#edwaves .wave-label')].map(l => [l.title || l.innerText, ...l.children].map((e, i) => i ? [e.textContent, Math.round(r(e).height)] : e)),
    shortCaptions: short.map(s => [s.innerText, s.title])};
}"""


EVENT_JS = """() => {
  const wrap = document.querySelector('#eventList .seqwrap'), head = wrap.querySelector('thead').offsetHeight, row = wrap.querySelector('tr.cur');
  const from = wrap.scrollTop + head, end = wrap.scrollTop + wrap.clientHeight;
  return {cur: row && [row.offsetTop - from, end - row.offsetTop], line: getComputedStyle(wrap.querySelector('th')).boxShadow,
    whole: [...wrap.querySelectorAll('tbody tr')].some(r => Math.abs(r.offsetTop - from) <= 1) || wrap.scrollTop + wrap.clientHeight >= wrap.scrollHeight - 1};
}"""


def event_table_follows(page, locale: str) -> None:
    """#210: while paused, every jump brings the row of that moment into view, with a whole row under the column names."""
    page.locator("#toolDock [data-tab=event]").click()
    page.locator("#eventList .seqwrap").wait_for()
    for seconds in (5, 41.8, 8.5, 110, 21.2):
        seek(page, seconds)
        page.wait_for_function("document.querySelector('#eventList tr.cur')")
        page.wait_for_timeout(150)
        v = page.evaluate(EVENT_JS)
        assert v["cur"][0] >= -1 and v["cur"][1] > 10 and v["whole"] and v["line"] != "none", (locale, seconds, v)
    # #252: nothing to scroll sideways, a short change on one line, and the note in the row of types.
    room = page.evaluate("""() => { const w = document.querySelector('#eventList .seqwrap'), brief = [...w.querySelectorAll('td.brief:not(:empty)')];
      return [w.scrollWidth - w.clientWidth, brief.length, Math.max(...brief.map(c => { const r = document.createRange(); r.selectNodeContents(c); const tops = [...r.getClientRects()].map(x => x.top); return Math.max(...tops) - Math.min(...tops); })),
        document.querySelector('#eventList .info').parentElement.className]; }""")
    assert room[0] <= 0 and room[1] > 0 and room[2] < 10 and "seqbar" in room[3], (locale, room)
    page.locator("#toolDock [data-tab=wave]").click()


LEGEND_JS = """async()=>{const bar=document.querySelector('#playbackBar'),row=bar.querySelector('.shiprow'),legend=document.querySelector('#seekLegend');
  const size=()=>[bar.clientWidth,bar.clientHeight,bar.scrollHeight,Math.round(row.getBoundingClientRect().width)];
  const list=legend.querySelector('ul'),before=size();
  legend.querySelector('summary').click();
  await new Promise(done=>legend.addEventListener('toggle',()=>requestAnimationFrame(done),{once:true}));
  const box=list.getBoundingClientRect(),button=legend.getBoundingClientRect(),after=size();
  const seen=[...list.children].every(li=>{const r=li.getBoundingClientRect();return list.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});
  legend.open=false;
  return {before,after,seen,scrolls:getComputedStyle(bar).overflowY,gap:Math.round(box.top-button.bottom),
    inside:box.left>=0&&box.right<=innerWidth&&box.bottom<=innerHeight}}"""


def bar_fits(page) -> None:
    """#182: a message beside the jump field and the field of "Mark" never make the play bar wider than the window."""
    size = page.viewport_size
    steps = "()=>[...document.querySelectorAll('#playbackBar .bar :is(button,select,input)')].filter(e=>e.checkVisibility()).map(e=>Math.round(e.getBoundingClientRect().x))"
    for width, height in ((1366, 768), (1280, 720), (1200, 700)):
        page.set_viewport_size({"width": width, "height": height})
        # In English the row is full: a message must not push the buttons along (#330).
        page.locator("#uiLanguage").select_option("en")
        page.locator("#go").fill("00:00:00")
        page.locator("#gobtn").click()
        page.evaluate("document.querySelector('#playstatus').textContent=''")
        still = page.evaluate(steps)
        page.locator("#go").fill("2000-01-01 00:00:00")
        page.locator("#gobtn").click()
        assert page.locator("#playstatus").inner_text() and page.evaluate(steps) == still, (width, still, page.evaluate(steps))
        page.locator("#uiLanguage").select_option("zh-TW")
        page.locator("#go").fill("2000-01-01 00:00:00")
        page.locator("#gobtn").click()
        page.locator("#mark").click()
        page.wait_for_function("document.activeElement?.id==='markText'")
        page.wait_for_timeout(100)
        v = page.evaluate("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),bar=document.querySelector('#playbackBar .bar'),note=document.querySelector('#playstatus');
          return {page:document.documentElement.scrollWidth,bar:bar.scrollWidth-bar.clientWidth,rows:Math.round(bar.getBoundingClientRect().height),
            note:r('#playstatus').width,tip:note.title===note.textContent&&note.textContent.length>10,
            under:r('#markPop').top-r('#mark').bottom,left:r('#markPop').left,right:r('#markPop').right}}""")
        page.locator("#markText").press("Escape")
        assert v["page"] <= width and v["bar"] <= 1 and v["rows"] < 48, (width, v)
        assert v["note"] >= 100 and v["tip"] and 0 <= v["under"] <= 6 and v["left"] >= 0 and v["right"] <= width, (width, v)
    page.locator("#go").fill("")
    page.set_viewport_size(size)


def laptop_sizes(browser, html: Path, sample: Path) -> dict:
    """#78, on the synthetic sample: in English at 1280x720 and Japanese at 1366x768, with a tool open, the tool tabs
    and their buttons stay on one row, the jump field stays on the first player row, the map title is not cut, every
    waveform is in view with its channel name on one line, and the thumbnails give the short time with the full
    sentence as their tooltip."""
    result = {}
    for locale, width, height, title in (("en", 1280, 720, "AIS & tracks"), ("ja", 1366, 768, "AIS・航跡")):
        context = browser.new_context(locale="zh-TW", timezone_id=TAIPEI, offline=True, viewport={"width": width, "height": height})
        page = context.new_page()
        page.set_default_timeout(60000)
        try:
            page.goto(html.resolve().as_uri())
            page.locator("#uiLanguage").select_option(locale)
            page.locator("#fdir").set_input_files(str(sample))
            finish_load(page)
            page.locator("#radarTabs [data-k='all']").click()
            seek(page, 30)
            page.locator("#toolDock [data-tab=wave]").click()
            page.wait_for_function("document.querySelectorAll('#edwaves .wave-canvas').length === 2")
            page.wait_for_function("document.querySelectorAll('#radarGrid img:not([hidden])').length === 2")
            # The tabs everybody uses show their whole names; the others wait behind "More" and still fit on the one row.
            few = page.evaluate(LAPTOP_JS)
            assert few["tabRows"] == 1 and len(few["tabs"]) == 5 and all(shown == full and not tip and not cut for shown, full, tip, cut in few["tabs"]), (locale, few["tabs"])
            page.locator("#moreTabs").click()
            v = page.evaluate(LAPTOP_JS)
            assert v["tabRows"] == 1 and len(v["tabs"]) == 8 and v["jumpRow"], (locale, v)
            assert not v["titleCut"] and v["titleTip"] == title, (locale, v)
            # #210: nothing in the bar is cut off; a tab that shows less than its full name has it in the tooltip.
            assert not v["clock"][1] and v["go"][0] == "hh:mm:ss" and v["go"][1] >= 76, (locale, v)
            assert all(tip == full if cut or shown != full else not tip for shown, full, tip, cut in v["tabs"]), (locale, v)
            assert v["waves"] == 2 and v["wavesBottom"] <= v["height"], (locale, v)
            # The channel name, and under it where the microphone is: one line each. Low rows show the name alone.
            assert all(len(lines) == 2 and 0 < lines[0][1] <= 22 and lines[1][1] <= 22 and "Synthetic" not in lines[0][0] for _, *lines in v["labels"]), (locale, v)
            # Beside a small picture: its own time, and how long before playback that was. The tooltip has the whole.
            assert len(v["shortCaptions"]) == 2 and all(s[2] == s[5] == ":" and s[:8] in tip and len(s) < len(tip) for s, tip in v["shortCaptions"]), (locale, v)
            result[f"{locale} {width}x{height}"] = {k: v[k] for k in ("titleMode", "labels", "shortCaptions")}
            bar_fits(page)
            event_table_follows(page, locale)
            # #106: at this width the playback bar scrolls when its content is too tall. Opening the legend must not
            # lengthen the bar or move its row, and every line of the legend can be seen.
            page.set_viewport_size({"width": 880, "height": 900})
            page.wait_for_function("getComputedStyle(document.querySelector('#playbackBar')).overflowY === 'auto'")
            page.evaluate("()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")  # the resize event comes with the next frame
            legend = page.evaluate(LEGEND_JS)
            assert legend["before"] == legend["after"], (locale, legend)
            assert legend["seen"] and legend["inside"] and 0 <= legend["gap"] <= 6, (locale, legend)
        finally:
            context.close()
    return result


LOW_JS = """() => {
  const box = e => e.getBoundingClientRect(), q = s => document.querySelector(s), bar = box(q('#playbackBar')).bottom;
  const hit = e => { const r = box(e); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
  const over = e => { e.scrollIntoView({block: 'nearest'}); return hit(e); };
  const row = [...document.querySelectorAll('#edlist .er')].at(-1), list = box(q('#edlist')), entry = box(q('#edcompose')), text = box(row.querySelector('.tx'));
  // Check the strip before any scrollIntoView: the button can have a box and still be clipped by its parent.
  const seen = {line: Math.round(text.bottom - Math.max(text.top, list.top, bar)) >= Math.round(text.height) - 1 && text.bottom <= Math.min(list.bottom, entry.top), entry: entry.top >= bar && entry.bottom <= innerHeight,
    bell: hit(q('#shipNow .telegraph .k')), alarm: hit(q('#shipNow .alerts')), position: hit(q('#shipNow [data-k=pos]'))};
  const controls = [...document.querySelectorAll('#playbackBar .bar :is(button,select,input,summary)')].filter(e => e.checkVisibility()), middle = s => { const r = box(q(s)); return r.top + r.height / 2; };
  const heads = ['.edtitle h2', '#edprog', '#saveP', '#loadP'].map(middle);
  return {...seen, bar: Math.round(box(q('#playbackBar')).height), wide: document.documentElement.scrollWidth - innerWidth, row: q('#playbackBar .bar').scrollWidth - q('#playbackBar .bar').clientWidth,
    rows: Math.max(...controls.map(e => box(e).top)) - Math.min(...controls.map(e => box(e).top)) < 20 ? 1 : 2, title: Math.max(...heads) - Math.min(...heads),
    tabs: [...document.querySelectorAll('#toolDock > button')].filter(e => e.checkVisibility() && !over(e)).map(e => e.innerText), measure: over(q('#mapMeasure')), alerts: over(q('#shipNow .alerts'))};
}"""


def low_windows(browser, html: Path, sample: Path) -> dict:
    """A laptop of 1366x768 at 125 and 150 %, the whole screen and what the browser leaves of it: the line just typed is seen above the entry,
    what takes the focus is not behind the playback bar, and no tab or map button lies under another one, in every language."""
    result = {}
    context = browser.new_context(locale="zh-TW", timezone_id=TAIPEI, offline=True, viewport={"width": 1366, "height": 768})
    page = context.new_page()
    page.set_default_timeout(60000)
    try:
        page.goto(html.resolve().as_uri())
        page.locator("#fdir").set_input_files(str(sample))
        finish_load(page)
        page.locator("#moreTabs").click()
        page.locator("#toolDock [data-tab=event]").click()
        for text in ("synthetic line one", "synthetic line two", "synthetic line three"):
            page.locator("#edcompose").fill(text)
            page.locator("#edcompose").press("Enter")
        # At the start, blank navigation readings leave misleadingly generous space (#583).
        seek(page, 45.1)
        page.wait_for_function("document.querySelector('#shipNow .telegraph b').textContent.includes('先前回應')")
        for width, height in ((1366, 768), (1093, 614), (1093, 480), (1024, 480), (911, 377)):
            page.set_viewport_size({"width": width, "height": height})
            for locale in ("zh-TW", "en", "ja", "zh-CN"):
                page.locator("#uiLanguage").select_option(locale)
                page.evaluate("() => { document.querySelector('#edlist').scrollTop = 1e6; scrollTo(0, 1e6); return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }")
                v = page.evaluate(LOW_JS)
                assert v["bell"] and v["alarm"] and v["position"], (width, height, locale, v)
                assert v["line"] and v["entry"] and v["wide"] <= 0 and v["row"] <= 1, (width, height, locale, v)
                assert v["tabs"] == [] and v["measure"] and v["alerts"], (width, height, locale, v)
                assert v["rows"] == (1 if width >= 1024 else 2) and (height > 700 or v["bar"] <= (125 if width >= 1024 else 160)), (width, height, locale, v)
                assert width != 1366 or v["title"] <= 4, (locale, v)
                result[f"{width}x{height} {locale}"] = v["bar"]
            for name in ("#saveP", "#edundo", "#edcompose"):
                page.evaluate("() => { document.querySelector('#gobtn').focus(); scrollTo(0, 1e6); }")
                page.locator(name).focus()
                assert page.evaluate("s => { const e = document.querySelector(s), r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }", name), (width, height, name)
        assert page.locator("#map .leaflet-marker-icon[tabindex]").count() == 0
    finally:
        context.close()
    return result


def verify(browser, html: Path, folder: Path, out: Path):
    context = browser.new_context(timezone_id=TAIPEI, locale="zh-TW", offline=True, viewport={"width": 1366, "height": 768})
    errors, network = [], []
    context.on("request", lambda r: network.append(r.url) if r.url.startswith(("http:", "https:")) else None)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.set_default_timeout(15000)
    page.clock.set_fixed_time(START)  # two save operations also have identical saved_at
    result = {}

    def load():
        page.goto(html.resolve().as_uri())
        page.locator("#basemap").select_option("blank")
        load_folder(page, folder)
        page.wait_for_function("window.__vdrReview && !__vdrReview.player.seeking && __vdrReview.player.readyState>0")

    def prefs():
        return page.evaluate("JSON.parse(localStorage.getItem('vdrreview:layout'))")

    def check_default(changed=False):
        assert page.locator("#layoutNames [data-layout=typing]").get_attribute("aria-pressed") == "true"
        assert page.locator("#toolDock [aria-expanded=true]").count() == 0 and page.locator("#workbench > .tool[open]").count() == 1
        # Reset layout itself can be taken back when it changed something.
        assert page.locator("#layoutUndo").is_visible() == changed and page.locator("#layoutLock").get_attribute("aria-pressed") == "false"
        # Nothing is changed, so there is nothing to reset; the tabs few people need wait behind "More".
        assert page.locator("#resetLayout").is_hidden() and page.locator("#moreTabs").get_attribute("aria-pressed") == "false"
        assert not page.locator("#toolDock").locator("[data-tab=digital],[data-tab=raw],[data-tab=stream]").evaluate_all("tabs=>tabs.some(t=>!t.hidden)")
        assert page.locator("#edcompose").is_visible() and page.locator("#map").is_visible()
        # #48: the screens start open.
        assert page.locator("#radarDetails").is_visible() and page.locator("#radarDetails").evaluate("e=>e.open")
        # #23: a window 800 px tall or less starts compact until the user chooses.
        short = page.evaluate("matchMedia('(max-height:800px)').matches")
        assert page.locator("#edcompact").is_checked() == short and not page.locator("#editmode").is_checked()
        assert page.evaluate("localStorage.getItem('vdrreview:compact')") is None
        assert page.locator("details.popover[open]").count() == 0

    try:
        load()
        check_default()
        result["laptop"] = laptop_height(page)
        check_default()
        enable_virtual_project_file(page)
        incoming = layout_project(current_project(page))
        open_project(page, "SYNTHETIC.vdr.json", incoming)
        page.wait_for_function("document.querySelectorAll('#edlist .tx').length===18")
        seek(page, 54)
        current_project(page)
        saved = page.evaluate("__longformWrites.at(-1)")
        for width, height in ((1920, 1080), (1280, 720), (1366, 768)):
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_function("document.documentElement.scrollHeight<=innerHeight+1")
            space = transcript_space(page)
            validate_transcript_space(space)
            boxes = rects(page, "map", "playbackBar", "edcompose")
            for x, y, w, h in boxes.values():
                assert x >= 0 and y >= 0 and x + w <= width + 1 and y + h <= height + 1, boxes
            result[f"{width}x{height}"] = space
            if (width, height) != (1280, 720):
                result[f"panel_{width}x{height}"] = panel_states(page)
                result[f"map_{width}x{height}"] = map_space(page, width)
        result["title_rows_1366"] = title_rows(page)
        result["wording"] = wording(page)

        field = page.locator("#edlist .tx").nth(2)
        field.evaluate("e=>{window.originalField=e;e.focus();e.setSelectionRange(2,6)}")
        original = rects(page, "toolDock", "map", "edlist")
        drag(page, divider(page, "toolDock", "edpanel"), 85, 0)
        moved = rects(page, "toolDock", "map", "edlist")
        # The left column gains the width; with the screens open (#48) the map and the screens share it.
        assert moved["toolDock"][2] > original["toolDock"][2] + 65, (original, moved)
        assert moved["map"][2] > original["map"][2] + 20, (original, moved)
        assert moved["edlist"][2] < original["edlist"][2] - 65
        assert page.evaluate("""()=>originalField===document.querySelectorAll('#edlist .tx')[2]
          && originalField.selectionStart===2&&originalField.selectionEnd===6
          && originalField.scrollHeight<=originalField.clientHeight+1""")
        # The buttons of an area work from the keyboard, and each choice is saved.
        page.locator(".area-full[data-area=map]").press("Enter")
        assert prefs()["full"] == "map" and not page.locator("#radarDetails").evaluate("e=>e.open")
        page.locator(".area-full[data-area=map]").press("Enter")
        assert prefs()["full"] == "" and page.locator("#radarDetails").evaluate("e=>e.open")
        page.wait_for_function("document.querySelector('#radarGrid img')?.naturalWidth===96")
        radar = page.locator("#radarGrid img")
        radar.press("Enter")
        assert page.locator("#radarDialog").is_visible()
        result["radar_zoom"] = radar_zoom(page)
        page.keyboard.press("Escape")
        assert not page.locator("#radarDialog").is_visible()
        assert page.evaluate("__vdrReview.player.paused")
        radar.click()
        assert page.locator("#radarZoomFit").inner_text() == "100%", "a new view starts at the fitted size"
        page.keyboard.press("Escape")
        result["enlarge"] = enlarge(page)
        w = rects(page, "map")["map"][2]
        divider(page, "mapPanel", "radarDetails").press("ArrowLeft")
        assert rects(page, "map")["map"][2] < w - 5
        # The waveforms beside the tabs, an event list open in them.
        page.keyboard.press("Tab")  # after a click with the mouse Space plays; a tab reached with the keyboard gets it
        page.locator("#toolDock [data-tab=event]").press("Space")
        area(page, "tools", "layout.splitRow", "layout.wave")
        assert page.locator("#eventDetails .tool-window").is_visible() and page.locator("#waveDetails .tool-window").is_visible()
        height = rects(page, "map")["map"][3]
        drag(page, divider(page, "mapPanel", "toolDock"), 0, -35)
        assert rects(page, "map")["map"][3] < height - 20
        divider(page, "toolDock", "waveDetails").press("ArrowRight")
        assert page.locator("#eventDetails .tool-window").bounding_box()["width"] > page.locator("#waveDetails .tool-window").bounding_box()["width"]
        page.wait_for_function("""()=>{const c=document.querySelector('#edwave');
          return c.clientWidth>100&&c.width===c.clientWidth*2&&__vdrReview.map.getSize().x===document.querySelector('#map').clientWidth}""")
        before = rects(page, "map", "radarGrid", "edcompose", "playbackBar")
        seq = page.locator("#eventList .seqwrap")
        seq.evaluate("e=>e.scrollTop=e.scrollHeight")
        assert seq.evaluate("e=>e.scrollTop>0")
        assert before == rects(page, "map", "radarGrid", "edcompose", "playbackBar")
        assert page.evaluate("scrollY===0 && __vdrReview.player.paused && Math.abs(__vdrReview.player.currentTime-54)<.01"), \
            page.evaluate("[scrollY, __vdrReview.player.paused, __vdrReview.player.currentTime]")
        page.screenshot(path=str(out / "two-tools.png"))
        press_tab(page, "stream")
        assert page.locator("#eventDetails .tool-window").is_hidden() and page.locator("#edwaves").is_visible()
        page.locator(".area-full[data-area=map]").click()
        assert page.locator("#edcompose").is_visible() and page.locator("#map").is_visible() and page.locator("#toolDock").is_hidden()
        page.locator(".area-full[data-area=map]").click()
        page.locator("#exportOptions > summary").press("Enter")
        assert page.locator("#exportOptions > .sheet").is_visible() and page.locator("#keyHints").is_visible()
        # First what is handed in, and the check before it; everything else is closed until somebody asks for it.
        shown = [e.get_attribute("id") for e in page.locator("#exportOptions button").all() if e.is_visible()]
        assert shown == ["exSheet", "exCopy", "exBundle", "reviewHandoff"], shown
        page.locator("#exportOptions > summary").press("Enter")
        current_project(page)
        assert page.evaluate("__longformWrites.at(-1)") == saved, "Layout changed project bytes"
        # Playback decodes more audio and updates coverage, so this runs after the byte check.
        result["period_end"] = period_end(page)
        result["list_follow"] = list_follow(page)
        result["map_follow"] = map_follow(page)
        # Resize the native textarea by its grip and restore the same preference
        # across a fresh load. A narrow viewport must not overwrite the saved height.
        box = page.locator("#edcompose").bounding_box()
        x, y = box["x"] + box["width"] - 4, box["y"] + box["height"] - 4
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y + 104, steps=6)
        page.mouse.up()
        page.wait_for_function("JSON.parse(localStorage.getItem('vdrreview:layout')).composer>110")
        reveal_control(page, "#edcompact")
        assert page.locator("#edcompact").is_checked()  # 1366 x 768 starts compact
        page.locator("#edcompact").uncheck()
        page.locator("#editmode").check()
        assert page.locator("details.popover[open]").evaluate_all("ds=>ds.map(d=>d.id)") == ["viewOptions"]
        page.locator("#viewOptions > summary").click()
        selected = prefs()
        assert "review" not in selected, "Option popovers are not a saved layout choice"
        assert selected["name"] == "typing" and selected["active"] == "stream" and '"wave"' in json.dumps(selected["trees"]["typing"]) and not selected["mine"], selected
        result["saved_layout"] = selected
        load()
        page.locator("#waveDetails .tool-window").wait_for()
        assert page.locator("#toolDock [data-tab=stream]").get_attribute("aria-expanded") == "true"
        page.wait_for_function("document.querySelector('#radarGrid img')?.naturalWidth===96")
        assert page.locator("#streamList").is_visible() and page.locator("#radarGrid img").is_visible()
        assert not page.locator("#edcompact").is_checked() and page.locator("#editmode").is_checked()
        assert page.locator("details.popover[open]").count() == 0 and page.locator("#edstrip").is_visible()
        assert page.locator("#edcompose").bounding_box()["height"] > 110
        assert prefs() == selected and abs(rects(page, "edlist")["edlist"][2] - moved["edlist"][2]) < 1
        # Every area keeps a least size, however far a divider is taken.
        divider(page, "waveDetails", "edpanel").press("End")
        divider(page, "mapPanel", "toolDock").press("Home")
        for w, h in ((1280, 720), (1024, 640)):
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_function("""()=>{
              const get=s=>document.querySelector(s).getBoundingClientRect();
              return document.documentElement.scrollHeight<=innerHeight+1
                && get('.edfoot').bottom<=get('#edpanel').bottom+1 && get('#edlist').height>=139
                && get('#edpanel').width>=300 && get('#mapPanel').height>=80 && get('#map').height>=40
                && get('#radarGrid img').bottom<=get('#radarDetails').bottom+1;
            }""")
            assert prefs()["composer"] == selected["composer"]
            assert not page.locator("#edcompact").is_checked(), "The user's choice outlasts the short-window default"
        page.set_viewport_size({"width": 1366, "height": 768})
        assert page.locator("#edlist .tx").count() == 18
        page.locator("#edcompose").fill("Keep this draft")
        drag(page, divider(page, "waveDetails", "edpanel"), -36, 0)
        assert page.evaluate("document.activeElement===document.querySelector('#edcompose')")
        press_tab(page, "raw")
        assert page.locator("#edcompose").input_value() == "Keep this draft"
        assert page.locator("#edwaves").is_visible()
        # #178: the vectors and the trail on the map are restored with the layout.
        drawn = lambda: page.evaluate("['vector','ghost'].map(n=>document.querySelector(`input[name=${n}]:checked`).value).concat(localStorage.getItem('vdrreview:vector'))")
        page.evaluate("for (const [n,v] of [['vector',12],['ghost',0]]) document.querySelector(`input[name=${n}][value='${v}']`).click()")
        assert drawn() == ["12", "0", "12"], drawn()
        page.locator("#resetLayout").click()
        assert drawn() == ["3", "20", None], drawn()
        assert page.locator("#edcompose").input_value() == "Keep this draft"
        assert page.locator("#edcompose").bounding_box()["height"] == box["height"]
        assert page.evaluate("document.activeElement===document.querySelector('#edcompose')")
        page.locator("#edcompose").press("Enter")
        check_default(changed=True)
        assert not prefs()
        assert page.locator("#basemap").input_value() == "blank"
        assert page.locator("#edlist .tx").count() == 19
        assert page.locator("#edlist .tx").evaluate_all("rows=>rows.filter(e=>e.value==='Keep this draft').length") == 1
        result["small_fixes"] = small_fixes(page, browser, html, folder)
        # #48: an area taken away stays away after a fresh load; Reset layout brings it back.
        area(page, "radar", "layout.removeArea")
        load()
        assert page.locator("#radarDetails").is_hidden() and page.locator("#toolDock [data-tab=radar]").is_visible()
        page.locator("#resetLayout").click()
        assert page.locator("#radarDetails").evaluate("e=>e.open")
        result["radar_removed_kept"] = True
        result["layouts"] = layouts(page, out)
        page.evaluate("localStorage.setItem('vdrreview:layout','{broken')")
        load()
        check_default()
        page.evaluate("""()=>{const put=Storage.prototype.setItem;
          Storage.prototype.setItem=function(k,v){if(k==='vdrreview:layout')throw new Error('unavailable');return put.call(this,k,v)}}""")
        divider(page, "toolDock", "edpanel").press("ArrowRight")
        assert page.locator("#layoutNotice").inner_text() == page.evaluate("VDRI18n.t('layout.noStore')")
        page.locator("#edcompose").fill("Synthetic offline draft")
        page.locator("#edcompose").press("Enter")
        assert page.locator("#edlist .tx").count() == 20
        assert not errors and not network, (errors, network)
        return result
    except Exception:
        page.screenshot(path=str(out / "failure.png"))
        raise
    finally:
        context.close()


def main():
    from playwright.sync_api import sync_playwright
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=BROWSERS, default="chrome")
    parser.add_argument("--html", type=Path, default=ROOT / "output" / "vdr-review.html")
    parser.add_argument("--out", type=Path, default=ROOT / "output" / "playwright" / "vdr-layout")
    args = parser.parse_args()
    out = args.out / args.browser
    out.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=out) as temp, sync_playwright() as api:
        folder = Path(temp) / "SYNTHETIC"
        create_layout_fixture(folder)
        add_screen(folder)
        browser = api.chromium.launch(executable_path=BROWSERS[args.browser], headless=True, args=["--mute-audio"])
        result = verify(browser, args.html, folder, out)
        sample = SAMPLE.write_folder(Path(temp) / "sample")
        result["laptop_sizes"] = laptop_sizes(browser, args.html, sample)
        result["low_windows"] = low_windows(browser, args.html, sample)
        result.update(ok=True, browser=browser.version)
        browser.close()
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
